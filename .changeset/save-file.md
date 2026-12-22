---
'@soundor/engine': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
'@soundor/environment': minor
'@soundor/test-runtime': minor
'@soundor/vitest': minor
'@soundor/testing-library': minor
'@soundor/devtools-protocol': minor
'@soundor/devtools-server': minor
'@soundor/driver': minor
---

`saveFile({ name, data })` of `soundor:fs` asks the user where to save a file and writes it there: in the system's window natively (`NSSavePanel`, Windows' Save As dialog, the desktop portal's or else zenity's or kdialog's on Linux), as a download in the browser. It works in response to user input only, and resolves to the file's name, or to `null` when the user cancelled. In tests, `testHost.savedFiles()` lists the files and `testHost.answerSaveFile()` says what the user does; the Driver's and `launchPlugin()`'s `answerFileWindow()` answer the window of a real plugin.
