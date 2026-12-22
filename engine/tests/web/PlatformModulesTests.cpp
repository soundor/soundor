#include "WebTestSupport.h"

#include <soundor/platform/ModuleResources.h>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <optional>
#include <random>
#include <string>
#include <utility>
#include <vector>

using namespace soundor;
using test::WebFixture;
namespace fs = std::filesystem;

namespace
{
    // A unique, removed-on-exit directory.
    struct TempDir
    {
        TempDir()
            : path(fs::temp_directory_path()
                   / ("soundor-test-" + std::to_string(std::random_device {}()) + "-" + std::to_string(counter++)))
        {
            fs::create_directories(path);
        }
        ~TempDir()
        {
            std::error_code ignored;
            fs::remove_all(path, ignored);
        }
        TempDir(const TempDir&) = delete;
        TempDir& operator=(const TempDir&) = delete;

        fs::path path;
        static inline std::atomic<int> counter { 0 };
    };

    RuntimeHost::Options withData(const fs::path& directory)
    {
        RuntimeHost::Options options;
        options.dataDirectory = directory;
        options.pluginId = "com.example.test";
        options.pluginName = "Test";
        return options;
    }

    // Runs an async body to completion and returns its result (or "rejected:
    // <name>: <message>").
    js::Value await(WebFixture& f, const std::string& imports, const std::string& body)
    {
        f.run(imports + "globalThis.done = false; (async function () {" + body
              + "})().then((v) => { globalThis.result = v; }, (e) => { globalThis.result = 'rejected: ' + e.name"
                " + ': ' + e.message; }).finally(() => { globalThis.done = true; });");
        REQUIRE(f.tickUntil("done"));
        return f.eval("globalThis.result");
    }

    constexpr const char* fsImports = "import * as fs from 'soundor:fs';\n";
    constexpr const char* storageImports = "import { storage } from 'soundor:storage';\n";

    std::string readFile(const fs::path& path)
    {
        std::ifstream in(path, std::ios::binary);
        return { std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>() };
    }

    // The system's file window, which the test answers.
    struct FakeDialogs final : platform::FileDialogs
    {
        void save(std::string name, Completion complete) override
        {
            names.push_back(std::move(name));
            pending = std::move(complete);
        }
        void open(std::vector<std::string> types, bool multiple, Completion complete) override
        {
            std::string asked = multiple ? "several" : "one";
            for (const std::string& type : types)
                asked += " " + type;
            names.push_back(asked);
            pending = std::move(complete);
        }
        void dismiss() override
        {
            ++dismissed;
            if (pending)
                answer(Files {});
        }
        void answer(Choice choice) { std::exchange(pending, nullptr)(std::move(choice)); }

        std::vector<std::string> names;
        Completion pending;
        int dismissed = 0;
    };

    void press(WebFixture& f)
    {
        f.host.surface().key(ui::KeyInput { .key = "Enter" });
    }

    // Calls saveFile() after a press: `result` tells how it settled.
    void startSaving(WebFixture& f, const std::string& options)
    {
        press(f);
        f.run("import { saveFile } from 'soundor:fs';\n"
              "globalThis.done = false; saveFile("
              + options
              + ").then((v) => { globalThis.result = JSON.stringify(v); }, (e) => { globalThis.result = e.name + ': ' "
                "+ e.message; }).finally(() => { globalThis.done = true; });");
    }

    std::string saved(WebFixture& f)
    {
        REQUIRE(f.tickUntil("done"));
        return f.eval("globalThis.result").asString();
    }
} // namespace

