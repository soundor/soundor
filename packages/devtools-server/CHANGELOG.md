# @soundor/devtools-server

## 0.26.4

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.26.4

## 0.26.3

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.26.3

## 0.26.2

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.26.2

## 0.26.1

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.26.1

## 0.26.0

### Minor Changes

- [#535](https://github.com/soundor/soundor/pull/535) [`9317a0b`](https://github.com/soundor/soundor/commit/9317a0bd788352779eb2c5050a1f91aa2d8886a3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Audition a preset: the user hears it, and the plugin's settings stay as they are.

  ```ts
  presets.audition.start({ source: 'factory', id: 'warm' });
  presets.audition.start(state.compareOther.get()!, { name: 'B' }); // or a `preset` value
  presets.audition.stop();
  ```

  The processor gets the preset's parameters and state in `ctx.params` and `ctx.state`, with no code of its own. The controls, the host, automation, saved projects, History, the selection and `modified` keep the plugin's settings. An audition ends with `stop()`, a load, an edit of a value it replaces, a restored project, or when the editor that started it closes. Offline renders ignore it.

  In React, `useAudition(presets)` returns what plays. The Rust controller has the same in `ctx.presets` (`start_audition()`, `start_audition_value()`, `stop_audition()`, `audition()`), and a hook, `audition_changed`, to load what the processor cannot get from its state, such as a file. DevTools shows an active audition.

### Patch Changes

- [#533](https://github.com/soundor/soundor/pull/533) [`7ecf2bf`](https://github.com/soundor/soundor/commit/7ecf2bf124936f0ecfc2478cf135d1a7cf955b3a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Update dependencies: Babel 8.1.9, Fastify 5.12.10, `@fastify/cookie` 11.1.6, rolldown 1.5.1, tsdown 0.23.11, Vite 8.4.5 and ws 8.23.4.
- Updated dependencies [[`9317a0b`](https://github.com/soundor/soundor/commit/9317a0bd788352779eb2c5050a1f91aa2d8886a3)]:
  - @soundor/devtools-protocol@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.25.0

## 0.24.0

### Minor Changes

- [#510](https://github.com/soundor/soundor/pull/510) [`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `saveFile({ name, data })` of `soundor:fs` asks the user where to save a file and writes it there: in the system's window natively (`NSSavePanel`, Windows' Save As dialog, the desktop portal's or else zenity's or kdialog's on Linux), as a download in the browser. It works in response to user input only, and resolves to the file's name, or to `null` when the user cancelled. In tests, `testHost.savedFiles()` lists the files and `testHost.answerSaveFile()` says what the user does; the Driver's and `launchPlugin()`'s `answerFileWindow()` answer the window of a real plugin.

### Patch Changes

- Updated dependencies [[`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991)]:
  - @soundor/devtools-protocol@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.23.0

## 0.22.2

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.22.2

## 0.22.1

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.22.1

## 0.22.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.22.0

## 0.21.1

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.19.0

## 0.18.0

### Patch Changes

- [#301](https://github.com/soundor/soundor/pull/301) [`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Clean up lint warnings and update callback references after React commits, keeping installed listeners stable.
- Updated dependencies []:
  - @soundor/devtools-protocol@0.18.0

## 0.17.1

### Patch Changes

- [#298](https://github.com/soundor/soundor/pull/298) [`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Publish all packages through npm trusted publishing with GitHub Actions OIDC.
- Updated dependencies [[`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee)]:
  - @soundor/devtools-protocol@0.17.1

## 0.17.0

### Minor Changes

- [#252](https://github.com/soundor/soundor/pull/252) [`3275981`](https://github.com/soundor/soundor/commit/32759813fd8c6ef0f59fa10f7d2c2dc6e2f291a3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Double clicks: `soundor:ui` declares the `dblclick` event and `PointerEvent.detail` (which click of a series a `click` is, as the platform counts them), and `@soundor/react` nodes take `onDoubleClick` and `onDoubleClickCapture`. The test runtime counts a press as its `detail` says (1 by default) and fires `dblclick` after a second click; Testing Library adds `user.dblClick()` and `fireEvent.dblClick()`, and `user.pointer` presses take a `detail`. Soundor Driver adds `locator.dblclick()`, `pointer.dblclick()` and a `clickCount` option for `pointer.down()` and `pointer.click()` (`Input.dispatchPointer`'s `clickCount`), and `soundor driver dblclick`.

### Patch Changes

- Updated dependencies [[`3275981`](https://github.com/soundor/soundor/commit/32759813fd8c6ef0f59fa10f7d2c2dc6e2f291a3)]:
  - @soundor/devtools-protocol@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [[`ede9005`](https://github.com/soundor/soundor/commit/ede90051c20216a7543fcf0b8336f3bf8630eec5)]:
  - @soundor/devtools-protocol@0.16.0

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

- [#172](https://github.com/soundor/soundor/pull/172) [`57cfc9f`](https://github.com/soundor/soundor/commit/57cfc9f06bc074ae820def8797a4f44963711f79) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Update dependencies: `@fastify/static` 10, React 19.3.1, Vite 8.3.5, Vitest 5.0.5 and rolldown 1.2.15.
- Updated dependencies [[`f75bc0c`](https://github.com/soundor/soundor/commit/f75bc0ca9a76077bdb9b3e7df28cfa5d3b3dbab2)]:
  - @soundor/devtools-protocol@0.13.0

## 0.12.0

### Minor Changes

- [#163](https://github.com/soundor/soundor/pull/163) [`e02159e`](https://github.com/soundor/soundor/commit/e02159eb8eb68a989a4dea8f405efdca9dff7798) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Soundor Driver screenshots: the engine captures its view as it renders it, as PNG (`capture` capability, `Capture.screenshot`), and the JUCE bridge uploads it to the DevTools server as binary, which keeps it as a short-lived capture clients read with their session cookie (bounded in size, number and lifetime). `driver.screenshot()`, `locator.screenshot()` and `soundor driver screenshot <path>` save it; DevTools previews and downloads it. Locators gain `waitFor()` and `isVisible()`, and a missing debug ID lists the ones there are.

- [#162](https://github.com/soundor/soundor/pull/162) [`3fe72a1`](https://github.com/soundor/soundor/commit/3fe72a188cef8f8a1b9eb4f49d5107cf41ac4096) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Soundor Driver input: the engine dispatches synthetic pointer, wheel and keyboard input through its own hit testing, capture and event dispatch (`input` capability; `Input.dispatchPointer`, `dispatchWheel`, `dispatchKey`, `typeText`, `focus` and `UI.hitTest` in the DevTools protocol), on a pointer of its own, and releases whatever it holds when control is released, the client goes or the UI reloads. `@soundor/driver` adds `pointer`, `keyboard`, control leases and locator actions (`click`, `hover`, `drag`, `dragTo`, `scroll`, `focus`, `press`, `type`) that wait until a node is actionable; `soundor driver` adds `click`, `hover`, `focus`, `move`, `drag`, `scroll`, `key` and `type`; DevTools offers Click, Hover and Focus on the selected node. The engine decodes runtime commands itself, and `Surface::key(input, typed)` is the shared key entry of the JUCE editor and synthetic input.

### Patch Changes

- Updated dependencies [[`e02159e`](https://github.com/soundor/soundor/commit/e02159eb8eb68a989a4dea8f405efdca9dff7798), [`3fe72a1`](https://github.com/soundor/soundor/commit/3fe72a188cef8f8a1b9eb4f49d5107cf41ac4096)]:
  - @soundor/devtools-protocol@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.11.0

## 0.10.1

### Patch Changes

- [#145](https://github.com/soundor/soundor/pull/145) [`1d7eb63`](https://github.com/soundor/soundor/commit/1d7eb63cc2c4288f05e34bdfe7cfc5af82ad4ccf) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Centralize guides and package references in `docs/`, with a documentation index,
  page navigation, and package README links that also work on npm. Add a project
  README and guides covering the idea, architecture, getting started, project
  lifecycle, parameters, and contributing.
- Updated dependencies [[`1d7eb63`](https://github.com/soundor/soundor/commit/1d7eb63cc2c4288f05e34bdfe7cfc5af82ad4ccf)]:
  - @soundor/devtools-protocol@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies []:
  - @soundor/devtools-protocol@0.10.0

## 0.9.0

### Patch Changes

- [#132](https://github.com/soundor/soundor/pull/132) [`b1f3261`](https://github.com/soundor/soundor/commit/b1f3261faf930dcd6640926d7bb8180a7147adb8) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Use Fastify and its static, cookie, and WebSocket plugins for DevTools routing, bounded request parsing, file streaming, browser cookies, and server lifecycle while preserving authentication and static-file confinement. Static assets support conditional and range requests.

- [#137](https://github.com/soundor/soundor/pull/137) [`ee85daa`](https://github.com/soundor/soundor/commit/ee85daa245fe5f71f2faa90eafb9b86db2f6026a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Name the source repository and directory in every package, so npm links each package to its source and resolves its README's relative links.
- Updated dependencies [[`ee85daa`](https://github.com/soundor/soundor/commit/ee85daa245fe5f71f2faa90eafb9b86db2f6026a)]:
  - @soundor/devtools-protocol@0.9.0

## 0.8.0

### Minor Changes

- [#128](https://github.com/soundor/soundor/pull/128) [`5ec0815`](https://github.com/soundor/soundor/commit/5ec081578c4f7667e5942cf1ca8e8c8d172a195a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Extract DevTools into an independent Node server and TypeScript/Vite application,
  preserving the shared protocol and dashboard behavior. Add secure optional static
  serving, headless operation, reusable simulated runtimes and scenarios, standalone
  frontend development, browser E2E coverage and packed-consumer validation.

  Allow Vite development to attach to an existing loopback backend through an
  explicit CLI Origin opt-in, retaining normal browser authentication and backend
  ownership. Derive simulated tree roots from the current fixture nodes.

  Separate browser session handling, protocol state, and dashboard rendering into
  focused client modules. Cover state transitions with DOM-independent tests,
  model cancellable simulated operations without error side effects, and isolate
  frontend development tests with ephemeral ports. Canonicalize localhost browser
  bootstrap links onto the explicitly trusted loopback origin.

### Patch Changes

- Updated dependencies [[`640fca8`](https://github.com/soundor/soundor/commit/640fca812d39e560c89494b645169e0377df7e32), [`2807b91`](https://github.com/soundor/soundor/commit/2807b91593c45278d51e400892b399368e1f55c7), [`7e5e33b`](https://github.com/soundor/soundor/commit/7e5e33b8aee3b3fbd07b1edab105b6d319843c7f)]:
  - @soundor/devtools-protocol@0.8.0
