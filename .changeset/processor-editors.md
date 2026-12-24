---
'@soundor/engine': minor
'soundor': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
---

The audio processor knows whether an editor is open, and visible, so that it can skip work only a display needs (an analyzer's FFT, a scope's points):

```rust
if ctx.editors.visible() {
    self.analyze(ctx);
}
```

`ctx.editors.open()` and `ctx.editors.visible()` are plain values for all the instance's editors together, the same throughout a block. An offline render may have no editor, so the output must not depend on them. In tests, `TestProcessor` has `open_editor()`, `hide_editor()` and `close_editor()`.

The processor's ABI is now version 3: rebuild the plugin's Rust library. A runtime of its own passes the flags with `RustProcessor::setEditors()`, from `ControllerServices::editorsChanged()`, or with `setEditors()` of the web engine's processor node.
