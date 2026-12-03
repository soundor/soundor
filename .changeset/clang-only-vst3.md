---
'@soundor/vst3-runtime': minor
---

Source mode builds the engine and the adapter with Clang on Linux, the only compiler they build with: `clang` and `clang++` unless `CC` and `CXX` name another, and `soundor doctor` checks them. Prebuilt mode is unchanged: it compiles nothing and links with the system's `c++`, GCC's or Clang's. The adapter's X11 window no longer looks up libX11's functions through a pointer that may be null, which broke the Release build with GCC.
