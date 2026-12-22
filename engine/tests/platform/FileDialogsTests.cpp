// systemFileDialogs() on Linux: against a desktop portal of the test's own on
// a private bus, and programs of its own named zenity and kdialog. What the
// desktop's windows look like is checked by hand.

#include <doctest/doctest.h>
// Before X11, whose macros break it.

#include <soundor/platform/ModuleResources.h>
#include <soundor/platform/Platform.h>

#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <gio/gio.h>
#include <sys/stat.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iterator>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <utility>

using namespace soundor;
using namespace std::chrono_literals;
namespace fs = std::filesystem;

namespace
{
    // An environment variable of this process while it lives: no thread of
    // the tests' reads the environment meanwhile but the window's own.
    // NOLINTBEGIN(concurrency-mt-unsafe)
    class Variable
    {
    public:
        Variable(const char* variable, const std::string& value) : name(variable)
        {
            if (const char* now = std::getenv(name))
                before = now;
            setenv(name, value.c_str(), 1);
        }
        ~Variable()
        {
            if (before)
                setenv(name, before->c_str(), 1);
            else
                unsetenv(name);
        }
        Variable(const Variable&) = delete;
        Variable& operator=(const Variable&) = delete;

    private:
        const char* name;
        std::optional<std::string> before;
    };
    // NOLINTEND(concurrency-mt-unsafe)

    struct Folder
    {
        Folder()
        {
            char* made = g_dir_make_tmp("soundor-dialogs-XXXXXX", nullptr);
            REQUIRE(made != nullptr);
            path = made;
            g_free(made);
        }
        ~Folder()
        {
            std::error_code ignored;
            fs::remove_all(path, ignored);
        }
        Folder(const Folder&) = delete;
        Folder& operator=(const Folder&) = delete;

        void program(const std::string& name, const std::string& script) const
        {
            std::ofstream(path / name) << "#!/bin/sh\n" << script << '\n';
            chmod((path / name).c_str(), 0755);
        }
        [[nodiscard]] std::string read(const std::string& name) const
        {
            std::ifstream in(path / name);
            return { std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>() };
        }

        fs::path path;
    };

    // Where a window's choice arrives, from its thread.
    class Answer
    {
    public:
        platform::FileDialogs::Completion completion()
        {
            return [state = state](platform::FileDialogs::Choice choice)
            {
                const std::scoped_lock lock(state->mutex);
                state->choice = std::move(choice);
                ++state->count;
                state->changed.notify_all();
            };
        }
        [[nodiscard]] std::optional<platform::FileDialogs::Choice> wait() const
        {
            std::unique_lock lock(state->mutex);
            state->changed.wait_for(lock, 10s, [this] { return state->choice.has_value(); });
            return state->choice;
        }
        // The files' paths, "cancelled" or the failure's message.
        [[nodiscard]] std::string text() const
        {
            const auto choice = wait();
            if (! choice)
                return "nothing";
            if (const auto* failure = std::get_if<platform::FileDialogs::Failure>(&*choice))
                return (failure->unsupported ? "unsupported: " : "failed: ") + failure->message;
            std::string out;
            for (const auto& file : std::get<platform::FileDialogs::Files>(*choice))
                out += (out.empty() ? "" : "|") + file.string();
            return out.empty() ? "cancelled" : out;
        }
        [[nodiscard]] int count() const
        {
            const std::scoped_lock lock(state->mutex);
            return state->count;
        }

    private:
        struct State
        {
            std::mutex mutex;
            std::condition_variable changed;
            std::optional<platform::FileDialogs::Choice> choice;
            int count = 0;
        };
        std::shared_ptr<State> state = std::make_shared<State>();
    };

