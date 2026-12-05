// openWithSystem() on Linux: GIO's default handler for the URL's scheme
// (x-scheme-handler/https, as xdg-open finds it), or, inside a sandbox
// (Flatpak, Snap), the XDG desktop portal's OpenURI, which asks the desktop.
// GIO launches the handler detached from the host's process.

#include "platform/UrlOpener.h"

#include <gio/gio.h>

#include <memory>
#include <optional>
#include <string>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    std::optional<std::string> openWithSystem(const std::string& url)
    {
        GError* error = nullptr;
        if (g_app_info_launch_default_for_uri(url.c_str(), nullptr, &error) != FALSE)
            return std::nullopt;
        const std::unique_ptr<GError, decltype(&g_error_free)> owned(error, g_error_free);
        if (owned == nullptr || owned->message == nullptr)
            return "the system found no application to open it";
        return std::string(owned->message);
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
