// File windows on Linux: the XDG desktop portal's FileChooser, which shows
// the desktop's own window from its own process, over D-Bus on a private
// connection. Without a portal that has one, zenity or kdialog, whichever is
// the desktop's. No toolkit is loaded in the host's process.

#include "platform/FileDialogs.h"

#include <dlfcn.h>
#include <gio/gio.h>
#include <unistd.h>
#include <xcb/xcb.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    namespace
    {
        constexpr const char* portalName = "org.freedesktop.portal.Desktop";
        constexpr const char* portalPath = "/org/freedesktop/portal/desktop";
        constexpr const char* requestInterface = "org.freedesktop.portal.Request";

        struct Unref
        {
            void operator()(gpointer object) const noexcept { g_object_unref(object); }
            void operator()(GVariant* value) const noexcept { g_variant_unref(value); }
            void operator()(GError* error) const noexcept { g_error_free(error); }
            void operator()(char* text) const noexcept { g_free(text); }
        };
        template <typename T>
        using Owned = std::unique_ptr<T, Unref>;

        // ── The host's window ────────────────────────────────────────────────

        // Of xcb, loaded as everywhere in the engine: an engine needs no X11
        // to load.
        class Xcb
        {
        public:
            Xcb() = default;
            ~Xcb()
            {
                if (library != nullptr)
                    dlclose(library);
            }
            Xcb(const Xcb&) = delete;
            Xcb& operator=(const Xcb&) = delete;

        private:
            struct Symbol
            {
                void* address;
                template <typename Function>
                operator Function*() const noexcept // NOLINT(google-explicit-constructor)
                {
                    return reinterpret_cast<Function*>(address);
                }
            };
            Symbol symbol(const char* name)
            {
                void* const address = library != nullptr ? dlsym(library, name) : nullptr;
                loaded = loaded && address != nullptr;
                return { address };
            }

            // Before the functions, which are loaded from it.
            void* library = dlopen("libxcb.so.1", RTLD_NOW | RTLD_LOCAL);

        public:
            bool loaded = true;
            decltype(&xcb_connect) connect = symbol("xcb_connect");
            decltype(&xcb_disconnect) disconnect = symbol("xcb_disconnect");
            decltype(&xcb_connection_has_error) connection_has_error = symbol("xcb_connection_has_error");
            decltype(&xcb_intern_atom) intern_atom = symbol("xcb_intern_atom");
            decltype(&xcb_intern_atom_reply) intern_atom_reply = symbol("xcb_intern_atom_reply");
            decltype(&xcb_get_property) get_property = symbol("xcb_get_property");
            decltype(&xcb_get_property_reply) get_property_reply = symbol("xcb_get_property_reply");
            decltype(&xcb_query_tree) query_tree = symbol("xcb_query_tree");
            decltype(&xcb_query_tree_reply) query_tree_reply = symbol("xcb_query_tree_reply");
        };

        template <typename Reply>
        using OwnedReply = std::unique_ptr<Reply, decltype(&std::free)>;

        // The window the window manager knows that holds `window`: the one
        // with WM_STATE, else the root's child. The editor's is a child of
        // the host's, and no dialog can belong to that.
        xcb_window_t topLevel(xcb_window_t window)
        {
            const Xcb xcb;
            if (window == 0 || ! xcb.loaded)
                return window;
            const std::unique_ptr<xcb_connection_t, decltype(xcb.disconnect)> connection(xcb.connect(nullptr, nullptr),
                                                                                         xcb.disconnect);
            xcb_connection_t* display = connection.get();
            if (xcb.connection_has_error(display) != 0)
                return window;
            constexpr std::string_view stateName = "WM_STATE";
            const OwnedReply<xcb_intern_atom_reply_t> state(
                xcb.intern_atom_reply(display, xcb.intern_atom(display, 1, stateName.size(), stateName.data()),
                                      nullptr),
                &std::free);
            // A window tree is never this deep: a guard against one changing.
            constexpr int deepest = 64;
            xcb_window_t at = window;
            for (int i = 0; i < deepest; ++i)
            {
                if (state != nullptr && state->atom != XCB_ATOM_NONE)
                {
                    const OwnedReply<xcb_get_property_reply_t> property(
                        xcb.get_property_reply(
                            display, xcb.get_property(display, 0, at, state->atom, XCB_GET_PROPERTY_TYPE_ANY, 0, 0),
                            nullptr),
                        &std::free);
                    if (property != nullptr && property->type != XCB_ATOM_NONE)
                        return at;
                }
                const OwnedReply<xcb_query_tree_reply_t> tree(
                    xcb.query_tree_reply(display, xcb.query_tree(display, at), nullptr), &std::free);
                if (tree == nullptr)
                    return window;
                if (tree->parent == tree->root || tree->parent == XCB_WINDOW_NONE)
                    return at;
                at = tree->parent;
            }
            return window;
        }

        // ── Waiting ──────────────────────────────────────────────────────────

        // This thread's own main context, whose callbacks run while waiting.
        class Loop
        {
        public:
            explicit Loop(const CancellationToken& token) : dismissed(token)
            {
                g_main_context_push_thread_default(context);
            }
            ~Loop()
            {
                // What was cancelled still answers, to objects that are gone
                // by now: nothing of it is left.
                while (g_main_context_iteration(context, FALSE) != FALSE)
                {
                }
                g_main_context_pop_thread_default(context);
                g_main_context_unref(context);
            }
            Loop(const Loop&) = delete;
            Loop& operator=(const Loop&) = delete;

            // Runs callbacks until `done`; false when dismissed before.
            [[nodiscard]] bool wait(const bool& done) const
            {
                const Ticks ticks(context);
                while (! done)
                {
                    if (dismissed.isCancelled())
                        return false;
                    g_main_context_iteration(context, TRUE);
                }
                return true;
            }
            // The same, dismissed or not.
            void finish(const bool& done) const
            {
                while (! done)
                    g_main_context_iteration(context, TRUE);
            }

        private:
            // Wakes the loop for it to see that it is dismissed.
            struct Ticks
            {
                explicit Ticks(GMainContext* context) : source(g_timeout_source_new(50))
                {
                    g_source_set_callback(
                        source, [](gpointer) -> gboolean { return G_SOURCE_CONTINUE; }, nullptr, nullptr);
                    g_source_attach(source, context);
                }
                ~Ticks()
                {
                    g_source_destroy(source);
                    g_source_unref(source);
                }
                Ticks(const Ticks&) = delete;
                Ticks& operator=(const Ticks&) = delete;
                GSource* source;
            };

            GMainContext* context = g_main_context_new();
            const CancellationToken& dismissed;
        };

        // ── Types ────────────────────────────────────────────────────────────

        // A glob of the names that end with `type`. They match by case, on
        // this system: "*.[wW][aA][vV]".
        std::string globOf(const std::string& type)
        {
            std::string glob = "*";
            for (const char c : type)
            {
                const char lower = g_ascii_tolower(c);
                const char upper = g_ascii_toupper(c);
                if (lower == upper)
                    glob += c;
                else
                    glob += { '[', lower, upper, ']' };
            }
            return glob;
        }

        // The portal's: one filter, a name and its globs (0: not a MIME type).
        GVariant* filtersOf(const std::vector<std::string>& types)
        {
            GVariantBuilder globs;
            g_variant_builder_init(&globs, G_VARIANT_TYPE("a(us)"));
            for (const std::string& type : types)
                g_variant_builder_add(&globs, "(us)", 0U, globOf(type).c_str());
            GVariantBuilder filters;
            g_variant_builder_init(&filters, G_VARIANT_TYPE("a(sa(us))"));
            g_variant_builder_add(&filters, "(sa(us))", typesLabel(types).c_str(), &globs);
            return g_variant_builder_end(&filters);
        }

        // ── The portal ───────────────────────────────────────────────────────

        // Nothing when there is no portal to ask, or it could not show one.
        class Portal
        {
        public:
            explicit Portal(const Loop& waiting) : loop(waiting)
            {
                const Owned<char> address(g_dbus_address_get_for_bus_sync(G_BUS_TYPE_SESSION, nullptr, nullptr));
                if (address == nullptr)
                    return;
                bus.reset(g_dbus_connection_new_for_address_sync(
                    address.get(),
                    // GIO defines this C enum as combinable flags. Clang 18 rejects valid combinations.
                    // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange)
                    static_cast<GDBusConnectionFlags>(G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT
                                                      | G_DBUS_CONNECTION_FLAGS_MESSAGE_BUS_CONNECTION),
                    nullptr, nullptr, nullptr));
                if (bus != nullptr)
                    g_dbus_connection_set_exit_on_close(bus.get(), FALSE);
            }
            ~Portal()
            {
                if (bus == nullptr)
                    return;
                if (watch != 0)
                    g_bus_unwatch_name(watch);
                if (subscription != 0)
                    g_dbus_connection_signal_unsubscribe(bus.get(), subscription);
                g_dbus_connection_close_sync(bus.get(), nullptr, nullptr);
            }
            Portal(const Portal&) = delete;
            Portal& operator=(const Portal&) = delete;

            std::optional<FileDialogs::Choice> show(const FileWindow& window, xcb_window_t parent)
            {
                if (bus == nullptr)
                    return std::nullopt;
                // The request's object is known before asking, for its answer
                // not to come before it is listened for.
                static std::atomic<unsigned> requests { 0 };
                const std::string token = "soundor" + std::to_string(getpid()) + "_" + std::to_string(++requests);
                std::string sender = g_dbus_connection_get_unique_name(bus.get()) + 1;
                std::replace(sender.begin(), sender.end(), '.', '_');
                request = std::string(portalPath) + "/request/" + sender + "/" + token;
                listen();

                GVariantBuilder options;
                g_variant_builder_init(&options, G_VARIANT_TYPE_VARDICT);
                g_variant_builder_add(&options, "{sv}", "handle_token", g_variant_new_string(token.c_str()));
                g_variant_builder_add(&options, "{sv}", "modal", g_variant_new_boolean(TRUE));
                const bool saving = window.kind == FileWindow::Kind::Save;
                if (saving)
                    g_variant_builder_add(&options, "{sv}", "current_name", g_variant_new_string(window.name.c_str()));
                else
                {
                    g_variant_builder_add(&options, "{sv}", "multiple", g_variant_new_boolean(window.multiple));
                    g_variant_builder_add(&options, "{sv}", "filters", filtersOf(window.types));
                }
                std::array<char, 32> handle {};
                if (parent != 0)
                    g_snprintf(handle.data(), handle.size(), "x11:%x", parent);
                const Owned<GCancellable> cancel(g_cancellable_new());
                g_dbus_connection_call(bus.get(), portalName, portalPath, "org.freedesktop.portal.FileChooser",
                                       saving ? "SaveFile" : "OpenFile",
                                       g_variant_new("(ssa{sv})", handle.data(), saving ? "Save" : "Open", &options),
                                       G_VARIANT_TYPE("(o)"), G_DBUS_CALL_FLAGS_NONE, -1, cancel.get(), asked, this);
                if (! loop.wait(answered))
                {
                    g_cancellable_cancel(cancel.get());
                    loop.finish(answered);
                    closeRequest();
                    return FileDialogs::Files {};
                }
                if (! shown)
                    return std::nullopt;
                watch = g_bus_watch_name_on_connection(bus.get(), portalName, G_BUS_NAME_WATCHER_FLAGS_NONE, nullptr,
                                                       vanished, this, nullptr);
                if (! loop.wait(ended))
                {
                    closeRequest();
                    return FileDialogs::Files {};
                }
                return std::move(choice);
            }

        private:
            void listen()
            {
                if (subscription != 0)
                    g_dbus_connection_signal_unsubscribe(bus.get(), subscription);
                subscription = g_dbus_connection_signal_subscribe(bus.get(), portalName, requestInterface, "Response",
                                                                  request.c_str(), nullptr, G_DBUS_SIGNAL_FLAGS_NONE,
                                                                  responded, this, nullptr);
            }

            static void asked(GObject* source, GAsyncResult* result, gpointer data)
            {
                auto& self = *static_cast<Portal*>(data);
                const Owned<GVariant> reply(
                    g_dbus_connection_call_finish(reinterpret_cast<GDBusConnection*>(source), result, nullptr));
                self.shown = reply != nullptr;
                self.answered = true;
                if (reply == nullptr)
                    return;
                // Portals before 0.9 name the request themselves.
                const char* handle = nullptr;
                g_variant_get(reply.get(), "(&o)", &handle);
                if (self.request != handle)
                {
                    self.request = handle;
                    self.listen();
                }
            }

            static void vanished(GDBusConnection*, const char*, gpointer data)
            {
                auto& self = *static_cast<Portal*>(data);
                if (self.ended)
                    return;
                self.choice = FileDialogs::Failure { "the desktop portal stopped" };
                self.ended = true;
            }

            static void responded(GDBusConnection*, const char*, const char*, const char*, const char*,
                                  GVariant* parameters, gpointer data)
            {
                auto& self = *static_cast<Portal*>(data);
                if (self.ended || g_variant_is_of_type(parameters, G_VARIANT_TYPE("(ua{sv})")) == FALSE)
                    return;
                self.ended = true;
                guint32 code = 0;
                GVariant* results = nullptr;
                g_variant_get(parameters, "(u@a{sv})", &code, &results);
                const Owned<GVariant> owned(results);
                // 1: the user cancelled; 2: it ended in another way.
                if (code == 1)
                    return;
                if (code != 0)
                {
                    self.choice = FileDialogs::Failure { "the desktop portal's file window failed" };
                    return;
                }
                const Owned<GVariant> uris(g_variant_lookup_value(results, "uris", G_VARIANT_TYPE_STRING_ARRAY));
                FileDialogs::Files files;
                const gsize count = uris != nullptr ? g_variant_n_children(uris.get()) : 0;
                for (gsize i = 0; i < count; ++i)
                {
                    const Owned<GVariant> uri(g_variant_get_child_value(uris.get(), i));
                    const Owned<char> path(
                        g_filename_from_uri(g_variant_get_string(uri.get(), nullptr), nullptr, nullptr));
                    if (path != nullptr)
                        files.emplace_back(path.get());
                }
                if (count == 0 || files.size() != count)
                    self.choice = FileDialogs::Failure { "what was chosen is not a file on this computer" };
                else
                    self.choice = std::move(files);
            }

            void closeRequest() const
            {
                g_dbus_connection_call(bus.get(), portalName, request.c_str(), requestInterface, "Close", nullptr,
                                       nullptr, G_DBUS_CALL_FLAGS_NO_AUTO_START, -1, nullptr, nullptr, nullptr);
                g_dbus_connection_flush_sync(bus.get(), nullptr, nullptr);
            }

            const Loop& loop;
            Owned<GDBusConnection> bus;
            std::string request;
            guint subscription = 0;
            guint watch = 0;
            // Whether the portal answered the call, and that the window shows.
            bool answered = false;
            bool shown = false;
            bool ended = false;
            // Cancelled, unless told otherwise.
            FileDialogs::Choice choice;
        };

        // ── zenity and kdialog ───────────────────────────────────────────────

        // Where a window without a portal starts: these programs would start
        // in the host's working directory.
        std::string startingFolder()
        {
            const char* documents = g_get_user_special_dir(G_USER_DIRECTORY_DOCUMENTS);
            return documents != nullptr ? documents : g_get_home_dir();
        }

        std::vector<std::string> commandOf(const std::string& program, bool kde, const FileWindow& window,
                                           xcb_window_t parent)
        {
            std::vector<std::string> command { program };
            const std::string start = startingFolder() + "/" + window.name;
            if (window.kind == FileWindow::Kind::Save)
            {
                if (kde)
                    command.insert(command.end(), { "--getsavefilename", start });
                else
                    command.insert(command.end(),
                                   { "--file-selection", "--save", "--confirm-overwrite", "--filename=" + start });
            }
            else
            {
                std::string globs;
                for (const std::string& type : window.types)
                    globs += " " + globOf(type);
                if (kde)
                {
                    if (window.multiple)
                        command.insert(command.end(), { "--multiple", "--separate-output" });
                    command.insert(command.end(), { "--getopenfilename", start, globs.substr(1) });
                }
                else
                {
                    command.insert(command.end(), { "--file-selection", "--filename=" + start,
                                                    "--file-filter=" + typesLabel(window.types) + " |" + globs });
                    if (window.multiple)
                        command.insert(command.end(), { "--multiple", "--separator=\n" });
                }
            }
            if (parent != 0)
                command.insert(command.end(), { "--attach", std::to_string(parent) });
            return command;
        }

        FileDialogs::Choice runProgram(const std::vector<std::string>& command, bool multiple, const Loop& loop)
        {
            std::vector<const char*> arguments;
            arguments.reserve(command.size() + 1);
            for (const std::string& argument : command)
                arguments.push_back(argument.c_str());
            arguments.push_back(nullptr);
            GError* error = nullptr;
            const Owned<GSubprocess> process(g_subprocess_newv(
                arguments.data(),
                // GIO defines this C enum as combinable flags. Clang 18 rejects valid combinations.
                // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange)
                static_cast<GSubprocessFlags>(G_SUBPROCESS_FLAGS_STDOUT_PIPE | G_SUBPROCESS_FLAGS_STDERR_SILENCE),
                &error));
            const Owned<GError> owned(error);
            if (process == nullptr)
                return FileDialogs::Failure { command.front() + " could not start" };

            struct Output
            {
                bool done = false;
                Owned<char> text;
            } output;
            g_subprocess_communicate_utf8_async(
                process.get(), nullptr, nullptr,
                [](GObject* source, GAsyncResult* result, gpointer data)
                {
                    auto& out = *static_cast<Output*>(data);
                    char* text = nullptr;
                    g_subprocess_communicate_utf8_finish(reinterpret_cast<GSubprocess*>(source), result, &text, nullptr,
                                                         nullptr);
                    out.text.reset(text);
                    out.done = true;
                },
                &output);
            if (! loop.wait(output.done))
            {
                g_subprocess_force_exit(process.get());
                loop.finish(output.done);
                return FileDialogs::Files {};
            }
            // Both exit with 1 when the user cancels.
            if (g_subprocess_get_if_exited(process.get()) != FALSE && g_subprocess_get_exit_status(process.get()) == 1)
                return FileDialogs::Files {};
            const std::string failed = command.front() + " failed";
            if (g_subprocess_get_successful(process.get()) == FALSE || output.text == nullptr)
                return FileDialogs::Failure { failed };
            // A path a line; a name may hold a line's end where there is one.
            std::string_view left = output.text.get();
            if (left.ends_with('\n'))
                left.remove_suffix(1);
            FileDialogs::Files files;
            for (bool more = true; more;)
            {
                const std::size_t end = multiple ? left.find('\n') : std::string_view::npos;
                more = end != std::string_view::npos;
                const std::string_view path = left.substr(0, end);
                if (! path.starts_with('/'))
                    return FileDialogs::Failure { failed };
                files.emplace_back(path);
                if (more)
                    left.remove_prefix(end + 1);
            }
            return files;
        }
    } // namespace

    void* parentWindow(void* editor) noexcept
    {
        // Its top-level window is asked of the X server on the other thread.
        return editor;
    }

    FileDialogs::Choice showFileWindow(const FileWindow& window, const CancellationToken& dismissed)
    {
        const xcb_window_t parent =
            topLevel(static_cast<xcb_window_t>(reinterpret_cast<std::uintptr_t>(window.parent)));
        const Loop loop(dismissed);
        {
            Portal portal(loop);
            if (auto choice = portal.show(window, parent))
                return std::move(*choice);
        }
        const char* desktop = std::getenv("XDG_CURRENT_DESKTOP"); // NOLINT(concurrency-mt-unsafe)
        const bool kde = desktop != nullptr && std::string_view(desktop).find("KDE") != std::string_view::npos;
        for (const bool kdialog : { kde, ! kde })
            if (const Owned<char> program(g_find_program_in_path(kdialog ? "kdialog" : "zenity")); program != nullptr)
                return runProgram(commandOf(program.get(), kdialog, window, parent), window.multiple, loop);
        return FileDialogs::Failure {
            "this system has no file window: it needs a desktop portal with a file chooser, zenity or kdialog", true
        };
    }

    void joinFileWindow(std::thread& thread)
    {
        thread.join();
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
