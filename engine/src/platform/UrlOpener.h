#pragma once

#include <soundor/Abi.h>

// Private to soundor_runtime: what systemUrlOpener() (UrlOpener.cpp) asks of
// each system.

#include <soundor/Config.h>

#include <optional>
#include <string>
#include <string_view>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    // Whether `url` starts with a scheme the system may be handed: http:,
    // https: or mailto: (case-insensitively).
    [[nodiscard]] bool isOpenableUrl(std::string_view url) noexcept;

    // Hands `url` to the system and waits until it took it (on the opener's
    // background thread): nothing, or why the system did not take it. One
    // file per system: apple/OpenUrl.mm, linux/OpenUrl.cpp,
    // windows/OpenUrl.cpp; UrlOpener.cpp's elsewhere.
    [[nodiscard]] std::optional<std::string> openWithSystem(const std::string& url);
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
