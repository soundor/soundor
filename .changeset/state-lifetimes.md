---
'soundor': minor
'@soundor/core': minor
'@soundor/config': minor
'@soundor/test-runtime': minor
'@soundor/engine': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
---

State fields have a `lifetime`, and parameters and state a third preset behavior, `preset: 'reset'`. Both are optional, and the defaults are what existed: persistent state outside presets, and parameters in them.

- `lifetime: 'instance'` keeps a value as long as the plugin instance, and `'editor'` from the first editor opening to the last one closing, which returns it to its default. Neither is saved with the project or in presets. The runtime applies them from the editors it has open, for the UI, the Rust controller and the processor (`audio: true`) alike.
- `preset: 'reset'` leaves a value out of presets and sets it to its default each time one loads, before the controller's `preset_loaded`. The reset of a parameter or of persistent state is in the load's History entry.
- History records instance state only when its own edit asks, and never editor state.

In the VST3 runtime, every open editor of an instance now hears of state changes: before, only the one opened last did.

In the VST3 runtime, restoring a project clears History, as documented and as in the web runtime: before, undo could bring back values from before the restore.
