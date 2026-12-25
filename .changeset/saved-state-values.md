---
'@soundor/core': patch
'@soundor/vst3-runtime': patch
---

Large state is saved and restored: a plugin whose state holds more than 100,000 values in all no longer loses it. The VST3 processor refused such state, so the host saved an older one, and neither runtime restored a document that large. The documented limits stay: 8 MiB, 64 levels and 100,000 elements in each array. `presets.list()` in a VST3 plugin also works with any number of presets.
