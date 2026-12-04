---
'@soundor/vst3-host': minor
---

Building the host from source (`prepare --mode source`) uses Ninja on every platform, unless `CMAKE_GENERATOR` names another generator. On Windows it sets up MSVC's environment from Visual Studio's `vcvars64.bat`, so no developer prompt is needed.
