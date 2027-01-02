# @soundor/testing-library

## 0.26.4

### Patch Changes

- Updated dependencies []:
  - @soundor/test-runtime@0.26.4

## 0.26.3

### Patch Changes

- Updated dependencies []:
  - @soundor/test-runtime@0.26.3

## 0.26.2

### Patch Changes

- Updated dependencies []:
  - @soundor/test-runtime@0.26.2

## 0.26.1

### Patch Changes

- Updated dependencies []:
  - @soundor/test-runtime@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies [[`9317a0b`](https://github.com/soundor/soundor/commit/9317a0bd788352779eb2c5050a1f91aa2d8886a3), [`918302a`](https://github.com/soundor/soundor/commit/918302a4dce7b4a83084c7121c93b019574ad5bb)]:
  - @soundor/react@0.26.0
  - @soundor/test-runtime@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies [[`e5e9702`](https://github.com/soundor/soundor/commit/e5e97025cb804a426cb2bf204a40671d6c425f3c)]:
  - @soundor/test-runtime@0.25.0
  - @soundor/react@0.25.0

## 0.24.0

### Minor Changes

- [#511](https://github.com/soundor/soundor/pull/511) [`da14c5d`](https://github.com/soundor/soundor/commit/da14c5d994ce6960aaf5b683624e440d68e064ca) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `openFiles({ types, multiple })` of `soundor:fs` lets the user pick files for the plugin to read, in the system's window (the browser's, on the web): each has a `name`, a `size`, `text()` and `bytes()`, never a path. It works in response to user input only, resolves to `null` when the user cancelled, and rejects with a `TypeError` when a file is of none of `types`. A file that changed or went since it was picked, or is larger than 1 GiB, rejects with a `NotReadableError` when read. In tests, `testHost.answerOpenFiles()` says what the user picks, and the Driver's `answerFileWindow()` takes several paths.

- [#510](https://github.com/soundor/soundor/pull/510) [`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `saveFile({ name, data })` of `soundor:fs` asks the user where to save a file and writes it there: in the system's window natively (`NSSavePanel`, Windows' Save As dialog, the desktop portal's or else zenity's or kdialog's on Linux), as a download in the browser. It works in response to user input only, and resolves to the file's name, or to `null` when the user cancelled. In tests, `testHost.savedFiles()` lists the files and `testHost.answerSaveFile()` says what the user does; the Driver's and `launchPlugin()`'s `answerFileWindow()` answer the window of a real plugin.

### Patch Changes

- Updated dependencies [[`da14c5d`](https://github.com/soundor/soundor/commit/da14c5d994ce6960aaf5b683624e440d68e064ca), [`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991), [`9ee8d0a`](https://github.com/soundor/soundor/commit/9ee8d0a4fc0970b75c594eadb6e0d69641f9e668), [`d466545`](https://github.com/soundor/soundor/commit/d466545cd1aa1076e76cbc543841ceebe83a6714)]:
  - @soundor/test-runtime@0.24.0
  - @soundor/react@0.24.0

## 0.23.0

### Minor Changes

- [#483](https://github.com/soundor/soundor/pull/483) [`ccbe0b1`](https://github.com/soundor/soundor/commit/ccbe0b1432846f9a63b76ebcc6f763539c7cf53a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `openURL(url)` to `soundor:host`, which opens an `http:`, `https:` or `mailto:` URL outside the plugin in response to user input, and the `Link` primitive to `@soundor/react`: `<Link href="https://soundor.dev">soundor.dev</Link>`. In tests nothing opens: `testHost.openedURLs()` lists what was.

### Patch Changes

- Updated dependencies [[`ccbe0b1`](https://github.com/soundor/soundor/commit/ccbe0b1432846f9a63b76ebcc6f763539c7cf53a)]:
  - @soundor/react@0.23.0
  - @soundor/test-runtime@0.23.0

## 0.22.2

### Patch Changes

- Updated dependencies []:
  - @soundor/test-runtime@0.22.2

## 0.22.1

### Patch Changes

- Updated dependencies []:
  - @soundor/test-runtime@0.22.1

## 0.22.0

### Minor Changes

- [#438](https://github.com/soundor/soundor/pull/438) [`8693e5a`](https://github.com/soundor/soundor/commit/8693e5ab117761a242cc2400aa42929228030aba) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A saved project that no longer fits the plugin's declarations loads as far as it can instead of being rejected whole. Unknown parameters, state fields and struct members are ignored; a missing parameter or field takes its default and a missing struct member its type's zero value; numbers out of range are clamped, parameters off their step grid snapped, fractions for integer types rounded, arrays longer than their `maxLength` truncated; an unknown choice or enum value, or a value of the wrong type, takes the default. Unknown snapshot envelope keys are ignored. Only a document that is not a Soundor snapshot is still rejected. The VST3 adapter and `@soundor/core` (the Web runtime and the test runtime) follow the same rules, checked against one corpus.

  Each restore reports what it replaced and ignored: `state.onRestored` listeners receive the report, `state.lastRestore()` returns the last one, React's `useLastRestore(state)` re-renders with it, and a Rust controller receives it in the new `Controller::restored(ctx, report)` (a default method that does nothing), also when it is created after the restore. Testing Library's `testState.restore(document)` restores a saved document in a test and returns the report; `TestController::restored` runs the hook in Rust tests.

  Breaking: the Rust controller ABI is version 3 (the `soundor_controller_restored` export). Rebuild a plugin's `lib/` with `soundor build`; a runtime refuses a controller built for version 2. `lastRestore` is now a reserved state field name.

- [#455](https://github.com/soundor/soundor/pull/455) [`2ced11d`](https://github.com/soundor/soundor/commit/2ced11d833182290e0c3ea0a0df368dfd4437987) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `accessibilityState.multiselectable` for a `listbox` or `tablist` whose choices can be selected together: `aria-multiselectable` on the web, the multiselectable state on Linux (AT-SPI), and `Selection.CanSelectMultiple` with `AddToSelection`/`RemoveFromSelection` on Windows (UI Automation). Testing Library's role queries take a `multiselectable` option.

- [#450](https://github.com/soundor/soundor/pull/450) [`da03297`](https://github.com/soundor/soundor/commit/da0329704cae6f25d61a74a193715f23fcb300ef) Thanks [@dm-balakin](https://github.com/dm-balakin)! - User presets: `soundor:presets` saves the user's own presets, which every instance of the plugin lists after the factory ones. `presets.save({ name, metadata })` saves what presets carry and selects the new preset; `overwrite(ref, details)`, `rename(ref, name)` and `delete(ref)` change one; `export(ref)` returns any preset as `{ fileName, text }` and `import(text)` adds one, refusing another plugin's; `reveal()` opens the preset folder; `refresh()` reads the files again.

  Each user preset is a file: UTF-8 JSON, a preset document (`"kind": "preset"`) stamped with the plugin, its release and the schema version, holding only what presets carry, with its name and metadata. A file an earlier release wrote is migrated and loads as far as it fits, as projects do. Natively the files are in `Documents/<vendor>/<plugin name>/Presets`; in the browser, in IndexedDB. Instances share them: another instance's changes are listed within a second natively, at once in another tab. The config's `userPresets.extension` sets their extension, `.preset.json` by default.

  The Rust controller's `ctx.presets` adds `save`, `overwrite`, `rename`, `delete` and `export`. Testing Library's `testPresets` reads and writes the user's preset files in a test, which are in memory.

### Patch Changes

- Updated dependencies [[`8693e5a`](https://github.com/soundor/soundor/commit/8693e5ab117761a242cc2400aa42929228030aba), [`2ced11d`](https://github.com/soundor/soundor/commit/2ced11d833182290e0c3ea0a0df368dfd4437987), [`4a3aa9b`](https://github.com/soundor/soundor/commit/4a3aa9bfe345266b12c1d56248fd89f8cf1d0e72), [`74850f4`](https://github.com/soundor/soundor/commit/74850f41791aec6aec2e9996fc7cfa80ee14336f), [`da03297`](https://github.com/soundor/soundor/commit/da0329704cae6f25d61a74a193715f23fcb300ef)]:
  - @soundor/react@0.22.0
  - @soundor/test-runtime@0.22.0

## 0.21.1

### Patch Changes

- Updated dependencies [[`fa075ce`](https://github.com/soundor/soundor/commit/fa075ce7b067bc1e4847f94f70d59673b07026d6)]:
  - @soundor/test-runtime@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [[`dd95f57`](https://github.com/soundor/soundor/commit/dd95f571502f6856d9711b6c7168e3839bd33381)]:
  - @soundor/react@0.21.0
  - @soundor/test-runtime@0.21.0

## 0.20.0

### Minor Changes

- [#372](https://github.com/soundor/soundor/pull/372) [`9ee70c5`](https://github.com/soundor/soundor/commit/9ee70c51428c98939957f3f2c96e458a32cbc141) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Honor `accessibilityState.disabled` for pointer activation, wheel, keyboard and focus across runtimes. Disabled subtrees still receive hover, but lose focus and cancel active presses. Use `accessibilityState.readOnly` to describe a read-only value without blocking input such as a “Copy value” context menu.

- [#374](https://github.com/soundor/soundor/pull/374) [`453d4fe`](https://github.com/soundor/soundor/commit/453d4fe5661821ff20aebed3d6267980dba71b34) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `KeyboardEvent.code`, the physical key (`KeyS`, `Digit1`), in every runtime, so shortcuts such as Option+S on macOS or Shift+1 match whatever the key types. Natively it comes from the scan code, virtual key code or X11 keycode; Soundor Driver's keys and `user.keyboard` have the US key that types them.

  Add `accessibilityKeyShortcuts` (`accessibility.keyShortcuts`), the shortcuts that act on an element as `aria-keyshortcuts` writes them: `aria-keyshortcuts` on the web, UI Automation's `AcceleratorKey`, AT-SPI's `keyshortcuts` attribute, and the help text on macOS and iOS.

  Add `announce(message, { priority })` to `soundor:ui`, for a screen reader to speak what an action did: an ARIA live region on the web, UI Automation notification events, AT-SPI `object:announcement`, and AppKit's and UIKit's announcement notifications. `testView.announcements()` lists them in tests.

- [#371](https://github.com/soundor/soundor/pull/371) [`d220926`](https://github.com/soundor/soundor/commit/d2209263cf813d39ce03becf713403b5b343e3d2) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add stateful wheel, pen, multi-touch, and screen-reader actions to Testing Library. Wheel input uses held modifiers and honors scroll defaults; each pointer has its own capture; screen-reader actions check which actions the semantic element offers.

### Patch Changes

- Updated dependencies [[`2c5b9a4`](https://github.com/soundor/soundor/commit/2c5b9a45444421085bb3ef66613a0c5560e42ad5), [`1419666`](https://github.com/soundor/soundor/commit/14196666e67312c1344a926253ceb692d8d31efb), [`9ee70c5`](https://github.com/soundor/soundor/commit/9ee70c51428c98939957f3f2c96e458a32cbc141), [`453d4fe`](https://github.com/soundor/soundor/commit/453d4fe5661821ff20aebed3d6267980dba71b34), [`885400d`](https://github.com/soundor/soundor/commit/885400dce7fa7a057428db5ea291dc4a243fc74c), [`d220926`](https://github.com/soundor/soundor/commit/d2209263cf813d39ce03becf713403b5b343e3d2)]:
  - @soundor/test-runtime@0.20.0
  - @soundor/react@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies []:
  - @soundor/test-runtime@0.19.0
  - @soundor/react@0.19.0

## 0.18.0

### Minor Changes

- [#321](https://github.com/soundor/soundor/pull/321) [`bb8b0a0`](https://github.com/soundor/soundor/commit/bb8b0a051a150d6edb2ef1859fae66bc3169f09d) Thanks [@dm-balakin](https://github.com/dm-balakin)! - **Breaking:** native channels are now called native streams, so they are not confused with an audio buffer's channels. The behavior is unchanged: they still go from audio to the UI only, keep only the latest value, deliver at most one value per frame, and publish without locks or allocations.

  - Config: `native.channels` is now `native.streams`, and no method can be called `streams`.
  - UI: `import { streams } from 'soundor:native'`, typed `NativeStream<T>`.
  - Rust: `ctx.streams.peak.publish(…)`. `soundor::Streams`, `ValueStream`, `BufferStream` and `StreamElement` replace `Channels`, `ValueChannel`, `BufferChannel` and `ChannelElement`. `TestProcessor::stream()` and `stream_buffer()` replace `channel()` and `channel_buffer()`.
  - C++: `soundor::native::Streams` replaces `native::Channels`, and the processor's member is `nativeStreams`. The engine's `soundor/js/Streams.h` declares `js::ValueStream<T>` and `js::BufferStream<T>`, with `js::deliverStreams()`, `bind::connectStreams()` and `bind::installStreams()`. `TickStatistics::streams` replaces `TickStatistics::channels`.
  - Tests: `publishStream(name, value)` from `@soundor/testing-library` replaces `publishChannel()`.
  - Web: the generated contract exports `streams` to the project's `runtimes/web` code. `@soundor/engine/web`'s processor takes `streams` and reports changes through `onStreams`.

  The Rust processor's binary interfaces keep their layout and their WebAssembly export names (`soundor_wasm_channel_*`), so the processor ABI version is unchanged.

### Patch Changes

- [#301](https://github.com/soundor/soundor/pull/301) [`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Clean up lint warnings and update callback references after React commits, keeping installed listeners stable.
- Updated dependencies [[`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65), [`78f82f2`](https://github.com/soundor/soundor/commit/78f82f2a881ce4c5e88208823acf34e83ffa114e), [`a718364`](https://github.com/soundor/soundor/commit/a718364b0d93b117d542629fec11458c6995021f), [`c15667d`](https://github.com/soundor/soundor/commit/c15667dee72d1d70cb3bf8c19275791fd5fc93a6), [`bb8b0a0`](https://github.com/soundor/soundor/commit/bb8b0a051a150d6edb2ef1859fae66bc3169f09d), [`84678d1`](https://github.com/soundor/soundor/commit/84678d157ca75d9cfa125d784c0ad07df3c7a5a6), [`dbb5055`](https://github.com/soundor/soundor/commit/dbb5055d43ebdff4a6fd2c62050561375124c05f), [`49d772d`](https://github.com/soundor/soundor/commit/49d772db72626e65523d33e39df3b1b4982d0e01)]:
  - @soundor/react@0.18.0
  - @soundor/test-runtime@0.18.0

## 0.17.1

### Patch Changes

- [#298](https://github.com/soundor/soundor/pull/298) [`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Publish all packages through npm trusted publishing with GitHub Actions OIDC.
- Updated dependencies [[`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee)]:
  - @soundor/test-runtime@0.17.1

## 0.17.0

### Minor Changes

- [#252](https://github.com/soundor/soundor/pull/252) [`3275981`](https://github.com/soundor/soundor/commit/32759813fd8c6ef0f59fa10f7d2c2dc6e2f291a3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Double clicks: `soundor:ui` declares the `dblclick` event and `PointerEvent.detail` (which click of a series a `click` is, as the platform counts them), and `@soundor/react` nodes take `onDoubleClick` and `onDoubleClickCapture`. The test runtime counts a press as its `detail` says (1 by default) and fires `dblclick` after a second click; Testing Library adds `user.dblClick()` and `fireEvent.dblClick()`, and `user.pointer` presses take a `detail`. Soundor Driver adds `locator.dblclick()`, `pointer.dblclick()` and a `clickCount` option for `pointer.down()` and `pointer.click()` (`Input.dispatchPointer`'s `clickCount`), and `soundor driver dblclick`.

- [#281](https://github.com/soundor/soundor/pull/281) [`0354f73`](https://github.com/soundor/soundor/commit/0354f730087bbde8a2f7ad34ca7595c373c20c20) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Native channels: `native.channels` declares values the plugin's native code keeps publishing and the UI shows the latest of, each one number (`peak: { type: 'float32' }`) or a buffer of up to `maxLength` numbers (`spectrum: { type: 'buffer<float32>', maxLength: 512 }`). `soundor:native` exports them as `channels`: `get()` is the latest value received (undefined before the first, the value published last when a UI opens), and `subscribe((value, sequence) => …)` hears of each newer one, at most once a frame, `sequence` counting the publications so a gap is how many were skipped. `get` and `subscribe` work unbound, so `useSyncExternalStore(channels.peak.subscribe, channels.peak.get)` works. A method can no longer be called `channels`. In tests, `publishChannel(name, value)` from `@soundor/testing-library` publishes a value.

- [#280](https://github.com/soundor/soundor/pull/280) [`27a3303`](https://github.com/soundor/soundor/commit/27a330313c40db624ef897111a5ab37a320f3ea0) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Native events: `native.events` declares what the plugin's native code tells its UI, each event with the fields of its value (`presetLoaded: { path: 'string', preset: 'Preset?' }`, `ready: {}`), of the same types as arguments. `soundor:native` exports them as `events`: `events.presetLoaded.subscribe(({ path, preset }) => …)` returns a function that unsubscribes. Subscribers run on the UI thread after the publishing call returns, in the order published, and receive only events published after they subscribed; a UI holds at most 1024 undelivered events and drops newer ones. A method can no longer be called `events`. In tests, `emitNative(name, value)` from `@soundor/testing-library` publishes one to the UI's subscribers.

- [#258](https://github.com/soundor/soundor/pull/258) [`553d8c4`](https://github.com/soundor/soundor/commit/553d8c430aab0c1e620dbd9d9be62448d41982f6) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Parameters with Soundor's own semantics. `parameters` is a record keyed by each parameter's stable id, with the types `float32`, `int8`…`uint32`, `boolean` and `choice` (options `{ value, label }`, their values inferred without `as const`, defaults and repeated options type errors); `int64`, `uint64` and `float64` are refused, as hosts carry parameters as 32-bit floats. A parameter declares its `access` (`automatable`, `manual`, `readOnly`), its `mapping` (`linear`, `log`, `power`, `symmetricPower`, or a custom pair of expressions), a `step`, a `unit`, and `format` and `parse` written with the new `@soundor/expression` builder. Validation resolves each one into typed expressions (`ParameterSemantics`) that runtimes compile, and checks defaults, steps, custom mappings and format/parse round trips. `soundor:parameters` adds `format()`, `parse()`, `toNormalized()` and `fromNormalized()`, and refuses writes to read-only parameters. `@soundor/expression` is a typed, JSON-serializable expression language with C++ and JavaScript compilers of identical semantics; the SDK re-exports it as `@soundor/runtime-sdk/expression`. The test runtime and Testing Library run the same compiled behavior, and `testParameters.set` sets read-only parameters as the processing does.

- [#288](https://github.com/soundor/soundor/pull/288) [`02d06a8`](https://github.com/soundor/soundor/commit/02d06a814f8fb77b2fd8fa78f73d0c8edc809ebd) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add boolean `soundor:ui` isVisible()/subscribeVisibility() and isFocused()/subscribeFocus() APIs so plugins can react to editor visibility and keyboard focus across runtimes. Add test runtime setters and Testing Library editor helpers. The analyzer example pauses its UI subscriptions while hidden.

### Patch Changes

- Updated dependencies [[`0ada0c5`](https://github.com/soundor/soundor/commit/0ada0c58f97b5a60ae76299895e98b0592051624), [`3275981`](https://github.com/soundor/soundor/commit/32759813fd8c6ef0f59fa10f7d2c2dc6e2f291a3), [`a54e1da`](https://github.com/soundor/soundor/commit/a54e1da16a93c0097789c8e9e974632f4b12526c), [`496fe62`](https://github.com/soundor/soundor/commit/496fe623abcf179945db4b2df92f873cf399bb87), [`0354f73`](https://github.com/soundor/soundor/commit/0354f730087bbde8a2f7ad34ca7595c373c20c20), [`27a3303`](https://github.com/soundor/soundor/commit/27a330313c40db624ef897111a5ab37a320f3ea0), [`553d8c4`](https://github.com/soundor/soundor/commit/553d8c430aab0c1e620dbd9d9be62448d41982f6), [`14b7be0`](https://github.com/soundor/soundor/commit/14b7be04bb0262c6359ba08aac2087315f72d71f), [`67ffaac`](https://github.com/soundor/soundor/commit/67ffaacba3038901877563c40af773dfc2122e7d), [`02d06a8`](https://github.com/soundor/soundor/commit/02d06a814f8fb77b2fd8fa78f73d0c8edc809ebd), [`61798d1`](https://github.com/soundor/soundor/commit/61798d199d6c5a32d1f8118fba4f67184e280a13), [`553076d`](https://github.com/soundor/soundor/commit/553076ddfee437804ce959495d967af8bd9081d2)]:
  - @soundor/react@0.17.0
  - @soundor/test-runtime@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [[`ede9005`](https://github.com/soundor/soundor/commit/ede90051c20216a7543fcf0b8336f3bf8630eec5), [`1b4e0a0`](https://github.com/soundor/soundor/commit/1b4e0a056f32ad976429aa4b5be39fc52651c757), [`2daa8a0`](https://github.com/soundor/soundor/commit/2daa8a0a47aa8413d4e2d50fed3660e095080762), [`ca0158b`](https://github.com/soundor/soundor/commit/ca0158b66bafff553e878c642f3b33aff25942c9), [`9110364`](https://github.com/soundor/soundor/commit/9110364ad76f83d4e4b9f428c7a52e72f8267837), [`f0cfe73`](https://github.com/soundor/soundor/commit/f0cfe73cab2daaf7e374c7269d82364077353a48), [`9110364`](https://github.com/soundor/soundor/commit/9110364ad76f83d4e4b9f428c7a52e72f8267837)]:
  - @soundor/react@0.16.0
  - @soundor/test-runtime@0.16.0

## 0.15.0

### Minor Changes

- [#201](https://github.com/soundor/soundor/pull/201) [`54ed098`](https://github.com/soundor/soundor/commit/54ed098e0c0aeb21665057b03ff26fb95195c2cc) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A resizable editor's limits are now what it asks for. By default it opens at its size and only grows, without a maximum: `minWidth`/`minHeight` default to the opening size, and `maxWidth`/`maxHeight` to `Infinity` (which a config may also write). The limits, and the aspect ratio of an editor that scales (`editor.keepAspectRatio`, default `true`), are offered to hosts that ask and kept by the Standalone and the web host's handle; a host that sets a larger window or another shape regardless (Ardour) gets it, the minimum only held. `editor.fit` decides what the UI does in such a window, for every resizable editor: `'contain'`, the default, lays it out at most at its maximum (or, scaling, at its zoom, capped by the maximum) in the middle, with bands of the editor's background; `'cover'` lays it out over the whole window, `viewSize().safeArea` (and `useViewSize()`) saying where the part it was made for is. The web host applies the same rules in `?embed`, where the page owns the size, and hides its handle where the limits allow no other size. `soundor:ui` adds `editorSize()` and `subscribeEditorSize()`, the editor's actual size in its own logical pixels, told once per change whoever resized it. `EditorConfig` is now a union that allows `fit` only with `resizable: true` and `keepAspectRatio` only with `resize: 'scale'` (validation rejects `fit: 'cover'` and `keepAspectRatio: true` elsewhere), and reports a maximum below the opening size; `ResolvedEditorConfig` always has both, and `DEFAULT_EDITOR_LIMITS` is gone. In tests, `testView.resize({ safeArea })` sets the safe area and `testEditor.resize()` the editor's size.

- [#201](https://github.com/soundor/soundor/pull/201) [`bffc8ea`](https://github.com/soundor/soundor/commit/bffc8ea6d3a1d00bc3977d3a7f1765ff926447a0) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `soundor:ui` gains `requestEditorSize(width, height)`: plugin code asks for another editor size, any finite one, held to the editor's limits (and, scaling, its aspect ratio), which the host gives or not; it returns the size asked of the host, or `null` where none can be; `editorSize().resizable` says whether it can ask (false for a fixed editor and in `?embed`). Pointer events gain `screenX`/`screenY`, the pointer on the screen in the editor's pixels, so a resize grip drawn by the UI measures its drag in units the resize does not change. The JUCE editor applies requests with `setSize()` after the UI's code ran, telling the host, and keeps later requests to a minimum or maximum the host showed by giving another size in place of one asked for (Ardour's window), so a grip does not spring back at every step; the Web host resizes its viewport as its handle does. The test runtime simulates requests (`testEditor.requests()`, `editor: { resizable, minWidth, …, aspectRatio, applyRequests }`). An editor that scales keeping its aspect ratio is given the size at its ratio nearest to the one asked for, by a request or by the Web host's handle, whatever its size is, so a corner dragged narrower and taller no longer grows and shrinks in turn. The Basic and Orbit examples draw a grip of their own.

- [#186](https://github.com/soundor/soundor/pull/186) [`96ef938`](https://github.com/soundor/soundor/commit/96ef938d7c0fc4dc745168a7083566400250a4a8) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `useViewSize()` in `@soundor/react` returns the plugin view's `{ width, height }` in logical pixels and its `scale` (device pixels per logical pixel), and re-renders when they change: the user resized the editor, a web host's embedding iframe changed size, or the view moved to a display of another density. It never re-renders for an unchanged size and does not poll. Underneath, `soundor:ui` has `subscribeViewSize(listener)`, and `viewSize()` is now the same frozen object until the size changes, so the pair works with `useSyncExternalStore`. The JUCE runtime tells subscribers once per change, on the editor's tick before the frame at the new size; the web runtime measures the view with the `ResizeObserver` that already updates hover, follows the page's pixel density and the host's scaling. In tests the view starts at the project's editor size, and `testView.resize()` changes it; the simulated `viewSize()` no longer throws.

### Patch Changes

- Updated dependencies [[`54ed098`](https://github.com/soundor/soundor/commit/54ed098e0c0aeb21665057b03ff26fb95195c2cc), [`bffc8ea`](https://github.com/soundor/soundor/commit/bffc8ea6d3a1d00bc3977d3a7f1765ff926447a0), [`2a5caa9`](https://github.com/soundor/soundor/commit/2a5caa9156a2335de3490835886d19734fd64e66), [`160322b`](https://github.com/soundor/soundor/commit/160322b55e64b29e545ec4c50fc0849dc525b598), [`6a677ac`](https://github.com/soundor/soundor/commit/6a677ac5d2d56b31f2101435ff6d3b69f31108db), [`96ef938`](https://github.com/soundor/soundor/commit/96ef938d7c0fc4dc745168a7083566400250a4a8)]:
  - @soundor/test-runtime@0.15.0
  - @soundor/react@0.15.0

## 0.14.0

### Minor Changes

- [#185](https://github.com/soundor/soundor/pull/185) [`be7853c`](https://github.com/soundor/soundor/commit/be7853cc5ccbc2e402abb0dc42fe2a99a121e5dd) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Pointer events have `movementX`/`movementY`: how far the pointer moved since its previous event, in logical pixels. A node can lock the pointer while it is pressed, for knobs and faders that turn past the screen's edge: `node.requestPointerLock()` (from `pointerdown`) hides the pointer, the screen's edges no longer stop it, its events stay at the position the lock began with only the movement changing, and on release (or `exitPointerLock()`) the pointer shows again where it began. `pointerLockNode()` is the node holding it. The JUCE runtime keeps the hidden pointer in the view, moving it back as it strays, and ends the lock however the press ends; the web runtime uses the browser's Pointer Lock. The implicit pointer capture now starts before the `pointerdown` listeners run, so they can lock the press. The test runtime and `user.pointer` support both.

### Patch Changes

- Updated dependencies [[`938aa55`](https://github.com/soundor/soundor/commit/938aa559775f50ed7e493469e7da952bd43fe6ba), [`2a4f506`](https://github.com/soundor/soundor/commit/2a4f506dd54207a927aeccf4dc1267b0a2ebfe2c), [`be7853c`](https://github.com/soundor/soundor/commit/be7853cc5ccbc2e402abb0dc42fe2a99a121e5dd), [`ce7601d`](https://github.com/soundor/soundor/commit/ce7601d1df6706d3d8957bb84247fee5568bd530)]:
  - @soundor/react@0.14.0
  - @soundor/test-runtime@0.14.0

## 0.13.0

### Patch Changes

- [#172](https://github.com/soundor/soundor/pull/172) [`57cfc9f`](https://github.com/soundor/soundor/commit/57cfc9f06bc074ae820def8797a4f44963711f79) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Update dependencies: `@fastify/static` 10, React 19.3.1, Vite 8.3.5, Vitest 5.0.5 and rolldown 1.2.15.
- Updated dependencies [[`57cfc9f`](https://github.com/soundor/soundor/commit/57cfc9f06bc074ae820def8797a4f44963711f79)]:
  - @soundor/react@0.13.0
  - @soundor/test-runtime@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [[`4974b0d`](https://github.com/soundor/soundor/commit/4974b0dfbd49c801d61488341d6fa05d4c8b3239)]:
  - @soundor/react@0.12.0
  - @soundor/test-runtime@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [[`35b671b`](https://github.com/soundor/soundor/commit/35b671bfab1197431ead7d0b2c6e3f967462a86a)]:
  - @soundor/react@0.11.0
  - @soundor/test-runtime@0.11.0

## 0.10.1

### Patch Changes

- [#145](https://github.com/soundor/soundor/pull/145) [`1d7eb63`](https://github.com/soundor/soundor/commit/1d7eb63cc2c4288f05e34bdfe7cfc5af82ad4ccf) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Centralize guides and package references in `docs/`, with a documentation index,
  page navigation, and package README links that also work on npm. Add a project
  README and guides covering the idea, architecture, getting started, project
  lifecycle, parameters, and contributing.
- Updated dependencies [[`1d7eb63`](https://github.com/soundor/soundor/commit/1d7eb63cc2c4288f05e34bdfe7cfc5af82ad4ccf)]:
  - @soundor/test-runtime@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies []:
  - @soundor/react@0.10.0
  - @soundor/test-runtime@0.10.0

## 0.9.0

### Patch Changes

- [#137](https://github.com/soundor/soundor/pull/137) [`ee85daa`](https://github.com/soundor/soundor/commit/ee85daa245fe5f71f2faa90eafb9b86db2f6026a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Name the source repository and directory in every package, so npm links each package to its source and resolves its README's relative links.
- Updated dependencies [[`ee85daa`](https://github.com/soundor/soundor/commit/ee85daa245fe5f71f2faa90eafb9b86db2f6026a)]:
  - @soundor/react@0.9.0
  - @soundor/test-runtime@0.9.0

## 0.8.0

### Minor Changes

- [#121](https://github.com/soundor/soundor/pull/121) [`f144eee`](https://github.com/soundor/soundor/commit/f144eeebc1dc22a6c7ff9614f85e301c1f102d4d) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add automatically registered Soundor focus assertions and focused simulated parameter,
  host and native mock setup helpers. React setup helpers commit subscription updates
  with act. Deprecate the Vitest runtime escape hatch and document behavior-based
  application animation tests while preserving runtime lifecycle coverage.

- [#118](https://github.com/soundor/soundor/pull/118) [`fe21a26`](https://github.com/soundor/soundor/commit/fe21a265d8bb993dd07eccd78587f5bab33b1cb3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add Soundor Testing Library with semantic queries, stateful pointer and keyboard interactions, React rendering and cleanup, async assertions, and deterministic animation time. Align simulated mouse capture and event cancellation with native behavior and keep frame batches on the 60 Hz timeline.

### Patch Changes

- Updated dependencies [[`f144eee`](https://github.com/soundor/soundor/commit/f144eeebc1dc22a6c7ff9614f85e301c1f102d4d), [`5caf476`](https://github.com/soundor/soundor/commit/5caf476f4956e5e87f98fdad8ccdc97e187668a0), [`9d8474e`](https://github.com/soundor/soundor/commit/9d8474ebfd40028eca8193a2bacaa248d17e3e5e), [`fe21a26`](https://github.com/soundor/soundor/commit/fe21a265d8bb993dd07eccd78587f5bab33b1cb3), [`51d1f5d`](https://github.com/soundor/soundor/commit/51d1f5d012dab9e8cbc60c38fa74c2bde9e4d024)]:
  - @soundor/test-runtime@0.8.0
  - @soundor/react@0.8.0
