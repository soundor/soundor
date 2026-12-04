---
'create-soundor-app': patch
'soundor': patch
---

New projects' `gain` parameter holds decibels (−60 to +12 dB, default 0 dB) instead of a linear 0 to 1 labelled `dB`. When a float32 `gain` has `unit: 'dB'`, the Rust processor that `soundor gen` scaffolds converts it to a linear gain (`10^(dB / 20)`) before ramping, and its tests check it in decibels; a `gain` without that unit is still applied as a linear factor. The template's UI shows the parameter's formatted value and drags its normalized position.
