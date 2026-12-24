#pragma once

// A plugin instance's saved state: the document the VST3 component writes in
// getState() (the host keeps it in its project) and reads back in setState(),
// and which the controller reads in setComponentState().
//
// One format, so a snapshot means the same thing in every runtime:
//
//   {"version":1,"kind":"project","schema":2,"plugin":{"id":"…","version":"1.0.0"},
//    "preset":{"source":"factory","id":"warm","name":"Warm"},
//    "parameters":{"gain":0.5,"mode":"warm","on":true},"state":{...}}
//
// "preset" is the selected preset (null for none); a document without one
// (written before it was saved) has its selection inferred. A "preset"
// kind document is one of the plugin's preset files, which a host never
// restores: it is refused.
//
// a boolean parameter as a boolean, a choice as its option's value, a number
// as a number; persistent state as its canonical values.
//
// A document that no longer fits the plugin's declarations loads as far as
// it can, by the rules every runtime shares (@soundor/core's restoreSnapshot):
// a missing, mistyped or unknown value takes its default, a number out of
// range is clamped and one off the step grid snapped, state is repaired as
// StateSchema::read() says, and what the plugin no longer declares is
// ignored; the report says what was replaced and ignored. Envelope keys this
// version does not know are ignored. Only what is not a Soundor document is
// refused.
//
// A document carries the schema version it was written with ("schema"; 1
// when absent). One older than the plugin's is first rewritten by the
// plugin's migrate function, when it has one; one newer is read as far as it
// can be, and the component saves it as it was until the first edit.
//
// A `preset` value in the state is a preset document of its own, with the
// schema version it was written with: after the document, each older one goes
// through the same migrate function. One that fails is read as it is, and
// does not affect the rest.

#include "Descriptor.h"
#include "State.h"

#include <soundor/processor/RustController.h>

#include <functional>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace soundor::vst3
{
    struct StateDocument
    {
        // Plain values, in the config's order.
        std::vector<double> parameters;
        // Canonical JSON by field name: every persistent field, and the
        // instance and editor state a restore resets (`preset: 'reset'`), at
        // its default. The rest of it keeps its value.
        std::map<std::string, std::string> state;
        // What reading it replaced and ignored.
        RestoreReport report;
        // The saved selection's canonical JSON ("null" for none), or nullopt
        // when the document has none this version reads.
        std::optional<std::string> preset;
    };

    // `preset` is the selection's JSON (Presets::savedJson()); empty
    // leaves it out, as for a restored document that had none.
    [[nodiscard]] std::string writeStateDocument(const Plugin& plugin, const StateSchema& schema,
                                                 std::span<const double> parameters,
                                                 const std::map<std::string, std::string>& state,
                                                 std::string_view preset = {});
    // The plugin's migrate function: a document written with schema `from`,
    // rewritten (processor::migrateDocument with the linked functions).
    using Migrate = std::function<processor::Migration(std::uint32_t from, std::string_view document)>;

    // The linked Rust library's migrate function, as readStateDocument takes it.
    [[nodiscard]] processor::Migration migrateDocument(std::uint32_t from, std::string_view document);

    // The schema version `document` was written with: 1 without one. Throws
    // std::invalid_argument when it is not an integer from 1.
    [[nodiscard]] std::uint32_t documentSchema(const json::Value& document);

    // Throws std::invalid_argument when `text` is not a Soundor document (not
    // JSON, not an object, an unknown version or schema, over the size limit).
    [[nodiscard]] StateDocument readStateDocument(const Plugin& plugin, const StateSchema& schema,
                                                  std::string_view text, const Migrate& migrate = {});
    // One of the plugin's preset files ("kind":"preset"), read as far as it
    // fits: only what presets carry (Plugin::presetParameters and
    // presetState), with its name and metadata.
    struct PresetDocument
    {
        std::optional<std::string> name;
        // A JSON object, as text.
        std::string metadata = "{}";
        // Plain values by parameter index.
        std::vector<std::pair<std::size_t, double>> parameters;
        // Canonical JSON by state field name.
        std::map<std::string, std::string> state;
    };

    // Throws std::invalid_argument when `text` is not a preset file of this
    // plugin (another plugin's, a project, not a Soundor document).
    [[nodiscard]] PresetDocument readPresetDocument(const Plugin& plugin, const StateSchema& schema,
                                                    std::string_view text, const Migrate& migrate = {});
    // `state` holds the fields presets carry, as canonical JSON; `metadata`
    // a JSON object as text.
    [[nodiscard]] std::string writePresetDocument(const Plugin& plugin, const StateSchema& schema,
                                                  std::string_view name, std::string_view metadata,
                                                  std::span<const std::pair<std::size_t, double>> parameters,
                                                  const std::map<std::string, std::string>& state);

    // A document's "preset" member as the selection's canonical JSON
    // ("null" for none), or nullopt when it is not one this version reads.
    [[nodiscard]] std::optional<std::string> savedPresetSelection(const json::Value& value);

    // Parameter values as documents hold them: a boolean, a choice's option
    // value or a number.
    [[nodiscard]] json::Value parameterJson(const parameters::Info& info, double plain);
    // The plain value of one, constrained; nullopt when it is not one of the
    // parameter's type.
    [[nodiscard]] std::optional<double> parameterPlain(const Plugin& plugin, std::size_t index,
                                                       const json::Value& value);
    // A document's "parameters" (null when it has none) into `out`, plain
    // values by index, for the parameters `indices` names: one missing or
    // unusable keeps the value `out` has, a number is constrained. What was
    // replaced, and every other id, goes in `report`, its path after `prefix`.
    void restoreParameters(const Plugin& plugin, std::span<const std::size_t> indices, const json::Value* saved,
                           const std::string& prefix, std::vector<double>& out, RestoreReport& report);

    // The defaults: every parameter's and field's.
    [[nodiscard]] StateDocument defaultStateDocument(const Plugin& plugin, const StateSchema& schema);
} // namespace soundor::vst3
