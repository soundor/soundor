# @soundor/vst3-runtime

## 0.8.0

### Minor Changes

- [#557](https://github.com/soundor/soundor/pull/557) [`2e8fdb2`](https://github.com/soundor/soundor/commit/2e8fdb24cddf0eb30ea2566a960ee87994aa8dec) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Build the VST3 adapter with Clang on Windows too (`clang-cl`). Source mode (`vst3Runtime({ engine: { mode: 'source' } })`) needs Clang there, beside Visual Studio's C++ tools, and `soundor doctor` checks it. The default mode needs nothing new.

### Patch Changes

- Updated dependencies [[`d51b0bb`](https://github.com/soundor/soundor/commit/d51b0bbea74b9878f117c1f3346e6277e57bccfb), [`2e8fdb2`](https://github.com/soundor/soundor/commit/2e8fdb24cddf0eb30ea2566a960ee87994aa8dec)]:
  - @soundor/engine@0.19.0
  - @soundor/runtime-sdk@0.26.4

## 0.7.3

### Patch Changes

- [#550](https://github.com/soundor/soundor/pull/550) [`9015f36`](https://github.com/soundor/soundor/commit/9015f36860d6656adbed2c86e691ff89128469e3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Plugin builds now also find notices named `ThirdPartyNotices.txt`, `ThirdPartyNoticeText.txt`, `CopyrightNotice.txt`, `THIRD-PARTY-LICENSE`, `MIT-LICENSE` or `UNLICENSE` in npm packages and crates. The `soundor` and `@soundor/devtools-client` packages carry their own `LICENSE`, and the WebGL declarations carry Khronos' notice.

  A font license no longer hides a missing code license in the same package. Builds report missing UI manifests and missing VST3 engine and SDK notices.

- Updated dependencies [[`c8b6b7a`](https://github.com/soundor/soundor/commit/c8b6b7ad05eff65b317d1f1475ca56d0c7a2a5be), [`9015f36`](https://github.com/soundor/soundor/commit/9015f36860d6656adbed2c86e691ff89128469e3), [`63c75fe`](https://github.com/soundor/soundor/commit/63c75fe1409de53510e8422a087cfdb4b1287b07)]:
  - @soundor/engine@0.18.0
  - @soundor/runtime-sdk@0.26.3

## 0.7.2

### Patch Changes

- Updated dependencies [[`1d26958`](https://github.com/soundor/soundor/commit/1d26958bef83f92e9283fceed44b95fec8802e98)]:
  - @soundor/vst3-host@0.4.0
  - @soundor/runtime-sdk@0.26.2

## 0.7.1

### Patch Changes

- [#542](https://github.com/soundor/soundor/pull/542) [`ce5616f`](https://github.com/soundor/soundor/commit/ce5616f260db21a56c14118a6df7ff6b0ae6c983) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Large state is saved and restored: a plugin whose state holds more than 100,000 values in all no longer loses it. The VST3 processor refused such state, so the host saved an older one, and neither runtime restored a document that large. The documented limits stay: 8 MiB, 64 levels and 100,000 elements in each array. `presets.list()` in a VST3 plugin also works with any number of presets.

- [#541](https://github.com/soundor/soundor/pull/541) [`8499180`](https://github.com/soundor/soundor/commit/849918018e1f362fc418d5c6bab6ef66d5097b35) Thanks [@dm-balakin](https://github.com/dm-balakin)! - VST3 plugins with many parameters, or with deeply nested `format` and `parse` expressions, load: the adapter no longer refuses a plugin descriptor of more than 100,000 JSON values (which about 270 `float32` parameters with a `format` and a `parse` could reach), and it reads expressions as deep as the config accepts.
- Updated dependencies []:
  - @soundor/runtime-sdk@0.26.1

## 0.7.0

### Minor Changes

- [#528](https://github.com/soundor/soundor/pull/528) [`e2b4817`](https://github.com/soundor/soundor/commit/e2b48178e3b99a852bcfeee3967a54775c5bc0ea) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The audio processor can read enum state. A state field whose type is an enum, or an array of one with a `maxLength`, may be declared `audio: true`, and `ctx.state` has it as the enum in `soundor::types` that the controller already uses:

  ```ts
  types: { FftSize: { enum: ['fft2048', 'fft4096', 'fft8192'] } },
  state: { fftSize: { type: 'FftSize', default: 'fft4096', audio: true } },
  ```

  ```rust
  let size = match ctx.state.fft_size {
      FftSize::Fft2048 => 2048,
      FftSize::Fft4096 => 4096,
      FftSize::Fft8192 => 8192,
  };
  ```

  Saved projects and presets are unchanged: they keep the value's name. Nullable enums, structs and strings still cannot be audio state.

- [#535](https://github.com/soundor/soundor/pull/535) [`9317a0b`](https://github.com/soundor/soundor/commit/9317a0bd788352779eb2c5050a1f91aa2d8886a3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Audition a preset: the user hears it, and the plugin's settings stay as they are.

  ```ts
  presets.audition.start({ source: 'factory', id: 'warm' });
  presets.audition.start(state.compareOther.get()!, { name: 'B' }); // or a `preset` value
  presets.audition.stop();
  ```

  The processor gets the preset's parameters and state in `ctx.params` and `ctx.state`, with no code of its own. The controls, the host, automation, saved projects, History, the selection and `modified` keep the plugin's settings. An audition ends with `stop()`, a load, an edit of a value it replaces, a restored project, or when the editor that started it closes. Offline renders ignore it.

  In React, `useAudition(presets)` returns what plays. The Rust controller has the same in `ctx.presets` (`start_audition()`, `start_audition_value()`, `stop_audition()`, `audition()`), and a hook, `audition_changed`, to load what the processor cannot get from its state, such as a file. DevTools shows an active audition.

- [#534](https://github.com/soundor/soundor/pull/534) [`28e376c`](https://github.com/soundor/soundor/commit/28e376c3448714f1f661dd30c593ff7593dd19cd) Thanks [@dm-balakin](https://github.com/dm-balakin)! - State can hold presets, for A/B compare, slots and saved versions. A field of the new type `preset` (also `preset?`, `preset[]`, and in a struct) keeps a copy of what presets carry, saved with the project:

  ```ts
  state: {
    compareOther: { type: 'preset?', default: null },
    slots: { type: 'preset[]', maxLength: 8, default: [] },
  },
  ```

  `soundor:presets` makes and sets the values: `capture()` returns the current sound, `read(ref)` a preset's, and `apply(value, options?)` sets one as `load()` does, so switching sides in a `history.transaction()` is one undo step. The Rust controller has the same in `ctx.presets`, with `soundor::PresetValue`.

  Each value is stamped with its schema version, and the plugin's `migrate` runs on every older one after it ran on the project. **A `migrate` step on a project must leave the presets inside it alone.** `Document::preset(schema)` makes one from state an earlier release kept another way. One that fails to migrate is read as far as it fits, and reported with the new reason `'not migrated'`.

  In the VST3 runtime, `state.onRestored()` and `state.lastRestore()` now have the whole report, as documented (`savedVersion`, `currentVersion`, `newer`, `migrated`, `migrationError` and `preserved` were missing), and a preset's `metadata` can no longer come with another preset's member names.

- [#529](https://github.com/soundor/soundor/pull/529) [`4b0d8c5`](https://github.com/soundor/soundor/commit/4b0d8c56d206bdc281e1c47226dfaf094f8ede8b) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The audio processor knows whether an editor is open, and visible, so that it can skip work only a display needs (an analyzer's FFT, a scope's points):

  ```rust
  if ctx.editors.visible() {
      self.analyze(ctx);
  }
  ```

  `ctx.editors.open()` and `ctx.editors.visible()` are plain values for all the instance's editors together, the same throughout a block. An offline render may have no editor, so the output must not depend on them. In tests, `TestProcessor` has `open_editor()`, `hide_editor()` and `close_editor()`.

  The processor's ABI is now version 3: rebuild the plugin's Rust library. A runtime of its own passes the flags with `RustProcessor::setEditors()`, from `ControllerServices::editorsChanged()`, or with `setEditors()` of the web engine's processor node.

- [#526](https://github.com/soundor/soundor/pull/526) [`918302a`](https://github.com/soundor/soundor/commit/918302a4dce7b4a83084c7121c93b019574ad5bb) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Restoring a project now sets instance and editor state declared `preset: 'reset'` back to its default, as loading one of the plugin's presets does. A band solo, for example, ends when the user loads a preset from the DAW's own menu, or when a DAW undo restores the plugin's state. The reset is in place before `onRestored` listeners and the controller's `restored` run, and in Rust tests `TestController::restored()` does it too. Persistent state still comes from the project, and other instance and editor state keeps its value.

### Patch Changes

- [#527](https://github.com/soundor/soundor/pull/527) [`f9b446c`](https://github.com/soundor/soundor/commit/f9b446c703a41d033aad44c2d2941e1d7b01e7b3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Fixed a crash of the host process as it exits on Linux, after it unloaded a plugin whose UI had called an async native method (pluginval reported success, then ended with exit code 139). The engine no longer closes the system libraries it loads (libX11, libXi, libxkbcommon, libxcb): closing one while the process exits could unmap the plugin that was doing so. They stay loaded until the host exits.
- Updated dependencies [[`7ecf2bf`](https://github.com/soundor/soundor/commit/7ecf2bf124936f0ecfc2478cf135d1a7cf955b3a), [`e2b4817`](https://github.com/soundor/soundor/commit/e2b48178e3b99a852bcfeee3967a54775c5bc0ea), [`f9b446c`](https://github.com/soundor/soundor/commit/f9b446c703a41d033aad44c2d2941e1d7b01e7b3), [`9317a0b`](https://github.com/soundor/soundor/commit/9317a0bd788352779eb2c5050a1f91aa2d8886a3), [`28e376c`](https://github.com/soundor/soundor/commit/28e376c3448714f1f661dd30c593ff7593dd19cd), [`4b0d8c5`](https://github.com/soundor/soundor/commit/4b0d8c56d206bdc281e1c47226dfaf094f8ede8b), [`918302a`](https://github.com/soundor/soundor/commit/918302a4dce7b4a83084c7121c93b019574ad5bb)]:
  - soundor@0.26.0
  - @soundor/engine@0.17.0
  - @soundor/runtime-sdk@0.26.0

## 0.6.0

### Minor Changes

- [#516](https://github.com/soundor/soundor/pull/516) [`bfcf7e4`](https://github.com/soundor/soundor/commit/bfcf7e4add1589a41b2fef5e912d51e2b461fff9) Thanks [@dm-balakin](https://github.com/dm-balakin)! - **Breaking:** the Rust controller's ABI is version 5. Update `soundor` and the runtime packages together, then rebuild the plugin; no source changes are needed.

  The Rust controller knows the plugin's editors and its own lifecycle. `ctx.editors()`, `ctx.editor(id)`, `ctx.editor_count()`, `ctx.is_editor_visible()` and `ctx.is_editor_focused()` say which editors are open, each an `Editor` with its `id`, `visible`, `focused`, `size` and `view_size`; `editor.request_size(900, 600)?` asks the host for a size as the UI's `requestEditorSize()` does. New optional hooks of `Controller`: `initialized`, `shutdown`, `preset_loaded`, `editor_opened`, `editor_closed`, `editor_visibility_changed`, `editor_focus_changed` and `editor_geometry_changed`. They do not depend on the UI's JavaScript. In Rust tests, `TestController` opens, changes and closes editors (`TestEditor`) and loads presets.

- [#518](https://github.com/soundor/soundor/pull/518) [`e5e9702`](https://github.com/soundor/soundor/commit/e5e97025cb804a426cb2bf204a40671d6c425f3c) Thanks [@dm-balakin](https://github.com/dm-balakin)! - State fields have a `lifetime`, and parameters and state a third preset behavior, `preset: 'reset'`. Both are optional, and the defaults are what existed: persistent state outside presets, and parameters in them.

  - `lifetime: 'instance'` keeps a value as long as the plugin instance, and `'editor'` from the first editor opening to the last one closing, which returns it to its default. Neither is saved with the project or in presets. The runtime applies them from the editors it has open, for the UI, the Rust controller and the processor (`audio: true`) alike.
  - `preset: 'reset'` leaves a value out of presets and sets it to its default each time one loads, before the controller's `preset_loaded`. The reset of a parameter or of persistent state is in the load's History entry.
  - History records instance state only when its own edit asks, and never editor state.

  In the VST3 runtime, every open editor of an instance now hears of state changes: before, only the one opened last did.

  In the VST3 runtime, restoring a project clears History, as documented and as in the web runtime: before, undo could bring back values from before the restore.

### Patch Changes

- Updated dependencies [[`bfcf7e4`](https://github.com/soundor/soundor/commit/bfcf7e4add1589a41b2fef5e912d51e2b461fff9), [`e5e9702`](https://github.com/soundor/soundor/commit/e5e97025cb804a426cb2bf204a40671d6c425f3c)]:
  - soundor@0.25.0
  - @soundor/engine@0.16.0
  - @soundor/runtime-sdk@0.25.0

## 0.5.0

### Minor Changes

- [#511](https://github.com/soundor/soundor/pull/511) [`da14c5d`](https://github.com/soundor/soundor/commit/da14c5d994ce6960aaf5b683624e440d68e064ca) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `openFiles({ types, multiple })` of `soundor:fs` lets the user pick files for the plugin to read, in the system's window (the browser's, on the web): each has a `name`, a `size`, `text()` and `bytes()`, never a path. It works in response to user input only, resolves to `null` when the user cancelled, and rejects with a `TypeError` when a file is of none of `types`. A file that changed or went since it was picked, or is larger than 1 GiB, rejects with a `NotReadableError` when read. In tests, `testHost.answerOpenFiles()` says what the user picks, and the Driver's `answerFileWindow()` takes several paths.

- [#510](https://github.com/soundor/soundor/pull/510) [`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `saveFile({ name, data })` of `soundor:fs` asks the user where to save a file and writes it there: in the system's window natively (`NSSavePanel`, Windows' Save As dialog, the desktop portal's or else zenity's or kdialog's on Linux), as a download in the browser. It works in response to user input only, and resolves to the file's name, or to `null` when the user cancelled. In tests, `testHost.savedFiles()` lists the files and `testHost.answerSaveFile()` says what the user does; the Driver's and `launchPlugin()`'s `answerFileWindow()` answer the window of a real plugin.

### Patch Changes

- Updated dependencies [[`da14c5d`](https://github.com/soundor/soundor/commit/da14c5d994ce6960aaf5b683624e440d68e064ca), [`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991), [`9ee8d0a`](https://github.com/soundor/soundor/commit/9ee8d0a4fc0970b75c594eadb6e0d69641f9e668), [`d466545`](https://github.com/soundor/soundor/commit/d466545cd1aa1076e76cbc543841ceebe83a6714), [`8ce18be`](https://github.com/soundor/soundor/commit/8ce18be83266973a16468c16e4c65183a7b87c45)]:
  - @soundor/engine@0.15.0
  - soundor@0.24.0
  - @soundor/runtime-sdk@0.24.0

## 0.4.0

### Minor Changes

- [#482](https://github.com/soundor/soundor/pull/482) [`bc48208`](https://github.com/soundor/soundor/commit/bc48208b9bdca92391d5a6d77345a08980f846f3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Editors with `resizable: true` now scale the UI by default, keeping the opening layout and asking the host to preserve its aspect ratio. To keep the previous reflow behavior, set `editor: { resizable: true, resize: 'layout' }`. Editors are still fixed-size unless they opt into resizing.

- [#483](https://github.com/soundor/soundor/pull/483) [`ccbe0b1`](https://github.com/soundor/soundor/commit/ccbe0b1432846f9a63b76ebcc6f763539c7cf53a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `openURL()` and `Link` open the user's default browser.

### Patch Changes

- [#477](https://github.com/soundor/soundor/pull/477) [`4733da3`](https://github.com/soundor/soundor/commit/4733da3690e1330c5d5fbf29ca86e963adaf16eb) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A project without a Rust library (`lib/Cargo.toml`) is told to start from create-soundor-app or see the Rust processor guide, rather than to run `soundor gen`, which no longer creates one.
- Updated dependencies [[`ccbe0b1`](https://github.com/soundor/soundor/commit/ccbe0b1432846f9a63b76ebcc6f763539c7cf53a), [`4733da3`](https://github.com/soundor/soundor/commit/4733da3690e1330c5d5fbf29ca86e963adaf16eb)]:
  - @soundor/engine@0.14.0
  - soundor@0.23.0
  - @soundor/runtime-sdk@0.23.0

## 0.3.3

### Patch Changes

- Updated dependencies [[`c720bf1`](https://github.com/soundor/soundor/commit/c720bf17c3bf7dd8dbcfa6aa7701856c40a9a510)]:
  - @soundor/engine@0.13.2
  - @soundor/runtime-sdk@0.22.2

## 0.3.2

### Patch Changes

- Updated dependencies []:
  - @soundor/runtime-sdk@0.22.1

## 0.3.1

### Patch Changes

- Updated dependencies [[`b4b8b81`](https://github.com/soundor/soundor/commit/b4b8b81458e9019494674a2dba67bd38dec5f83a)]:
  - @soundor/engine@0.13.1

## 0.3.0

### Minor Changes

- [#457](https://github.com/soundor/soundor/pull/457) [`7d39211`](https://github.com/soundor/soundor/commit/7d39211d545ad9536df9a02401695ba69962732d) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Source mode builds the engine and the adapter with Clang on Linux, the only compiler they build with: `clang` and `clang++` unless `CC` and `CXX` name another, and `soundor doctor` checks them. Prebuilt mode is unchanged: it compiles nothing and links with the system's `c++`, GCC's or Clang's. The adapter's X11 window no longer looks up libX11's functions through a pointer that may be null, which broke the Release build with GCC.

- [#438](https://github.com/soundor/soundor/pull/438) [`8693e5a`](https://github.com/soundor/soundor/commit/8693e5ab117761a242cc2400aa42929228030aba) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A saved project that no longer fits the plugin's declarations loads as far as it can instead of being rejected whole. Unknown parameters, state fields and struct members are ignored; a missing parameter or field takes its default and a missing struct member its type's zero value; numbers out of range are clamped, parameters off their step grid snapped, fractions for integer types rounded, arrays longer than their `maxLength` truncated; an unknown choice or enum value, or a value of the wrong type, takes the default. Unknown snapshot envelope keys are ignored. Only a document that is not a Soundor snapshot is still rejected. The VST3 adapter and `@soundor/core` (the Web runtime and the test runtime) follow the same rules, checked against one corpus.

  Each restore reports what it replaced and ignored: `state.onRestored` listeners receive the report, `state.lastRestore()` returns the last one, React's `useLastRestore(state)` re-renders with it, and a Rust controller receives it in the new `Controller::restored(ctx, report)` (a default method that does nothing), also when it is created after the restore. Testing Library's `testState.restore(document)` restores a saved document in a test and returns the report; `TestController::restored` runs the hook in Rust tests.

  Breaking: the Rust controller ABI is version 3 (the `soundor_controller_restored` export). Rebuild a plugin's `lib/` with `soundor build`; a runtime refuses a controller built for version 2. `lastRestore` is now a reserved state field name.

- [#450](https://github.com/soundor/soundor/pull/450) [`4a3aa9b`](https://github.com/soundor/soundor/commit/4a3aa9bfe345266b12c1d56248fd89f8cf1d0e72) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `soundor:presets` names presets by ref, `{ source: 'factory' | 'user', id }`, and has one list: `presets.list()` returns every preset with its `ref`, `name` and `metadata`, and `presets.load(ref, options)` loads one. `presets.getSnapshot()` (and `usePresetSelection`) returns `{ selected, name, modified, missing }`. Factory presets take `metadata`, the plugin's own JSON object about them (at most 16 KiB), which Soundor returns and gives no meaning.

  The selection is saved with the instance: saved documents carry `"preset"` (`{ source, id, name }`, or `null` for none) and restore it exactly, so a project whose view settings changed comes back with its preset. A selected preset that is no longer in the list keeps its saved name and is `missing`. A document without a selection (saved earlier) selects the first factory preset its values match, as before. Documents also carry `"kind"` (`project`; a `preset` document, one of the plugin's preset files, is never restored as an instance) and `"plugin"` (its id and release).

  The Rust controller's `ctx.presets` has the same list, loads and selection: `list()`, `load(&PresetRef)`, `load_recorded(&PresetRef, label)` and `selection()`.

  Breaking: `presets.factory.list()`, `presets.factory.load(id)` and the selection's `factoryId` are gone, with no aliases: use `presets.list()`, `presets.load({ source: 'factory', id })` and `selected`. The Rust controller's `ctx.presets.ids()` and `load(id)` became `list()` and `load(&PresetRef::factory(id))`. The controller ABI 4 replaces the presets callback: rebuild `lib/` with `soundor build`. The basic example's `presetName` state became a session note.

- [#433](https://github.com/soundor/soundor/pull/433) [`a77e339`](https://github.com/soundor/soundor/commit/a77e33978528d110d11ea9ea53e48572b6a2969c) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Factory presets are no longer the VST3 plugin's program list. The root unit has no program list and the plugin no program-change parameter, so a host's program selector no longer lists or loads them; the plugin's UI does, through `soundor:presets`. A program list identified presets by index, showed only their names, and could make hosts take MIDI Program Change for themselves: Program Change now always reaches the plugin's MIDI handler. Projects saved with the program list still load. A host's own presets (`.vstpreset` files) save and restore the whole state, as before.

- [#438](https://github.com/soundor/soundor/pull/438) [`74850f4`](https://github.com/soundor/soundor/commit/74850f41791aec6aec2e9996fc7cfa80ee14336f) Thanks [@dm-balakin](https://github.com/dm-balakin)! - What a saved document depends on is declared in `schema`: `version` (an integer, 1 when omitted), `types` (the structs and enums the state uses), `parameterGroups`, `parameters` and `state`. `native.types` keeps the types only native methods, events and streams use. The two share one namespace: native methods may use schema types, while the state and the schema's types may only use `schema.types`. Each mistake is reported where it is, with where the type goes. The resolved config runtimes receive keeps its shape, with `schemaVersion` and every type in `native.types`.

  Every saved document carries the schema version it was written with (`"schema"`; a document without it is version 1). One of an older version is first rewritten by the plugin's Rust `migrate` function, named as `soundor::export!`'s third argument and editing a `soundor::Document`, in the VST3 runtime natively and in the Web runtime from the plugin's WebAssembly. One of a newer version, saved by a later release, loads as far as it can and is saved as it was until the first edit. The restore report adds `savedVersion`, `currentVersion`, `newer`, `migrated`, `migrationError` and `preserved`. A new docs page, Schema versions and migration, says when to bump the version and how to test a migration.

  Breaking: top-level `parameters`, `parameterGroups` and `state`, and state types declared in `native.types`, are config errors naming their place in `schema`. Move them into `schema` (and the state's types into `schema.types`). The controller ABI 3 adds `soundor_controller_migrate`: rebuild `lib/` with `soundor build`.

- [#450](https://github.com/soundor/soundor/pull/450) [`da03297`](https://github.com/soundor/soundor/commit/da0329704cae6f25d61a74a193715f23fcb300ef) Thanks [@dm-balakin](https://github.com/dm-balakin)! - User presets: `soundor:presets` saves the user's own presets, which every instance of the plugin lists after the factory ones. `presets.save({ name, metadata })` saves what presets carry and selects the new preset; `overwrite(ref, details)`, `rename(ref, name)` and `delete(ref)` change one; `export(ref)` returns any preset as `{ fileName, text }` and `import(text)` adds one, refusing another plugin's; `reveal()` opens the preset folder; `refresh()` reads the files again.

  Each user preset is a file: UTF-8 JSON, a preset document (`"kind": "preset"`) stamped with the plugin, its release and the schema version, holding only what presets carry, with its name and metadata. A file an earlier release wrote is migrated and loads as far as it fits, as projects do. Natively the files are in `Documents/<vendor>/<plugin name>/Presets`; in the browser, in IndexedDB. Instances share them: another instance's changes are listed within a second natively, at once in another tab. The config's `userPresets.extension` sets their extension, `.preset.json` by default.

  The Rust controller's `ctx.presets` adds `save`, `overwrite`, `rename`, `delete` and `export`. Testing Library's `testPresets` reads and writes the user's preset files in a test, which are in memory.

- [#460](https://github.com/soundor/soundor/pull/460) [`c204066`](https://github.com/soundor/soundor/commit/c20406606cc118dfe59ff77a657a9c56be1cc49b) Thanks [@dm-balakin](https://github.com/dm-balakin)! - On Windows, source mode builds the engine and the adapter with Ninja, as on Linux and macOS, unless `CMAKE_GENERATOR` names another generator. It sets up MSVC's environment from Visual Studio's `vcvars64.bat`, so no developer prompt is needed. Visual Studio's "C++ CMake tools for Windows" component, part of "Desktop development with C++", provides Ninja, and `soundor doctor` now checks for Ninja on Windows too. Plugins are linked with the `link.exe` that `SOUNDOR_MSVC_VERSION` names, when it is set.

### Patch Changes

- [#461](https://github.com/soundor/soundor/pull/461) [`4cc9445`](https://github.com/soundor/soundor/commit/4cc944517cc8e4b811f8c66eb56537d2e18c39db) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Run `soundor doctor` Rust checks in the project root so they use the same Rust
  toolchain as the build, even from a subdirectory or with `--config`. Skip the
  web runtime's WebAssembly target check when `lib/Cargo.toml` is absent.
- Updated dependencies [[`7d39211`](https://github.com/soundor/soundor/commit/7d39211d545ad9536df9a02401695ba69962732d), [`4cc9445`](https://github.com/soundor/soundor/commit/4cc944517cc8e4b811f8c66eb56537d2e18c39db), [`069a272`](https://github.com/soundor/soundor/commit/069a2720cd2cabd71c25d5b3f621951670eacb3e), [`8693e5a`](https://github.com/soundor/soundor/commit/8693e5ab117761a242cc2400aa42929228030aba), [`2ced11d`](https://github.com/soundor/soundor/commit/2ced11d833182290e0c3ea0a0df368dfd4437987), [`4a3aa9b`](https://github.com/soundor/soundor/commit/4a3aa9bfe345266b12c1d56248fd89f8cf1d0e72), [`e5f0311`](https://github.com/soundor/soundor/commit/e5f0311577a6fa7cf2fc00f1327b95d2b45f9f5e), [`74850f4`](https://github.com/soundor/soundor/commit/74850f41791aec6aec2e9996fc7cfa80ee14336f), [`da03297`](https://github.com/soundor/soundor/commit/da0329704cae6f25d61a74a193715f23fcb300ef), [`a761bf7`](https://github.com/soundor/soundor/commit/a761bf79331cdf4be5c92e2634ba42b7e1b31249), [`c204066`](https://github.com/soundor/soundor/commit/c20406606cc118dfe59ff77a657a9c56be1cc49b), [`c204066`](https://github.com/soundor/soundor/commit/c20406606cc118dfe59ff77a657a9c56be1cc49b)]:
  - @soundor/engine@0.13.0
  - soundor@0.22.0
  - @soundor/runtime-sdk@0.22.0
  - @soundor/vst3-host@0.3.0

## 0.2.1

### Patch Changes

- [#411](https://github.com/soundor/soundor/pull/411) [`a666ac6`](https://github.com/soundor/soundor/commit/a666ac66281a256200ecbc1163074ca51412e89d) Thanks [@dm-balakin](https://github.com/dm-balakin)! - An editor opened again no longer starts the GPU device's threads and the engine's own again. A process that opened and closed a plugin's editor all session (as a DAW does) grew with every open, because the memory each opening's threads had freed stayed in glibc arenas the next ones did not use: reported at about 180 MB over 60 opens of a WebGL editor on Linux.

  - The GPU device the editors share (ANGLE's display, its worker threads, and the driver's device and threads) is kept when the last editor closes, until the plugin is unloaded, and so is the device WebGL uses where the editor composites on the CPU (`SOUNDOR_RENDERER=cpu`), which was made for each runtime. It is still made when an editor first opens, never when the plugin loads. A device a GPU reset lost is not given to the next editor.
  - On Linux, the editors' accessibility (AT-SPI) work runs on one thread the plugin keeps, `soundor-a11y`, instead of one per editor, and file and storage work on one, `soundor-files`, instead of one per runtime. A runtime's teardown still waits until what it wrote is written.
  - The VST3 adapter ends them when the host unloads the plugin (`ModuleExit`, `ExitDll` or `bundleExit`), through the engine's new `platform::releaseModuleResources()`.

  Hermes's threads (its collector and time-limit monitor) still start with each editor's runtime, and Mesa's swapchain threads with each window.

- Updated dependencies [[`a666ac6`](https://github.com/soundor/soundor/commit/a666ac66281a256200ecbc1163074ca51412e89d), [`8518428`](https://github.com/soundor/soundor/commit/851842840dcb5f0c3b34f3dd1d50c6b09c495102), [`fa075ce`](https://github.com/soundor/soundor/commit/fa075ce7b067bc1e4847f94f70d59673b07026d6)]:
  - @soundor/engine@0.12.1
  - @soundor/runtime-sdk@0.21.1

## 0.2.0

### Minor Changes

- [#397](https://github.com/soundor/soundor/pull/397) [`9268fba`](https://github.com/soundor/soundor/commit/9268fbad89a8290280cdd295dcb1ba816ea1de88) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Every build now ships the third-party notices of what it contains, in a `licenses/` folder beside the plugin: the VST3 bundle's `Contents/Resources/licenses/` and the web build's `licenses/`, which the web host's panel links to. Besides the engine's and the VST3 SDK's notices, which the VST3 bundle already carried, it holds those of the npm packages in the UI bundle and on the web host page, the Rust crates the plugin links, Rust's standard library, and the project's own files that come with a license. Each component has a folder with its license files, `THIRD-PARTY-NOTICES.txt` has all of them in one file, and `licenses.json` lists them for tools. In the VST3 bundle, `licenses/soundor-engine/` is now `licenses/engine/` and `licenses/vst3sdk/` is `licenses/vst3-sdk/`.

  Soundor finds the notices from the build itself. A package file takes the license files nearest to it in its package, so a font next to its `OFL.txt` gets the OFL. Crates are the ones Cargo resolves for the build's target. A build fails when a component has no license text, naming it. The new `licenses` config option adds notices for what the build cannot see and replaces or drops the notice of a package or crate. `soundor licenses` lists what each runtime's build would ship, without building.

  Runtimes get an optional `licenses` phase, `LibraryBuildContext.notices()`, and the notices helpers in `@soundor/runtime-sdk`. The UI bundle writes `modules.json`, the files it kept after tree shaking. The engine's web artifact has `licenses`, and its WebAssembly archive carries Emscripten's and musl's notices too. The CLI's Rust SDK and the VST3 runtime's `soundor-vst3` crate ship a `LICENSE`.

  Packages whose own `dist` inlines npm packages now ship those packages' notices too. `@soundor/engine` puts them in `dist/licenses/`: its lowering (`@soundor/engine/native-module`) inlines Babel and what Babel uses. The engine's new `loweredCodeNotices()` returns the notice of Babel's helpers, which the lowering adds to the code it lowers, and the VST3 runtime ships that notice with every plugin. `@soundor/devtools-client` puts the notices of the React it inlines in `dist/licenses/` as well, and its header links to them. The VST3 host's release now refuses a platform package that lacks any of its four notices (VST3 SDK, SDL, Dear ImGui, Inter), and its README names all four.

### Patch Changes

- [#399](https://github.com/soundor/soundor/pull/399) [`3dfce54`](https://github.com/soundor/soundor/commit/3dfce5403ba27da505118f4a28e666b099253b61) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `soundor gen` no longer stamps the generated Rust SDK with the CLI's version: its manifest keeps `version = "0.0.0"`, so updating Soundor no longer rewrites a project's `lib/Cargo.lock`. Third-party notices still name the SDK at the CLI's version, from the new `ctx.lib.sdk` (its manifest and version) and `crateNotices`' `versions` option, which the VST3 runtime also uses for its own `soundor-vst3` crate.
- Updated dependencies [[`dd95f57`](https://github.com/soundor/soundor/commit/dd95f571502f6856d9711b6c7168e3839bd33381), [`9268fba`](https://github.com/soundor/soundor/commit/9268fbad89a8290280cdd295dcb1ba816ea1de88), [`3dfce54`](https://github.com/soundor/soundor/commit/3dfce5403ba27da505118f4a28e666b099253b61)]:
  - @soundor/engine@0.12.0
  - soundor@0.21.0
  - @soundor/runtime-sdk@0.21.0

## 0.1.1

### Patch Changes

- Updated dependencies [[`8282460`](https://github.com/soundor/soundor/commit/82824608da3c6749103f91f23f23a5def5224bd2), [`e151fd8`](https://github.com/soundor/soundor/commit/e151fd8d9050c572904e212d6ee4610d976af1c4), [`2c5b9a4`](https://github.com/soundor/soundor/commit/2c5b9a45444421085bb3ef66613a0c5560e42ad5), [`2526d5f`](https://github.com/soundor/soundor/commit/2526d5fa3e3653f4ed82d9f10308cbf97dc632bc), [`9ee70c5`](https://github.com/soundor/soundor/commit/9ee70c51428c98939957f3f2c96e458a32cbc141), [`3e6ba0d`](https://github.com/soundor/soundor/commit/3e6ba0d44e6e189480719c78251d12a3e09e5cbd), [`1c2355e`](https://github.com/soundor/soundor/commit/1c2355efc2bd49c78cfe09a66fd71199f8f2e5fc), [`94a9f00`](https://github.com/soundor/soundor/commit/94a9f0099afb95fd60a4a012b084e4e960b72be8), [`453d4fe`](https://github.com/soundor/soundor/commit/453d4fe5661821ff20aebed3d6267980dba71b34), [`20ef0ae`](https://github.com/soundor/soundor/commit/20ef0ae64464b11fbf444d9dd1fc6f0b1441b13c)]:
  - @soundor/engine@0.11.0
  - soundor@0.20.0
  - @soundor/runtime-sdk@0.20.0

## 0.1.0

### Minor Changes

- [#348](https://github.com/soundor/soundor/pull/348) [`4c20c74`](https://github.com/soundor/soundor/commit/4c20c74c6726bb34013368ee45d3421d25da1c1b) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `fetch()`, DevTools and pointer lock move into the engine, for every runtime:

  - **`fetch()` goes through the system's HTTP stack** (`platform::systemHttpClient()`): `NSURLSession` on macOS and iOS, WinHTTP on Windows, and on Linux the system's libcurl, loaded when first used (`libcurl.so.4`, else `libcurl-gnutls.so.4`), never linked and never bundled, so HTTPS is as current as the system keeps it, with HTTP/3 where the system's stack has it. Where Linux has no libcurl, `fetch()` rejects, saying so.
  - **The DevTools bridge is the engine's** (`debug::Bridge`), over the same HTTP stack, so the VST3 runtime's Debug builds connect to DevTools too, and `soundor build vst3 --debug` builds one.
  - **Pointer lock is the engine's** (`input::PointerLock`): the VST3 runtime supports `requestPointerLock()`, and CSS's `cursor: none` hides its cursor.
  - **The engine has one JSON implementation** (`soundor::json`, strict, numbers kept as written), which the DevTools protocol and the VST3 adapter share.
  - The VST3 runtime's `soundor doctor` checks for libcurl.

- [#349](https://github.com/soundor/soundor/pull/349) [`13a089b`](https://github.com/soundor/soundor/commit/13a089bc715071d97990f1e2c478e3d4793513bb) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Publish `native.events` from the Rust controller through typed `ctx.events` publishers in VST3 and the browser. UI subscriptions still use `events.name.subscribe(callback)`.

  Regenerate and rebuild plugins with matching versions of the CLI and runtime for the updated controller contract.

- [#353](https://github.com/soundor/soundor/pull/353) [`5d8656d`](https://github.com/soundor/soundor/commit/5d8656de7ca6c98b3d31387c1b75160ef1d1bb23) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Open the plugin in the Soundor VST3 host automatically during `soundor dev vst3`.
  Install `@soundor/vst3-host` as a required peer dependency. The editor reloads UI
  edits in place and reopens after successful Rust rebuilds.

- [#356](https://github.com/soundor/soundor/pull/356) [`826ca2a`](https://github.com/soundor/soundor/commit/826ca2a9aade4834eac2d1e8e20405b52059e7b1) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The VST3 runtime now builds plugins on macOS (Apple silicon or Intel, for macOS 12 or later) and on Windows x64, as well as on Linux. Each platform builds for itself. The editor is an NSView on macOS and a child HWND on Windows. On both, the editor and the Rust controller run on a timer of the host's UI thread. macOS bundles are signed as the last build step. Windows plugins link the static C runtime with MSVC's `link.exe`, which the build finds with `vswhere`. The package ships prebuilt adapters for all three platforms.

- [#346](https://github.com/soundor/soundor/pull/346) [`2f0dd59`](https://github.com/soundor/soundor/commit/2f0dd59c87a607cb2190427ac2b50141511eba4d) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `@soundor/vst3-runtime`: Linux VST3 plugins without JUCE. A prebuilt,
  generic VST3 adapter (Steinberg's VST3 SDK 3.8.1) hosts the Soundor engine
  and the project's Rust processor and controller; `soundor build vst3` links
  them into a `.vst3` bundle, with no C++ compiled per plugin. The Rust SDK's
  controller now reads and edits `int8`, `uint8`, `int16`, `uint16` and
  `uint32` parameters (they failed to compile before).

### Patch Changes

- [#352](https://github.com/soundor/soundor/pull/352) [`e74a5cb`](https://github.com/soundor/soundor/commit/e74a5cb65971af3c00184d2c98e60911c7f347a6) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Use the engine's native text clipboard on Linux, Windows and Apple platforms. The direct VST3 editor now exchanges clipboard text with the Linux desktop.

- [#355](https://github.com/soundor/soundor/pull/355) [`e94e1c3`](https://github.com/soundor/soundor/commit/e94e1c3f642d5e3e5025a9075f43da561039e879) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A change to persistent state now tells the host its project is modified: VST3's `setDirty`. A host's restore does not. The VST3 runtime also no longer declares its component distributable, since the component and its controller must share a process. After a restore it tells the host to read the parameters back. When the UI, the controller or History selects a factory preset, the host's program selector now follows.

- [#357](https://github.com/soundor/soundor/pull/357) [`4a8f6a1`](https://github.com/soundor/soundor/commit/4a8f6a1ecaf26e9a3c3dc54c2727dbf495eae0b2) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Remove the JUCE runtime: `@soundor/vst3-runtime` builds the same plugins as VST3s on Linux, macOS and Windows, without JUCE, CMake or C++ compiled per plugin. Replace `juceRuntime({ ... })` with `vst3Runtime()` in `soundor.config.ts` and `@soundor/juce-runtime` with `@soundor/vst3-runtime` (and its peer `@soundor/vst3-host`) in `package.json`; `soundor dev vst3` and `soundor build vst3` replace their `juce` forms, and builds go to `.soundor/dist/vst3/`. There are no AU or Standalone builds.

  `create-soundor-app` offers the VST3 and web runtimes. The engine's WebGL codegen is `pnpm --filter @soundor/engine gen:webgl`.

- [#358](https://github.com/soundor/soundor/pull/358) [`eddafd8`](https://github.com/soundor/soundor/commit/eddafd8cc98ce028ca971bf3b467f1c721194b00) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The VST3 runtime's prebuilt adapters are a GitHub release of their own, like the engine's archives, instead of being in the npm package. The package carries `artifacts/manifest.json`, and a build downloads the adapter for its platform and variant once into the Soundor cache (`vst3-adapters/`), checking its SHA-256 and size. `SOUNDOR_VST3_ADAPTER_MANIFEST` names another manifest. `@soundor/engine/archives` exposes the engine's cache and archive installer for this.

- [#354](https://github.com/soundor/soundor/pull/354) [`16eeecf`](https://github.com/soundor/soundor/commit/16eeecf571da7894d172f902f83d3c718fb141d8) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The editor runs on the engine's `editor::Editor`, the engine's shared editor:

  - An editor with `resize: 'layout'` and a maximum size keeps its layout at the maximum, centred (`fit: 'contain'`), or covers the view and reports the maximum as its safe area (`fit: 'cover'`), when a host makes it larger.
  - On the GPU, a resize presents at the new size at once instead of on the next frame.
  - `requestEditorSize()` is available only when the size limits allow another size.
  - Debug builds show the `SOUNDOR_SHOW_RENDERER=1` badge.

- [#350](https://github.com/soundor/soundor/pull/350) [`d42e9bd`](https://github.com/soundor/soundor/commit/d42e9bd6e4428c3853ff626777b5392946cd149e) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Expose the VST3 host name, track metadata, processing mode, loop bounds, and SMPTE timecode through `soundor:host` when the host provides them. Report sample precision as `float32`.

  Keep the in-process link alive so the editor can read the processor's audio settings and transport.

- [#357](https://github.com/soundor/soundor/pull/357) [`4a8f6a1`](https://github.com/soundor/soundor/commit/4a8f6a1ecaf26e9a3c3dc54c2727dbf495eae0b2) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A new instance, and a restored project, select the first factory preset their parameters and state match, as the web runtime and the tests' simulated runtime do; before, nothing was selected until a preset was loaded, so `usePresetSelection()` and the host's program list showed none.

- [#360](https://github.com/soundor/soundor/pull/360) [`ff33bd7`](https://github.com/soundor/soundor/commit/ff33bd71b8d33ca3f8920a5f6a25f887daa63a27) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The adapter builds with GCC without warnings, as source mode may build it on Linux.

- [#351](https://github.com/soundor/soundor/pull/351) [`7e64784`](https://github.com/soundor/soundor/commit/7e647849b2b552b9d111243396e4b0796149f7d0) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Report dynamic VST3 tail duration from Rust with `ctx.report_tail_seconds(seconds)` in `prepare()` or `process()`. VST3 hosts read the latest report when they query the processor. A fixed tail continues to use the configured duration.

- [#359](https://github.com/soundor/soundor/pull/359) [`ded85dd`](https://github.com/soundor/soundor/commit/ded85ddb840c59b24df299a646d08a89eaff3313) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Source mode for the VST3 runtime: `vst3Runtime({ engine: { mode: 'source' } })` builds the engine and the VST3 adapter on the machine with CMake (Ninja, or Visual Studio on Windows, and a C++20 compiler) instead of downloading their releases. Both builds go into the Soundor cache once per package version (`engine-source/`, `vst3-adapter-source/`), and `soundor doctor` checks CMake and Ninja in this mode. The package now carries the adapter's sources (`native/`). `engine({ mode: 'source' })` builds an installed package's native engine, and in the other modes an installed package still never compiles. `@soundor/engine/archives` also exports `withLock`.

  `soundor doctor` on Windows now also checks that the linker's library paths have the Windows SDK and the static C runtimes (`kernel32.lib`, `libucrt.lib`, `libcmt.lib`). Visual Studio can have the C++ tools without an SDK, so this tells you what to add in the Visual Studio Installer. A Windows build gives the same message before linking, instead of `link.exe`'s "cannot open file 'kernel32.lib'".

- Updated dependencies [[`e74a5cb`](https://github.com/soundor/soundor/commit/e74a5cb65971af3c00184d2c98e60911c7f347a6), [`01cc052`](https://github.com/soundor/soundor/commit/01cc0522b20fe89ad4a2ca398a23334c747c742a), [`4c20c74`](https://github.com/soundor/soundor/commit/4c20c74c6726bb34013368ee45d3421d25da1c1b), [`4a8f6a1`](https://github.com/soundor/soundor/commit/4a8f6a1ecaf26e9a3c3dc54c2727dbf495eae0b2), [`13a089b`](https://github.com/soundor/soundor/commit/13a089bc715071d97990f1e2c478e3d4793513bb), [`eddafd8`](https://github.com/soundor/soundor/commit/eddafd8cc98ce028ca971bf3b467f1c721194b00), [`2f0dd59`](https://github.com/soundor/soundor/commit/2f0dd59c87a607cb2190427ac2b50141511eba4d), [`7e64784`](https://github.com/soundor/soundor/commit/7e647849b2b552b9d111243396e4b0796149f7d0), [`ded85dd`](https://github.com/soundor/soundor/commit/ded85ddb840c59b24df299a646d08a89eaff3313)]:
  - @soundor/engine@0.10.0
  - soundor@0.19.0
  - @soundor/runtime-sdk@0.19.0