    constexpr const char* portalXml = R"(<node>
      <interface name="org.freedesktop.portal.FileChooser">
        <method name="SaveFile">
          <arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="a{sv}" direction="in"/>
          <arg type="o" direction="out"/>
        </method>
        <method name="OpenFile">
          <arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="a{sv}" direction="in"/>
          <arg type="o" direction="out"/>
        </method>
      </interface>
      <interface name="org.freedesktop.portal.Request"><method name="Close"/></interface>
    </node>)";

    // A session bus with a desktop portal, whose answers the test sets.
    class Portal
    {
    public:
        enum class Mode
        {
            Respond, // at once, before the call itself returns
            Wait,    // until closed, or the portal goes
            Old,     // with a request path of its own, as before 0.9
            Refuse,  // the call fails: this desktop's has no file chooser
        };

        Portal()
        {
            const std::string address = "unix:path=" + (folder.path / "bus").string();
            const std::string option = "--address=" + address;
            daemon = g_subprocess_new(G_SUBPROCESS_FLAGS_STDOUT_PIPE, nullptr, "dbus-daemon", "--session", "--nofork",
                                      option.c_str(), "--print-address=1", nullptr);
            REQUIRE(daemon != nullptr);
            auto* input = g_data_input_stream_new(g_subprocess_get_stdout_pipe(daemon));
            char* line = g_data_input_stream_read_line(input, nullptr, nullptr, nullptr);
            REQUIRE(line != nullptr);
            g_free(line);
            g_object_unref(input);
            variable.emplace("DBUS_SESSION_BUS_ADDRESS", address);
            thread = std::thread([this, address] { run(address); });
            while (! ready)
                std::this_thread::sleep_for(1ms);
        }
        ~Portal()
        {
            stop();
            g_subprocess_force_exit(daemon);
            g_subprocess_wait(daemon, nullptr, nullptr);
            g_object_unref(daemon);
        }
        Portal(const Portal&) = delete;
        Portal& operator=(const Portal&) = delete;

        void stop()
        {
            if (! thread.joinable())
                return;
            stopping = true;
            g_main_context_wakeup(context);
            thread.join();
        }

        // Waits until the portal was asked, and returns with what.
        std::string asked()
        {
            for (int i = 0; i < 5000; ++i)
            {
                {
                    const std::scoped_lock lock(mutex);
                    if (! request.empty())
                        return request;
                }
                std::this_thread::sleep_for(1ms);
            }
            return "nothing";
        }

        std::atomic<Mode> mode { Mode::Respond };
        std::atomic<unsigned> response { 0 };
        std::string uri;    // set before asking
        std::string second; // another, if not empty
        std::atomic<int> closed { 0 };

    private:
        void run(const std::string& address)
        {
            context = g_main_context_new();
            g_main_context_push_thread_default(context);
            bus = g_dbus_connection_new_for_address_sync(
                address.c_str(),
                // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange): GIO's flags
                static_cast<GDBusConnectionFlags>(G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT
                                                  | G_DBUS_CONNECTION_FLAGS_MESSAGE_BUS_CONNECTION),
                nullptr, nullptr, nullptr);
            info = g_dbus_node_info_new_for_xml(portalXml, nullptr);
            g_dbus_connection_register_object(bus, "/org/freedesktop/portal/desktop", info->interfaces[0], &chooser,
                                              this, nullptr, nullptr);
            GVariant* owned = g_dbus_connection_call_sync(bus, "org.freedesktop.DBus", "/org/freedesktop/DBus",
                                                          "org.freedesktop.DBus", "RequestName",
                                                          g_variant_new("(su)", "org.freedesktop.portal.Desktop", 4U),
                                                          nullptr, G_DBUS_CALL_FLAGS_NONE, -1, nullptr, nullptr);
            g_variant_unref(owned);
            ready = true;
            while (! stopping)
                g_main_context_iteration(context, TRUE);
            g_dbus_connection_close_sync(bus, nullptr, nullptr);
            while (g_main_context_iteration(context, FALSE) != FALSE)
            {
            }
            g_object_unref(bus);
            g_dbus_node_info_unref(info);
            g_main_context_pop_thread_default(context);
            g_main_context_unref(context);
        }

        void respond(const char* destination, const std::string& path)
        {
            GVariantBuilder results;
            g_variant_builder_init(&results, G_VARIANT_TYPE_VARDICT);
            const char* uris[] = { uri.c_str(), second.empty() ? nullptr : second.c_str(), nullptr };
            g_variant_builder_add(&results, "{sv}", "uris", g_variant_new_strv(uris, -1));
            g_dbus_connection_emit_signal(bus, destination, path.c_str(), "org.freedesktop.portal.Request", "Response",
                                          g_variant_new("(ua{sv})", response.load(), &results), nullptr);
        }

        static void choose(GDBusConnection*, const char* sender, const char*, const char*, const char* method,
                           GVariant* parameters, GDBusMethodInvocation* invocation, gpointer data)
        {
            auto& self = *static_cast<Portal*>(data);
            const Mode mode = self.mode;
            const char* parent = nullptr;
            const char* title = nullptr;
            GVariant* options = nullptr;
            g_variant_get(parameters, "(&s&s@a{sv})", &parent, &title, &options);
            const char* token = "";
            const char* name = "";
            gboolean modal = FALSE;
            g_variant_lookup(options, "handle_token", "&s", &token);
            g_variant_lookup(options, "current_name", "&s", &name);
            g_variant_lookup(options, "modal", "b", &modal);
            {
                const std::scoped_lock lock(self.mutex);
                self.request =
                    std::string(method) + " " + parent + " " + name + (modal != FALSE ? " modal" : " modeless");
                if (GVariant* filters = g_variant_lookup_value(options, "filters", nullptr))
                {
                    gboolean multiple = FALSE;
                    g_variant_lookup(options, "multiple", "b", &multiple);
                    char* text = g_variant_print(filters, FALSE);
                    self.request += std::string(multiple != FALSE ? " several " : " one ") + text;
                    g_free(text);
                    g_variant_unref(filters);
                }
            }
            std::string from = sender + 1;
            for (char& c : from)
                if (c == '.')
                    c = '_';
            const std::string path = mode == Mode::Old
                                         ? "/org/freedesktop/portal/desktop/request/1"
                                         : "/org/freedesktop/portal/desktop/request/" + from + "/" + token;
            g_variant_unref(options);
            if (mode == Mode::Refuse)
            {
                g_dbus_method_invocation_return_dbus_error(invocation, "org.freedesktop.DBus.Error.UnknownMethod",
                                                           "No such interface");
                return;
            }
            const std::string caller = sender;
            if (mode == Mode::Wait)
                g_dbus_connection_register_object(self.bus, path.c_str(), self.info->interfaces[1], &requests, &self,
                                                  nullptr, nullptr);
            if (mode == Mode::Respond)
                self.respond(caller.c_str(), path);
            g_dbus_method_invocation_return_value(invocation, g_variant_new("(o)", path.c_str()));
            if (mode == Mode::Old)
            {
                // Once the caller can have listened there.
                g_dbus_connection_flush_sync(self.bus, nullptr, nullptr);
                std::this_thread::sleep_for(200ms);
                self.respond(caller.c_str(), path);
            }
        }

        static void close(GDBusConnection*, const char*, const char*, const char*, const char*, GVariant*,
                          GDBusMethodInvocation* invocation, gpointer data)
        {
            ++static_cast<Portal*>(data)->closed;
            g_dbus_method_invocation_return_value(invocation, nullptr);
        }

        static constexpr GDBusInterfaceVTable chooser { choose, nullptr, nullptr, {} };
        static constexpr GDBusInterfaceVTable requests { close, nullptr, nullptr, {} };

        Folder folder;
        std::optional<Variable> variable;
        GSubprocess* daemon = nullptr;
        std::thread thread;
        std::atomic<bool> ready { false };
        std::atomic<bool> stopping { false };
        GMainContext* context = nullptr;
        GDBusConnection* bus = nullptr;
        GDBusNodeInfo* info = nullptr;
        std::mutex mutex;
        std::string request;
    };

    std::shared_ptr<platform::FileDialogs> dialogs(void* window = nullptr)
    {
        return platform::systemFileDialogs([window] { return window; });
    }
} // namespace

