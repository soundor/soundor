---
'@soundor/core': patch
'soundor': patch
'@soundor/vst3-runtime': patch
'@soundor/web-runtime': patch
---

Run `soundor doctor` Rust checks in the project root so they use the same Rust
toolchain as the build, even from a subdirectory or with `--config`. Skip the
web runtime's WebAssembly target check when `lib/Cargo.toml` is absent.
