---
'@soundor/vst3-runtime': patch
'@soundor/web-runtime': patch
---

A project without a Rust library (`lib/Cargo.toml`) is told to start from create-soundor-app or see the Rust processor guide, rather than to run `soundor gen`, which no longer creates one.