TEST_SUITE("file windows (portal)")
{
    TEST_CASE("the portal's window gives the file the user chose")
    {
        Portal portal;
        portal.uri = "file:///home/someone/My%20preset%C3%A9.json";
        const auto system = dialogs();
        Answer answer;
        system->save("My preset.json", answer.completion());
        CHECK(answer.text() == "/home/someone/My preset\xc3\xa9.json");
        CHECK(portal.asked() == "SaveFile  My preset.json modal");
        platform::releaseModuleResources();
        CHECK(answer.count() == 1);
    }

    TEST_CASE("the portal's window gives the files the user picked")
    {
        Portal portal;
        portal.uri = "file:///a%20b.wav";
        portal.second = "file:///c.WAV";
        const auto system = dialogs();
        Answer answer;
        system->open({ ".wav", ".p.js" }, true, answer.completion());
        CHECK(answer.text() == "/a b.wav|/c.WAV");
        CHECK(portal.asked()
              == "OpenFile   modal several [('.wav, .p.js', [(0, '*.[wW][aA][vV]'), (0, '*.[pP].[jJ][sS]')])]");
        platform::releaseModuleResources();
    }

    TEST_CASE("a cancelled, failed or remote choice")
    {
        Portal portal;
        portal.uri = "file:///x";
        const auto system = dialogs();
        portal.response = 1;
        Answer cancelled;
        system->save("x", cancelled.completion());
        CHECK(cancelled.text() == "cancelled");
        portal.response = 2;
        Answer failed;
        system->save("x", failed.completion());
        CHECK(failed.text() == "failed: the desktop portal's file window failed");
        portal.response = 0;
        portal.uri = "sftp://server/x";
        Answer remote;
        system->save("x", remote.completion());
        CHECK(remote.text() == "failed: what was chosen is not a file on this computer");
        platform::releaseModuleResources();
    }

    TEST_CASE("a portal that names its requests itself")
    {
        Portal portal;
        portal.mode = Portal::Mode::Old;
        portal.uri = "file:///old";
        const auto system = dialogs();
        Answer answer;
        system->save("x", answer.completion());
        CHECK(answer.text() == "/old");
        platform::releaseModuleResources();
    }

    TEST_CASE("an editor that goes closes the window without waiting for it")
    {
        Portal portal;
        portal.mode = Portal::Mode::Wait;
        auto system = dialogs();
        Answer answer;
        system->save("x", answer.completion());
        portal.asked();
        system.reset();
        CHECK(answer.text() == "cancelled");
        platform::releaseModuleResources();
        for (int i = 0; i < 1000 && portal.closed == 0; ++i)
            std::this_thread::sleep_for(1ms);
        CHECK(portal.closed == 1);
        CHECK(answer.count() == 1);
    }

    TEST_CASE("a module that goes ends the window and its thread")
    {
        Portal portal;
        portal.mode = Portal::Mode::Wait;
        const auto system = dialogs();
        Answer answer;
        system->save("x", answer.completion());
        portal.asked();
        platform::releaseModuleResources();
        CHECK(answer.count() == 1);
        CHECK(answer.text() == "cancelled");
    }

    TEST_CASE("a portal that stops fails the call")
    {
        Portal portal;
        portal.mode = Portal::Mode::Wait;
        const auto system = dialogs();
        Answer answer;
        system->save("x", answer.completion());
        portal.asked();
        std::this_thread::sleep_for(100ms);
        portal.stop();
        CHECK(answer.text() == "failed: the desktop portal stopped");
        platform::releaseModuleResources();
    }

    TEST_CASE("the window belongs to the host's, not to the editor's inside it")
    {
        const std::unique_ptr<Display, decltype(&XCloseDisplay)> display(XOpenDisplay(nullptr), &XCloseDisplay);
        if (display == nullptr)
        {
            MESSAGE("no X server: skipped");
            return;
        }
        Display* x = display.get();
        const Window host = XCreateSimpleWindow(x, DefaultRootWindow(x), 0, 0, 10, 10, 0, 0, 0);
        const Window frame = XCreateSimpleWindow(x, host, 0, 0, 10, 10, 0, 0, 0);
        const Window editor = XCreateSimpleWindow(x, frame, 0, 0, 10, 10, 0, 0, 0);
        const Atom state = XInternAtom(x, "WM_STATE", False);
        XSync(x, False);
        const auto parentAsked = [&]
        {
            Portal portal;
            portal.response = 1;
            // NOLINTNEXTLINE(performance-no-int-to-ptr): an X window id, as backends give it
            const auto system = dialogs(reinterpret_cast<void*>(static_cast<std::uintptr_t>(editor)));
            Answer answer;
            system->save("x", answer.completion());
            CHECK(answer.text() == "cancelled");
            platform::releaseModuleResources();
            return portal.asked();
        };
        const auto expected = [](Window window)
        {
            char* text = g_strdup_printf("SaveFile x11:%lx x modal", window);
            std::string out = text;
            g_free(text);
            return out;
        };
        CHECK(parentAsked() == expected(host));
        // Reparented by a window manager: the one it marked.
        const long normal[] = { 1, 0 };
        XChangeProperty(x, frame, state, state, 32, PropModeReplace, reinterpret_cast<const unsigned char*>(normal), 2);
        XSync(x, False);
        CHECK(parentAsked() == expected(frame));
    }
}

