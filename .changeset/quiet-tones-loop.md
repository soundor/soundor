---
'@soundor/vst3-host': patch
---

Audition plugins with WAV, MP3, or FLAC files from the native host's file picker or `setAudio({ file })`. Audio loops during transport playback. PCM is limited to 64 MiB before and after conversion, and failed file loads leave the current input active.
