#include "PresetFolder.h"

#include <cstdlib>
#include <fstream>
#include <random>
#include <sstream>
#include <stdexcept>
#include <system_error>
#include <thread>

#if defined(_WIN32)
    // windows.h first: shellapi.h and shlobj.h need its declarations.
    // clang-format off
    #include <windows.h>
    #include <shellapi.h>
    #include <shlobj.h>
    // clang-format on
    #pragma comment(lib, "shell32")
    #pragma comment(lib, "ole32")
#else
    #if defined(__APPLE__)
        #include <crt_externs.h>
    #endif
    #include <spawn.h>
    #include <sys/wait.h>
extern char** environ; // NOLINT(readability-redundant-declaration): POSIX declares it nowhere else
#endif

namespace soundor::vst3
{
    namespace fs = std::filesystem;

    namespace
    {
        fs::path fromUtf8(std::string_view text)
        {
            return { std::u8string(text.begin(), text.end()) };
        }

        std::string toUtf8(const fs::path& path)
        {
            const auto text = path.u8string();
            return { text.begin(), text.end() };
        }

        // A name made a folder name: what file systems refuse replaced.
        std::string folderName(std::string_view name)
        {
            std::string out;
            for (const char c : name)
                out += (static_cast<unsigned char>(c) < 32
                        || std::string_view(R"(<>:"/\|?*)").find(c) != std::string_view::npos)
                           ? '-'
                           : c;
            while (! out.empty() && (out.back() == ' ' || out.back() == '.'))
                out.pop_back();
            while (! out.empty() && out.front() == ' ')
                out.erase(out.begin());
            return out.empty() ? std::string("Soundor") : out;
        }

#if ! defined(_WIN32)
        std::string environment(const char* name)
        {
            // NOLINTNEXTLINE(concurrency-mt-unsafe): read on the message thread; a plugin never sets the environment.
            const char* value = std::getenv(name);
            return value == nullptr ? std::string() : std::string(value);
        }

    #if ! defined(__APPLE__)
        // XDG_DOCUMENTS_DIR from user-dirs.dirs: `XDG_DOCUMENTS_DIR="$HOME/Documents"`.
        fs::path userDirsDocuments(const fs::path& home)
        {
            const auto config = environment("XDG_CONFIG_HOME");
            std::ifstream in(config.empty() ? home / ".config" / "user-dirs.dirs"
                                            : fs::path(config) / "user-dirs.dirs");
            std::string line;
            while (std::getline(in, line))
            {
                constexpr std::string_view key = "XDG_DOCUMENTS_DIR=";
                if (! line.starts_with(key))
                    continue;
                auto value = line.substr(key.size());
                if (value.size() >= 2 && value.front() == '"' && value.back() == '"')
                    value = value.substr(1, value.size() - 2);
                if (value.starts_with("$HOME"))
                    return home / fromUtf8(std::string_view(value).substr(value.size() > 5 && value[5] == '/' ? 6 : 5));
                if (! value.empty() && value.front() == '/')
                    return fromUtf8(value);
            }
            return {};
        }
    #endif
#endif
    } // namespace

    PresetFolder::PresetFolder(fs::path directory,
                               std::string extension) // NOLINT(bugprone-easily-swappable-parameters)
        : root(std::move(directory)), suffix(std::move(extension))
    {
    }

    fs::path PresetFolder::documents()
    {
#if defined(_WIN32)
        PWSTR found = nullptr;
        fs::path out;
        if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Documents, 0, nullptr, &found)) && found != nullptr)
            out = fs::path(found);
        CoTaskMemFree(found);
        return out;
#else
        if (const auto documents = environment("XDG_DOCUMENTS_DIR"); ! documents.empty())
            return fromUtf8(documents);
        const auto home = environment("HOME");
        if (home.empty())
            return {};
    #if defined(__APPLE__)
        return fromUtf8(home) / "Documents";
    #else
        if (auto configured = userDirsDocuments(fromUtf8(home)); ! configured.empty())
            return configured;
        return fromUtf8(home) / "Documents";
    #endif
