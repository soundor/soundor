#pragma once

// The `soundor:*` modules the VST3 runtime installs in each editor's
// JavaScript context, beside the engine's own (ui, parameters, history,
// midi, host, storage, fs): written once here and driven by the
// descriptor, never generated per plugin.
//
// - soundor:state: one object per field (get, set, beginGesture, endGesture,
//   subscribe) and onRestored, converting between JavaScript values and the
//   field's canonical JSON by its type, with the generated bindings' rules
//   (64-bit integers as bigints, deeply frozen values, the same errors).
// - soundor:presets: the factory presets (list, load), the settings as
//   values (capture, read, apply), the selection (getSnapshot, subscribe),
//   the audition (start, stop, get, subscribe), which ends with the context
//   that started it.
// - soundor:native: the Rust controller's methods, the declared streams
//   (fed by the processor when it shares this process), the declared events
//   (which only C++ publishes, so nothing ever arrives here).

#include <soundor/js/Context.h>

namespace soundor::vst3
{
    class Controller;
    class Presets;
    class StateSchema;

    namespace modules
    {
        namespace js = soundor::js;

        void installState(js::Context& context, Controller& controller);
        void dispatchState(js::Context& context);
        void installPresets(js::Context& context, Presets& presets, const StateSchema& schema);
        void dispatchPresets(js::Context& context);
        // Nothing when the plugin declares no native API.
        void installNative(js::Context& context, Controller& controller);
    } // namespace modules
} // namespace soundor::vst3
