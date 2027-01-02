# @soundor/driver

## 0.26.4

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.26.4
  - @soundor/devtools-server@0.26.4

## 0.26.3

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.26.3
  - @soundor/devtools-server@0.26.3

## 0.26.2

### Patch Changes

- Updated dependencies [[`1d26958`](https://github.com/soundor/soundor/commit/1d26958bef83f92e9283fceed44b95fec8802e98)]:
  - @soundor/vst3-host@0.4.0
  - @soundor/devtools-protocol@0.26.2
  - @soundor/devtools-server@0.26.2

## 0.26.1

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.26.1
  - @soundor/devtools-server@0.26.1

## 0.26.0

### Patch Changes

- [#533](https://github.com/soundor/soundor/pull/533) [`7ecf2bf`](https://github.com/soundor/soundor/commit/7ecf2bf124936f0ecfc2478cf135d1a7cf955b3a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Update dependencies: Babel 8.1.9, Fastify 5.12.10, `@fastify/cookie` 11.1.6, rolldown 1.5.1, tsdown 0.23.11, Vite 8.4.5 and ws 8.23.4.
- Updated dependencies [[`7ecf2bf`](https://github.com/soundor/soundor/commit/7ecf2bf124936f0ecfc2478cf135d1a7cf955b3a), [`9317a0b`](https://github.com/soundor/soundor/commit/9317a0bd788352779eb2c5050a1f91aa2d8886a3)]:
  - @soundor/devtools-server@0.26.0
  - @soundor/devtools-protocol@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.25.0
  - @soundor/devtools-server@0.25.0

## 0.24.0

### Minor Changes

- [#511](https://github.com/soundor/soundor/pull/511) [`da14c5d`](https://github.com/soundor/soundor/commit/da14c5d994ce6960aaf5b683624e440d68e064ca) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `openFiles({ types, multiple })` of `soundor:fs` lets the user pick files for the plugin to read, in the system's window (the browser's, on the web): each has a `name`, a `size`, `text()` and `bytes()`, never a path. It works in response to user input only, resolves to `null` when the user cancelled, and rejects with a `TypeError` when a file is of none of `types`. A file that changed or went since it was picked, or is larger than 1 GiB, rejects with a `NotReadableError` when read. In tests, `testHost.answerOpenFiles()` says what the user picks, and the Driver's `answerFileWindow()` takes several paths.

- [#510](https://github.com/soundor/soundor/pull/510) [`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `saveFile({ name, data })` of `soundor:fs` asks the user where to save a file and writes it there: in the system's window natively (`NSSavePanel`, Windows' Save As dialog, the desktop portal's or else zenity's or kdialog's on Linux), as a download in the browser. It works in response to user input only, and resolves to the file's name, or to `null` when the user cancelled. In tests, `testHost.savedFiles()` lists the files and `testHost.answerSaveFile()` says what the user does; the Driver's and `launchPlugin()`'s `answerFileWindow()` answer the window of a real plugin.

### Patch Changes

- Updated dependencies [[`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991)]:
  - @soundor/devtools-protocol@0.24.0
  - @soundor/devtools-server@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.23.0
  - @soundor/devtools-server@0.23.0

## 0.22.2

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.22.2
  - @soundor/devtools-server@0.22.2

## 0.22.1

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.22.1
  - @soundor/devtools-server@0.22.1

## 0.22.0

### Patch Changes

- Updated dependencies [[`e5f0311`](https://github.com/soundor/soundor/commit/e5f0311577a6fa7cf2fc00f1327b95d2b45f9f5e), [`a761bf7`](https://github.com/soundor/soundor/commit/a761bf79331cdf4be5c92e2634ba42b7e1b31249), [`c204066`](https://github.com/soundor/soundor/commit/c20406606cc118dfe59ff77a657a9c56be1cc49b)]:
  - @soundor/vst3-host@0.3.0
  - @soundor/devtools-protocol@0.22.0
  - @soundor/devtools-server@0.22.0

## 0.21.1

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.21.1
  - @soundor/devtools-server@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.21.0
  - @soundor/devtools-server@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.20.0
  - @soundor/devtools-server@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.19.0
  - @soundor/devtools-server@0.19.0

## 0.18.0

### Patch Changes

- [#301](https://github.com/soundor/soundor/pull/301) [`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Clean up lint warnings and update callback references after React commits, keeping installed listeners stable.
- Updated dependencies [[`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65), [`c15667d`](https://github.com/soundor/soundor/commit/c15667dee72d1d70cb3bf8c19275791fd5fc93a6)]:
  - @soundor/devtools-server@0.18.0
  - @soundor/vst3-host@0.2.0
  - @soundor/devtools-protocol@0.18.0

## 0.17.1

### Patch Changes

- [#298](https://github.com/soundor/soundor/pull/298) [`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Publish all packages through npm trusted publishing with GitHub Actions OIDC.
- Updated dependencies [[`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee)]:
  - @soundor/devtools-protocol@0.17.1
  - @soundor/devtools-server@0.17.1

## 0.17.0

### Minor Changes

- [#252](https://github.com/soundor/soundor/pull/252) [`3275981`](https://github.com/soundor/soundor/commit/32759813fd8c6ef0f59fa10f7d2c2dc6e2f291a3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Double clicks: `soundor:ui` declares the `dblclick` event and `PointerEvent.detail` (which click of a series a `click` is, as the platform counts them), and `@soundor/react` nodes take `onDoubleClick` and `onDoubleClickCapture`. The test runtime counts a press as its `detail` says (1 by default) and fires `dblclick` after a second click; Testing Library adds `user.dblClick()` and `fireEvent.dblClick()`, and `user.pointer` presses take a `detail`. Soundor Driver adds `locator.dblclick()`, `pointer.dblclick()` and a `clickCount` option for `pointer.down()` and `pointer.click()` (`Input.dispatchPointer`'s `clickCount`), and `soundor driver dblclick`.

- [#275](https://github.com/soundor/soundor/pull/275) [`6cfc628`](https://github.com/soundor/soundor/commit/6cfc628494cb431a15d98f50d7c696ba19a89348) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Narrow the `@soundor/vst3-host` peer dependency to a caret range matching the host release used for development, instead of accepting every pre-1.0 minor. This supports patches in the current minor without claiming compatibility with future breaking host API changes. The host remains optional for the Driver and JUCE runtime and required for Vitest E2E.

### Patch Changes

- [#256](https://github.com/soundor/soundor/pull/256) [`d5b9b16`](https://github.com/soundor/soundor/commit/d5b9b167c52bea1113785d84d62fb78e8409d06d) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `isDriverError()` recognizes a `DriverError` of any copy of the Driver (such as `@soundor/vitest-e2e`'s), by the brand `Symbol.for('soundor.driver-error.v1')` and its `code`, not by `instanceof`.
- Updated dependencies [[`3275981`](https://github.com/soundor/soundor/commit/32759813fd8c6ef0f59fa10f7d2c2dc6e2f291a3)]:
  - @soundor/devtools-protocol@0.17.0
  - @soundor/devtools-server@0.17.0

## 0.16.0

### Minor Changes

- [#213](https://github.com/soundor/soundor/pull/213) [`c6a011f`](https://github.com/soundor/soundor/commit/c6a011f5fcbe805ff4c9def2b1d3ddc50dadf89b) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `@soundor/driver/vst3`: `launch()` runs a Debug build of a Soundor plugin in the VST3 host, in a private DevTools session, and gives a Driver for its UI beside the host for its audio. `@soundor/vst3-host` is an optional peer, and `@soundor/devtools-server` is now a dependency of the Driver. In the host, a handler that a plugin unregisters from Linux's run loop is released at once rather than on a later turn, which crashed `recreate()` on JUCE plugins, whose handlers can be gone by then.

- [#214](https://github.com/soundor/soundor/pull/214) [`cdbebe4`](https://github.com/soundor/soundor/commit/cdbebe4624eeb57c7d7be6840d10e2a0e92b2cf7) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `@soundor/vitest-e2e`: Vitest tests of a built VST3 plugin in the real host, with `launchPlugin()`, `launchHost()`, the `soundor({ vst3 })` plugin and the `toBeVisible`, `toBeHidden` and `toHaveText` matchers. `Vst3Plugin` from `@soundor/driver/vst3` gains locators that survive a reopened editor, `pointer`, `keyboard`, `screenshot()` and `parameter()`. `Vst3Host` gains `parameter(title)`.

### Patch Changes

- Updated dependencies [[`ede9005`](https://github.com/soundor/soundor/commit/ede90051c20216a7543fcf0b8336f3bf8630eec5)]:
  - @soundor/devtools-protocol@0.16.0
  - @soundor/devtools-server@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.14.0

## 0.13.0

### Minor Changes

- [#164](https://github.com/soundor/soundor/pull/164) [`f75bc0c`](https://github.com/soundor/soundor/commit/f75bc0ca9a76077bdb9b3e7df28cfa5d3b3dbab2) Thanks [@dm-balakin](https://github.com/dm-balakin)! - DevTools targets have no owner any more: every signed-in client (dashboard tabs, Soundor Driver, `soundor driver`) reads, highlights, picks, records and sends input at the same time, as several mice and keyboards share one computer. The engine keeps each client's synthetic pointer, held keys, highlight and picker apart, draws every client's highlight, and releases only a client's own input when it disconnects. The performance recording is shared and stops once every client that started it is gone.

  Breaking: the protocol is version 2. `Control.acquire`/`Control.release`, `LEASE_BUSY`/`LEASE_REQUIRED` and targets' `controller` are removed; runtime requests carry the sending `client`, and `resetControl` is replaced by `clientGone`. The Driver drops `acquireControl()`, `releaseControl()` and `hasControl`; the dashboard drops **Request control**; `soundor driver` exit code 6 now means the target is busy.

### Patch Changes

- Updated dependencies [[`f75bc0c`](https://github.com/soundor/soundor/commit/f75bc0ca9a76077bdb9b3e7df28cfa5d3b3dbab2)]:
  - @soundor/devtools-protocol@0.13.0

## 0.12.0

### Minor Changes

- [#163](https://github.com/soundor/soundor/pull/163) [`e02159e`](https://github.com/soundor/soundor/commit/e02159eb8eb68a989a4dea8f405efdca9dff7798) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Soundor Driver screenshots: the engine captures its view as it renders it, as PNG (`capture` capability, `Capture.screenshot`), and the JUCE bridge uploads it to the DevTools server as binary, which keeps it as a short-lived capture clients read with their session cookie (bounded in size, number and lifetime). `driver.screenshot()`, `locator.screenshot()` and `soundor driver screenshot <path>` save it; DevTools previews and downloads it. Locators gain `waitFor()` and `isVisible()`, and a missing debug ID lists the ones there are.

- [#162](https://github.com/soundor/soundor/pull/162) [`3fe72a1`](https://github.com/soundor/soundor/commit/3fe72a188cef8f8a1b9eb4f49d5107cf41ac4096) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Soundor Driver input: the engine dispatches synthetic pointer, wheel and keyboard input through its own hit testing, capture and event dispatch (`input` capability; `Input.dispatchPointer`, `dispatchWheel`, `dispatchKey`, `typeText`, `focus` and `UI.hitTest` in the DevTools protocol), on a pointer of its own, and releases whatever it holds when control is released, the client goes or the UI reloads. `@soundor/driver` adds `pointer`, `keyboard`, control leases and locator actions (`click`, `hover`, `drag`, `dragTo`, `scroll`, `focus`, `press`, `type`) that wait until a node is actionable; `soundor driver` adds `click`, `hover`, `focus`, `move`, `drag`, `scroll`, `key` and `type`; DevTools offers Click, Hover and Focus on the selected node. The engine decodes runtime commands itself, and `Surface::key(input, typed)` is the shared key entry of the JUCE editor and synthetic input.

- [#160](https://github.com/soundor/soundor/pull/160) [`4974b0d`](https://github.com/soundor/soundor/commit/4974b0dfbd49c801d61488341d6fa05d4c8b3239) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Soundor Driver: `@soundor/driver` connects to a running plugin's DevTools session as a control client and inspects its native UI (targets, the node tree, node details, and lazy locators by debug ID, role or text); `soundor driver targets|tree|inspect` does the same from the command line, with `--json` output and stable exit codes. Components take a `debugId` prop (`node.debugId` in `soundor:ui`), which DevTools shows and the Driver finds nodes by.

### Patch Changes

- Updated dependencies [[`e02159e`](https://github.com/soundor/soundor/commit/e02159eb8eb68a989a4dea8f405efdca9dff7798), [`3fe72a1`](https://github.com/soundor/soundor/commit/3fe72a188cef8f8a1b9eb4f49d5107cf41ac4096)]:
  - @soundor/devtools-protocol@0.12.0