TEST_SUITE("saveFile")
{
    constexpr const char* activation =
        "NotAllowedError: saveFile(): only in response to user input (a press, a key or an accessibility action)";

    TEST_CASE("writes the data where the user says, and gives the name only")
    {
        TempDir folder;
        auto dialogs = std::make_shared<FakeDialogs>();
        auto options = withData({}); // it needs no data directory
        options.fileDialogs = dialogs;
        WebFixture f(options);

        startSaving(f, "{ name: 'Preset é.json', data: 'h\u00e9llo' }");
        CHECK(dialogs->names == std::vector<std::string> { "Preset é.json" });
        CHECK_FALSE(f.eval("done").asBoolean());
        dialogs->answer(platform::FileDialogs::Files { folder.path / "other.json" });
        CHECK(saved(f) == "{\"name\":\"other.json\"}");
        CHECK(readFile(folder.path / "other.json") == "h\xc3\xa9llo");

        // Bytes, as they were when it was called; a longer file is replaced whole.
        startSaving(f, "{ name: 'a.bin', data: (globalThis.bytes = new Uint8Array([9, 65, 66, 9]), "
                       "bytes.subarray(1, 3)) }");
        f.eval("bytes.fill(0)");
        dialogs->answer(platform::FileDialogs::Files { folder.path / "other.json" });
        CHECK(saved(f) == "{\"name\":\"other.json\"}");
        CHECK(readFile(folder.path / "other.json") == "AB");

        startSaving(f, "{ name: 'empty', data: new ArrayBuffer(0) }");
        dialogs->answer(platform::FileDialogs::Files { folder.path / "empty" });
        CHECK(saved(f) == "{\"name\":\"empty\"}");
        CHECK(fs::file_size(folder.path / "empty") == 0);
    }

    TEST_CASE("writes through a link and keeps what is beside the file")
    {
        TempDir folder;
        std::ofstream(folder.path / "real.txt") << "before";
        std::error_code error;
        fs::create_symlink(folder.path / "real.txt", folder.path / "link.txt", error);
        if (error)
            return;
        auto dialogs = std::make_shared<FakeDialogs>();
        auto options = withData({});
        options.fileDialogs = dialogs;
        WebFixture f(options);
        startSaving(f, "{ name: 'x', data: 'after' }");
        dialogs->answer(platform::FileDialogs::Files { folder.path / "link.txt" });
        CHECK(saved(f) == "{\"name\":\"link.txt\"}");
        CHECK(fs::is_symlink(folder.path / "link.txt"));
        CHECK(readFile(folder.path / "real.txt") == "after");
    }

    TEST_CASE("gives null when the user cancels, and rejects when the window or the write fails")
    {
        TempDir folder;
        auto dialogs = std::make_shared<FakeDialogs>();
        auto options = withData({});
        options.fileDialogs = dialogs;
        WebFixture f(options);
        startSaving(f, "{ name: 'x', data: '' }");
        dialogs->answer(platform::FileDialogs::Files {});
        CHECK(saved(f) == "null");
        startSaving(f, "{ name: 'x', data: '' }");
        dialogs->answer(platform::FileDialogs::Failure { "it broke" });
        CHECK(saved(f) == "OperationError: saveFile(): it broke");
        startSaving(f, "{ name: 'x', data: '' }");
        dialogs->answer(platform::FileDialogs::Failure { "there is none", true });
        CHECK(saved(f) == "NotSupportedError: saveFile(): there is none");
        startSaving(f, "{ name: 'x', data: '' }");
        dialogs->answer(platform::FileDialogs::Files { folder.path / "missing" / "x.txt" });
        CHECK(saved(f).find("NotFoundError: saveFile(): cannot write 'x.txt': ") == 0);
    }

    TEST_CASE("needs user input, and one window shows at a time")
    {
        auto dialogs = std::make_shared<FakeDialogs>();
        auto options = withData({});
        options.fileDialogs = dialogs;
        WebFixture f(options);
        // Mistakes leave the activation for a call that is right.
        for (const auto& [arguments, problem] : std::vector<std::pair<std::string, std::string>> {
                 { "undefined", "expected { name, data }" },
                 { "{ data: '' }", "name must be a non-empty string" },
                 { "{ name: '', data: '' }", "name must be a non-empty string" },
                 { "{ name: 'a/b', data: '' }", "name is a file name, not a path" },
                 { "{ name: 'a\\\\b', data: '' }", "name is a file name, not a path" },
                 { "{ name: '..', data: '' }", "name is a file name, not a path" },
                 { "{ name: 'a', data: 1 }", "data must be a string, an ArrayBuffer or a typed array" },
             })
        {
            CAPTURE(arguments);
            startSaving(f, arguments);
            CHECK(saved(f) == "TypeError: saveFile(): " + problem);
        }
        CHECK(dialogs->names.empty());

        constexpr const char* imports = "import { saveFile } from 'soundor:fs';\n";
        startSaving(f, "{ name: 'x', data: '' }");
        press(f);
        CHECK(await(f, imports, "await saveFile({ name: 'y', data: '' });").asString()
              == "rejected: InvalidStateError: saveFile(): a file window is already open");
        dialogs->answer(platform::FileDialogs::Files {});
        f.host.tick();
        startSaving(f, "{ name: 'x', data: '' }");
        dialogs->answer(platform::FileDialogs::Files {});
        CHECK(saved(f) == "null");
        CHECK(await(f, imports, "await saveFile({ name: 'y', data: '' });").asString()
              == std::string("rejected: ") + activation);
    }

    TEST_CASE("a runtime that goes closes its window")
    {
        TempDir folder;
        auto dialogs = std::make_shared<FakeDialogs>();
        auto options = withData({});
        options.fileDialogs = dialogs;
        {
            WebFixture f(options);
            startSaving(f, "{ name: 'x', data: '' }");
        }
        CHECK(dialogs->dismissed == 1);
        {
            const WebFixture f(options);
        }
        CHECK(dialogs->dismissed == 1);
    }

    TEST_CASE("without windows it rejects; tests can answer in the user's place")
    {
        TempDir folder;
        WebFixture f;
        startSaving(f, "{ name: 'x', data: '' }");
        CHECK(saved(f) == "NotSupportedError: saveFile(): this runtime has no file windows");
        f.host.answerFileWindow(platform::FileDialogs::Files { folder.path / "x.txt" });
        f.host.answerFileWindow(platform::FileDialogs::Files {});
        startSaving(f, "{ name: 'x', data: 'answered' }");
        CHECK(saved(f) == "{\"name\":\"x.txt\"}");
        CHECK(readFile(folder.path / "x.txt") == "answered");
        startSaving(f, "{ name: 'x', data: '' }");
        CHECK(saved(f) == "null");
    }
}

