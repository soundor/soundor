---
'@soundor/engine': minor
---

Remove the build without GPU support: `SOUNDOR_ENABLE_GPU` and the `nogpu` preset are gone, and every engine is built with ANGLE (and Skia's Ganesh where it is enabled). Drawing on the CPU at run time, where there is no usable GPU, is unchanged. A prebuilt archive whose `soundor-engine.json` says `"gpu": false` is refused, and configuring the engine for iOS stops with an error until ANGLE has an iOS build.
