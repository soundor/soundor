---
'@soundor/vst3-runtime': minor
---

On Windows, source mode builds the engine and the adapter with Ninja, as on Linux and macOS, unless `CMAKE_GENERATOR` names another generator. It sets up MSVC's environment from Visual Studio's `vcvars64.bat`, so no developer prompt is needed. Visual Studio's "C++ CMake tools for Windows" component, part of "Desktop development with C++", provides Ninja, and `soundor doctor` now checks for Ninja on Windows too. Plugins are linked with the `link.exe` that `SOUNDOR_MSVC_VERSION` names, when it is set.
