---
'@soundor/engine': patch
---

Expand native license coverage and include attribution for caniuse-lite in the bundled JavaScript tools. Standalone Skia and Hermes archives now include the reviewed notices, which are checked against upstream sources. The archives now also carry those of libdrm, volk, cJSON, AMD's FidelityFX SPD, Granite's ETC decoder, ANGLE's overlay font and the Khronos headers (ANGLE), LLVM's support library, OpenBSD's and libc++'s regular expressions and ConvertUTF (Hermes), the SPIR-V headers (Skia), the Unicode data behind Hermes's and ada's tables, Khronos' WebGL IDL and Babel's helpers. Rebuild plugins with this version to ship them. The build now fails when ANGLE compiles third-party code without a notice, or when a dependency's pin changes without its notices being checked.
