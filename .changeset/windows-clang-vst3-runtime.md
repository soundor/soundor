---
'@soundor/vst3-runtime': minor
---

Build the VST3 adapter with Clang on Windows too (`clang-cl`). Source mode (`vst3Runtime({ engine: { mode: 'source' } })`) needs Clang there, beside Visual Studio's C++ tools, and `soundor doctor` checks it. The default mode needs nothing new.
