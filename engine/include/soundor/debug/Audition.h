#pragma once

// What plays instead of the plugin's own settings, as DevTools shows it
// (Plugin.getAudition): the processing then differs from the controls. The
// runtime's adapter says it, through editor::Editor::Options::audition.

#include <soundor/Abi.h>

#include <functional>
#include <optional>
#include <string>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::debug
{
    struct Audition
    {
        struct Ref
        {
            // "factory" or "user", and the preset's id there.
            std::string source;
            std::string id;
            bool operator==(const Ref&) const = default;
        };
        // The preset, or none for a plain value.
        std::optional<Ref> ref;
        std::optional<std::string> name;
        bool operator==(const Audition&) const = default;
    };

    // The audition now, if there is one: asked every tick, on the UI thread.
    using AuditionSource = std::function<std::optional<Audition>()>;
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::debug