TEST_SUITE("file windows (zenity, kdialog)")
{
    // No session bus, and only the test's programs.
    struct NoPortal
    {
        Folder folder;
        Variable bus { "DBUS_SESSION_BUS_ADDRESS", "unix:path=/nonexistent/bus" };
        Variable path { "PATH", folder.path.string() + ":/usr/bin:/bin" };
        Variable out { "OUT", folder.path.string() };
        Variable desktop { "XDG_CURRENT_DESKTOP", "GNOME" };

        // Every argument on its line, then the answer.
        void program(const std::string& name, const std::string& answer) const
        {
            folder.program(name, R"(for a; do echo "$a"; done > "$OUT/)" + name
                                     + R"(.arguments")"
                                       "\n"
                                     + answer);
        }
    };

    std::string save(const std::string& name)
    {
        const auto system = dialogs();
        Answer answer;
        system->save(name, answer.completion());
        std::string text = answer.text();
        platform::releaseModuleResources();
        return text;
    }

    TEST_CASE("zenity, where there is no portal")
    {
        const NoPortal none;
        none.program("zenity", "echo '/tmp/a b.json'");
        CHECK(save("$(x) 'y'.json") == "/tmp/a b.json");
        const std::string arguments = none.folder.read("zenity.arguments");
        CHECK(arguments.find("--file-selection\n--save\n--confirm-overwrite\n--filename=/") == 0);
        CHECK(arguments.find("/$(x) 'y'.json\n") != std::string::npos);
        none.program("zenity", "exit 1");
        CHECK(save("x") == "cancelled");
        none.program("zenity", "exit 5");
        CHECK(save("x").find("failed: ") == 0);
    }

    TEST_CASE("kdialog first on KDE, and wherever it is the only one")
    {
        const NoPortal none;
        none.program("kdialog", "echo /tmp/k");
        CHECK(save("x") == "/tmp/k");
        CHECK(none.folder.read("kdialog.arguments").find("--getsavefilename\n/") == 0);
        none.program("zenity", "echo /tmp/z");
        CHECK(save("x") == "/tmp/z");
        const Variable desktop("XDG_CURRENT_DESKTOP", "KDE");
        CHECK(save("x") == "/tmp/k");
    }

    TEST_CASE("zenity and kdialog open files")
    {
        const NoPortal none;
        const auto open = [](bool multiple)
        {
            const auto system = dialogs();
            Answer answer;
            system->open({ ".wav", ".x1" }, multiple, answer.completion());
            std::string text = answer.text();
            platform::releaseModuleResources();
            return text;
        };
        none.program("zenity", "printf '/a b.wav\\n/c.wav\\n'");
        CHECK(open(true) == "/a b.wav|/c.wav");
        std::string arguments = none.folder.read("zenity.arguments");
        CHECK(arguments.find("--file-selection\n--filename=/") == 0);
        CHECK(arguments.find("/\n--file-filter=.wav, .x1 | *.[wW][aA][vV] *.[xX]1\n--multiple\n--separator=\n")
              != std::string::npos);
        none.program("zenity", "echo /a.wav");
        CHECK(open(false) == "/a.wav");
        CHECK(none.folder.read("zenity.arguments").find("--multiple") == std::string::npos);
        const Variable desktop("XDG_CURRENT_DESKTOP", "KDE");
        none.program("kdialog", "printf '/k.wav\\n/l.wav\\n'");
        CHECK(open(true) == "/k.wav|/l.wav");
        arguments = none.folder.read("kdialog.arguments");
        CHECK(arguments.find("--multiple\n--separate-output\n--getopenfilename\n/") == 0);
        CHECK(arguments.find("/\n*.[wW][aA][vV] *.[xX]1\n") != std::string::npos);
    }

    TEST_CASE("a portal without a file chooser is as none")
    {
        const NoPortal none;
        none.program("zenity", "echo /tmp/z");
        Portal portal;
        portal.mode = Portal::Mode::Refuse;
        CHECK(save("x") == "/tmp/z");
    }

    TEST_CASE("a dismissed program is ended")
    {
        const NoPortal none;
        none.program("zenity", "exec sleep 60");
        auto system = dialogs();
        Answer answer;
        system->save("x", answer.completion());
        for (int i = 0; i < 5000 && ! fs::exists(none.folder.path / "zenity.arguments"); ++i)
            std::this_thread::sleep_for(1ms);
        std::this_thread::sleep_for(100ms);
        const auto before = std::chrono::steady_clock::now();
        system->dismiss();
        platform::releaseModuleResources();
        CHECK(std::chrono::steady_clock::now() - before < 5s);
        CHECK(answer.text() == "cancelled");
    }

    TEST_CASE("neither: unsupported")
    {
        const Folder empty;
        const Variable bus("DBUS_SESSION_BUS_ADDRESS", "unix:path=/nonexistent/bus");
        const Variable path("PATH", empty.path.string());
        CHECK(save("x").find("unsupported: ") == 0);
    }
}
