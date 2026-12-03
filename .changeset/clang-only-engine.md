---
'@soundor/engine': minor
---

The engine builds with Clang only on Linux and macOS (MSVC on Windows), as Skia, ANGLE and Hermes already did: configuring it with another compiler, GCC included, stops with an error saying which to use. `engine()`'s native source builds pass `clang` and `clang++` on Linux unless `CC` and `CXX` name a compiler (`compilerEnvironment()`, exported for the VST3 runtime). Animation keyframes that start after 0 no longer go through a `vector::insert` at the front, which GCC 13 flagged at `-O3`.
