---
'@soundor/engine': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
'@soundor/environment': minor
'@soundor/test-runtime': minor
'@soundor/vitest': minor
'@soundor/testing-library': minor
'@soundor/driver': minor
---

`openFiles({ types, multiple })` of `soundor:fs` lets the user pick files for the plugin to read, in the system's window (the browser's, on the web): each has a `name`, a `size`, `text()` and `bytes()`, never a path. It works in response to user input only, resolves to `null` when the user cancelled, and rejects with a `TypeError` when a file is of none of `types`. A file that changed or went since it was picked, or is larger than 1 GiB, rejects with a `NotReadableError` when read. In tests, `testHost.answerOpenFiles()` says what the user picks, and the Driver's `answerFileWindow()` takes several paths.
