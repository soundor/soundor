# Third-party notices not shipped with the dependencies

A prebuilt engine archive carries the license notices of everything it links
(`licenses/` in the archive, assembled by `cmake/SoundorEngineStage.cmake`).
The standalone Skia and Hermes archives also carry their notices. The
build compares the files below with the pinned sources before compiling.
It names a mismatched file so the review can focus on the changed text.
ANGLE collects notices directly from the fetched sources.

| Directory              | Compiled into     | Source                                                                                  |
| ---------------------- | ----------------- | --------------------------------------------------------------------------------------- |
| `skia/libjpeg-turbo`   | Skia              | Skia's DEPS pin, `e14cbfaa85529d47f9f55b0f104a579c1061f9ad`                             |
| `skia/libpng`          | Skia              | Skia's DEPS pin, `d5515b5b8be3901aac04e5bd8bd5c89f287bcd33`                             |
| `skia/libwebp`         | Skia              | Skia's DEPS pin, `845d5476a866141ba35ac133f856fa62f0b7445f` (decoding)                  |
| `skia/expat`          | Skia              | Skia's DEPS pin, `6154446fccefbf3ca644894f598969113b0c7bcd`                             |
| `skia/zlib`            | Skia              | Skia's DEPS pin (Chromium's zlib), `646b7f569718921d7d4b5b8e22572ff6c76f2596`           |
| `skia/spirv`           | Skia              | the notices heading `src/sksl/spirv.h` and `GLSL.std.450.h` at the Skia revision        |
| `hermes/llvh`          | Hermes            | `external/llvh/LICENSE.txt` at the Hermes revision (LLVM's support library)             |
| `hermes/dtoa`          | Hermes            | the notices heading `external/dtoa/dtoa.c` and `g_fmt.c` at the Hermes revision                        |
| `hermes/llvm-support`  | Hermes            | `external/llvh/include/llvh/Support/LICENSE.TXT` at the Hermes revision                 |
| `hermes/openbsd-regex` | Hermes            | the notices heading `regcomp.c` and `regstrlcpy.c` in `external/llvh/lib/Support`       |
| `hermes/convertutf`    | Hermes            | the notice heading `external/llvh/lib/Support/ConvertUTF.cpp`                           |
| `hermes/libcxx`        | Hermes            | `include/hermes/Regex/LICENSE.TXT` (its regular expressions derive from libc++)         |
| `hermes/fast_float`    | Hermes            | the notice heading `external/fast_float/fast_float/fast_float.h` (string to number)     |
| `hermes/dragonbox`     | Hermes            | the notice heading `external/dragonbox/dragonbox/dragonbox.h` (number to string)        |
| `hermes/iterator-helpers` | Hermes         | the notice heading `lib/InternalJavaScript/05-IteratorHelperDependencies.js`            |
| `hermes/math-sum`      | Hermes            | the notice heading `lib/InternalJavaScript/20-MathPrototypeSumPrecise.js`               |
| `hermes/zip`           | Hermes            | `external/zip/UNLICENSE` (zip and miniz, public domain)                                 |
| `hermes/quickjs-ng`    | Hermes (Linux)    | QuickJS-NG at its pinned revision (libunicode tables)                                   |
| `unicode`              | Hermes, ada       | the notice heading QuickJS-NG's `libunicode-table.h`: their character tables are made from Unicode's data files |
| `caniuse-lite`         | npm lowering bundle | Additional attribution for the bundled browser data, alongside its CC BY 4.0 license |
| `babel`                | the engine        | `@babel/helpers`: the helpers its JavaScript modules are lowered with                   |
| `webgl`                | the engine        | the notice heading `src/gpu/webgl/idl/*.idl`, which its WebGL bindings are generated from |
| `ada`                  | the engine        | ada-url/ada `v3.4.4`                                                                    |
| `yoga`                 | the engine        | facebook/yoga at its pinned revision                                                    |
| `emscripten`           | the WebAssembly core | Emscripten's `LICENSE` and musl's `COPYRIGHT` (its libc), at the pinned Emscripten (`wasm/emscripten.json`) |

The WebAssembly core (`soundor-core.wasm`) contains the engine's own core,
Yoga, and the parts of Emscripten's system libraries it uses: musl's libc,
whose notice is in `emscripten/`, and LLVM's libc++, libc++abi and
compiler-rt, whose LLVM exception asks for no notice in compiled form. Its
notices are `webLicenses()` (`node/src/web.ts`), which the web archive and
the web runtime both use.

Skia's skcms is Skia's own code, under Skia's license. JSI ships with Hermes
under its license. `cmake/angle/notices.py` collects ANGLE's notices, and fails
the build when ANGLE compiles third-party code without one.

The other dependencies embed code whose notice is only in a file's heading, so
a new revision needs a look at the sources it compiles. They were last read at
these; the staging step fails when a pin is not the one here:

- Skia `6a0ecb79bd4a09d2c4e115e50e3bcd182fd06d0b`
- Hermes `68272abc6b3079246c1972be443f595be07dde08`
- QuickJS-NG `6d46d07d04041b40f4f49eaa7fdebe44c314c699`
- Ada `3.4.4`
- Yoga `042f5013152eb81c1552dec945b88f7b95ca350f`

Linux accessibility links the system's shared GIO/GLib libraries (LGPL-2.1-or-later). They are not copied into prebuilt archives. See `NOTICE.md` for
system-library distribution requirements. Windows uses native UI Automation system
libraries.
