---
'@soundor/engine': patch
---

On the web, a `menuitem` whose `accessibilityState` has `checked` is exposed as ARIA `menuitemcheckbox` with `aria-checked`, so screen readers say whether it is ticked, as they already do in the VST3 runtime. Menu items without `checked` stay `menuitem`.
