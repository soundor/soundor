# @soundor/vst3-host

## 0.4.2

### Patch Changes

- [#557](https://github.com/soundor/soundor/pull/557) [`2e8fdb2`](https://github.com/soundor/soundor/commit/2e8fdb24cddf0eb30ea2566a960ee87994aa8dec) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Build the host with Clang on every platform, on Windows with `clang-cl`.
- Updated dependencies []:
  - @soundor/core@0.26.4

## 0.4.1

### Patch Changes

- [#550](https://github.com/soundor/soundor/pull/550) [`9015f36`](https://github.com/soundor/soundor/commit/9015f36860d6656adbed2c86e691ff89128469e3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Ship the notices of the code inside SDL that its own license leaves out, and leave Dear ImGui's built-in fonts, which the host never used, out of the executable.
- Updated dependencies [[`9015f36`](https://github.com/soundor/soundor/commit/9015f36860d6656adbed2c86e691ff89128469e3)]:
  - @soundor/core@0.26.3

## 0.4.0

### Minor Changes

- [#545](https://github.com/soundor/soundor/pull/545) [`1d26958`](https://github.com/soundor/soundor/commit/1d26958bef83f92e9283fceed44b95fec8802e98) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add a 1 kHz sine, white noise, a logarithmic sweep, repeating impulses and a tempo-following drum loop to the host's Audio input menu and Node API. Make piano the default input and add a picked guitar loop. Both instruments follow the host tempo.

### Patch Changes

- Updated dependencies []:
  - @soundor/core@0.26.2

## 0.3.7

### Patch Changes

- Updated dependencies [[`ce5616f`](https://github.com/soundor/soundor/commit/ce5616f260db21a56c14118a6df7ff6b0ae6c983)]:
  - @soundor/core@0.26.1

## 0.3.6

### Patch Changes

- [#520](https://github.com/soundor/soundor/pull/520) [`95cae02`](https://github.com/soundor/soundor/commit/95cae02026ad06daea9ad0cf4835c1c2978d2998) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The macOS executable is built on macOS 26, with the Xcode installed there. It still runs on macOS 12 and later.
- Updated dependencies [[`e2b4817`](https://github.com/soundor/soundor/commit/e2b48178e3b99a852bcfeee3967a54775c5bc0ea), [`9317a0b`](https://github.com/soundor/soundor/commit/9317a0bd788352779eb2c5050a1f91aa2d8886a3), [`28e376c`](https://github.com/soundor/soundor/commit/28e376c3448714f1f661dd30c593ff7593dd19cd), [`918302a`](https://github.com/soundor/soundor/commit/918302a4dce7b4a83084c7121c93b019574ad5bb)]:
  - @soundor/core@0.26.0

## 0.3.5

### Patch Changes

- Updated dependencies [[`bfcf7e4`](https://github.com/soundor/soundor/commit/bfcf7e4add1589a41b2fef5e912d51e2b461fff9), [`e5e9702`](https://github.com/soundor/soundor/commit/e5e97025cb804a426cb2bf204a40671d6c425f3c)]:
  - @soundor/core@0.25.0

## 0.3.4

### Patch Changes

- Updated dependencies []:
  - @soundor/core@0.24.0

## 0.3.3

### Patch Changes

- Updated dependencies []:
  - @soundor/core@0.23.0

## 0.3.2

### Patch Changes

- [#475](https://github.com/soundor/soundor/pull/475) [`f555ebc`](https://github.com/soundor/soundor/commit/f555ebc7305db294e7aabf2311a945fe032b44dd) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Preparing the host sends a request to the npm registry (the version's metadata, its tarball) again, up to three times in all, when it fails on the network, each time on a new connection: Node's `fetch` reuses kept-alive connections, and a server that closed one while it was idle fails the next request on it at once. Any response (an HTTP error included), an integrity failure and the timeout are still final, and a failure is still never taken for "not published".
- Updated dependencies []:
  - @soundor/core@0.22.2

## 0.3.1

### Patch Changes

- Updated dependencies []:
  - @soundor/core@0.22.1

## 0.3.0

### Minor Changes

- [#460](https://github.com/soundor/soundor/pull/460) [`c204066`](https://github.com/soundor/soundor/commit/c20406606cc118dfe59ff77a657a9c56be1cc49b) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Building the host from source (`prepare --mode source`) uses Ninja on every platform, unless `CMAKE_GENERATOR` names another generator. On Windows it sets up MSVC's environment from Visual Studio's `vcvars64.bat`, so no developer prompt is needed.

### Patch Changes

- [#463](https://github.com/soundor/soundor/pull/463) [`e5f0311`](https://github.com/soundor/soundor/commit/e5f0311577a6fa7cf2fc00f1327b95d2b45f9f5e) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Audition plugins with WAV, MP3, or FLAC files from the native host's file picker or `setAudio({ file })`. Audio loops during transport playback. PCM is limited to 64 MiB before and after conversion, and failed file loads leave the current input active.

- [#462](https://github.com/soundor/soundor/pull/462) [`a761bf7`](https://github.com/soundor/soundor/commit/a761bf79331cdf4be5c92e2634ba42b7e1b31249) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add a **Change file…** button to the VST3 host's audio settings. Choose another WAV file or reload the same one without switching inputs. Cancelling the picker or choosing an unreadable file leaves the current file playing.
- Updated dependencies [[`4cc9445`](https://github.com/soundor/soundor/commit/4cc944517cc8e4b811f8c66eb56537d2e18c39db), [`8693e5a`](https://github.com/soundor/soundor/commit/8693e5ab117761a242cc2400aa42929228030aba), [`62456f4`](https://github.com/soundor/soundor/commit/62456f48b7db289975517d8dd468b9d37ef67965), [`4a3aa9b`](https://github.com/soundor/soundor/commit/4a3aa9bfe345266b12c1d56248fd89f8cf1d0e72), [`74850f4`](https://github.com/soundor/soundor/commit/74850f41791aec6aec2e9996fc7cfa80ee14336f), [`da03297`](https://github.com/soundor/soundor/commit/da0329704cae6f25d61a74a193715f23fcb300ef)]:
  - @soundor/core@0.22.0

## 0.2.4

### Patch Changes

- [#408](https://github.com/soundor/soundor/pull/408) [`85c15fd`](https://github.com/soundor/soundor/commit/85c15fdf8fcfee219cf0381bbc0638e2053ab5a9) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Keep the editor scale requested through `launchHost` or `openEditor` when the display reports a different scale. Editors opened without an explicit scale still follow the display, including after switching presentations.
- Updated dependencies []:
  - @soundor/core@0.21.1

## 0.2.3

### Patch Changes

- [#397](https://github.com/soundor/soundor/pull/397) [`9268fba`](https://github.com/soundor/soundor/commit/9268fbad89a8290280cdd295dcb1ba816ea1de88) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Every build now ships the third-party notices of what it contains, in a `licenses/` folder beside the plugin: the VST3 bundle's `Contents/Resources/licenses/` and the web build's `licenses/`, which the web host's panel links to. Besides the engine's and the VST3 SDK's notices, which the VST3 bundle already carried, it holds those of the npm packages in the UI bundle and on the web host page, the Rust crates the plugin links, Rust's standard library, and the project's own files that come with a license. Each component has a folder with its license files, `THIRD-PARTY-NOTICES.txt` has all of them in one file, and `licenses.json` lists them for tools. In the VST3 bundle, `licenses/soundor-engine/` is now `licenses/engine/` and `licenses/vst3sdk/` is `licenses/vst3-sdk/`.

  Soundor finds the notices from the build itself. A package file takes the license files nearest to it in its package, so a font next to its `OFL.txt` gets the OFL. Crates are the ones Cargo resolves for the build's target. A build fails when a component has no license text, naming it. The new `licenses` config option adds notices for what the build cannot see and replaces or drops the notice of a package or crate. `soundor licenses` lists what each runtime's build would ship, without building.

  Runtimes get an optional `licenses` phase, `LibraryBuildContext.notices()`, and the notices helpers in `@soundor/runtime-sdk`. The UI bundle writes `modules.json`, the files it kept after tree shaking. The engine's web artifact has `licenses`, and its WebAssembly archive carries Emscripten's and musl's notices too. The CLI's Rust SDK and the VST3 runtime's `soundor-vst3` crate ship a `LICENSE`.

  Packages whose own `dist` inlines npm packages now ship those packages' notices too. `@soundor/engine` puts them in `dist/licenses/`: its lowering (`@soundor/engine/native-module`) inlines Babel and what Babel uses. The engine's new `loweredCodeNotices()` returns the notice of Babel's helpers, which the lowering adds to the code it lowers, and the VST3 runtime ships that notice with every plugin. `@soundor/devtools-client` puts the notices of the React it inlines in `dist/licenses/` as well, and its header links to them. The VST3 host's release now refuses a platform package that lacks any of its four notices (VST3 SDK, SDL, Dear ImGui, Inter), and its README names all four.

- Updated dependencies [[`9268fba`](https://github.com/soundor/soundor/commit/9268fbad89a8290280cdd295dcb1ba816ea1de88), [`3dfce54`](https://github.com/soundor/soundor/commit/3dfce5403ba27da505118f4a28e666b099253b61)]:
  - @soundor/core@0.21.0

## 0.2.2

### Patch Changes

- Updated dependencies []:
  - @soundor/core@0.20.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`13a089b`](https://github.com/soundor/soundor/commit/13a089bc715071d97990f1e2c478e3d4793513bb)]:
  - @soundor/core@0.19.0

## 0.2.0

### Minor Changes

- [#333](https://github.com/soundor/soundor/pull/333) [`c15667d`](https://github.com/soundor/soundor/commit/c15667dee72d1d70cb3bf8c19275791fd5fc93a6) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Wire MIDI into native and Web processor hosting, the JavaScript module, controller transport and test runtime. Add bounded AudioWorklet delivery, explicit Web MIDI device routing, JUCE capabilities, VST3 host virtual input/conversion and optional Linux ALSA input. MIDI effects default to an audio-free layout.

### Patch Changes

- [#301](https://github.com/soundor/soundor/pull/301) [`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Clean up lint warnings and update callback references after React commits, keeping installed listeners stable.
- Updated dependencies [[`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65), [`78f82f2`](https://github.com/soundor/soundor/commit/78f82f2a881ce4c5e88208823acf34e83ffa114e), [`a718364`](https://github.com/soundor/soundor/commit/a718364b0d93b117d542629fec11458c6995021f), [`085d5a6`](https://github.com/soundor/soundor/commit/085d5a607fde5a76fb87986d90f49b350bc75c41), [`23162f7`](https://github.com/soundor/soundor/commit/23162f7bf06b592d48f129c3255bb5d2de47a856), [`bb8b0a0`](https://github.com/soundor/soundor/commit/bb8b0a051a150d6edb2ef1859fae66bc3169f09d), [`b7dbe5f`](https://github.com/soundor/soundor/commit/b7dbe5fa46dca1be9c82094ae2482a37610aa194), [`439c5f4`](https://github.com/soundor/soundor/commit/439c5f4355ba1656ac1c3b472ba93ff3fc701fb6), [`84678d1`](https://github.com/soundor/soundor/commit/84678d157ca75d9cfa125d784c0ad07df3c7a5a6), [`ec9f9e7`](https://github.com/soundor/soundor/commit/ec9f9e734c75fe1b6622df88a8862a45aa8008bf)]:
  - @soundor/core@0.18.0

## 0.1.1

### Patch Changes

- [#298](https://github.com/soundor/soundor/pull/298) [`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Publish all packages through npm trusted publishing with GitHub Actions OIDC.

## 0.1.0

### Minor Changes

- [#214](https://github.com/soundor/soundor/pull/214) [`cdbebe4`](https://github.com/soundor/soundor/commit/cdbebe4624eeb57c7d7be6840d10e2a0e92b2cf7) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `@soundor/vitest-e2e`: Vitest tests of a built VST3 plugin in the real host, with `launchPlugin()`, `launchHost()`, the `soundor({ vst3 })` plugin and the `toBeVisible`, `toBeHidden` and `toHaveText` matchers. `Vst3Plugin` from `@soundor/driver/vst3` gains locators that survive a reopened editor, `pointer`, `keyboard`, `screenshot()` and `parameter()`. `Vst3Host` gains `parameter(title)`.

- [#211](https://github.com/soundor/soundor/pull/211) [`d25004f`](https://github.com/soundor/soundor/commit/d25004f4fc7eb2926719f640861e75525f25116a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - New package: a standalone VST3 host for tests and development. `launchHost()` starts a native host process that loads a `.vst3` bundle by path, headless or with the plugin's editor in a native window, and processes audio offline: buses and channel layouts, sample-accurate parameter changes, MIDI in and out, transport, latency and tail, state, reset and recreate. Its executables ship as platform packages for Linux x64, macOS (universal) and Windows x64, installed as exact-version optional dependencies.

### Patch Changes

- [#213](https://github.com/soundor/soundor/pull/213) [`c6a011f`](https://github.com/soundor/soundor/commit/c6a011f5fcbe805ff4c9def2b1d3ddc50dadf89b) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `@soundor/driver/vst3`: `launch()` runs a Debug build of a Soundor plugin in the VST3 host, in a private DevTools session, and gives a Driver for its UI beside the host for its audio. `@soundor/vst3-host` is an optional peer, and `@soundor/devtools-server` is now a dependency of the Driver. In the host, a handler that a plugin unregisters from Linux's run loop is released at once rather than on a later turn, which crashed `recreate()` on JUCE plugins, whose handlers can be gone by then.

- [#221](https://github.com/soundor/soundor/pull/221) [`658a9c0`](https://github.com/soundor/soundor/commit/658a9c09dc9516a4084350ee655d431d7aa10929) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A grip drag ends where the pointer does, even when the mouse button is released in the same frame as its last move.

- [#219](https://github.com/soundor/soundor/pull/219) [`f485471`](https://github.com/soundor/soundor/commit/f48547140e2547b3358fd22060b79fd345ca0168) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `prepareHost({ mode: 'published' })`, which uses the published executable or fails rather than building, and `selectHost()`, which reports whether a published executable matches this checkout. A CI artifact keeps working after an upload loses its file modes.

- [#222](https://github.com/soundor/soundor/pull/222) [`7fb3f13`](https://github.com/soundor/soundor/commit/7fb3f13f2e3435764e0c5c84ba0b2c44ef805430) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `soundor dev juce` opens the VST3 in `@soundor/vst3-host`, now an optional peer, when the project installs it and `formats` has `vst3`; otherwise the Standalone, as before. `juceRuntime({ dev: { launch } })` chooses (`'vst3'`, `'standalone'` or `false`), and the `v` and `s` keys open either at any time. The plugin's state is kept in `.soundor/state/juce/vst3.json` between launches of the host. New projects with the JUCE runtime get the host as a devDependency. In the host, `launchHost({ detached: true })` runs it in a process group of its own, so that a terminal's Ctrl+C reaches only Node. Runtimes get `ctx.paths.state`, `.soundor/state/<id>`, for what they keep between sessions and cannot make again. A local build of the host no longer needs a static libstdc++ (Fedora's `libstdc++-static`); only the published executables link it.

- [#224](https://github.com/soundor/soundor/pull/224) [`e30a086`](https://github.com/soundor/soundor/commit/e30a08690b7d67da02fe73296cfb55e22fafa6a3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - On Linux, every plugin build and every build of the VST3 host links the C++ runtime statically, and a plugin's is hidden from other plugins, so a plugin no longer needs a `libstdc++` as new as its build machine's, and needs neither `libatomic` nor, as a VST3, `libasound`. A build machine now needs the compiler's static C++ library (Fedora, RHEL: `libstdc++-static`): without it, a build stops first and says what to install, and `soundor doctor` reports it. `soundor build` prints the glibc a release needs, and `soundor doctor` warns when the machine's is newer than the 2.39 of Ubuntu 24.04, as a release built there may not load on older systems.

- [#223](https://github.com/soundor/soundor/pull/223) [`5f9a5a3`](https://github.com/soundor/soundor/commit/5f9a5a33ef84f916d4b295a91b6ca0bc1343f50e) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A JUCE plugin now runs on macOS 12 or later by default, whatever macOS it is built on, where it used to require the macOS of the machine that built it. `juceRuntime({ macos: { deploymentTarget } })` asks for a newer minimum, and anything below the engine's 12.0 is refused. `soundor doctor` checks for the Metal tools a source build of the engine needs. A prebuilt macOS engine no longer lists a framework by its path inside the Xcode that built it. Source builds of the VST3 host target macOS 12 too, as its published executables do.

- [#227](https://github.com/soundor/soundor/pull/227) [`b836a81`](https://github.com/soundor/soundor/commit/b836a8181614f844c77eae91ea9d548412ab3b15) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Avoid CMake CMP0169 deprecation warnings when fetching the host's dependencies, while preserving the existing minimum CMake version.

- [#212](https://github.com/soundor/soundor/pull/212) [`7535f74`](https://github.com/soundor/soundor/commit/7535f741e47169c460a631e95b8c2d122a178ca3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - In the host presentation, resizing or maximizing the window now changes only the stage around the editor, as in the web host, whether or not the plugin can be resized, and the window's minimum keeps room for it. Parameter checkboxes match the web panel's. Open the editor at the display's scale on Linux in the host presentation, as the interface around it already was. Deliver events waiting in the queue of a plugin's X connection, which a round trip of its own could leave unnoticed until the next event, such as a click that seemed to do nothing. Add a plugin resize grip to the host interface, present each change of the editor's geometry as one frame on Linux (the host draws the editor's last complete image, through XComposite, and answers the window manager's sync requests), keep the editor centred with its corner under the pointer and within the stage's room as in the web host, for the grip and for the plugin's own requests, and preserve extra stage space when the plugin constrains a window resize. Handle native window-manager changes asynchronously, keep maximized windows fixed, and target the current monitor's refresh rate. Retain accelerated host drawing with a software fallback, and make audio startup explicit so Start/Stop responds consistently on the first click. The editor presentation's window can no longer be maximized or minimized, and on Linux it now opens at the display's scale. Its border asks the plugin for each size through VST3 alone, presents the editor's last complete image until the editor has painted, and the window takes the editor's size once the drag stops.