TEST_SUITE("openFiles")
{
    // Calls openFiles() after a press; `then` is what becomes of `files`.
    void startOpening(WebFixture & f, const std::string& options, const std::string& then)
    {
        press(f);
        f.run("import { openFiles, saveFile } from 'soundor:fs';\n"
              "globalThis.saveFile = saveFile;"
              "globalThis.done = false; (async function () { const files = await openFiles("
              + options + "); globalThis.files = files; " + then
              + " })().then((v) => { globalThis.result = String(v); }, (e) => { globalThis.result = e.name + ': ' "
                "+ e.message; }).finally(() => { globalThis.done = true; });");
    }

    struct Opening
    {
        Opening()
            : dialogs(std::make_shared<FakeDialogs>()),
              f(
                  [this]
                  {
                      auto options = withData({});
                      options.fileDialogs = dialogs;
                      return options;
                  }())
        {
        }
        [[nodiscard]] fs::path file(const std::string& name, const std::string& contents) const
        {
            std::ofstream(folder.path / name, std::ios::binary) << contents;
            return folder.path / name;
        }
        std::string open(const std::string& options, platform::FileDialogs::Choice choice, const std::string& then)
        {
            startOpening(f, options, then);
            dialogs->answer(std::move(choice));
            return saved(f);
        }

        TempDir folder;
        std::shared_ptr<FakeDialogs> dialogs;
        WebFixture f;
    };
    using Files = platform::FileDialogs::Files;
    constexpr const char* names = "return files && files.map((file) => file.name + ' ' + file.size).join();";

    TEST_CASE("gives the names, sizes and contents of the files the user picked")
    {
        Opening t;
        const Files files { t.file("One.preset.json", "h\xc3\xa9"), t.file("TWO.PRESET.JSON", "2") };
        CHECK(t.open("{ types: ['.preset.json', '.wav'], multiple: true }", files,
                     "return JSON.stringify(files) + Object.isFrozen(files) + await files[0].text() + '|'"
                     "+ (await files[1].bytes()).join() + '|' + ((await files[1].bytes()) instanceof Uint8Array);")
              == "[{\"name\":\"One.preset.json\",\"size\":3},{\"name\":\"TWO.PRESET.JSON\",\"size\":1}]true"
                 "h\xc3\xa9|50|true");
        CHECK(t.open("{ types: ['.wav'] }", Files {}, names) == "null");
        CHECK(t.dialogs->names == std::vector<std::string> { "several .preset.json .wav", "one .wav" });
        // They stay readable after another window.
        CHECK(t.open("{ types: ['.JSON'] }", Files { files[0] }, "return await files[0].text();") == "h\xc3\xa9");
        CHECK(t.open("{ types: ['.x'] }", Files { t.file("empty.x", "") },
                     "return (await files[0].bytes()).length + await files[0].text();")
              == "0");
    }

    TEST_CASE("refuses files of other types, and gives none of them")
    {
        Opening t;
        const Files files { t.file("a.wav", "a"), t.file("b.json", "b") };
        CHECK(t.open("{ types: ['.wav', '.preset.json'], multiple: true }", files, names)
              == "TypeError: openFiles(): 'b.json' is none of .wav, .preset.json");
        CHECK(t.open("{ types: ['.wav'] }", Files { files[0], files[0] }, names)
              == "TypeError: openFiles(): only one file can be picked without multiple");
        fs::create_directories(t.folder.path / "folder.wav");
        CHECK(t.open("{ types: ['.wav'] }", Files { t.folder.path / "folder.wav" }, names)
              == "NotReadableError: openFiles(): cannot read 'folder.wav': it is not a file");
        CHECK(t.open("{ types: ['.wav'] }", platform::FileDialogs::Failure { "it broke" }, names)
              == "OperationError: openFiles(): it broke");
        // The window answered; nothing is left open.
        CHECK(t.open("{ types: ['.wav'] }", Files { files[0] }, names) == "a.wav 1");
    }

    TEST_CASE("does not read a file that changed or went since it was picked, or is too large")
    {
        Opening t;
        const auto path = t.file("a.wav", "before");
        CHECK(t.open("{ types: ['.wav'] }", Files { path }, names) == "a.wav 6");
        const auto read = [&t] { return await(t.f, "", "return await globalThis.files[0].text();").asString(); };
        CHECK(read() == "before");
        const auto time = fs::last_write_time(path);
        std::ofstream(path) << "behind";
        fs::last_write_time(path, time + std::chrono::seconds(2));
        const std::string changed =
            "rejected: NotReadableError: cannot read 'a.wav': it changed or went since it was picked";
        CHECK(read() == changed);
        fs::remove(path);
        CHECK(read() == changed);

        const auto large = t.file("large.wav", "");
        std::error_code error;
        fs::resize_file(large, (std::uintmax_t { 1 } << 30) + 1, error); // sparse
        if (! error)
            CHECK(t.open("{ types: ['.wav'] }", Files { large }, "return await files[0].bytes();")
                  == "NotReadableError: cannot read 'large.wav': it is larger than 1 GiB");
    }

    TEST_CASE("checks its options, the user's input, and that no other window is open")
    {
        Opening t;
        for (const auto& [options, problem] : std::vector<std::pair<std::string, std::string>> {
                 { "undefined", "expected { types, multiple }" },
                 { "{}", "types must name at least one extension" },
                 { "{ types: [] }", "types must name at least one extension" },
                 { "{ types: ['wav'] }", "types are extensions, as '.wav', not 'wav'" },
                 { "{ types: ['.wav', '*.x'] }", "types are extensions, as '.wav', not '*.x'" },
                 { "{ types: ['.'] }", "types are extensions, as '.wav', not '.'" },
                 { "{ types: ['.a/b'] }", "types are extensions, as '.wav', not '.a/b'" },
                 { "{ types: ['audio/wav'] }", "types are extensions, as '.wav', not 'audio/wav'" },
                 { "{ types: [1] }", "types are extensions, as '.wav', not number" },
             })
        {
            CAPTURE(options);
            startOpening(t.f, options, names);
            CHECK(saved(t.f) == "TypeError: openFiles(): " + problem);
        }
        CHECK(t.dialogs->names.empty());
        startOpening(t.f, "{ types: ['.wav'] }", names);
        press(t.f);
        CHECK(await(t.f, "", "await saveFile({ name: 'y', data: '' });").asString()
              == "rejected: InvalidStateError: saveFile(): a file window is already open");
        CHECK(await(t.f, "import { openFiles } from 'soundor:fs';", "await openFiles({ types: ['.wav'] });").asString()
              == "rejected: InvalidStateError: openFiles(): a file window is already open");
        t.dialogs->answer(Files {});
        t.f.host.tick();
        startOpening(t.f, "{ types: ['.wav'] }", names);
        t.dialogs->answer(Files {});
        CHECK(saved(t.f) == "null");
        CHECK(await(t.f, "import { openFiles } from 'soundor:fs';", "await openFiles({ types: ['.wav'] });").asString()
              == "rejected: NotAllowedError: openFiles(): only in response to user input (a press, a key or an "
                 "accessibility action)");
        WebFixture none;
        startOpening(none, "{ types: ['.wav'] }", names);
        CHECK(saved(none) == "NotSupportedError: openFiles(): this runtime has no file windows");
        none.host.answerFileWindow(Files { t.file("a.wav", "a") });
        startOpening(none, "{ types: ['.wav'] }", names);
        CHECK(saved(none) == "a.wav 1");
    }
}

