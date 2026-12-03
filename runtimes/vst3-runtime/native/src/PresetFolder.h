#pragma once

// The user's preset files: a folder of UTF-8 JSON files, one per preset,
// named after it with the plugin's extension ("Warm.preset.json"). Its
// place is the user's documents folder:
//
//   <Documents>/<vendor>/<plugin name>/Presets
//
// (vendor "Soundor" when the config names none). Every instance of the
// plugin, in any host, shares it; an instance reads it again when it
// changes. Writes are atomic: a file is written aside, then renamed over.

#include "Descriptor.h"

#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

namespace soundor::vst3
{
    class PresetFolder
    {
    public:
        struct File
        {
            // The file's name without the extension.
            std::string id;
            std::string text;
        };

        PresetFolder(std::filesystem::path directory, std::string extension);

        // The user's documents folder: XDG_DOCUMENTS_DIR (and user-dirs.dirs)
        // on Linux, ~/Documents on macOS, the Documents known folder on
        // Windows. Empty when there is none.
        [[nodiscard]] static std::filesystem::path documents();
        // `plugin`'s folder in the user's documents; empty without them.
        [[nodiscard]] static std::filesystem::path forPlugin(const Plugin& plugin);

        [[nodiscard]] const std::filesystem::path& path() const noexcept { return root; }
        // Whether a file was added, removed or changed since list(): its
        // names, sizes and times. Cheap enough to ask every second.
        [[nodiscard]] bool changed() const;
        // Every preset file. Unreadable ones are left out.
        std::vector<File> list();
        // Writes file `id`, whole or not at all, making the folder first.
        // Throws std::runtime_error saying why it failed.
        void write(const std::string& id, std::string_view text);
        // Removes file `id`; nothing there is no error.
        void remove(const std::string& id);
        // Opens the folder in the system's file manager, making it first.
        void reveal() const;

    private:
        [[nodiscard]] std::filesystem::path file(const std::string& id) const;
        [[nodiscard]] std::string signature() const;

        std::filesystem::path root;
        std::string suffix;
        std::string seen;
    };
} // namespace soundor::vst3
