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
//
// User presets are the files of a PresetFolder, read through
// readPresetDocument() (migrated, and as far as they fit) and kept in
// memory, so that loading one is synchronous like loading a factory preset.
// Saving, renaming and deleting one writes the folder at once.
//
// An audition plays a preset, or a `preset` value, in place of the plugin's
// settings, which stay as they are: only the processor is told what replaces
// them (auditionMessage(), Processor.h). It ends by itself with a load, an
// edit of a value it replaces (History's commits: never the host's
// automation), a restore, its preset deleted, and its editor closed.

#include "Descriptor.h"
#include "ParameterHost.h"
#include "PresetFolder.h"
#include "State.h"
#include "StateDocument.h"

#include <soundor/history/StateHistory.h>

#include <chrono>
#include <functional>
#include <memory>
#include <optional>
#include <set>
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
        // A preset as a file.
        struct Exported
        {
            std::string fileName;
            std::string text;
        };

        struct Selection
        {
            std::optional<PresetRef> selected;
            // The selected preset's name; a missing one's saved name.
            std::string name;
            bool modified = false;
            bool missing = false;
            bool operator==(const Selection&) const = default;
        };

        // What plays in place of the plugin's settings.
        struct Audition
        {
            // The preset, or none for a plain value.
            std::optional<PresetRef> ref;
            // Its name, or the one the value was started with.
            std::optional<std::string> name;
            // Its values, as a `preset` value.
            json::Value value;
        };
        // A write of the Rust controller's, while it lives: it ends no audition.
        class ControllerWrite
        {
        public:
            explicit ControllerWrite(Presets& presets) noexcept : owner(presets) { ++owner.controllerWrites; }
            ~ControllerWrite() { --owner.controllerWrites; }
            ControllerWrite(const ControllerWrite&) = delete;
            ControllerWrite& operator=(const ControllerWrite&) = delete;
            ControllerWrite(ControllerWrite&&) = delete;
            ControllerWrite& operator=(ControllerWrite&&) = delete;

        private:
            Presets& owner;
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
        // What presets carry as it is now, and the selection, as a `preset`
        // value (StateSchema::presetValue()).
        [[nodiscard]] json::Value capture() const;
        // A preset's values, as one, without loading it; throws as load().
        [[nodiscard]] json::Value read(const PresetRef& preset) const;
        // Sets a `preset` value as load() sets a preset, and the selection to
        // the value's; onLoaded() is not told. Throws std::invalid_argument
        // for what is not one.
        void apply(const json::Value& value, const history::Options& options = {});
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
        // Called after each load(), once its values are in place: in a
        // transaction, when that commits, with the last preset it loaded.
        // Never for a restore, an undo or a save.
        void onLoaded(std::function<void(const PresetRef&)> callback) { presetLoaded = std::move(callback); }

        // Plays a preset, or a `preset` value, from now on, instead of what
        // played. `owner` is what started it (an editor's JavaScript context;
        // null for the Rust controller), whose end is the audition's
        // (endAuditionOf()). Throws std::invalid_argument for a preset not in
        // the list, what is no value, and without an open editor.
        void startAudition(const PresetRef& preset, const void* owner);
        void startAudition(const json::Value& value, std::optional<std::string> name, const void* owner);
        void endAudition();
        void endAuditionOf(const void* owner);
        [[nodiscard]] const std::optional<Audition>& audition() const noexcept { return playing; }
        // {"ref","name","value"} as JSON, or "null".
        [[nodiscard]] std::string auditionJson() const;
        // Changes whenever the audition does.
        [[nodiscard]] std::uint64_t auditionRevision() const noexcept { return auditions; }
        // What the processor plays, as JSON: null for the plugin's own
        // settings, or {"parameters":[[index, plain]...],"state":{...},
        // "settling"}. Settling: the audition is over, and `parameters` are
        // the plugin's own new values, on their way to the processor through
        // the host, which play until they arrive.
        [[nodiscard]] std::string auditionMessage() const;
        // Called when the audition starts, becomes another or ends.
        void onAuditionChanged(std::function<void()> callback) { auditionChanged = std::move(callback); }

        // The user's preset files, read now; without them (never called, or a
        // null folder), there are no user presets.
        void useFolder(std::unique_ptr<PresetFolder> folder, const StateSchema& schema, Migrate migrate = {});
        [[nodiscard]] bool userPresets() const noexcept { return files != nullptr; }
        [[nodiscard]] const PresetFolder* folder() const noexcept { return files.get(); }
        // Reads the user's preset files again: what another instance saved,
        // renamed or deleted.
        void refresh();
        // refresh(), when the folder changed, at most once a second.
        void refreshIfDue();

        // The user presets' operations: each throws std::invalid_argument for
        // a bad request (an unknown or factory preset, an invalid name) and
        // std::runtime_error when the folder cannot be written.
        // Saves what presets carry as a new user preset, and selects it.
        PresetRef save(std::string_view name, const std::optional<std::string>& metadata);
        // Replaces a user preset's values with the current ones (and its name
        // or metadata, when given), and selects it.
        PresetRef overwrite(const PresetRef& preset, const std::optional<std::string>& name,
                            const std::optional<std::string>& metadata);
        PresetRef rename(const PresetRef& preset, std::string_view name);
        // Selected, it stays selected, missing.
        void remove(const PresetRef& preset);
        // A preset file's text (another instance's export) as a user preset.
        PresetRef import(std::string_view text);
        [[nodiscard]] Exported exportPreset(const PresetRef& preset) const;
        void reveal() const;

        // A preset name as a file id (@soundor/core's presetFileId).
        [[nodiscard]] static std::string fileId(std::string_view name);

        // A Rust controller's presets operation (SoundorPresetOperation):
        // its JSON result. Throws std::invalid_argument for a bad request.
        std::string operation(std::uint32_t which, std::string_view input);

        // A preset ref from {"source","id"}; throws std::invalid_argument.
        [[nodiscard]] static PresetRef readRef(const json::Value& value);
        // {"source","id"}, as JSON.
        [[nodiscard]] static std::string writeRef(const PresetRef& preset);

    private:
        struct SelectionField;
        // The settings a preset or a value has, checked.
        struct Settings
        {
            std::vector<std::pair<std::size_t, double>> parameters;
            std::map<std::string, std::string> state;
        };
        struct UserPreset
        {
            Preset preset;
            std::string text;
        };
        [[nodiscard]] const Preset* find(const PresetRef& preset) const;
        [[nodiscard]] UserPreset& userPreset(const PresetRef& preset);
        // Writes a user preset (replacing `previous`, renamed when its name
        // changed) and puts it in the list.
        PresetRef store(const UserPreset* previous, std::string_view name, const std::string& metadata,
                        std::optional<std::string> text, bool select, const PresetDocument* values);
        // Writes what presets carry, resets what a load resets, and selects.
        void write(const std::vector<std::pair<std::size_t, double>>& values,
                   const std::map<std::string, std::string>& fields, const std::string& selected,
                   const std::string& label, bool recorded);
        // A `preset` value of these.
        [[nodiscard]] json::Value value(const std::vector<std::pair<std::size_t, double>>& values,
                                        const std::map<std::string, std::string>& fields, json::Value selected) const;
        [[nodiscard]] std::vector<std::pair<std::size_t, double>> currentParameters() const;
        [[nodiscard]] std::map<std::string, std::string> currentState() const;
        void selectPreset(const PresetRef& preset, const std::string& name);
        // What `value`, a checked `preset` value, sets.
        [[nodiscard]] Settings settings(const json::Value& value) const;
        // Plays `next` with `replaced` in place of the plugin's settings, and
        // what a load resets at its default.
        void play(Audition next, Settings replaced);
        // Ends the audition; `arriving` are the plugin's own new values.
        void stopPlaying(std::vector<std::pair<std::size_t, double>> arriving);
        // A commit of History changed these fields.
        void committed(const std::set<std::string>& ids, bool replayed);
        // The user presets changed: what plays goes on with its new values,
        // name and ref (`renamed`, when it was `previous`), or ends when it
        // is gone.
        void followAudition(const std::optional<PresetRef>& previous = {},
                            const std::optional<PresetRef>& renamed = {});
        void tellAudition();
        void sortUser();
        [[nodiscard]] bool matches(const Preset& preset) const;

        const Plugin& definition;
        std::span<const std::unique_ptr<ParameterEditor>> parameters;
        StateStore& state;
        history::StateHistory& manager;
        std::unique_ptr<SelectionField> selection;
        std::function<void()> selectionChanged;
        std::function<void(const PresetRef&)> presetLoaded;
        // The last preset loaded, until its transaction commits.
        std::optional<PresetRef> loaded;
        std::uint64_t revision = 0;
        std::optional<Audition> playing;
        const void* auditionOwner = nullptr;
        // What the processor plays instead of the plugin's own settings: the
        // audition's, or, once it ended, the values arriving.
        Settings playedSettings;
        std::uint64_t auditions = 0;
        std::size_t controllerWrites = 0;
        std::function<void()> auditionChanged;
        std::unique_ptr<PresetFolder> files;
        const StateSchema* schema = nullptr;
        Migrate migrateDocument;
        std::vector<UserPreset> user;
        std::chrono::steady_clock::time_point checked;
    };
} // namespace soundor::vst3
