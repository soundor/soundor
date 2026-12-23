---
'soundor': minor
'@soundor/core': minor
'@soundor/engine': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
---

**Breaking:** the Rust controller's ABI is version 5. Update `soundor` and the runtime packages together, then rebuild the plugin; no source changes are needed.

The Rust controller knows the plugin's editors and its own lifecycle. `ctx.editors()`, `ctx.editor(id)`, `ctx.editor_count()`, `ctx.is_editor_visible()` and `ctx.is_editor_focused()` say which editors are open, each an `Editor` with its `id`, `visible`, `focused`, `size` and `view_size`; `editor.request_size(900, 600)?` asks the host for a size as the UI's `requestEditorSize()` does. New optional hooks of `Controller`: `initialized`, `shutdown`, `preset_loaded`, `editor_opened`, `editor_closed`, `editor_visibility_changed`, `editor_focus_changed` and `editor_geometry_changed`. They do not depend on the UI's JavaScript. In Rust tests, `TestController` opens, changes and closes editors (`TestEditor`) and loads presets.
