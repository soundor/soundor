---
'@soundor/engine': minor
---

Build the engine and its dependencies (Skia, ANGLE and Hermes) with Clang on Windows too: `clang-cl`, with MSVC's ABI, C++ library and linker. Skia's CPU drawing uses SIMD there now, which makes drawing UIs and 2D canvases faster. Plugins linking a prebuilt engine need nothing new. Building the engine from source on Windows now needs Clang ("C++ Clang Compiler for Windows" in the Visual Studio Installer, or LLVM) beside Visual Studio's C++ tools, and refuses MSVC's `cl`. In a source checkout on Windows, the published WebAssembly core is found again: its sources' line endings no longer count as a difference.
