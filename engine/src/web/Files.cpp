// soundor:fs and soundor:storage: asynchronous file work on the worker thread,
// confined to the plugin's private data directory.
//
// <data>/files/        the root of soundor:fs (relative paths only)
// <data>/storage.json  soundor:storage, a JSON object of key → JSON text
//
// And saveFile() and openFiles(), which write and read the files the user
// chooses, anywhere, in the system's window (platform::FileDialogs).

#include "platform/FileDialogs.h"
#include "web/Functions.h"

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <span>
#include <sstream>
#include <string>
#include <system_error>
#include <utility>
#include <variant>
#include <vector>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::web
{
    namespace
    {
        namespace fs = std::filesystem;

        // UTF-8 text as a path (fs::u8path is deprecated in C++20).
        fs::path utf8Path(const std::string& text)
        {
            return { std::u8string(text.begin(), text.end()) };
        }

        std::string utf8Name(const fs::path& path)
        {
            const auto name = path.filename().u8string();
            return { name.begin(), name.end() };
        }

        struct Failure
        {
            std::string kind; // "DOMException:<name>" or "TypeError"
            std::string message;
        };

        Failure failure(const std::error_code& error, const std::string& what)
        {
            const auto condition = error.default_error_condition();
            std::string name = "OperationError";
            if (condition == std::errc::no_such_file_or_directory)
                name = "NotFoundError";
            else if (condition == std::errc::permission_denied || condition == std::errc::operation_not_permitted
                     || condition == std::errc::read_only_file_system)
                name = "NotAllowedError";
            else if (condition == std::errc::file_exists || condition == std::errc::directory_not_empty)
                name = "InvalidModificationError";
            else if (condition == std::errc::is_a_directory || condition == std::errc::not_a_directory)
                name = "TypeMismatchError";
            else if (condition == std::errc::no_space_on_device)
                name = "QuotaExceededError";
            return { "DOMException:" + name, what + ": " + error.message() };
        }

        // ── Paths ────────────────────────────────────────────────────────────

        // Validates a soundor:fs path: relative, '/'-separated, staying inside
        // the root. Returns the normalized relative path ("" for the root).
        std::optional<std::string> normalizeRelative(const std::string& path, std::string& problem)
        {
            if (path.find('\0') != std::string::npos || path.find('\\') != std::string::npos)
            {
                problem = "paths use '/' and cannot contain backslashes or NUL";
                return std::nullopt;
            }
            if (path.starts_with('/') || (path.size() >= 2 && path[1] == ':'))
            {
                problem = "paths are relative to the plugin's data directory";
                return std::nullopt;
            }
            std::vector<std::string> parts;
            std::size_t start = 0;
            while (start <= path.size())
            {
                const std::size_t end = std::min(path.find('/', start), path.size());
                const std::string segment = path.substr(start, end - start);
                if (segment == "..")
                {
                    problem = "paths cannot leave the plugin's data directory";
                    return std::nullopt;
                }
                if (! segment.empty() && segment != ".")
                    parts.push_back(segment);
                start = end + 1;
            }
            std::string normalized;
            for (const auto& part : parts)
                normalized += (normalized.empty() ? "" : "/") + part;
            return normalized;
        }

        // The absolute path for `relative`, or nullopt if symlinks would lead
        // it out of the root. Runs on the worker (touches the disk).
        std::optional<fs::path> resolveInside(const fs::path& root, const std::string& relative)
        {
            std::error_code error;
            fs::create_directories(root, error);
            const fs::path canonicalRoot = fs::weakly_canonical(root, error);
            if (error)
                return std::nullopt;
            fs::path target = fs::weakly_canonical(root / utf8Path(relative), error);
            if (error)
                return std::nullopt;
            const auto [rootEnd, unused] =
                std::mismatch(canonicalRoot.begin(), canonicalRoot.end(), target.begin(), target.end());
            (void)unused;
            if (rootEnd != canonicalRoot.end())
                return std::nullopt;
            return target;
        }

        // Writes via a temporary sibling and a rename, so a crash never leaves
        // a half-written file.
        std::error_code writeAtomically(const fs::path& target, const std::vector<std::uint8_t>& bytes)
        {
            std::error_code error;
            fs::create_directories(target.parent_path(), error);
            if (error)
                return error;
            fs::path temporary = target;
            temporary += ".soundor-tmp";
            {
                std::ofstream out(temporary, std::ios::binary | std::ios::trunc);
                if (! out)
                    return std::make_error_code(std::errc::permission_denied);
                out.write(reinterpret_cast<const char*>(bytes.data()), std::streamsize(bytes.size()));
                if (! out.flush())
                    return std::make_error_code(std::errc::io_error);
            }
            fs::rename(temporary, target, error);
            if (error)
                fs::remove(temporary);
            return error;
        }

        std::variant<std::vector<std::uint8_t>, std::error_code> readAll(const fs::path& path)
        {
            std::error_code error;
            if (fs::is_directory(path, error))
                return std::make_error_code(std::errc::is_a_directory);
            std::ifstream in(path, std::ios::binary);
            if (! in)
                return fs::exists(path, error) ? std::make_error_code(std::errc::permission_denied)
                                               : std::make_error_code(std::errc::no_such_file_or_directory);
            return std::vector<std::uint8_t>(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
        }

        // ── Results ──────────────────────────────────────────────────────────

        struct Entry
        {
            std::string name;
            bool directory = false;
        };

        struct Stat
        {
            bool directory = false;
            std::uintmax_t size = 0;
            double modified = 0; // ms since the Unix epoch
        };

        using FsResult =
            std::variant<std::monostate, std::vector<std::uint8_t>, std::vector<Entry>, std::optional<Stat>, Failure>;

        jsi::Value toJs(js::bind::ContextState& context, FsResult&& result)
        {
            if (auto* bytes = std::get_if<std::vector<std::uint8_t>>(&result))
                return js::bind::write(context, std::move(*bytes));
            if (auto* entries = std::get_if<std::vector<Entry>>(&result))
                return js::bind::writeArray(context, std::move(*entries),
                                            [](js::bind::ContextState& c, Entry&& entry)
                                            {
                                                js::bind::ObjectBuilder object(c);
                                                object.set("name", js::bind::write(c, entry.name));
                                                object.set("kind",
                                                           js::bind::write(c, entry.directory ? "directory" : "file"));
                                                return object.release();
                                            });
            if (auto* stat = std::get_if<std::optional<Stat>>(&result))
            {
                if (! stat->has_value())
                    return jsi::Value::null();
                js::bind::ObjectBuilder object(context);
                object.set("kind", js::bind::write(context, (*stat)->directory ? "directory" : "file"));
                object.set("size", jsi::Value(double((*stat)->size)));
                object.set("modified", jsi::Value((*stat)->modified));
                return object.release();
            }
            return jsi::Value::undefined();
        }

        double modifiedMs(const fs::path& path)
        {
            std::error_code error;
            const auto time = fs::last_write_time(path, error);
            if (error)
                return 0;
            // file_clock → system_clock without clock_cast (not portable yet).
            const auto system = std::chrono::system_clock::now()
                                + std::chrono::duration_cast<std::chrono::system_clock::duration>(
                                    time - fs::file_time_type::clock::now());
            return double(std::chrono::duration_cast<std::chrono::milliseconds>(system.time_since_epoch()).count());
        }

        FsResult runFsOperation(const std::string& kind, const fs::path& root, const std::string& relative,
                                const std::vector<std::uint8_t>& data, bool recursive)
        {
            const auto target = resolveInside(root, relative);
            if (! target)
                return Failure { "DOMException:NotAllowedError",
                                 "'" + relative + "' leads outside the data directory" };
            std::error_code error;
            if (kind == "readBytes")
            {
                auto read = readAll(*target);
                if (auto* code = std::get_if<std::error_code>(&read))
                    return failure(*code, "cannot read '" + relative + "'");
                return std::get<std::vector<std::uint8_t>>(std::move(read));
            }
            if (kind == "writeBytes")
            {
                if (relative.empty())
                    return Failure { "DOMException:TypeMismatchError", "cannot write to the root directory" };
                if (const auto code = writeAtomically(*target, data))
                    return failure(code, "cannot write '" + relative + "'");
                return std::monostate {};
            }
            if (kind == "readDir")
            {
                std::vector<Entry> entries;
                for (fs::directory_iterator it(*target, error), end; ! error && it != end; it.increment(error))
                {
                    const std::string name = utf8Name(it->path());
                    if (name.ends_with(".soundor-tmp"))
                        continue;
                    entries.push_back({ name, it->is_directory(error) });
                }
                if (error)
                    return failure(error, "cannot list '" + relative + "'");
                std::sort(entries.begin(), entries.end(),
                          [](const Entry& a, const Entry& b) { return a.name < b.name; });
                return entries;
            }
            if (kind == "mkdir")
            {
                if (recursive)
                    fs::create_directories(*target, error);
                else if (! fs::create_directory(*target, error) && ! error)
                    error = std::make_error_code(std::errc::file_exists);
                if (error)
                    return failure(error, "cannot create '" + relative + "'");
                return std::monostate {};
            }
            if (kind == "remove")
            {
                if (relative.empty())
                    return Failure { "DOMException:NotAllowedError", "cannot remove the root directory" };
                if (! fs::exists(*target, error))
                    return failure(std::make_error_code(std::errc::no_such_file_or_directory),
                                   "cannot remove '" + relative + "'");
                if (recursive)
                    fs::remove_all(*target, error);
                else
                    fs::remove(*target, error);
                if (error)
                    return failure(error, "cannot remove '" + relative + "'");
                return std::monostate {};
            }
            if (kind == "stat")
            {
                const auto status = fs::status(*target, error);
                if (error || ! fs::exists(status))
                    return std::optional<Stat> {};
                Stat stat;
                stat.directory = fs::is_directory(status);
                stat.size = stat.directory ? 0 : fs::file_size(*target, error);
                stat.modified = modifiedMs(*target);
                return std::optional<Stat> { stat };
            }
            return Failure { "TypeError", "unknown file operation '" + kind + "'" };
        }

        // ── Storage file ─────────────────────────────────────────────────────

        // Every runtime in the process using one storage file shares one lock
        // (two instances of the same plugin in one host).
        std::mutex& lockFor(const fs::path& file)
        {
            static std::mutex registryLock;
            static std::map<fs::path, std::mutex> locks;
            const std::lock_guard guard(registryLock);
            return locks[file];
        }

        void appendJsonString(std::string& out, const std::string& text)
        {
            out += '"';
            for (const char c : text)
            {
                switch (c)
                {
                    case '"':
                        out += "\\\"";
                        break;
                    case '\\':
                        out += "\\\\";
                        break;
                    case '\n':
                        out += "\\n";
                        break;
                    case '\r':
                        out += "\\r";
                        break;
                    case '\t':
                        out += "\\t";
                        break;
                    default:
                        if (static_cast<unsigned char>(c) < 0x20)
                        {
                            char escaped[8];
                            std::snprintf(escaped, sizeof escaped, "\\u%04x", unsigned(c));
                            out += escaped;
                        }
                        else
                        {
                            out += c;
                        }
                }
            }
            out += '"';
        }

        // Parses the storage file: a JSON object whose values are strings.
        // Anything else (a corrupt or foreign file) yields nullopt.
        class StorageParser
        {
        public:
            explicit StorageParser(const std::string& input) : text(input) {}

            std::optional<std::map<std::string, std::string>> parse()
            {
                std::map<std::string, std::string> entries;
                skipSpace();
                if (! consume('{'))
                    return std::nullopt;
                skipSpace();
                if (consume('}'))
                    return entries;
                for (;;)
                {
                    skipSpace();
                    auto key = string();
                    skipSpace();
                    if (! key || ! consume(':'))
                        return std::nullopt;
                    skipSpace();
                    auto value = string();
                    if (! value)
                        return std::nullopt;
                    entries[*key] = *value;
                    skipSpace();
                    if (consume('}'))
                        break;
                    if (! consume(','))
                        return std::nullopt;
                }
                skipSpace();
                return at == text.size() ? std::optional(entries) : std::nullopt;
            }

        private:
            void skipSpace()
            {
                while (at < text.size()
                       && (text[at] == ' ' || text[at] == '\n' || text[at] == '\r' || text[at] == '\t'))
                    ++at;
            }

            bool consume(char c)
            {
                if (at < text.size() && text[at] == c)
                {
                    ++at;
                    return true;
                }
                return false;
            }

            std::optional<unsigned> hex4()
            {
                if (at + 4 > text.size())
                    return std::nullopt;
                unsigned value = 0;
                for (int i = 0; i < 4; ++i)
                {
                    const char c = text[at++];
                    value <<= 4;
                    if (c >= '0' && c <= '9')
                        value |= unsigned(c - '0');
                    else if (c >= 'a' && c <= 'f')
                        value |= unsigned(c - 'a' + 10);
                    else if (c >= 'A' && c <= 'F')
                        value |= unsigned(c - 'A' + 10);
                    else
                        return std::nullopt;
                }
                return value;
            }

            void appendUtf8(std::string& out, char32_t cp)
            {
                if (cp < 0x80)
                    out += char(cp);
                else if (cp < 0x800)
                {
                    out += char(0xC0 | (cp >> 6));
                    out += char(0x80 | (cp & 0x3F));
                }
                else if (cp < 0x10000)
                {
                    out += char(0xE0 | (cp >> 12));
                    out += char(0x80 | ((cp >> 6) & 0x3F));
                    out += char(0x80 | (cp & 0x3F));
                }
                else
                {
                    out += char(0xF0 | (cp >> 18));
                    out += char(0x80 | ((cp >> 12) & 0x3F));
                    out += char(0x80 | ((cp >> 6) & 0x3F));
                    out += char(0x80 | (cp & 0x3F));
                }
            }

            std::optional<std::string> string()
            {
                if (! consume('"'))
                    return std::nullopt;
                std::string out;
                while (at < text.size())
                {
                    const char c = text[at++];
                    if (c == '"')
                        return out;
                    if (c != '\\')
                    {
                        out += c;
                        continue;
                    }
                    if (at >= text.size())
                        return std::nullopt;
                    switch (text[at++])
                    {
                        case '"':
                            out += '"';
                            break;
                        case '\\':
                            out += '\\';
                            break;
                        case '/':
                            out += '/';
                            break;
                        case 'b':
                            out += '\b';
                            break;
                        case 'f':
                            out += '\f';
                            break;
                        case 'n':
                            out += '\n';
                            break;
                        case 'r':
                            out += '\r';
                            break;
                        case 't':
                            out += '\t';
                            break;
                        case 'u':
                        {
                            auto unit = hex4();
                            if (! unit)
                                return std::nullopt;
                            char32_t cp = *unit;
                            if (cp >= 0xD800 && cp <= 0xDBFF && at + 6 <= text.size() && text[at] == '\\'
                                && text[at + 1] == 'u')
                            {
                                at += 2;
                                auto low = hex4();
                                if (! low)
                                    return std::nullopt;
                                cp = 0x10000 + ((cp - 0xD800) << 10) + (*low - 0xDC00);
                            }
                            appendUtf8(out, cp);
                            break;
                        }
                        default:
                            return std::nullopt;
                    }
                }
                return std::nullopt;
            }

            const std::string& text;
            std::size_t at = 0;
        };

        std::variant<std::map<std::string, std::string>, Failure> loadStorage(const fs::path& file)
        {
            std::error_code error;
            if (! fs::exists(file, error))
                return std::map<std::string, std::string> {};
            auto read = readAll(file);
            if (auto* code = std::get_if<std::error_code>(&read))
                return failure(*code, "cannot read plugin storage");
            const auto& bytes = std::get<std::vector<std::uint8_t>>(read);
            auto parsed = StorageParser(std::string(bytes.begin(), bytes.end())).parse();
            if (! parsed)
                return Failure { "DOMException:DataError", "the plugin's storage file is corrupt" };
            return *parsed;
        }

        std::error_code saveStorage(const fs::path& file, const std::map<std::string, std::string>& entries)
        {
            std::string out = "{";
            bool first = true;
            for (const auto& [key, value] : entries)
            {
                out += first ? "\n  " : ",\n  ";
                first = false;
                appendJsonString(out, key);
                out += ": ";
                appendJsonString(out, value);
            }
            out += first ? "}\n" : "\n}\n";
            return writeAtomically(file, std::vector<std::uint8_t>(out.begin(), out.end()));
        }

        using StorageResult =
            std::variant<std::monostate, std::optional<std::string>, std::vector<std::string>, Failure>;

        StorageResult runStorageOperation(const std::string& kind, const fs::path& file, const std::string& key,
                                          const std::string& value)
        {
            const std::lock_guard lock(lockFor(file));
            auto loaded = loadStorage(file);
            if (auto* problem = std::get_if<Failure>(&loaded))
                return *problem;
            auto& entries = std::get<std::map<std::string, std::string>>(loaded);
            if (kind == "get")
            {
                const auto it = entries.find(key);
                return it == entries.end() ? std::optional<std::string> {} : std::optional(it->second);
            }
            if (kind == "keys")
            {
                std::vector<std::string> keys;
                keys.reserve(entries.size());
                for (const auto& [name, unused] : entries)
                    keys.push_back(name);
                return keys;
            }
            if (kind == "set")
                entries[key] = value;
            else if (kind == "delete")
                entries.erase(key);
            else if (kind == "clear")
                entries.clear();
            else
                return Failure { "TypeError", "unknown storage operation '" + kind + "'" };
            if (const auto error = saveStorage(file, entries))
                return failure(error, "cannot write plugin storage");
            return std::monostate {};
        }

        jsi::Value toJs(js::bind::ContextState& context, StorageResult&& result)
        {
            if (auto* value = std::get_if<std::optional<std::string>>(&result))
                return value->has_value() ? js::bind::write(context, **value) : jsi::Value::undefined();
            if (auto* keys = std::get_if<std::vector<std::string>>(&result))
                return js::bind::writeArray(context, std::move(*keys), [](js::bind::ContextState& c, std::string&& key)
                                            { return js::bind::write(c, key); });
            return jsi::Value::undefined();
        }

        // ── JavaScript entry points ──────────────────────────────────────────

        namespace bind = js::bind;
        using bind::ContextState;

        template <typename Result, typename Work>
        jsi::Value startFileOperation(ContextState& context, const char* name, Work&& work)
        {
            State& state = requireState(context);
            std::uint64_t id = 0;
            jsi::Value promise = state.beginOperation(context, name, id);
            if (state.services.dataDirectory.empty())
            {
                state.reject(id, "DOMException:NotAllowedError", "this plugin has no data directory");
                return promise;
            }
            state.worker().post(
                [completions = state.completions, id, work = std::forward<Work>(work)]() mutable
                {
                    Result result = work();
                    completions->post(
                        [id, result = std::move(result)](State& ui, ContextState&) mutable
                        {
                            if (auto* problem = std::get_if<Failure>(&result))
                                ui.reject(id, problem->kind, problem->message);
                            else
                                ui.resolve(id, [&](ContextState& c) { return toJs(c, std::move(result)); });
                        });
                });
            return promise;
        }

        // fsOperation(kind, path, data: Uint8Array | null, recursive: boolean)
        jsi::Value fsOperation(ContextState& context, const jsi::Value&, const jsi::Value* args, std::size_t count)
        {
            if (count < 4)
                bind::throwInternalError(context, "fsOperation() misused");
            const std::string kind = bind::toString(context, args[0]);
            const std::string path = bind::toString(context, args[1]);
            std::vector<std::uint8_t> data;
            if (! args[2].isNull())
            {
                std::span<const std::uint8_t> bytes;
                bind::read(context, args[2], bind::Path { "soundor:fs" }, bytes);
                data.assign(bytes.begin(), bytes.end());
            }
            const bool recursive = bind::toBoolean(context, args[3]);
            std::string problem;
            const auto relative = normalizeRelative(path, problem);
            if (! relative)
                bind::throwTypeError(context, "Invalid path '" + path + "': " + problem);

            auto* state = stateOf(context);
            const fs::path root = state != nullptr && ! state->services.dataDirectory.empty()
                                      ? state->services.dataDirectory / "files"
                                      : fs::path();
            return startFileOperation<FsResult>(context, "soundor:fs",
                                                [kind, root, relative = *relative, data = std::move(data), recursive]
                                                { return runFsOperation(kind, root, relative, data, recursive); });
        }

        // storageOperation(kind, key, value)
        jsi::Value storageOperation(ContextState& context, const jsi::Value&, const jsi::Value* args, std::size_t count)
        {
            if (count < 3)
                bind::throwInternalError(context, "storageOperation() misused");
            auto* state = stateOf(context);
            const fs::path file = state != nullptr && ! state->services.dataDirectory.empty()
                                      ? state->services.dataDirectory / "storage.json"
                                      : fs::path();
            return startFileOperation<StorageResult>(
                context, "soundor:storage",
                [kind = bind::toString(context, args[0]), file, key = bind::toString(context, args[1]),
                 value = bind::toString(context, args[2])] { return runStorageOperation(kind, file, key, value); });
        }

        // ── The user's files ─────────────────────────────────────────────────

        using platform::FileDialogs;

        // Shows a file window with `show(dialogs, completion)`, if input the
        // user just gave activated the view: null when the user cancels, else
        // `chosen(state, id, files)`, on the UI thread, settles the promise.
        template <typename Show, typename Chosen>
        jsi::Value openFileWindow(ContextState& context, const char* name, Show&& show, Chosen&& chosen)
        {
            State& state = requireState(context);
            std::uint64_t id = 0;
            jsi::Value promise = state.beginOperation(context, name, id);
            const std::string call = std::string(name) + "(): ";
            if (state.services.fileDialogs == nullptr && state.fileWindowAnswers.empty())
            {
                state.reject(id, "DOMException:NotSupportedError", call + "this runtime has no file windows");
                return promise;
            }
            if (state.fileWindowOpen)
            {
                state.reject(id, "DOMException:InvalidStateError", call + "a file window is already open");
                return promise;
            }
            if (! state.services.consumeUserActivation || ! state.services.consumeUserActivation())
            {
                state.reject(id, "DOMException:NotAllowedError",
                             call + "only in response to user input (a press, a key or an accessibility action)");
                return promise;
            }
            state.fileWindowOpen = true;
            // It may run on any thread: it only hands the choice to the UI
            // thread.
            auto complete = [completions = state.completions, id, call,
                             chosen = std::forward<Chosen>(chosen)](FileDialogs::Choice choice)
            {
                completions->post(
                    [id, call, chosen, choice = std::move(choice)](State& ui, ContextState&) mutable
                    {
                        ui.fileWindowOpen = false;
                        if (const auto* problem = std::get_if<FileDialogs::Failure>(&choice))
                            ui.reject(id,
                                      problem->unsupported ? "DOMException:NotSupportedError"
                                                           : "DOMException:OperationError",
                                      call + problem->message);
                        else if (auto& files = std::get<FileDialogs::Files>(choice); files.empty())
                            ui.resolve(id, [](ContextState&) { return jsi::Value::null(); });
                        else
                            chosen(ui, id, std::move(files));
                    });
            };
            if (state.fileWindowAnswers.empty())
            {
                show(*state.services.fileDialogs, std::move(complete));
                return promise;
            }
            auto answer = std::move(state.fileWindowAnswers.front());
            state.fileWindowAnswers.pop_front();
            complete(std::move(answer));
            return promise;
        }

        std::error_code lastError()
        {
            return { errno != 0 ? errno : EIO, std::generic_category() };
        }

        // Writes the file itself, unlike writeAtomically(): the user chose
        // it, so a link stays one and its permissions stay, and a sandboxed
        // host may write there and nowhere beside it. A file that was not
        // there is not left half-written.
        std::error_code writeInPlace(const fs::path& target, const std::vector<std::uint8_t>& bytes)
        {
            std::error_code ignored;
            const bool existed = fs::exists(target, ignored);
            errno = 0;
            std::FILE* opened = nullptr;
#if defined(_WIN32)
            if (const errno_t code = _wfopen_s(&opened, target.c_str(), L"wb"); code != 0)
                return { code, std::generic_category() };
#else
            opened = std::fopen(target.c_str(), "wbe");
#endif
            std::unique_ptr<std::FILE, int (*)(std::FILE*)> file(opened, &std::fclose);
            if (file == nullptr)
                return lastError();
            std::error_code error;
            if (std::fwrite(bytes.data(), 1, bytes.size(), file.get()) != bytes.size())
                error = lastError();
            if (std::fclose(file.release()) != 0 && ! error)
                error = lastError();
            if (error && ! existed)
                fs::remove(target, ignored);
            return error;
        }

        // saveFile(name, data: Uint8Array) → { name } of the file the user
        // chose, once `data` is written there; null when they cancelled.
        jsi::Value saveFile(ContextState& context, const jsi::Value&, const jsi::Value* args, std::size_t count)
        {
            if (count < 2)
                bind::throwInternalError(context, "saveFile() misused");
            std::string name = bind::toString(context, args[0]);
            std::span<const std::uint8_t> bytes;
            bind::read(context, args[1], bind::Path { "saveFile" }, bytes);
            // Kept until the user chose: the caller's may change meanwhile.
            auto data = std::make_shared<const std::vector<std::uint8_t>>(bytes.begin(), bytes.end());
            return openFileWindow(
                context, "saveFile", [&](FileDialogs& dialogs, FileDialogs::Completion complete)
                { dialogs.save(std::move(name), std::move(complete)); },
                [data](State& state, std::uint64_t id, FileDialogs::Files files)
                {
                    state.worker().post(
                        [completions = state.completions, id, data, file = std::move(files.front())]
                        {
                            const auto error = writeInPlace(file, *data);
                            completions->post(
                                [id, error, name = utf8Name(file)](State& ui, ContextState&)
                                {
                                    if (error)
                                    {
                                        const auto problem = failure(error, "saveFile(): cannot write '" + name + "'");
                                        ui.reject(id, problem.kind, problem.message);
                                        return;
                                    }
                                    ui.resolve(id,
                                               [&](ContextState& c)
                                               {
                                                   bind::ObjectBuilder object(c);
                                                   object.set("name", bind::write(c, name));
                                                   return object.release();
                                               });
                                });
                        });
                });
        }

        // The most openFiles()'s files are read into memory: 1 GiB.
        constexpr std::uintmax_t largestRead = std::uintmax_t { 1 } << 30;

        // Whether `name` ends with one of `types` (ASCII), ignoring case.
        bool ofTypes(const std::string& name, const std::vector<std::string>& types)
        {
            const auto lower = [](char c) { return c >= 'A' && c <= 'Z' ? static_cast<char>(c - 'A' + 'a') : c; };
            return std::any_of(types.begin(), types.end(),
                               [&](const std::string& type)
                               {
                                   return name.size() >= type.size()
                                          && std::equal(type.rbegin(), type.rend(), name.rbegin(),
                                                        [&](char a, char b) { return lower(a) == lower(b); });
                               });
        }

        Failure unreadable(const std::string& name, const std::string& why)
        {
            return { "DOMException:NotReadableError", "cannot read '" + name + "': " + why };
        }

        // What a file is now, if it is one. On the worker.
        std::variant<State::OpenedFile, Failure> inspect(const fs::path& path)
        {
            const std::string name = utf8Name(path);
            std::error_code error;
            const auto status = fs::status(path, error);
            if (error)
                return unreadable(name, error.message());
            if (! fs::is_regular_file(status))
                return unreadable(name, "it is not a file");
            State::OpenedFile file { .path = path };
            file.size = fs::file_size(path, error);
            if (! error)
                file.modified = fs::last_write_time(path, error);
            if (error)
                return unreadable(name, error.message());
            return file;
        }

        // The bytes of a file as it was when the user picked it. On the worker.
        std::variant<std::vector<std::uint8_t>, Failure> readOpened(const State::OpenedFile& file)
        {
            const std::string name = utf8Name(file.path);
            const auto unchanged = [&]
            {
                const auto now = inspect(file.path);
                const auto* found = std::get_if<State::OpenedFile>(&now);
                return found != nullptr && found->size == file.size && found->modified == file.modified;
            };
            const std::string changed = "it changed or went since it was picked";
            if (file.size > largestRead)
                return unreadable(name, "it is larger than 1 GiB");
            if (! unchanged())
                return unreadable(name, changed);
            std::ifstream in(file.path, std::ios::binary);
            if (! in)
                return unreadable(name, "the system does not let it be opened");
            std::vector<std::uint8_t> bytes(static_cast<std::size_t>(file.size));
            in.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
            if (static_cast<std::size_t>(in.gcount()) != bytes.size() || ! unchanged())
                return unreadable(name, changed);
            return bytes;
        }

        // openFiles(types: string[], multiple) → [{ id, name, size }] of the
        // files the user picked, for readOpenedFile(); null when they
        // cancelled. fs.js checked the types: extensions, in ASCII.
        jsi::Value openFiles(ContextState& context, const jsi::Value&, const jsi::Value* args, std::size_t count)
        {
            if (count < 2)
                bind::throwInternalError(context, "openFiles() misused");
            std::vector<std::string> types;
            bind::readArray(context, args[0], bind::Path { "openFiles" }, types,
                            [](ContextState& c, const jsi::Value& value, const bind::Path& path, std::string& out)
                            { bind::read(c, value, path, out); });
            const bool multiple = bind::toBoolean(context, args[1]);
            const auto choose = [types, multiple](State& state, std::uint64_t id, FileDialogs::Files paths)
            {
                if (! multiple && paths.size() > 1)
                {
                    state.reject(id, "TypeError", "openFiles(): only one file can be picked without multiple");
                    return;
                }
                for (const fs::path& path : paths)
                    if (const std::string name = utf8Name(path); ! ofTypes(name, types))
                    {
                        state.reject(id, "TypeError",
                                     "openFiles(): '" + name + "' is none of " + platform::typesLabel(types));
                        return;
                    }
                state.worker().post(
                    [completions = state.completions, id, paths = std::move(paths)]
                    {
                        std::vector<State::OpenedFile> files;
                        std::optional<Failure> problem;
                        for (const fs::path& path : paths)
                        {
                            auto file = inspect(path);
                            if (auto* found = std::get_if<State::OpenedFile>(&file))
                                files.push_back(std::move(*found));
                            else
                            {
                                problem = std::get<Failure>(std::move(file));
                                break;
                            }
                        }
                        completions->post(
                            [id, problem, files = std::move(files)](State& ui, ContextState&) mutable
                            {
                                if (problem)
                                {
                                    ui.reject(id, problem->kind, "openFiles(): " + problem->message);
                                    return;
                                }
                                ui.resolve(id,
                                           [&](ContextState& c)
                                           {
                                               return bind::writeArray(
                                                   c, std::move(files),
                                                   [&](ContextState& each, State::OpenedFile&& file)
                                                   {
                                                       const std::uint64_t opened = ui.nextOperationId++;
                                                       bind::ObjectBuilder object(each);
                                                       object.set("id", jsi::Value(double(opened)));
                                                       object.set("name", bind::write(each, utf8Name(file.path)));
                                                       object.set("size", jsi::Value(double(file.size)));
                                                       ui.openedFiles.emplace(opened, std::move(file));
                                                       return object.release();
                                                   });
                                           });
                            });
                    });
            };
            return openFileWindow(
                context, "openFiles", [&](FileDialogs& dialogs, FileDialogs::Completion complete)
                { dialogs.open(std::move(types), multiple, std::move(complete)); }, choose);
        }

        // readOpenedFile(id) → its bytes, as a Uint8Array.
        jsi::Value readOpenedFile(ContextState& context, const jsi::Value&, const jsi::Value* args, std::size_t count)
        {
            State& state = requireState(context);
            const auto found = count > 0 && args[0].isNumber()
                                   ? state.openedFiles.find(static_cast<std::uint64_t>(args[0].asNumber()))
                                   : state.openedFiles.end();
            if (found == state.openedFiles.end())
                bind::throwInternalError(context, "readOpenedFile() misused");
            std::uint64_t id = 0;
            jsi::Value promise = state.beginOperation(context, "soundor:fs", id);
            state.worker().post(
                [completions = state.completions, id, file = found->second]
                {
                    auto read = [&]() -> std::variant<std::vector<std::uint8_t>, Failure>
                    {
                        try
                        {
                            return readOpened(file);
                        }
                        catch (const std::bad_alloc&)
                        {
                            return unreadable(utf8Name(file.path), "there is not enough memory");
                        }
                    }();
                    completions->post(
                        [id, read = std::move(read)](State& ui, ContextState&) mutable
                        {
                            if (const auto* problem = std::get_if<Failure>(&read))
                                ui.reject(id, problem->kind, problem->message);
                            else
                                ui.resolve(
                                    id, [&](ContextState& c)
                                    { return bind::write(c, std::get<std::vector<std::uint8_t>>(std::move(read))); });
                        });
                });
            return promise;
        }
    } // namespace

    std::vector<NativeFunction> fileFunctions()
    {
        return {
            { "openFiles", openFiles, 2 },     { "readOpenedFile", readOpenedFile, 1 },     { "saveFile", saveFile, 2 },
            { "fsOperation", fsOperation, 4 }, { "storageOperation", storageOperation, 3 },
        };
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::web
