#pragma once

// A plugin instance's saved state: the document the VST3 component writes in
// getState() (the host keeps it in its project) and reads back in setState(),
// and which the controller reads in setComponentState().
//
// One format, so a snapshot means the same thing in every runtime:
//
//   {"version":1,"parameters":{"gain":0.5,"mode":"warm","on":true},"state":{...}}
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

#include "Descriptor.h"
#include "State.h"

#include <map>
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
        // Canonical JSON by field name.
        std::map<std::string, std::string> state;
        // What reading it replaced and ignored.
        RestoreReport report;
    };

    [[nodiscard]] std::string writeStateDocument(const Plugin& plugin, const StateSchema& schema,
                                                 std::span<const double> parameters,
                                                 const std::map<std::string, std::string>& state);
    // Throws std::invalid_argument when `text` is not a Soundor document (not
    // JSON, not an object, an unknown version, over the size limit).
    [[nodiscard]] StateDocument readStateDocument(const Plugin& plugin, const StateSchema& schema,
                                                  std::string_view text);
    // The defaults: every parameter's and field's.
    [[nodiscard]] StateDocument defaultStateDocument(const Plugin& plugin, const StateSchema& schema);
} // namespace soundor::vst3
