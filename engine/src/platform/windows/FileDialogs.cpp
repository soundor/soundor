// File windows on Windows: the shell's IFileDialog, on a thread of its own
// (COM apartment-threaded), so the host's window keeps drawing. It is owned
// by the host's window, which it stays above and which takes no input
// meanwhile.

#include "platform/FileDialogs.h"

#ifndef NOMINMAX
    #define NOMINMAX
#endif
#include <windows.h>
// After windows.h, which it needs.
#include <shobjidl.h>

#include <algorithm>
#include <filesystem>
#include <limits>
#include <string>
#include <string_view>
#include <thread>
#include <utility>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    namespace
    {
        std::wstring widen(const std::string& text)
        {
            if (text.empty() || text.size() > static_cast<std::size_t>(std::numeric_limits<int>::max()))
                return {};
            const int size = static_cast<int>(text.size());
            const int units = MultiByteToWideChar(CP_UTF8, 0, text.data(), size, nullptr, 0);
            if (units <= 0)
                return {};
            std::wstring wide(static_cast<std::size_t>(units), L'\0');
            MultiByteToWideChar(CP_UTF8, 0, text.data(), size, wide.data(), units);
            return wide;
        }

        // A suggested name the system takes: what it reserves becomes '_', as
        // in browsers.
        std::wstring suggested(const std::string& name)
        {
            std::wstring wide = widen(name);
            std::replace_if(
                wide.begin(), wide.end(), [](wchar_t c)
                { return c < 0x20 || std::wstring_view(L"<>:\"/\\|?*").find(c) != std::wstring_view::npos; }, L'_');
            return wide;
        }

        struct ComApartment
        {
            ComApartment() : result(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)) {}
            ~ComApartment()
            {
                if (SUCCEEDED(result))
                    CoUninitialize();
            }
            ComApartment(const ComApartment&) = delete;
            ComApartment& operator=(const ComApartment&) = delete;

            const HRESULT result;
        };

        template <typename Interface>
        struct ComPointer
        {
            ComPointer() = default;
            ~ComPointer()
            {
                if (pointer != nullptr)
                    pointer->Release();
            }
            ComPointer(const ComPointer&) = delete;
            ComPointer& operator=(const ComPointer&) = delete;
            Interface* operator->() const noexcept { return pointer; }

            Interface* pointer = nullptr;
        };

        FileDialogs::Failure failed(const char* what, HRESULT result)
        {
            char code[11] = {};
            constexpr char digits[] = "0123456789abcdef";
            code[0] = '0';
            code[1] = 'x';
            for (int i = 0; i < 8; ++i)
                code[2 + i] = digits[(static_cast<unsigned long>(result) >> (28 - 4 * i)) & 0xF];
            return { std::string(what) + " (" + code + ")" };
        }

        // The window this thread shows, for the timer that watches whether it
        // is dismissed: the dialog's own message loop runs it.
        struct Watched
        {
            IFileDialog* dialog = nullptr;
            const CancellationToken* dismissed = nullptr;
        };
        thread_local Watched watched;

        void CALLBACK watch(HWND, UINT, UINT_PTR, DWORD)
        {
            if (watched.dialog != nullptr && watched.dismissed->isCancelled())
                watched.dialog->Close(HRESULT_FROM_WIN32(ERROR_CANCELLED));
        }

        bool pathOf(IShellItem& item, FileDialogs::Files& files)
        {
            wchar_t* path = nullptr;
            if (FAILED(item.GetDisplayName(SIGDN_FILESYSPATH, &path)))
                return false;
            files.emplace_back(path);
            CoTaskMemFree(path);
            return true;
        }

        constexpr const char* noAnswer = "the system did not say what was chosen";
        constexpr const char* noFile = "what was chosen is not a file on this computer";

        FileDialogs::Choice savedFile(IFileDialog& dialog)
        {
            ComPointer<IShellItem> item;
            if (const HRESULT got = dialog.GetResult(&item.pointer); FAILED(got))
                return failed(noAnswer, got);
            FileDialogs::Files files;
            if (! pathOf(*item.pointer, files))
                return FileDialogs::Failure { noFile };
            return files;
        }

        FileDialogs::Choice openedFiles(IFileDialog& dialog)
        {
            ComPointer<IFileOpenDialog> opening;
            ComPointer<IShellItemArray> items;
            DWORD count = 0;
            HRESULT got = dialog.QueryInterface(IID_PPV_ARGS(&opening.pointer));
            if (SUCCEEDED(got))
                got = opening->GetResults(&items.pointer);
            if (SUCCEEDED(got))
                got = items->GetCount(&count);
            if (FAILED(got))
                return failed(noAnswer, got);
            FileDialogs::Files files;
            for (DWORD i = 0; i < count; ++i)
            {
                ComPointer<IShellItem> item;
                if (got = items->GetItemAt(i, &item.pointer); FAILED(got))
                    return failed(noAnswer, got);
                if (! pathOf(*item.pointer, files))
                    return FileDialogs::Failure { noFile };
            }
            return files;
        }
    } // namespace

    void* parentWindow(void* editor) noexcept
    {
        return editor != nullptr ? GetAncestor(static_cast<HWND>(editor), GA_ROOT) : nullptr;
    }

    FileDialogs::Choice showFileWindow(const FileWindow& window, const CancellationToken& dismissed)
    {
        const ComApartment apartment;
        const bool saving = window.kind == FileWindow::Kind::Save;
        ComPointer<IFileDialog> dialog;
        if (const HRESULT made = CoCreateInstance(saving ? __uuidof(FileSaveDialog) : __uuidof(FileOpenDialog), nullptr,
                                                  CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog.pointer));
            FAILED(made))
            return failed("the system could not make its file window", made);
        FILEOPENDIALOGOPTIONS options = 0;
        dialog->GetOptions(&options);
        options |= FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR;
        if (saving)
        {
            options |= FOS_OVERWRITEPROMPT;
            dialog->SetFileName(suggested(window.name).c_str());
        }
        else
        {
            options |= FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST;
            if (window.multiple)
                options |= FOS_ALLOWMULTISELECT;
            // It copies them, and matches patterns ignoring case.
            const std::wstring label = widen(typesLabel(window.types));
            std::wstring patterns;
            for (const std::string& type : window.types)
                patterns += (patterns.empty() ? L"*" : L";*") + widen(type);
            const COMDLG_FILTERSPEC filter { label.c_str(), patterns.c_str() };
            dialog->SetFileTypes(1, &filter);
        }
        dialog->SetOptions(options);

        if (dismissed.isCancelled())
            return FileDialogs::Files {};
        watched = { dialog.pointer, &dismissed };
        const UINT_PTR timer = SetTimer(nullptr, 0, 50, watch);
        const HRESULT shown = dialog->Show(static_cast<HWND>(window.parent));
        KillTimer(nullptr, timer);
        watched = {};
        if (shown == HRESULT_FROM_WIN32(ERROR_CANCELLED))
            return FileDialogs::Files {};
        if (FAILED(shown))
            return failed("the system could not show its file window", shown);
        return saving ? savedFile(*dialog.pointer) : openedFiles(*dialog.pointer);
    }

    void joinFileWindow(std::thread& thread)
    {
        // The dialog enables its owner as it goes, which the owner's thread,
        // this one, must answer.
        HANDLE handle = thread.native_handle();
        while (MsgWaitForMultipleObjects(1, &handle, FALSE, INFINITE, QS_SENDMESSAGE) == WAIT_OBJECT_0 + 1)
        {
            MSG message;
            PeekMessageW(&message, nullptr, 0, 0, PM_NOREMOVE);
        }
        thread.join();
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
