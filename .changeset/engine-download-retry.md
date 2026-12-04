---
'@soundor/engine': patch
---

`engine()` sends a prebuilt archive's download again, up to three times in all, when it fails on the network. Node's `fetch` reuses kept-alive connections, and GitHub closes idle ones, so the second archive downloaded in one process (the release engine after the debug one was built) could fail at once with `fetch failed (other side closed)`. An HTTP error, a checksum mismatch and the timeout are still final, and a failure is still never a reason to build from source.
