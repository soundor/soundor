---
'@soundor/vst3-runtime': minor
---

Factory presets are no longer the VST3 plugin's program list. The root unit has no program list and the plugin no program-change parameter, so a host's program selector no longer lists or loads them; the plugin's UI does, through `soundor:presets`. A program list identified presets by index, showed only their names, and could make hosts take MIDI Program Change for themselves: Program Change now always reaches the plugin's MIDI handler. Projects saved with the program list still load. A host's own presets (`.vstpreset` files) save and restore the whole state, as before.