TEST_SUITE("soundor:fs")
{
    TEST_CASE("writes, reads, lists, stats and removes inside the data directory")
    {
        TempDir data;
        WebFixture f(withData(data.path));
        CHECK(await(f, fsImports,
                    "await fs.writeText('presets/warm.json', '{\"gain\":0.5}');"
                    "await fs.writeBytes('raw.bin', new Uint8Array([1, 2, 3]));"
                    "await fs.mkdir('empty');"
                    "const listing = (await fs.readDir()).map((e) => e.name + ':' + e.kind).join(',');"
                    "const stat = await fs.stat('raw.bin');"
                    "const text = await fs.readText('presets/warm.json');"
                    "const bytes = Array.from(await fs.readBytes('raw.bin')).join(' ');"
                    "const before = await fs.exists('raw.bin'); await fs.remove('raw.bin');"
                    "return [listing, stat.kind, stat.size, stat.modified > 1.6e12, text, bytes, before,"
                    "  await fs.exists('raw.bin'), await fs.stat('missing')].join('|');")
                  .asString()
              == "empty:directory,presets:directory,raw.bin:file|file|3|true|{\"gain\":0.5}|1 2 3|true|false|");
        CHECK(readFile(data.path / "files" / "presets" / "warm.json") == "{\"gain\":0.5}");
    }

    TEST_CASE("paths cannot leave the data directory")
    {
        TempDir data;
        WebFixture f(withData(data.path));
        for (const std::string path :
             { "../escape.txt", "a/../../escape.txt", "/etc/passwd", "C:/Windows/x", "a\\\\b" })
        {
            CAPTURE(path);
            const std::string result =
                await(f, fsImports, std::string("return await fs.readText('") + path + "');").asString();
            CAPTURE(result);
            CHECK(result.find("rejected: TypeError: Invalid path") == 0);
        }
        // A symlink pointing outside the root is refused.
        TempDir outside;
        fs::create_directories(data.path / "files");
        std::error_code error;
        fs::create_directory_symlink(outside.path, data.path / "files" / "link", error);
        if (! error)
        {
            CHECK(await(f, fsImports, "return await fs.writeText('link/x.txt', 'escaped');").asString()
                  == "rejected: NotAllowedError: 'link/x.txt' leads outside the data directory");
            CHECK_FALSE(fs::exists(outside.path / "x.txt"));
        }
    }

    TEST_CASE("errors carry DOMException names")
    {
        TempDir data;
        WebFixture f(withData(data.path));
        CHECK(await(f, fsImports, "return await fs.readText('missing.txt');")
                  .asString()
                  .find("rejected: NotFoundError: cannot read 'missing.txt'")
              == 0);
        CHECK(await(f, fsImports, "await fs.mkdir('d'); await fs.writeText('d/f', 'x'); await fs.remove('d');")
                  .asString()
                  .find("rejected: InvalidModificationError")
              == 0);
        CHECK(await(f, fsImports, "await fs.remove('d', { recursive: true }); return await fs.exists('d');").asBoolean()
              == false);
        CHECK(await(f, fsImports, "await fs.mkdir('x'); await fs.mkdir('x');")
                  .asString()
                  .find("rejected: InvalidModificationError")
              == 0);
        CHECK(await(f, fsImports, "await fs.mkdir('deep/er/est', { recursive: true }); return 'ok';").asString()
              == "ok");
        CHECK(await(f, fsImports, "await fs.remove('.');").asString()
              == "rejected: NotAllowedError: cannot remove the root directory");
        CHECK(await(f, fsImports, "await fs.writeBytes('x', [1, 2]);").asString()
              == "rejected: TypeError: writeBytes() expects an ArrayBuffer or a typed array");
    }

    TEST_CASE("rejects every operation without a data directory")
    {
        WebFixture f;
        CHECK(await(f, fsImports, "return await fs.readText('a');").asString()
              == "rejected: NotAllowedError: this plugin has no data directory");
    }
}

