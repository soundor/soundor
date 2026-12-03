#pragma once

// The plugin's presets (`soundor:presets`, and the Rust controller's): the
// descriptor's factory presets, complete over what presets carry, loaded
// through the parameters' and the state's own editors (so a load is told to
// the host and recorded in History, as one entry when asked), with the
// selection a History field of its own, so undoing a load restores it too.
//
// The selection is saved with the instance: the component writes it in its
// document ("preset"), and setComponentState() hands it back to restored().
// A document without one (older ones) selects the first factory preset its
// values match, as every runtime does (@soundor/core's Presets).

#include "Descriptor.h"
#include "ParameterHost.h"
#include "State.h"

#include <soundor/history/StateHistory.h>

#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace soundor::vst3
{
    // A preset's identity: its source ("factory" or "user") and its id there.
    struct PresetRef
    {
        std::string source;
        std::string id;
        bool operator==(const PresetRef&) const = default;
    };

    class Presets
    {
    public:
        struct Selection
        {
            std::optional<PresetRef> selected;
            // The selected preset's name; a missing one's saved name.
            std::string name;
            bool modified = false;
            bool missing = false;
            bool operator==(const Selection&) const = default;
        };

        Presets(const Plugin& plugin, std::span<const std::unique_ptr<ParameterEditor>> editors, StateStore& store,
                history::StateHistory& history);
        ~Presets();
        Presets(const Presets&) = delete;
        Presets& operator=(const Presets&) = delete;
        Presets(Presets&&) = delete;
        Presets& operator=(Presets&&) = delete;

        // Every preset, as JSON: [{"ref":{"source","id"},"name","metadata"}].
        [[nodiscard]] std::string listJson() const;
        // Changes whenever the list does.
        [[nodiscard]] std::uint64_t listRevision() const noexcept { return revision; }
        // Throws std::invalid_argument for a preset that is not in the list.
        void load(const PresetRef& preset, const history::Options& options = {});
        [[nodiscard]] Selection snapshot() const;
        [[nodiscard]] std::string snapshotJson() const;
        // The selection as a document saves it: null, or {"source","id","name"}.
        [[nodiscard]] std::string savedJson() const;
        [[nodiscard]] history::StateHistory& historyManager() { return manager; }
        // A restored document: the selection it saved ("preset", as JSON),
        // or, without one, the first factory preset its values match.
        void restored(const std::optional<std::string>& saved);
        // Called when the saved selection changes (not after a restore).
        void onSelectionChanged(std::function<void()> callback) { selectionChanged = std::move(callback); }
        // A Rust controller's presets operation (SoundorPresetOperation):
        // its JSON result. Throws std::invalid_argument for a bad request.
        std::string operation(std::uint32_t which, std::string_view input);

        // A preset ref from {"source","id"}; throws std::invalid_argument.
        [[nodiscard]] static PresetRef readRef(const json::Value& value);

    private:
        struct SelectionField;
        [[nodiscard]] const Preset* find(const PresetRef& preset) const;
        [[nodiscard]] bool matches(const Preset& preset) const;

        const Plugin& definition;
        std::span<const std::unique_ptr<ParameterEditor>> parameters;
        StateStore& state;
        history::StateHistory& manager;
        std::unique_ptr<SelectionField> selection;
        std::function<void()> selectionChanged;
        std::uint64_t revision = 0;
    };
} // namespace soundor::vst3
