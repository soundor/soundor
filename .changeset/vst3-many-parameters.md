---
'@soundor/vst3-runtime': patch
---

VST3 plugins with many parameters, or with deeply nested `format` and `parse` expressions, load: the adapter no longer refuses a plugin descriptor of more than 100,000 JSON values (which about 270 `float32` parameters with a `format` and a `parse` could reach), and it reads expressions as deep as the config accepts.