TEST_SUITE("soundor:storage")
{
    TEST_CASE("stores JSON values persistently, per plugin")
    {
        TempDir data;
        {
            WebFixture f(withData(data.path));
            CHECK(await(f, storageImports,
                        "await storage.set('volume', 0.5); await storage.set('preset', { name: 'warm', tags: ['a'] });"
                        "await storage.set('unicode \\u2713', 'ü\\n\"q\"'); await storage.set('gone', 1);"
                        "await storage.delete('gone');"
                        "return [await storage.get('volume'), (await storage.get('preset')).tags[0],"
                        "  await storage.get('gone'), (await storage.keys()).join()].join('|');")
                      .asString()
                  == "0.5|a||preset,unicode ✓,volume");
        }
        // A new runtime (e.g. after a reload or a session restore) sees the data.
        WebFixture again(withData(data.path));
        CHECK(
            await(again, storageImports, "return (await storage.get('preset')).name + await storage.get('unicode ✓');")
                .asString()
            == "warmü\n\"q\"");
        CHECK(await(again, storageImports, "await storage.clear(); return (await storage.keys()).length;").asNumber()
              == 0);
        // Another plugin's directory is a different store.
        TempDir other;
        WebFixture otherPlugin(withData(other.path));
        CHECK(await(otherPlugin, storageImports, "return (await storage.keys()).length;").asNumber() == 0);
    }

    TEST_CASE("rejects values JSON cannot represent and non-string keys")
    {
        TempDir data;
        WebFixture f(withData(data.path));
        CHECK(await(f, storageImports, "await storage.set('f', () => {});").asString()
              == "rejected: TypeError: soundor:storage cannot store function values; store JSON data");
        CHECK(await(f, storageImports, "await storage.set(1, 'x');").asString()
              == "rejected: TypeError: Storage keys must be strings");
    }

    TEST_CASE("reports a corrupt storage file instead of losing it")
    {
        TempDir data;
        {
            std::ofstream(data.path / "storage.json") << "not json";
        }
        WebFixture f(withData(data.path));
        CHECK(await(f, storageImports, "return await storage.get('x');").asString()
              == "rejected: DataError: the plugin's storage file is corrupt");
        CHECK(readFile(data.path / "storage.json") == "not json");
    }

    TEST_CASE("writes made before teardown reach the disk")
    {
        TempDir data;
        {
            WebFixture f(withData(data.path));
            f.run(std::string(storageImports) + "for (let i = 0; i < 20; i++) storage.set('k' + i, i);");
        }
        const std::string stored = readFile(data.path / "storage.json");
        CHECK(stored.find("\"k19\": \"19\"") != std::string::npos);
    }

#if defined(__linux__)
    TEST_CASE("runtimes made one after another share the module's file worker")
    {
        const auto threads = []
        {
            const auto tasks = fs::directory_iterator("/proc/self/task");
            return std::distance(begin(tasks), end(tasks));
        };
        TempDir data;
        const auto write = [&](int value)
        {
            WebFixture f(withData(data.path));
            CHECK(await(f, fsImports, "await fs.writeText('n.txt', '" + std::to_string(value) + "'); return 'ok';")
                      .asString()
                  == "ok");
        };
        platform::releaseModuleResources();
        const auto before = threads();
        write(1);
        const auto kept = threads();
        CHECK(kept == before + 1);
        for (int value = 2; value <= 4; ++value)
            write(value);
        CHECK(threads() == kept);
        CHECK(readFile(data.path / "files" / "n.txt") == "4");
        platform::releaseModuleResources();
        CHECK(threads() == before);
    }
#endif
}