#endif
    }

    fs::path PresetFolder::forPlugin(const Plugin& plugin)
    {
        const auto base = documents();
        if (base.empty())
            return {};
        return base / fromUtf8(folderName(plugin.vendor.empty() ? std::string("Soundor") : plugin.vendor))
               / fromUtf8(folderName(plugin.name)) / "Presets";
    }

    fs::path PresetFolder::file(const std::string& id) const
    {
        return root / fromUtf8(id + suffix);
    }

    std::string PresetFolder::signature() const
    {
        std::ostringstream out;
        std::error_code error;
        for (fs::directory_iterator entry(root, error), end; ! error && entry != end; entry.increment(error))
        {
            std::error_code ignored;
            out << toUtf8(entry->path().filename()) << ':' << entry->file_size(ignored) << ':'
                << static_cast<long long>(entry->last_write_time(ignored).time_since_epoch().count()) << '\n';
        }
        return out.str();
    }

    bool PresetFolder::changed() const
    {
        return signature() != seen;
    }

    std::vector<PresetFolder::File> PresetFolder::list()
    {
        seen = signature();
        std::vector<File> out;
        std::error_code error;
        for (fs::directory_iterator entry(root, error), end; ! error && entry != end; entry.increment(error))
        {
            std::error_code ignored;
            const auto name = toUtf8(entry->path().filename());
            if (! entry->is_regular_file(ignored) || name.size() <= suffix.size() || name.front() == '.'
                || name.compare(name.size() - suffix.size(), suffix.size(), suffix) != 0)
                continue;
            std::ifstream in(entry->path(), std::ios::binary);
            if (! in)
                continue;
            std::ostringstream text;
            text << in.rdbuf();
            out.push_back({ name.substr(0, name.size() - suffix.size()), text.str() });
        }
        return out;
    }

    void PresetFolder::write(const std::string& id, std::string_view text)
    {
        std::error_code error;
        fs::create_directories(root, error);
        if (error)
            throw std::runtime_error("the preset folder cannot be made: " + error.message());
        std::random_device random;
        const auto aside = root / fromUtf8("." + id + ".tmp-" + std::to_string(random()));
        {
            std::ofstream out(aside, std::ios::binary | std::ios::trunc);
            out.write(text.data(), static_cast<std::streamsize>(text.size()));
            out.close();
            if (! out)
            {
                fs::remove(aside, error);
                throw std::runtime_error("the preset file cannot be written");
            }
        }
        fs::rename(aside, file(id), error);
        if (error)
        {
            std::error_code ignored;
            fs::remove(aside, ignored);
            throw std::runtime_error("the preset file cannot be written: " + error.message());
        }
        seen = signature();
    }

    void PresetFolder::remove(const std::string& id)
    {
        std::error_code error;
        fs::remove(file(id), error);
        if (error)
            throw std::runtime_error("the preset file cannot be removed: " + error.message());
        seen = signature();
    }

    void PresetFolder::reveal() const
    {
        std::error_code error;
        fs::create_directories(root, error);
        if (error)
            throw std::runtime_error("the preset folder cannot be made: " + error.message());
#if defined(_WIN32)
        ShellExecuteW(nullptr, L"open", root.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
#else
    #if defined(__APPLE__)
        const char* opener = "open";
    #else
        const char* opener = "xdg-open";
    #endif
        auto folder = root.string();
        std::string program(opener);
        char* argv[] = { program.data(), folder.data(), nullptr };
        pid_t child = 0;
    #if defined(__APPLE__)
        char** variables = *_NSGetEnviron(); // a dylib cannot reach `environ` itself
    #else
        char** variables = environ;
    #endif
        if (posix_spawnp(&child, opener, nullptr, nullptr, argv, variables) != 0)
            throw std::runtime_error(std::string("the preset folder cannot be shown: ") + opener + " is missing");
        // Reaped off this thread: an opener may wait for the file manager.
        std::thread(
            [child]
            {
                int status = 0;
                waitpid(child, &status, 0);
            })
            .detach();
#endif
    }
} // namespace soundor::vst3
