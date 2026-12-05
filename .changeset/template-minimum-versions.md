---
'create-soundor-app': minor
---

The template now includes the Rust crate: `lib/` (a gain processor in decibels, an empty controller, and their tests) and `rust-toolchain.toml`, with the Cargo package named after the project and the library named `plugin` (`use plugin::PluginProcessor;` in its tests). Before, `soundor gen` wrote them, and when the newest `soundor` could not be installed (unpublished yet, or too new for a `minimumReleaseAge` policy), an older one could scaffold a processor that applied the template's decibel `gain` as a linear factor: silence at the default 0 dB. New projects no longer fall back to a `soundor` older than 0.22.1, nor a web runtime older than 0.13.0, the first with the parameter methods the template's UI calls.
