---
'@soundor/core': minor
'@soundor/test-runtime': minor
'soundor': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
---

Restoring a project now sets instance and editor state declared `preset: 'reset'` back to its default, as loading one of the plugin's presets does. A band solo, for example, ends when the user loads a preset from the DAW's own menu, or when a DAW undo restores the plugin's state. The reset is in place before `onRestored` listeners and the controller's `restored` run, and in Rust tests `TestController::restored()` does it too. Persistent state still comes from the project, and other instance and editor state keeps its value.
