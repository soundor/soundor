# @soundor/vitest-e2e

## 0.26.4

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.26.4

## 0.26.3

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.26.3

## 0.26.2

### Patch Changes

- Updated dependencies [[`1d26958`](https://github.com/soundor/soundor/commit/1d26958bef83f92e9283fceed44b95fec8802e98)]:
  - @soundor/vst3-host@0.4.0
  - @soundor/driver@0.26.2

## 0.26.1

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies [[`7ecf2bf`](https://github.com/soundor/soundor/commit/7ecf2bf124936f0ecfc2478cf135d1a7cf955b3a)]:
  - @soundor/driver@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.25.0

## 0.24.0

### Patch Changes

- Updated dependencies [[`da14c5d`](https://github.com/soundor/soundor/commit/da14c5d994ce6960aaf5b683624e440d68e064ca), [`e34642b`](https://github.com/soundor/soundor/commit/e34642b6ec940b19c144dbf03e6289e5c485f991)]:
  - @soundor/driver@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.23.0

## 0.22.2

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.22.2

## 0.22.1

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.22.1

## 0.22.0

### Minor Changes

- [#465](https://github.com/soundor/soundor/pull/465) [`8133a04`](https://github.com/soundor/soundor/commit/8133a04747f27cd67f325817208d361d2ac9abbe) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Assert accessible value text with `toHaveValueText()` in simulated and VST3 tests. Simulated tests also gain `toBeChecked()` and `toBeExpanded()`, and VST3 tests can wait for an exact host parameter value with `toHaveNormalizedValue()`.

### Patch Changes

- Updated dependencies [[`e5f0311`](https://github.com/soundor/soundor/commit/e5f0311577a6fa7cf2fc00f1327b95d2b45f9f5e), [`a761bf7`](https://github.com/soundor/soundor/commit/a761bf79331cdf4be5c92e2634ba42b7e1b31249), [`c204066`](https://github.com/soundor/soundor/commit/c20406606cc118dfe59ff77a657a9c56be1cc49b)]:
  - @soundor/vst3-host@0.3.0
  - @soundor/driver@0.22.0

## 0.21.1

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies []:
  - @soundor/driver@0.19.0

## 0.18.0

### Patch Changes

- [#301](https://github.com/soundor/soundor/pull/301) [`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Clean up lint warnings and update callback references after React commits, keeping installed listeners stable.
- Updated dependencies [[`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65), [`c15667d`](https://github.com/soundor/soundor/commit/c15667dee72d1d70cb3bf8c19275791fd5fc93a6)]:
  - @soundor/driver@0.18.0
  - @soundor/vst3-host@0.2.0

## 0.17.1

### Patch Changes

- [#298](https://github.com/soundor/soundor/pull/298) [`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Publish all packages through npm trusted publishing with GitHub Actions OIDC.
- Updated dependencies [[`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee)]:
  - @soundor/driver@0.17.1

## 0.17.0

### Minor Changes

- [#275](https://github.com/soundor/soundor/pull/275) [`6cfc628`](https://github.com/soundor/soundor/commit/6cfc628494cb431a15d98f50d7c696ba19a89348) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Narrow the `@soundor/vst3-host` peer dependency to a caret range matching the host release used for development, instead of accepting every pre-1.0 minor. This supports patches in the current minor without claiming compatibility with future breaking host API changes. The host remains optional for the Driver and JUCE runtime and required for Vitest E2E.

### Patch Changes

- [#261](https://github.com/soundor/soundor/pull/261) [`ca998c9`](https://github.com/soundor/soundor/commit/ca998c9f20b6d455d4a33778fd05601868208c3a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Default E2E polling assertions to five seconds so native host and UI reads have time to complete. Preserve explicit project and per-assertion timeouts.
- Updated dependencies [[`3275981`](https://github.com/soundor/soundor/commit/32759813fd8c6ef0f59fa10f7d2c2dc6e2f291a3), [`d5b9b16`](https://github.com/soundor/soundor/commit/d5b9b167c52bea1113785d84d62fb78e8409d06d), [`6cfc628`](https://github.com/soundor/soundor/commit/6cfc628494cb431a15d98f50d7c696ba19a89348)]:
  - @soundor/driver@0.17.0

## 0.16.0

### Minor Changes

- [#217](https://github.com/soundor/soundor/pull/217) [`cdb88a2`](https://github.com/soundor/soundor/commit/cdb88a2b2dd41a9267b5ea7c685d99023abb3220) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add audio helpers: `sine`, `noise`, `impulse` and `silence`; `peak`, `rms` and `dominantFrequency`; `noteOn` and `noteOff`; `render()`, which processes a request in chosen block sizes; `readWav` and `writeWav`; and the `toBeSilent`, `toBeCloseToAudio` and `toMatchAudioSnapshot` matchers.

- [#216](https://github.com/soundor/soundor/pull/216) [`8e00a56`](https://github.com/soundor/soundor/commit/8e00a56c539437d5019ec494d730a360775b29f6) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add the `toBeChecked`, `toBeEnabled`, `toHaveFocus` and `toMatchScreenshot` matchers. A failed test now leaves a screenshot, the UI tree and the host's log in `.soundor/test-results/`.

- [#214](https://github.com/soundor/soundor/pull/214) [`cdbebe4`](https://github.com/soundor/soundor/commit/cdbebe4624eeb57c7d7be6840d10e2a0e92b2cf7) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `@soundor/vitest-e2e`: Vitest tests of a built VST3 plugin in the real host, with `launchPlugin()`, `launchHost()`, the `soundor({ vst3 })` plugin and the `toBeVisible`, `toBeHidden` and `toHaveText` matchers. `Vst3Plugin` from `@soundor/driver/vst3` gains locators that survive a reopened editor, `pointer`, `keyboard`, `screenshot()` and `parameter()`. `Vst3Host` gains `parameter(title)`.

### Patch Changes

- [#215](https://github.com/soundor/soundor/pull/215) [`9e4c0ef`](https://github.com/soundor/soundor/commit/9e4c0efa87a2743965921a0590c61f161faeb0bf) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `soundor build juce --debug`: a one-shot Debug build with DevTools and the UI embedded, for tests, in `.soundor/debug/juce/<format>/`. Add `--out <dir>` to `soundor build`, for releases and debug builds.
- Updated dependencies [[`c6a011f`](https://github.com/soundor/soundor/commit/c6a011f5fcbe805ff4c9def2b1d3ddc50dadf89b), [`cdbebe4`](https://github.com/soundor/soundor/commit/cdbebe4624eeb57c7d7be6840d10e2a0e92b2cf7)]:
  - @soundor/driver@0.16.0
