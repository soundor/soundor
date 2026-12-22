---
'@soundor/engine': minor
'@soundor/environment': minor
'@soundor/react': minor
'@soundor/test-runtime': minor
---

Add `ellipsizeMode` to `Text` (and to a text node's style): with `'tail'`, a text that does not fit its `numberOfLines` ends with "…", cut between characters at the same place in every runtime. The node's `text` and its accessible name stay whole. `'clip'`, the default, cuts without a sign, as before.
