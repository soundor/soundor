---
'@soundor/engine': minor
---

Native builds use Ninja on Windows too, as on Linux and macOS, unless `CMAKE_GENERATOR` names another generator. `engine({ mode: 'source' })` sets up MSVC's environment itself: a developer prompt's when there is one, otherwise from Visual Studio's `vcvars64.bat`, found with `vswhere`. `SOUNDOR_MSVC_VERSION` (for example `14.44`) picks a toolset instead of the newest. Hermes follows the project's generator. `engine/cmake/toolchain.json` names the MSVC toolset releases are built with, and it is part of the engine's input fingerprint. The engine's other dependencies are not: only Babel's dependency graph is.
