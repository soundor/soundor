---
'@soundor/core': minor
'@soundor/environment': minor
'soundor': minor
'@soundor/vitest': minor
'@soundor/engine': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
---

State can hold presets, for A/B compare, slots and saved versions. A field of the new type `preset` (also `preset?`, `preset[]`, and in a struct) keeps a copy of what presets carry, saved with the project:

```ts
state: {
  compareOther: { type: 'preset?', default: null },
  slots: { type: 'preset[]', maxLength: 8, default: [] },
},
```

`soundor:presets` makes and sets the values: `capture()` returns the current sound, `read(ref)` a preset's, and `apply(value, options?)` sets one as `load()` does, so switching sides in a `history.transaction()` is one undo step. The Rust controller has the same in `ctx.presets`, with `soundor::PresetValue`.

Each value is stamped with its schema version, and the plugin's `migrate` runs on every older one after it ran on the project. **A `migrate` step on a project must leave the presets inside it alone.** `Document::preset(schema)` makes one from state an earlier release kept another way. One that fails to migrate is read as far as it fits, and reported with the new reason `'not migrated'`.

In the VST3 runtime, `state.onRestored()` and `state.lastRestore()` now have the whole report, as documented (`savedVersion`, `currentVersion`, `newer`, `migrated`, `migrationError` and `preserved` were missing), and a preset's `metadata` can no longer come with another preset's member names.
