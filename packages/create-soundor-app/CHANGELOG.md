# create-soundor-app

## 0.26.4

No changes in this release.

## 0.26.3

No changes in this release.

## 0.26.2

No changes in this release.

## 0.26.1

No changes in this release.

## 0.26.0

No changes in this release.

## 0.25.0

No changes in this release.

## 0.24.0

No changes in this release.

## 0.23.0

### Minor Changes

- [#484](https://github.com/soundor/soundor/pull/484) [`27c772d`](https://github.com/soundor/soundor/commit/27c772d712bcc89224c3c48b4a0b3154f37a9c62) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The starter UI's "Learn more at soundor.dev" is a `Link`: pressing soundor.dev opens it in the browser (a new tab in the web runtime).

- [#477](https://github.com/soundor/soundor/pull/477) [`4733da3`](https://github.com/soundor/soundor/commit/4733da3690e1330c5d5fbf29ca86e963adaf16eb) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The template now includes the Rust crate: `lib/` (a gain processor in decibels, an empty controller, and their tests) and `rust-toolchain.toml`, with the Cargo package named after the project and the library named `plugin` (`use plugin::PluginProcessor;` in its tests). Before, `soundor gen` wrote them, and when the newest `soundor` could not be installed (unpublished yet, or too new for a `minimumReleaseAge` policy), an older one could scaffold a processor that applied the template's decibel `gain` as a linear factor: silence at the default 0 dB. New projects no longer fall back to a `soundor` older than 0.22.1, nor a web runtime older than 0.13.0, the first with the parameter methods the template's UI calls.

- [#480](https://github.com/soundor/soundor/pull/480) [`d388ca1`](https://github.com/soundor/soundor/commit/d388ca18ddf0288a25157f65c0a312ce30301c12) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A new starter UI: Soundor's mark, whose bars follow the gain, and a gain card. Drag its slider, scroll on it, or use the arrow keys (Shift for larger steps) with it focused; it is an adjustable control for screen readers, and Reset sets the default. The slider and the button show a focus ring when the keyboard focused them. Hints point to `src/app/app.tsx` and `lib/src/processor.rs`.

- [#485](https://github.com/soundor/soundor/pull/485) [`a15e444`](https://github.com/soundor/soundor/commit/a15e444f8804f8a920ed17a6e464a3df30dd5362) Thanks [@dm-balakin](https://github.com/dm-balakin)! - New projects are laid out like Soundor's own plugins, with tests at every level. The UI is a folder per part (`src/app/`, `src/controls/`, `src/ui/`), its entry is `src/main.tsx`, and each part's tests are in `__tests__/`. `pnpm test` runs those tests in the simulated runtime. With the VST3 runtime, `e2e/vst3/` holds end-to-end tests of the built plugin, its UI and its audio, which `pnpm test:vst3` builds the Debug VST3 for and runs in the VST3 host. The scaffolder asks which tests to include, all of them by default, and `--tests` / `--no-tests` and `--e2e` / `--no-e2e` answer without asking.

- [#486](https://github.com/soundor/soundor/pull/486) [`215ece5`](https://github.com/soundor/soundor/commit/215ece579d968fd2270306225d8fe182cd54b087) Thanks [@dm-balakin](https://github.com/dm-balakin)! - New projects with the web runtime get end-to-end tests of their web build: `e2e/web/` holds Playwright tests that drag the slider with the browser's input and measure what the processor, compiled to WebAssembly, plays in Chromium. `pnpm test:web` builds the web version and runs them, serving it with `scripts/serve.ts`. The scaffolder's question has one choice for the end-to-end tests, as `--e2e` / `--no-e2e` are: the project gets those of every runtime chosen, so `--e2e` no longer requires the VST3 runtime.

  The Rust library's tests (`lib/tests/`, `pnpm test:rust`) are a kind of tests too: the scaffolder offers them with the others, and `--rust-tests` / `--no-rust-tests` answer without asking.

  End-to-end tests are now left out by default: they build the plugin before they run, and need a display or a browser. The scaffolder's question has only the UI and Rust tests ticked, and without a question a project gets those two; `--e2e` adds the end-to-end tests.

## 0.22.2

No changes in this release.

## 0.22.1

### Patch Changes

- [#474](https://github.com/soundor/soundor/pull/474) [`a42c4b5`](https://github.com/soundor/soundor/commit/a42c4b5beeed391c16bb8f19a348d9c8358dd3c5) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `create-soundor-app` runs without a terminal: `--runtime vst3|web` (repeated or comma-separated) and `--pm pnpm|npm` answer its questions, and `--yes` takes the defaults for the rest (VST3, the package manager it was started with or else npm) and clears a non-empty current directory. Without a terminal or with `CI` set, a missing answer is an error naming its flag, and a cancelled question or input that ends early exits non-zero instead of exiting 0 having created nothing.

- [#472](https://github.com/soundor/soundor/pull/472) [`9c17610`](https://github.com/soundor/soundor/commit/9c17610423abc7516c5f82ea473ceea51d5654bf) Thanks [@dm-balakin](https://github.com/dm-balakin)! - New projects' `gain` parameter holds decibels (−60 to +12 dB, default 0 dB) instead of a linear 0 to 1 labelled `dB`. When a float32 `gain` has `unit: 'dB'`, the Rust processor that `soundor gen` scaffolds converts it to a linear gain (`10^(dB / 20)`) before ramping, and its tests check it in decibels; a `gain` without that unit is still applied as a linear factor. The template's UI shows the parameter's formatted value and drags its normalized position.

## 0.22.0

### Minor Changes

- [#438](https://github.com/soundor/soundor/pull/438) [`74850f4`](https://github.com/soundor/soundor/commit/74850f41791aec6aec2e9996fc7cfa80ee14336f) Thanks [@dm-balakin](https://github.com/dm-balakin)! - What a saved document depends on is declared in `schema`: `version` (an integer, 1 when omitted), `types` (the structs and enums the state uses), `parameterGroups`, `parameters` and `state`. `native.types` keeps the types only native methods, events and streams use. The two share one namespace: native methods may use schema types, while the state and the schema's types may only use `schema.types`. Each mistake is reported where it is, with where the type goes. The resolved config runtimes receive keeps its shape, with `schemaVersion` and every type in `native.types`.

  Every saved document carries the schema version it was written with (`"schema"`; a document without it is version 1). One of an older version is first rewritten by the plugin's Rust `migrate` function, named as `soundor::export!`'s third argument and editing a `soundor::Document`, in the VST3 runtime natively and in the Web runtime from the plugin's WebAssembly. One of a newer version, saved by a later release, loads as far as it can and is saved as it was until the first edit. The restore report adds `savedVersion`, `currentVersion`, `newer`, `migrated`, `migrationError` and `preserved`. A new docs page, Schema versions and migration, says when to bump the version and how to test a migration.

  Breaking: top-level `parameters`, `parameterGroups` and `state`, and state types declared in `native.types`, are config errors naming their place in `schema`. Move them into `schema` (and the state's types into `schema.types`). The controller ABI 3 adds `soundor_controller_migrate`: rebuild `lib/` with `soundor build`.

## 0.21.1

No changes in this release.

## 0.21.0

No changes in this release.

## 0.20.0

No changes in this release.

## 0.19.0

### Minor Changes

- [#357](https://github.com/soundor/soundor/pull/357) [`4a8f6a1`](https://github.com/soundor/soundor/commit/4a8f6a1ecaf26e9a3c3dc54c2727dbf495eae0b2) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Remove the JUCE runtime: `@soundor/vst3-runtime` builds the same plugins as VST3s on Linux, macOS and Windows, without JUCE, CMake or C++ compiled per plugin. Replace `juceRuntime({ ... })` with `vst3Runtime()` in `soundor.config.ts` and `@soundor/juce-runtime` with `@soundor/vst3-runtime` (and its peer `@soundor/vst3-host`) in `package.json`; `soundor dev vst3` and `soundor build vst3` replace their `juce` forms, and builds go to `.soundor/dist/vst3/`. There are no AU or Standalone builds.

  `create-soundor-app` offers the VST3 and web runtimes. The engine's WebGL codegen is `pnpm --filter @soundor/engine gen:webgl`.

## 0.18.0

### Minor Changes

- [#326](https://github.com/soundor/soundor/pull/326) [`8002969`](https://github.com/soundor/soundor/commit/800296968109a085fd4711912ba196c7c650aede) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Require every plugin to export its Rust processor and controller. Scaffold separate entry, controller and processor modules, including an empty controller when no native methods are configured.

  Run the same generated Rust NativeMethods contract in browsers through WASM, with instance stores, wake-driven async execution, control-thread scheduling, host services and resource publication to the separate AudioWorklet processor. Remove production WebNativeApi implementations and the browser host's native option. Move those methods to Rust and regenerate/rebuild existing projects. The portable Send/Sync bounds remain; unblock is native-only, and browser futures execute cooperatively on the main thread.

- [#328](https://github.com/soundor/soundor/pull/328) [`3f303a0`](https://github.com/soundor/soundor/commit/3f303a014274a3b23d2a406db3e3aae44128c253) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Remove the `soundor init` command and runtime initialization hook. Runtime authors
  now implement only `gen`, `dev`, `build`, and `doctor`. Both first-party hosts
  remain package-managed, including the legacy-host migration diagnostics.

  `soundor gen` creates a Rust starter crate when `lib/Cargo.toml` is absent, preserving
  existing files and leaving existing crates untouched; development and builds run it automatically. Check mode remains read-only.
  New projects run generation after dependency installation.

- [#307](https://github.com/soundor/soundor/pull/307) [`d3fe0e2`](https://github.com/soundor/soundor/commit/d3fe0e284f82c13386d90c64803fb1e6475ab91e) Thanks [@dm-balakin](https://github.com/dm-balakin)! - **Breaking:** a plugin's audio processing is Rust, in the project's `lib/` crate, and the JUCE runtime runs it. `soundor init` scaffolds `lib/` (a processor and its tests) and `rust-toolchain.toml`; `soundor gen` writes the `soundor` crate the processor depends on, the Rust SDK shipped in the `soundor` package, with the config's parameters, read-only parameters, native streams and audio layouts typed for it; `soundor dev` and `soundor build` compile it with Cargo, and `soundor doctor` checks for Rust. The generated `soundor::AudioProcessor` now implements `prepareToPlay()`, `reset()` and `processBlock()` itself and calls the Rust processor through its C ABI: a JUCE processor no longer implements `process()`, and a project's `PluginProcessor` keeps only what is not processing (its editor, its buses without an `audio` declaration, its native API). Runtimes receive the crate as `ctx.lib`.

  Rust static libraries link directly using the plugin's existing export controls. Windows needs no LLVM archive/object rewriting tools, and Linux Release binaries still omit debug information.

- [#331](https://github.com/soundor/soundor/pull/331) [`f28464c`](https://github.com/soundor/soundor/commit/f28464c9ef2dd445f1d6344197c93065dcc8a9cd) Thanks [@dm-balakin](https://github.com/dm-balakin)! - **Breaking:** the plugin's Rust processor and controller library now lives in `lib/`. Rename `native/` to `lib/`, update Cargo manifest paths in scripts and tooling, and run `soundor gen`. Legacy and ambiguous layouts produce a migration error without changing user files.

  Runtime authors must use `ctx.lib`, `LibraryBuildContext`, `LibraryBuildRequest`, and `LibraryArtifact` in place of the Rust crate's native-named context and types. Cargo options, processor/controller ABI, and the public `soundor:native` methods/events API are unchanged. Both JUCE and Web compile the same library for their targets.

### Patch Changes

- [#301](https://github.com/soundor/soundor/pull/301) [`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Clean up lint warnings and update callback references after React commits, keeping installed listeners stable.

- [#327](https://github.com/soundor/soundor/pull/327) [`a114b13`](https://github.com/soundor/soundor/commit/a114b13ae6fe4924d9c7fb3b662c02285a8c97f7) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Manage the complete Web host inside the runtime package, without a scaffolded
  runtimes/web project. Configure built-in input sources with webRuntime({ inputs })
  or supply a browser TypeScript/JavaScript module and compose custom inputs with
  factories from @soundor/web-runtime/input. Custom input modules use a separate browser TypeScript project;
  projects using built-in inputs need no browser configuration. Legacy web host directories require explicit migration;
  the user-owned Vite integration entry is removed.

## 0.17.1

### Patch Changes

- [#298](https://github.com/soundor/soundor/pull/298) [`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Publish all packages through npm trusted publishing with GitHub Actions OIDC.

## 0.17.0

### Minor Changes

- [#258](https://github.com/soundor/soundor/pull/258) [`553d8c4`](https://github.com/soundor/soundor/commit/553d8c430aab0c1e620dbd9d9be62448d41982f6) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Parameters with Soundor's own semantics. `parameters` is a record keyed by each parameter's stable id, with the types `float32`, `int8`…`uint32`, `boolean` and `choice` (options `{ value, label }`, their values inferred without `as const`, defaults and repeated options type errors); `int64`, `uint64` and `float64` are refused, as hosts carry parameters as 32-bit floats. A parameter declares its `access` (`automatable`, `manual`, `readOnly`), its `mapping` (`linear`, `log`, `power`, `symmetricPower`, or a custom pair of expressions), a `step`, a `unit`, and `format` and `parse` written with the new `@soundor/expression` builder. Validation resolves each one into typed expressions (`ParameterSemantics`) that runtimes compile, and checks defaults, steps, custom mappings and format/parse round trips. `soundor:parameters` adds `format()`, `parse()`, `toNormalized()` and `fromNormalized()`, and refuses writes to read-only parameters. `@soundor/expression` is a typed, JSON-serializable expression language with C++ and JavaScript compilers of identical semantics; the SDK re-exports it as `@soundor/runtime-sdk/expression`. The test runtime and Testing Library run the same compiled behavior, and `testParameters.set` sets read-only parameters as the processing does.

## 0.16.0

### Minor Changes

- [#222](https://github.com/soundor/soundor/pull/222) [`7fb3f13`](https://github.com/soundor/soundor/commit/7fb3f13f2e3435764e0c5c84ba0b2c44ef805430) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `soundor dev juce` opens the VST3 in `@soundor/vst3-host`, now an optional peer, when the project installs it and `formats` has `vst3`; otherwise the Standalone, as before. `juceRuntime({ dev: { launch } })` chooses (`'vst3'`, `'standalone'` or `false`), and the `v` and `s` keys open either at any time. The plugin's state is kept in `.soundor/state/juce/vst3.json` between launches of the host. New projects with the JUCE runtime get the host as a devDependency. In the host, `launchHost({ detached: true })` runs it in a process group of its own, so that a terminal's Ctrl+C reaches only Node. Runtimes get `ctx.paths.state`, `.soundor/state/<id>`, for what they keep between sessions and cannot make again. A local build of the host no longer needs a static libstdc++ (Fedora's `libstdc++-static`); only the published executables link it.

### Patch Changes

- [#230](https://github.com/soundor/soundor/pull/230) [`b428816`](https://github.com/soundor/soundor/commit/b42881617544d88139f6f7b2f868cdbabea4791b) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Check the template's complete dependency tree with the selected package manager before generating a project. Try the tested package versions first, then older stable versions within explicit template minimums, keeping the CLI release group together and resolving independent runtimes separately. Preserve release-age policies, explain unavailable releases and fallbacks, and install using the resolved lockfile.

- [#208](https://github.com/soundor/soundor/pull/208) [`01bf473`](https://github.com/soundor/soundor/commit/01bf473f0fe1d09678b8e34073d7642fbbbb95e7) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Enable the `soundor` package condition when bundling plugin UIs and running
  Soundor Vitest tests, including external dependencies. Libraries can expose
  Soundor and DOM implementations through the same import, with the Soundor
  entry selected for both JUCE and the web runtime. New projects include
  `customConditions: ["soundor"]` in their UI tsconfig; existing and manually
  created projects should add it to select matching TypeScript declarations.

## 0.15.0

No changes in this release.

## 0.14.0

### Minor Changes

- [#180](https://github.com/soundor/soundor/pull/180) [`938aa55`](https://github.com/soundor/soundor/commit/938aa559775f50ed7e493469e7da952bd43fe6ba) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Projects no longer list `@soundor/core`. It is now a regular dependency of every package that imports it, instead of a peer dependency the project had to provide. The CLI, `@soundor/config`, `@soundor/runtime-sdk` and `@soundor/vitest` pin the exact version their release group shares, so a project still gets one copy. The runtimes take it with a caret range. New projects from `create-soundor-app` no longer include it, and an existing project can remove it from its `devDependencies`.

## 0.13.0

### Minor Changes

- [#176](https://github.com/soundor/soundor/pull/176) [`2c7b38d`](https://github.com/soundor/soundor/commit/2c7b38db703b9a3b22d8e547fb2549be7b20b5e8) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Choose the runtimes of a new project: JUCE (the default), web, or both. The
  project gets only the chosen runtimes' packages and config entries, a typecheck
  of the Web host when it has the web runtime, and scripts that name a runtime:
  `dev` runs the first one (`soundor dev` needs one; the template's `dev` had
  none), `dev:web` the web runtime alongside JUCE, and with both, `build:juce`
  and `build:web` build one.

## 0.12.0

No changes in this release.

## 0.11.0

### Minor Changes

- [#148](https://github.com/soundor/soundor/pull/148) [`c47273e`](https://github.com/soundor/soundor/commit/c47273ed269a5c0b5e50da5ad8a222708b46743d) Thanks [@dm-balakin](https://github.com/dm-balakin)! - New projects pin every Soundor package to the exact version `create-soundor-app` was released with, instead of `latest`: before 1.0 a minor release can change APIs, so a project changes Soundor versions only when it is upgraded. React, TypeScript and the Node and React types take the ranges Soundor is built and tested with.

  Soundor supports pnpm and npm. `create-soundor-app` no longer offers Yarn or bun, and prints `npm run dev` rather than `npm dev` for npm projects; `soundor doctor` warns when it runs under another package manager.

## 0.10.1

### Patch Changes

- [#145](https://github.com/soundor/soundor/pull/145) [`1d7eb63`](https://github.com/soundor/soundor/commit/1d7eb63cc2c4288f05e34bdfe7cfc5af82ad4ccf) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Centralize guides and package references in `docs/`, with a documentation index,
  page navigation, and package README links that also work on npm. Add a project
  README and guides covering the idea, architecture, getting started, project
  lifecycle, parameters, and contributing.

## 0.10.0

No changes in this release.

## 0.9.0

### Patch Changes

- [#137](https://github.com/soundor/soundor/pull/137) [`ee85daa`](https://github.com/soundor/soundor/commit/ee85daa245fe5f71f2faa90eafb9b86db2f6026a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Name the source repository and directory in every package, so npm links each package to its source and resolves its README's relative links.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

### Minor Changes

- [#47](https://github.com/soundor/soundor/pull/47) [`213d6c1`](https://github.com/soundor/soundor/commit/213d6c133b1872b0a6f1f26f637ad07d262800e4) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `soundor dev` reloads the plugin UI on every change.

  - The CLI watches the project and rebuilds the UI bundle; each successful build writes a `build-id` last. A failed build is reported and the last good build keeps running.
  - The JUCE debug build loads the UI from disk instead of embedding it and replaces its JavaScript runtime with a fresh one on each new build (new native `DevSession`).
  - The plugin's console output and uncaught errors are written to `.soundor/dev/ui.log` and shown in the `soundor dev` terminal, with stack frames source-mapped to the TypeScript.
  - `UiBundleContext` gains `live` (with `logFile`) in dev: runtimes should load and reload such a UI rather than embed it.

- [#46](https://github.com/soundor/soundor/pull/46) [`f925d60`](https://github.com/soundor/soundor/commit/f925d60fcccd3adb98aeec89532eb5d35d51ed53) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Plugin UIs are TypeScript/TSX bundled with tsdown and run inside the plugin.

  - `soundor dev`/`soundor build` bundle `src/main.tsx` (or `.ts`/`.jsx`/`.js`) into one ES module: npm packages inlined, `soundor:*` imports kept, minified for production, source-mapped for development. Image imports (`.png`, `.jpg`, `.jpeg`, `.webp`) become content-addressed assets. Runtimes receive the bundle as `ctx.ui`.
  - The JUCE runtime compiles the bundle into the plugin and the editor's runtime evaluates it.
  - `soundor gen` emits `globals.d.ts`: the Web APIs the runtime provides and image imports, for `lib: ["ES2023"]` projects without DOM types.
  - New projects get a `src/main.ts` entry and runtime-appropriate tsconfigs.

- [#51](https://github.com/soundor/soundor/pull/51) [`f0218c6`](https://github.com/soundor/soundor/commit/f0218c64b04ce2f091229891a9a91493914f5efe) Thanks [@dm-balakin](https://github.com/dm-balakin)! - New projects and the example are React apps, and two Soundor plugins are proven to coexist in one host.

  - `create-soundor-app` scaffolds a `src/main.tsx` React UI with `@soundor/react`.
  - `soundor:host`'s `snapshot()` returns the same object until the host state changes, so it works with `useSyncExternalStore(subscribe, snapshot)`. A fresh object on every call made React loop.
  - A coexistence test loads two copies of the runtime under different ABI namespaces into one process and runs them interleaved, unloading and reloading them. A JUCE host test does the same with two real VST3s and their editors.

- [#50](https://github.com/soundor/soundor/pull/50) [`b2565bd`](https://github.com/soundor/soundor/commit/b2565bd3ed572c5e0460a52df1cb515c09e77e06) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `@soundor/react`: React for plugin UIs, rendering into the plugin view.

  - A react-reconciler renderer for `soundor:ui`: `render()`, `createRoot()`, `flushSync()`.
  - React Native–style components: `View`, `Text` (strings and nested `<Text>` flattened), `Image`, `ScrollView` (`contentContainerStyle`), `TextInput` (`value`/`onChangeText`, `onSubmitEditing`), `Pressable` (state-dependent `style` and `children`), with Web-style event props and capture variants.
  - `StyleSheet`, style arrays, and hooks: `useParameter()` and `useAnimationFrame()`.
  - `@soundor/core` ships the project-independent runtime declarations (`@soundor/core/runtime/ui.d.ts`, `globals.d.ts`) for packages written against `soundor:ui`.
  - **Breaking:** the previous `@soundor/react` (hooks over the WebView bridge) is replaced entirely.

- [#49](https://github.com/soundor/soundor/pull/49) [`48b126c`](https://github.com/soundor/soundor/commit/48b126c2b37514bb3102db5e9717b0f3c36851bd) Thanks [@dm-balakin](https://github.com/dm-balakin)! - The plugin view is drawn: a Skia renderer and the UI primitives.

  - Skia (m144) is built from source at a pinned commit, CPU-only (no GPU, PDF, SVG, ICU or HarfBuzz), once per machine into Soundor's cache directory. It needs git, Python 3 and ninja, which `soundor doctor` now checks. Its symbols stay hidden inside each plugin.
  - `soundor:ui` draws backgrounds, borders, per-corner radii, opacity, clipping, text in the platform's fonts (with fallback), images, scroll views and text inputs. Styles take CSS colors (`color`, `backgroundColor`, `borderColor`), `borderRadius`, `opacity` and `resizeMode`.
  - New primitives: `createImage()`, `createScrollView()`, `createTextInput()` (editing, selection and clipboard as default actions; `input`/`change` events; UTF-16 indices), `pressable()`, `clipboard`, and global `requestAnimationFrame`/`cancelAnimationFrame`.
  - The JUCE editor renders the UI into its view, repainting only when it changed, and uses the system clipboard.
  - The symbol check now also fails on Objective-C classes compiled into a binary (Apple platforms).
  - **Breaking:** `ui::TextMeasurer` is replaced by `ui::TextEngine`; `RuntimeHost::Options::textMeasurer` is now `textEngine` and defaults to the renderer's fonts.

- [#44](https://github.com/soundor/soundor/pull/44) [`9e54964`](https://github.com/soundor/soundor/commit/9e549648cc02a34e4e4e6c6c02713cf73089a656) Thanks [@dm-balakin](https://github.com/dm-balakin)! - **Breaking:** parameters reach JavaScript through `soundor:parameters`, the plugin view hosts Soundor's JavaScript runtime, and the WebView-era UI stack is removed.

  - `soundor:parameters` exposes every config parameter as a typed object (`get`, `set`, `subscribe`, `beginGesture`/`endGesture`, `info`), backed directly by the JUCE `AudioProcessorValueTreeState`. Changes from the audio thread reach subscribers on the UI thread through lock-free flags. `soundor gen` emits its declaration as `parameters.d.ts` (`soundor.d.ts` references both module declarations); `parameters.ts`/`parameters.json` are no longer generated.
  - JUCE plugins now build the Soundor runtime (QuickJS-NG, fetched at a pinned revision) into the plugin under a per-plugin ABI namespace. Each editor hosts a runtime, and processors supply `soundor:native` by overriding `createNativeApi()`.
  - Removed: the `@soundor/bridge` and `@soundor/react` packages, the CLI's Vite UI build and dev server, `virtual:soundor/bridge`, the runtime contract's `bridgeModule()` and `dev.ui`/`build.ui` contexts, the example and template DOM UI, and the parameter `onChange` field.

- [#42](https://github.com/soundor/soundor/pull/42) [`9b4473e`](https://github.com/soundor/soundor/commit/9b4473e111e72768af25e38a50e33b3641e2b9d3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - **Breaking:** the plugin's identity moves to a top-level `plugin: { id, name }`, `nativeMethods` is replaced by a typed `native` API, and the JUCE WebView UI is removed.

  - `plugin.id` (reverse-DNS) and `plugin.name` are required. JUCE uses them as `BUNDLE_ID` and `PRODUCT_NAME`. `juceRuntime()` options are flattened to JUCE-only settings (`jucePath`, `formats`, `companyName`, `pluginCode`, `manufacturerCode`); the codes default to stable values derived from `plugin.id`.
  - `native: { types, methods }` declares structs, enums, opaque handles and methods, including `async` ones. `soundor gen` emits `native.d.ts` (the `soundor:native` module), and the JUCE runtime generates a C++ `soundor::native::NativeApi` interface plus validated, zero-copy QuickJS bindings for it.
  - The JUCE editor no longer hosts a `WebBrowserComponent`: there is no bridge manifest, native allowlist, embedded UI bundle or dev-server URL. `@soundor/juce-runtime/bridge` is removed. The editor is an empty plugin view until the native UI lands.

- [#48](https://github.com/soundor/soundor/pull/48) [`1a6e00b`](https://github.com/soundor/soundor/commit/1a6e00b1dca06f87af6c05854c90c0e32ad6e43f) Thanks [@dm-balakin](https://github.com/dm-balakin)! - New `soundor:ui` module: the plugin view as a tree of nodes with flexbox layout and DOM-style input events.

  - `root`, `createView()`, `createText()`: `UiNode`s are `EventTarget`s with `appendChild`/`insertBefore`/`removeChild`, a React Native–style `style` (flexbox, spacing shorthands, percentages, absolute positioning, gaps, `pointerEvents`, text properties), `layout` and `getBoundingClientRect()`.
  - Layout by Yoga v3.2.1, pinned and built privately with hidden symbols.
  - Normalized input: pointer capture, hover enter/leave, clicks, wheel, keyboard, text input and focus with Tab navigation. Delivered as `PointerEvent`, `WheelEvent`, `KeyboardEvent`, `FocusEvent` and `InputEvent`, which capture and bubble along the tree.
  - `EventTarget` events now run capture, target and bubble phases when targets form a tree; `stopPropagation()` and `composedPath()` behave as on the Web.
  - The JUCE editor sizes the view's surface and forwards mouse, wheel and keyboard input; unhandled keys and wheel input go on to the host.
  - `soundor gen` emits `ui.d.ts` with the module's types.

## 0.2.0

### Minor Changes

- [#35](https://github.com/soundor/soundor/pull/35) [`ec62e01`](https://github.com/soundor/soundor/commit/ec62e0126943002e956f30d094385b11bab46c53) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Renamed @soundor/cli package to soundor

### Patch Changes

- [#37](https://github.com/soundor/soundor/pull/37) [`1ea0c8d`](https://github.com/soundor/soundor/commit/1ea0c8d61333253e4495bebc24be39812ebf9ba5) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Added package README files

## 0.1.0

### Minor Changes

- [#29](https://github.com/soundor/soundor/pull/29) [`f34ed1d`](https://github.com/soundor/soundor/commit/f34ed1deecec653a6d67ffe9c47c5357055d5d4b) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Initial release
