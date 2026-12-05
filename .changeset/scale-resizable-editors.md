---
'@soundor/config': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
---

Editors with `resizable: true` now scale the UI by default, keeping the opening layout and asking the host to preserve its aspect ratio. To keep the previous reflow behavior, set `editor: { resizable: true, resize: 'layout' }`. Editors are still fixed-size unless they opt into resizing.
