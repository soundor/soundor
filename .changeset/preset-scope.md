---
'@soundor/config': minor
'@soundor/core': minor
---

Factory presets carry the plugin's sound and leave the rest alone. A parameter is in presets unless it declares `preset: false`; the bypass parameter and read-only parameters are always out. A state field is out of presets unless it declares `preset: true`. A resolved preset holds only what presets carry, so every load (the UI, the Rust controller, History, the host's program selector) writes only those values, and `modified` and the selection inferred on restore compare only them. View settings, selections, A/B slots and bypass no longer reset when a preset loads.

Breaking: a factory preset that sets a state field must now declare `preset: true` on it, and one that sets the bypass parameter or a parameter with `preset: false` is refused; both errors name the flag. State that presets used to reset to its default when loaded now keeps its value.
