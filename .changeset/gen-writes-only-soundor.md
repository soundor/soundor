---
'soundor': minor
---

`soundor gen` (and so `soundor dev` and `soundor build`) writes only under `.soundor/`: it no longer creates a Rust starter crate (`lib/`, `rust-toolchain.toml`) when `lib/Cargo.toml` is missing. New projects get the crate from create-soundor-app's template; a project without one fails to build with a message that says where to get it.
