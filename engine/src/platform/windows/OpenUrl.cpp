// openWithSystem() on Windows: the shell's `open` verb (ShellExecuteW), which
// opens the user's default browser or mail client. The shell wants COM on
// the calling thread, apartment-threaded and without OLE1 DDE.

#include "platform/UrlOpener.h"

#ifndef NOMINMAX
    #define NOMINMAX
#endif
#include <windows.h>
// After windows.h, which they need.
#include <objbase.h>
#include <shellapi.h>

#include <cstdint>
#include <limits>
#include <optional>
#include <string>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    namespace
    {
        std::wstring widen(const std::string& text)
        {
            if (text.empty() || text.size() > static_cast<std::size_t>(std::numeric_limits<int>::max()))
                return {};
            const int size = static_cast<int>(text.size());
            const int units = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), size, nullptr, 0);
            if (units <= 0)
                return {};
            std::wstring wide(static_cast<std::size_t>(units), L'\0');
            MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), size, wide.data(), units);
            return wide;
        }

        // COM for this (the opener's) thread, for as long as the thread runs.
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
    } // namespace

    std::optional<std::string> openWithSystem(const std::string& url)
    {
        static thread_local const ComApartment apartment;
        const std::wstring wide = widen(url);
        if (wide.empty())
            return "the URL is not valid UTF-8";
        // ShellExecuteW's result is greater than 32 on success.
        const auto result = reinterpret_cast<std::intptr_t>(
            ShellExecuteW(nullptr, L"open", wide.c_str(), nullptr, nullptr, SW_SHOWNORMAL));
        if (result > 32)
            return std::nullopt;
        switch (result)
        {
            case SE_ERR_NOASSOC:
            case SE_ERR_ASSOCINCOMPLETE:
                return "the system has no application to open it";
            case SE_ERR_ACCESSDENIED:
                return "the system denied access";
            case 0:
            case SE_ERR_OOM:
                return "the system is out of memory";
            default:
                return "the system could not open it (ShellExecute error " + std::to_string(result) + ")";
        }
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
