---
'@soundor/engine': minor
'@soundor/environment': minor
'@soundor/test-runtime': minor
'@soundor/testing-library': minor
---

Add `accessibilityState.multiselectable` for a `listbox` or `tablist` whose choices can be selected together: `aria-multiselectable` on the web, the multiselectable state on Linux (AT-SPI), and `Selection.CanSelectMultiple` with `AddToSelection`/`RemoveFromSelection` on Windows (UI Automation). Testing Library's role queries take a `multiselectable` option.
