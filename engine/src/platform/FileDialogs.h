#pragma once

#include <soundor/Abi.h>

// Private to soundor_runtime: what systemFileDialogs() (FileDialogs.cpp) asks
// of each system whose window runs on a thread of its own (Linux, Windows).
// macOS's panels are the main thread's: apple/FileDialogs.mm is all of it.

#include <soundor/platform/Platform.h>

#include <string>
#include <thread>
#include <vector>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    struct FileWindow
    {
        enum class Kind
        {
            Save,
            Open,
        };
        Kind kind = Kind::Save;
        // Save: the file name it starts with.
        std::string name;
        // Open: the extensions to show (FileDialogs::open()), and whether
        // several files can be chosen.
        std::vector<std::string> types;
        bool multiple = false;
        // The window it belongs to: parentWindow()'s.
        void* parent = nullptr;
    };

    // The extensions as people read them: ".wav, .aiff".
    [[nodiscard]] inline std::string typesLabel(const std::vector<std::string>& types)
    {
        std::string label;
        for (const std::string& type : types)
            label += (label.empty() ? "" : ", ") + type;
        return label;
    }

    // The window a file window belongs to, given the editor's: read on the UI
    // thread.
    [[nodiscard]] void* parentWindow(void* editor) noexcept;

    // Shows the window and waits until it closed, on a thread of its own.
    // Setting `dismissed` closes it within a moment, as if cancelled.
    [[nodiscard]] FileDialogs::Choice showFileWindow(const FileWindow& window, const CancellationToken& dismissed);

    // Waits for a file window's thread, from the UI thread: a window going
    // may need that thread's own windows to answer.
    void joinFileWindow(std::thread& thread);
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