namespace
{
    struct FakeHostInfo final : platform::HostInfo
    {
        [[nodiscard]] platform::HostSnapshot snapshot() const override { return current; }
        platform::HostSnapshot current;
    };
} // namespace

TEST_SUITE("soundor:host")
{
    TEST_CASE("exposes the plugin identity and host snapshots")
    {
        auto host = std::make_shared<FakeHostInfo>();
        host->current.sampleRate = 48000;
        host->current.blockSize = 256;
        host->current.hostName = "Test DAW";
        auto options = withData({});
        options.hostInfo = host;
        WebFixture f(options);
        CHECK(f.run("import { plugin, getHostState as snapshot } from 'soundor:host';"
                    "const s = snapshot();"
                    "globalThis.result = [plugin.id, plugin.name, s.sampleRate, s.blockSize, s.hostName, s.transport,"
                    "  Object.isFrozen(s)].join('|');")
                  .asString()
              == "com.example.test|Test|48000|256|Test DAW||true");
    }

    TEST_CASE("exposes environment and optional metadata as immutable state")
    {
        auto host = std::make_shared<FakeHostInfo>();
        host->current.processingMode = "offline";
        host->current.samplePrecision = "float64";
        host->current.track.emplace().name = "Vocals";
        auto& transport = host->current.transport.emplace();
        transport.loopStartPpq = 8;
        transport.loopEndPpq = 16;
        transport.timecode = platform::Timecode { 25, false, 80 };
        auto options = withData({});
        options.hostInfo = host;
        options.pluginVersion = "1.2.3";
        options.environment = { "vst3", "0.15.1", "linux", "x64", "vst3" };
        WebFixture f(options);
        CHECK(f.run("import { plugin, environment, getHostState } from 'soundor:host';"
                    "const s = getHostState(); globalThis.result = [plugin.version, environment.format,"
                    "s.processingMode, s.samplePrecision, s.track.name, s.transport.loopStartPpq,"
                    "s.transport.timecode.framesPerSecond, Object.isFrozen(environment),"
                    "Object.isFrozen(s.track), Object.isFrozen(s.transport.timecode),"
                    "s.hostVersion === undefined].join('|');")
                  .asString()
              == "1.2.3|vst3|offline|float64|Vocals|8|25|true|true|true|true");
    }

    TEST_CASE("delivers changes to subscribers, once per change")
    {
        auto host = std::make_shared<FakeHostInfo>();
        auto options = withData({});
        options.hostInfo = host;
        WebFixture f(options);
        f.run("import { subscribeHostState as subscribe } from 'soundor:host';"
              "globalThis.seen = [];"
              "globalThis.stop = subscribe((s) => seen.push(s.transport?.playing ? 'playing ' + s.transport.bpm"
              "  + ' ' + s.transport.timeSignature.numerator + '/' + s.transport.timeSignature.denominator : "
              "'stopped'));");
        f.host.tick(); // first tick: the initial state counts as a change
        f.host.tick(); // unchanged: nothing
        platform::Transport transport;
        transport.playing = true;
        transport.bpm = 128;
        transport.timeSignatureNumerator = 7;
        transport.timeSignatureDenominator = 8;
        host->current.transport = transport;
        f.host.tick();
        f.host.tick();
        f.eval("stop()");
        host->current.transport.reset();
        f.host.tick();
        CHECK(f.eval("seen.join('|')").asString() == "stopped|playing 128 7/8");
    }

    TEST_CASE("the snapshot is one object until the host state changes")
    {
        auto host = std::make_shared<FakeHostInfo>();
        host->current.sampleRate = 44100;
        auto options = withData({});
        options.hostInfo = host;
        WebFixture f(options);
        // useSyncExternalStore(subscribe, snapshot) relies on this.
        f.run("import { getHostState as snapshot, subscribeHostState as subscribe } from 'soundor:host';"
              "globalThis.first = snapshot(); globalThis.snapshot = snapshot; subscribe(() => {});");
        f.host.tick();
        CHECK(f.eval("snapshot() === first || snapshot().sampleRate === first.sampleRate").asBoolean());
        const auto before = f.eval("globalThis.before = snapshot(); snapshot() === before");
        CHECK(before.asBoolean());
        host->current.sampleRate = 96000;
        f.host.tick();
        CHECK(f.eval("[snapshot() !== before, snapshot().sampleRate, snapshot() === snapshot()].join()").asString()
              == "true,96000,true");
    }

    TEST_CASE("without host information the snapshot is empty")
    {
        WebFixture f;
        CHECK(f.run("import { plugin, getHostState as snapshot } from 'soundor:host';"
                    "globalThis.result = JSON.stringify([plugin, snapshot()]);")
                  .asString()
              == "[{\"id\":\"\",\"name\":\"\",\"version\":\"0.1.0\"},{\"sampleRate\":0,\"blockSize\":0,\"hostName\":"
                 "\"\",\"samplePrecision\":\"unknown\",\"processingMode\":\"unknown\",\"transport\":null}]");
    }

    struct FakeOpener final : platform::UrlOpener
    {
        void open(std::string url, Completion complete) override
        {
            opened.push_back(url);
            complete(failure);
        }
        std::vector<std::string> opened;
        std::optional<std::string> failure;
    };

    constexpr const char* openImports = "import { openURL } from 'soundor:host';\n";

    TEST_CASE("openURL hands an http:, https: or mailto: URL to the opener after user input")
    {
        auto opener = std::make_shared<FakeOpener>();
        auto options = withData({});
        options.urlOpener = opener;
        WebFixture f(options);
        press(f);
        CHECK(await(f, openImports, "return String(await openURL('https://soundor.dev/docs'));").asString()
              == "undefined");
        press(f);
        await(f, openImports, "await openURL(new URL('HTTP://Example.com/a b'));");
        press(f);
        await(f, openImports, "await openURL('mailto:hello@example.com');");
        CHECK(opener->opened
              == std::vector<std::string> { "https://soundor.dev/docs", "http://example.com/a%20b",
                                            "mailto:hello@example.com" });
    }

    TEST_CASE("openURL refuses other URLs, and pages the user did not ask for")
    {
        auto opener = std::make_shared<FakeOpener>();
        auto options = withData({});
        options.urlOpener = opener;
        WebFixture f(options);
        press(f);
        CHECK(await(f, openImports, "await openURL('file:///etc/passwd');").asString()
              == "rejected: TypeError: openURL(): only http:, https: and mailto: URLs can be opened, not file:");
        CHECK(await(f, openImports, "await openURL('/docs');").asString()
              == "rejected: TypeError: openURL(): \"/docs\" is not a valid URL");
        CHECK(await(f, openImports, "await openURL(42);").asString()
              == "rejected: TypeError: openURL(): expected a string or a URL, got number");
        // Refused URLs leave the activation for a valid one; that one uses it.
        await(f, openImports, "await openURL('https://soundor.dev');");
        CHECK(await(f, openImports, "await openURL('https://soundor.dev');").asString()
              == "rejected: NotAllowedError: openURL(): only in response to user input (a press, a key or an "
                 "accessibility action)");
        CHECK(opener->opened == std::vector<std::string> { "https://soundor.dev/" });
    }

    TEST_CASE("openURL rejects with the system's reason, and without an opener")
    {
        auto opener = std::make_shared<FakeOpener>();
        opener->failure = "the system found no application to open it";
        auto options = withData({});
        options.urlOpener = opener;
        WebFixture f(options);
        press(f);
        CHECK(await(f, openImports, "await openURL('https://soundor.dev');").asString()
              == "rejected: Error: openURL(): the system found no application to open it");

        WebFixture none;
        press(none);
        CHECK(await(none, openImports, "await openURL('https://soundor.dev');").asString()
              == "rejected: NotSupportedError: openURL(): this runtime cannot open URLs");
    }
}
