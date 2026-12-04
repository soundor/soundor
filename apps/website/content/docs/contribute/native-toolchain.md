---
title: 'Native toolchain'
description: 'How native builds find their compilers: Ninja on every platform, Clang on Linux, MSVC on Windows without a developer prompt, and the toolset releases are built with.'
---

Source: [`native-toolchain/`](https://github.com/soundor/soundor/tree/main/native-toolchain).

`@soundor/native-toolchain` is how Soundor's native builds find their
compilers and the environment those run in. It is private and never
published: the packages that run CMake or a linker on a user's machine take
it as a development dependency (`workspace:*`) and tsdown inlines it into
their `dist`, so each published package carries the copy it was built and
tested with.

| Package                 | Uses it for                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `@soundor/engine`       | `engine({ mode: 'source' })`'s CMake build, and the native suites' `test:native`/`lint:native` |
| `@soundor/vst3-runtime` | the adapter's build (`build:native`, source mode), and `link.exe` for Windows plugins          |
| `@soundor/vst3-host`    | its source build (`prepare --mode source`) and `test:native`                                   |

## What it does

It finds tools and sets up their environment, and never adds a compiler
flag: what changes a build's output belongs in the CMake of what is built.

- **Generator:** Ninja on every platform (`generatorArguments()`, or
  `withNinja()` for what cannot take `-G`, such as `cmake --workflow`),
  unless `CMAKE_GENERATOR` names another. Visual Studio's generator still
  works when named there; Soundor's builds and CI use Ninja.
- **Compilers** (`compilerEnvironment()`): Clang on Linux wherever `CC` or
  `CXX` names none (the engine and the adapter build with Clang only), Apple
  Clang on macOS, MSVC on Windows. `toolEnvironment()` is the same without
  choosing a compiler on Linux and macOS, for the VST3 host, which builds
  with any.
- **MSVC** (`findMsvc()`): Ninja, unlike Visual Studio's generator, does not
  set up MSVC itself, and every configure, build and test step needs its
  environment (`PATH`, `INCLUDE`, `LIB`, ...). A developer environment that
  is already set up (an "x64 Native Tools" prompt) is used as it is.
  Otherwise vswhere (at the Visual Studio Installer's fixed place) finds the
  newest Visual Studio or Build Tools with the C++ x64 tools, and its
  `vcvars64.bat` runs once per process; what it changes is applied to the
  environment of each command. Visual Studio's "C++ CMake tools for
  Windows", part of "Desktop development with C++", put their Ninja on that
  `PATH`.
- **The toolset:** `SOUNDOR_MSVC_VERSION` (`14.44`) asks for one instead of
  the newest (`vcvars64.bat -vcvars_ver`). A developer environment of
  another version is an error, never a silent mismatch.

Errors are `NativeToolchainError`s saying what to install, recognized by
their name (`isNativeToolchainError()`): several inlined copies can share a
process. Each package rethrows them as its own (`SoundorEngineError`,
`EnvError`, `Vst3HostError`).

## The toolset releases are built with

`engine/cmake/toolchain.json` names the MSVC toolset the engine's releases, the
VST3 runtime's Windows adapters and the VST3 host are built with: the oldest
that can link a prebuilt engine, as a linker reads what its own version or an
older one compiled. It is an input of the engine's fingerprint
(`engine/scripts/engine-inputs.mjs`), so changing it builds new prebuilts.
CI's [`native-toolchain` action](https://github.com/soundor/soundor/blob/main/.github/actions/native-toolchain/action.yml)
exports it as `SOUNDOR_MSVC_VERSION` (and `SOUNDOR_MSVC_TOOLSET`, which
names the native dependency caches and releases). Local builds use the
newest installed toolset unless `SOUNDOR_MSVC_VERSION` is set.

The package itself is not an input of the engine's fingerprint, and a
development dependency releases nothing: a change to it reaches users when a
package that inlines it is released, with a changeset for each one that
should carry it.

## Running CMake directly

Scripts that go through the package (`build:native`, `test:native`) need no
developer prompt. CMake run by hand on Windows needs MSVC's environment:
run it in a developer prompt, or through the package's command, which sets
up the same environment as the scripts (and `CMAKE_GENERATOR=Ninja` unless
set):

```sh
node native-toolchain/src/cli.ts run cmake --workflow --preset dev   # from engine/: ../native-toolchain
node native-toolchain/src/cli.ts msvc                                # the MSVC it finds
```

CI runs its direct CMake calls the same way. It never exports MSVC's
environment into a job: in Git Bash, Git's own `link.exe` comes first on
`PATH`, and Rust would link with it.

## License

MIT
