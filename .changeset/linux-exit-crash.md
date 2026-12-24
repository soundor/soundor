---
'@soundor/engine': patch
'@soundor/vst3-runtime': patch
---

Fixed a crash of the host process as it exits on Linux, after it unloaded a plugin whose UI had called an async native method (pluginval reported success, then ended with exit code 139). The engine no longer closes the system libraries it loads (libX11, libXi, libxkbcommon, libxcb): closing one while the process exits could unmap the plugin that was doing so. They stay loaded until the host exits.
