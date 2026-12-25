---
'@soundor/config': patch
---

A `choice` parameter can have hundreds of options. Its expressions nested a level per option, so a VST3 plugin with a choice of about 60 options did not load, and one of about 130 did not work in the browser.
