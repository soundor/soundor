---
title: 'Engine reference'
description: 'Embedding API, JavaScript language support, modules, graphics, accessibility, dependencies, symbol isolation, builds, and animation contracts.'
---

Source: [`engine/`](https://github.com/soundor/soundor/tree/main/engine).

The independently versioned C++ engine owns the native UI runtime, its public
headers, embedded resources and dependency recipes. The VST3 integration lives
in `@soundor/vst3-runtime`.

The engine exports its Hermes module-lowering tool from
`@soundor/engine/native-module`.
Engine is outside the fixed Changesets group and does not depend on core.
Ordinary core releases therefore do not force an engine release. The ordinary
package build compiles this small JavaScript tool only, never native libraries.

Consumers `add_subdirectory()` the installed engine package and link
`Soundor::Engine`, built from its sources (`SOUNDOR_ENGINE_MODE=source`) or
taken from an extracted prebuilt archive (`SOUNDOR_ENGINE_PREBUILT_*_DIR`, as
the VST3 runtime's adapter build does with the archive `engine()` prepares;
see [Prebuilt engines](#prebuilt-engines) and [Soundor Engine](/docs/engine)).

## Native runtime

The C++ side of Soundor's embedded JavaScript runtime: the engine that runs
a plugin's UI JavaScript on the UI/message thread. DSP stays native and never
touches JavaScript.

This library is **backend-independent**: it includes no plugin format's SDK,
so it builds and tests without a plugin host. The VST3 adapter lives in
`runtimes/vst3-runtime/native/`.

Each plugin view loads its UI bundle into a separate runtime. Development loads
source for reloading; production embeds compiled Hermes bytecode. The engine
provides layout, rendering, accessibility, the Web platform layer, and the
`soundor:*` modules.

## Development inspection

`SOUNDOR_ENABLE_DEVTOOLS` defaults to OFF. Native development/test presets enable
it only for Debug; release configurations compile `SOUNDOR_DEVTOOLS=0` and plugin
production builds force it off. `debug::Inspector` accepts plain protocol
commands on the owning thread, reading the actual `RuntimeHost`/`Surface` without
retaining either across generations. It exposes bounded snapshots of both UI
roots, relevant normalized style/presentation data, layout, text, visibility,
focus and the existing semantic tree. Semantic inspection preserves pending
platform accessibility updates.

The bridge is the engine's too: `debug::Bridge` (`include/soundor/debug/Bridge.h`)
connects a plugin to the server `soundor dev` runs. It reads the session file
`SOUNDOR_DEVTOOLS_SESSION` names (an endpoint on `127.0.0.1` only, a token,
the project), registers the plugin under its runtime's name, long-polls
`/runtime/poll` for commands and posts answers and captures, on two worker
threads, through the system's HTTP stack (`platform::systemHttpClient()`,
proxies off, redirects refused, no timeout for the poll). Nothing in the
plugin listens. Every runtime's editor makes one in Debug builds through
`editor::Editor` (see "`editor::Editor`"), which calls `tick()`, `pointer()`,
`key()` and `renderFrame()`.
Commands arrive as JSON text: `debug::Value::parse` (the engine's
`soundor::json`, at most 64 levels) and `debug::Command::parse` decode them
in the engine, so a bridge only moves bytes. `UI.hitTest` and the
`Input.*` commands (`src/debug/Input.cpp`) dispatch synthetic input through
`Surface::pointer`, `wheel`, `key` and `text`, the same entry points a
platform's input uses, then run pending jobs as the editor does after
real input. `Surface::key(input, typed)` is the shared key entry: the key
event, then its text when the UI leaves a press unhandled. The Inspector
keeps each client's state apart, by the `client` of its commands (at most
`Inspector::maxClients`): its synthetic pointer, with an ID of its own from
`Inspector::automationPointer`, so its hover and capture never mix with the
real mouse's or another client's; the buttons and keys it holds; its
highlight; and its picker. `Surface::debugHighlights` holds every client's
highlight and the picker's hovered node, which `DebugOverlay` draws in one
cached layer. A `clientGone` command releases that client's held input (a
`pointercancel`, `keyup`s) and removes its highlight; transport loss and
bridge reset release every client's; a generation change forgets them, as
the old surface went with its host.

`Capture.screenshot` (`src/debug/Capture.cpp`) draws the whole view with
`RuntimeHost::render()` (the view renderer that rasterizes the layers, GPU
canvases read back once) at the surface's scale, crops it to a node's
bounds when asked, and encodes PNG with Skia (`src/render/Png.cpp`). The
result goes through `Inspector::attachments()`: the bridge's worker uploads
the PNG before it sends the answer, so nothing blocks the UI thread on the
network. Without an attachment channel, captures are `CAPTURE_UNAVAILABLE`.

Full snapshots are on demand and bounded to 5000 nodes and a transport budget,
with truncation reported. Subscribed revision notifications are coalesced to
10 Hz. Structure changes invalidate the tree; text/role/name changes include
bounded metadata patches (up to 128 nodes/200 KB). Geometry-only changes do not
serialize the full tree. Metadata capture is inactive without subscribers.
Computed styles beyond stored normalized inputs and presentation values are
not invented. Source component/file information and property overrides are
not available from arbitrary native nodes.

Native diagnostics reuse the real `AnimationTimeline` and existing host, surface,
frame and compositor counters. Animation capture is subscription-driven, with
bounded lifecycle queues and on-demand active snapshots. `Inspector::renderFrame`
wraps the normal frame/composition path only during explicit recording. Node paint
clocks are enabled only then; no new instrumentation touches audio callbacks.
Recordings sample at up to 10 Hz and retain 300 samples. An instance has one
recording, shared by its clients: any client starts or stops it, and it stops
once every client that started it is gone. Reset clears recording state on
transport loss and reload. Stopping preserves the current samples.

Frame timing measures CPU production/submission work, not GPU execution. Existing
UI tick phases expose dispatch work, not total Hermes execution time. Delayed UI
tick intervals are not claimed as dropped GPU frames. See the
[protocol measurement contract](/docs/contribute/devtools-protocol#animation-and-performance-data)
for fields, limits, read-only property inspection and source metadata limitations.

Picker interception precedes normal event routing: active capture is cancelled,
selection press/release and Escape are consumed, and suppressed releases remain
suppressed after a disconnect or reload. Hit testing uses the engine's real
stacking, portals, scrolling and transforms. Highlighting stores only scoped
node IDs on the surface, not UI nodes or style overrides. `render::DebugOverlay`
appends a Skia raster layer after normal content for CPU or GPU composition,
with ancestor clipping and world transforms. Static highlights keep their
rasterization even when unrelated UI styles change; no WebGL readback is added.

The bridge's HTTP runs on worker threads, authenticated; it reads a protected
descriptor provided by the launcher, never discovers ports. Commands carry a
server-stamped target generation, including commands without node references.
Cancellation removes queued work; host replacement rejects old-generation
commands. Network results contain no JSI values or native node references.
Worker failures cannot perform engine mutations or stop audio. The engine's
`debug/BridgeTests.cpp` and `debug/InspectorTests.cpp` cover these; the
[Driver](/docs/driver) and [`@soundor/vitest-e2e`](/docs/testing/e2e) suites
drive a real VST3 plugin through them.

## The system's HTTP stack

`platform::systemHttpClient()` (`include/soundor/platform/Platform.h`) is the
`HttpClient` both native runtimes give `fetch()` and the DevTools bridge. It
is always the system's own stack, never one Soundor carries, so HTTPS, its
certificates and its fixes are what the operating system keeps up to date:

| Platform   | Stack                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| macOS, iOS | `NSURLSession`, ephemeral sessions (no cookies, cache or credentials kept); a delegate made at run time refuses redirects when asked             |
| Windows    | WinHTTP, the system's proxies (automatic from Windows 8.1); HTTP/2, and HTTP/3 where Windows has it (11 and later)                               |
| Linux      | the system's libcurl, `dlopen`ed when first used (`libcurl.so.4`, else `libcurl-gnutls.so.4`), never linked: no curl headers are needed to build |

On Linux the few functions and constants used are declared by hand
(`src/platform/linux/CurlHttpClient.cpp`): libcurl's ABI has not changed
since 2006. HTTP/3 is asked for only where the library has it and falls back
from it (7.88 and later); otherwise curl's default (HTTP/2 over TLS). Without
libcurl, every request fails with "HTTPS needs libcurl (libcurl.so.4), which
this system lacks", and the VST3 runtime's `soundor doctor` warns. The
library is never unloaded (hosts may use it too) and `curl_global_init` runs
once. `HttpRequest` says whether proxies apply (`proxy`), whether redirects
are followed (`followRedirects`) and its timeouts (`connectTimeoutMs`,
`timeoutMs`, 0 for none). A cancelled request stops within about 50 ms and
completes with `"aborted"`; destroying a client completes what is left the
same way. `tests/platform/HttpClientTests.cpp` runs each against a real
server on localhost.

## Opening URLs and user activation

`platform::systemUrlOpener()` (`include/soundor/platform/Platform.h`) is the
`UrlOpener` the VST3 runtime gives `soundor:host`'s `openURL()`
(`RuntimeHost::Options::urlOpener`; without one, `openURL()` rejects with a
`NotSupportedError`). It refuses any scheme but `http:`, `https:` and
`mailto:`, and hands the URL to the system on a thread of the module's
(`soundor-open`, ended by `releaseModuleResources()`), one call at a time,
never on the UI thread:

| Platform | Call                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------- |
| macOS    | `NSWorkspace openURL:` (`src/platform/apple/OpenUrl.mm`); iOS, whose plugins are app extensions, refuses                   |
| Windows  | `ShellExecuteW` with the `open` verb, COM apartment-threaded without OLE1 DDE on that thread (`src/platform/windows/`)     |
| Linux    | GIO's `g_app_info_launch_default_for_uri`: the scheme's default handler, the XDG desktop portal's OpenURI inside a sandbox |

`openURL()` needs user activation, as browsers' transient activation:
`ui::Surface` records input the user gives (a pointer pressed or released, a
key pressed other than Escape or a lone modifier, an accessibility action
other than focus and blur) before its listeners run, and
`consumeUserActivation()` takes it if it is at most
`userActivationDuration` (5 seconds) old. `host.js` checks the URL first (an
absolute `http:`, `https:` or `mailto:` URL, through `URL`), so a refused
URL leaves the activation; the web runtime and the simulated runtime make
the same checks with the same messages.

### File windows

`platform::systemFileDialogs()` is the `FileDialogs` the VST3 runtime gives
`soundor:fs`'s `saveFile()` and `openFiles()`
(`RuntimeHost::Options::fileDialogs`; without one, they reject with a
`NotSupportedError`). It takes a function that gives the
editor's native view, asked on the UI thread each time, and finds the host's
window that holds it.

| Platform | Window                                                                                                                                                                                                                                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS    | `NSSavePanel` or `NSOpenPanel` as a sheet (`src/platform/apple/FileDialogs.mm`), on the main thread, which goes on; iOS has none                                                                                                                                                                                                                         |
| Windows  | `IFileSaveDialog` or `IFileOpenDialog` on a thread of its own, apartment-threaded, owned by the root window                                                                                                                                                                                                                                              |
| Linux    | The portal's `FileChooser` over a private D-Bus connection, on a thread of its own, with the top-level X11 window (the ancestor with `WM_STATE`) as `parent_window`. When the call fails (no session bus, no portal, no file chooser), `zenity` or `kdialog` as a process (`kdialog` first under KDE). GTK and Qt are never loaded in the host's process |

An editor that goes dismisses its window without waiting for it; the threads
are joined when the next window opens, and by `releaseModuleResources()`,
before the module's code can go. On Windows that wait answers the messages the
dialog sends its owner as it goes.

The choice comes back to the UI thread, and the file is written on the worker,
in place rather than through a temporary file beside it: a link stays one,
permissions stay, and a sandboxed host may only write the file the user chose.

The types of `openFiles()` are a hint to the system: macOS matches the last
part of a name only, and the globs given to Linux's windows spell out both
cases (`*.[wW][aA][vV]`). `Files.cpp` checks every name picked. JavaScript gets
an id for each file, never its path; the runtime keeps the path, size and
modification time, and compares them before and after reading.

Tests answer the next window instead of showing one:
`RuntimeHost::answerFileWindow()`, which DevTools' `Input.answerFileWindow`
calls.

## Layout

```text
engine/
  include/soundor/        public headers: plain C++, no engine types
    Config.h              the ABI namespace (see "Symbol isolation")
    a11y/                 accessibility semantics and the semantic tree
    js/                   Runtime, Context, Value, Error, ModuleLoader, Promise
    parameters/           the parameter Host interface backends implement
    json/                 soundor::json: strict JSON, numbers as written, member order
    platform/             HttpClient, UrlOpener and HostInfo, the services
                          backends provide; systemHttpClient() and
                          systemUrlOpener(), the system's
    render/               frames, layers, damage regions and the Compositor
                          interface (no Skia or GPU types)
    runtime/              RuntimeHost: one plugin view's JavaScript world
    ui/                   the node tree (Surface), styles, text, the renderer
  src/
    a11y/                 the semantic tree of a ui::Surface
    js/                   the Hermes (JSI) wrapper, the module system and the
                          binding helpers generated code uses; the only place
                          Hermes's headers are included
    modules/              soundor:* modules (C++, plus embedded JavaScript)
    gpu/                  ANGLE: GPU devices and OpenGL ES contexts, the GPU
                          compositor, WebGL (webgl/); the only place its
                          headers are included
    platform/             background worker and UI-thread handoff queue
    render/               Skia: drawing nodes, damage tracking, layer planning,
                          the CPU compositor
    runtime/              RuntimeHost
    ui/                   the Surface (Yoga layout, input routing)
    web/                  the Web-compatible globals (C++ + embedded JavaScript)
  # the VST3 adapter is in ../runtimes/vst3-runtime/native
  tests/                  doctest suites + the exported-symbol check
    generated/            the soundor:native fixture (typed bindings, by hand)
  cmake/                  pinned dependencies, compiler policy, JS embedding,
    hermes/               building Hermes: the project, Soundor's additions
    angle/                building ANGLE: DEPS checkout, gn → CMake, its project
```

A third-party header (Hermes, Yoga, Skia) is only included by the directory
that wraps it.

## Embedding API

```cpp
#include <soundor/js/Context.h>

soundor::js::Runtime runtime({ .log = [](auto level, auto message) { /* ... */ } });

auto loader = std::make_shared<soundor::js::MemoryModuleLoader>();
loader->add("/app/main.js", bundleSource);

soundor::js::Context context(runtime, { .moduleLoader = loader });
if (auto result = context.importModule("/app/main.js"); ! result)
    report(result.error().toString(), result.error().stack);

// Then, from the UI thread's event loop:
runtime.runPendingJobs();
```

- **Runtime**: the engine's options (memory and stack limits, the log sink)
  and statistics for a set of contexts.
- **Context**: one realm (global object and module map) in a Hermes runtime of
  its own: its heap and job queue. A new context contains the ECMAScript
  language and nothing else. There is no `console`, timers, `window`, `self`,
  `process`, global `require`, `performance` or `atob`, and none of Hermes's
  host functions (`print`, `gc`, its `TextEncoder`). The Web platform layer
  installs a deliberate subset later.
- **Errors**: JavaScript exceptions come back as `Result<T>` holding a
  `soundor::js::Error` (`name`, `message`, `stack`: the frames). Inside, JSI's
  `jsi::JSError` is the way native code throws into JavaScript; any other C++
  exception (from a module loader or native-module code) stops at the binding
  (`bind::invoke`) and becomes a JavaScript error, so none other reaches the
  engine.
- **Jobs**: promise jobs run only when `Runtime::runPendingJobs()` is called. After
  the queue drains, rejections nobody handled are reported to the log sink,
  and FinalizationRegistry callbacks of collected objects run.
  `evaluateModule` drains jobs itself, so top-level `await` settles.
- **Memory**: a context that runs out of its heap (`RuntimeOptions::memoryLimit`)
  fails that call, and every later one, with an `out of memory` InternalError
  instead of taking the host down: Hermes cannot go on in that heap, so the
  context has to be recreated (a reload).
- **Time**: a call into JavaScript that runs longer than
  `RuntimeOptions::timeLimit` (0, the default: no limit; the VST3 editor
  sets `vst3Runtime({ timeLimit })`, 5 s by default) is stopped by the engine
  with a `TimeoutError` JavaScript cannot catch: it fails with that error and
  its stack, and so does every later call, as after running out of memory (a
  script stopped anywhere may have left its state half updated). The clock
  starts at the outermost call into JavaScript (a script, a module, a job
  drain, a callback, an event listener), not again for JavaScript that native
  code it called calls back; `js::TimeLimitScope` makes several calls share
  one deadline, as `RuntimeHost::tick()` does for a tick and
  `performAccessibilityAction()` for an action. The engine checks the time at
  loop back-edges and function entries, in source as in bytecode (which
  hermesc compiles with `-emit-async-break-check`). It cannot stop native
  code, but the clock runs on while native code does: a native call that
  takes longer than the limit has its script stopped as soon as it returns.

### The JavaScript engine

Hermes (`cmake/SoundorHermes.cmake`), interpreted: no JIT and no Static
Hermes. It is built from source once per machine into Soundor's cache by its
own CMake (`cmake/hermes/`): the VM and its JSI API, without the debugger,
inspector or Intl, with hidden symbols, position-independent, and throwing
`JSOutOfMemoryError` on a full heap instead of aborting. Two VMs come out of
it:

- **with the compiler** (`soundor_hermes_full`), which also evaluates
  JavaScript source: what `soundor dev` (it reloads the UI's source), the
  tests and `soundor_run_ui` link (`SOUNDOR_JS_SOURCE=ON`, the default);
- **without it** (`soundor_hermes_lean`), bytecode only: what a production
  plugin links (the release prebuilt engine, built with `SOUNDOR_JS_SOURCE=OFF`).

`hermesc`, the bytecode compiler, is a build tool of the same build and is
never linked into a plugin. Soundor's additions to Hermes (`cmake/hermes/`,
applied by `SoundorHermesPatch.cmake`, which fails when Hermes's code changed
under them) give the bindings exact typed-array views (by internal class, with
their offset and length, in one call), the job queue's state and the
collector's counters (`SoundorHermes.h`). On Linux, Hermes's Unicode (case
mapping, normalization, `localeCompare`, `toLocaleString`) comes from
QuickJS-NG's tables instead of the system's ICU, which a plugin cannot rely on
(`cmake/hermes/PlatformUnicodeLite.cpp`), and knows no locale:
`localeCompare` compares the code points of the NFC forms (`'B'` sorts before
`'a'`), and a date's `toLocaleString()` is always `MM/DD/YYYY, hh:mm:ss AM`
in local time. A browser follows the user's locale, and so should Hermes's
own implementations on macOS (CoreFoundation) and Windows, not tested yet.

What Hermes lacks of what the language offered before is completed by
`soundor:internal/language` (`src/js/language.js`), which every context
evaluates first: FinalizationRegistry (on the engine's finalizers),
`queueMicrotask`, `Symbol.asyncIterator`, `Promise.withResolvers`/`try`,
`Array.fromAsync`, `toSorted` and the TypedArray copies, `Object`/`Map.groupBy`,
the Set methods, `isWellFormed`/`toWellFormed`, `Error.isError`, the Iterator
helpers and ArrayBuffer's `transfer()`/`detached`. Still missing: Atomics and
SharedArrayBuffer, Float16Array, `Symbol.species`, resizable ArrayBuffers,
`Intl`, Iterator's newest helpers (`chunks`, `zip`...).

JavaScript compiles no source: `eval()`, `Function()` and the generator and
async function constructors throw `SyntaxError: Parsing source code
unsupported`. A production plugin's VM has no compiler to do it, and
development fails the same way instead of working until the plugin is built
(the context turns eval off, with the compiler linked too). Code generated at
run time needs a form made at build time: schema validators' standalone code
(ajv's `standalone`), precompiled templates. `setTimeout` and `setInterval`
reject strings likewise.

The host still compiles source where the compiler is linked
(`Context::evaluateScript`, `evaluateModule`: development and the tests). That
is what Hermes compiles itself, with block scoping and without async
generators; top-level `let`/`const` belong to their script. Modules are
lowered for it beforehand (below).

### Modules

Hermes has no ES modules. A module's file is a script whose value is its
module function: `(function (exports, require, module) { ... })`, or an
`async` one when it awaits at top level. The context calls it with a
`require` that resolves as below, the module's `exports`, and `module`
(`{ exports, id, meta: { url } }`); `import()` becomes a promise of a
`require`, `import.meta` is `module.meta`. A module is recorded before it
runs, so a cycle sees the exports made so far, as CommonJS does; `require()`
is synchronous, so only an entry module may await at top level.

`toNativeModule()` (`@soundor/engine/native-module`,
`scripts/native-module.ts`) makes this form from an ES module with Babel, lowering classes (their fields, private members and static blocks), `let`/`const`
block scoping, async functions and generators (into generators) and
`for await`. Hermes V1 compiles most of this itself (async generators and
block scoping only behind flags); the lowering has not been reduced to it yet. Private members become properties keyed by symbols of their own,
unchecked: much faster in the interpreter than the spec's WeakMaps, but
visible to `Object.getOwnPropertySymbols()`, and reading one on an object
without it gives `undefined` instead of throwing a TypeError. `let` and
`const` become `var` without their temporal dead zone: a variable read before
its declaration is `undefined`, where an engine running the ES module (the
Web runtime) throws a ReferenceError. The VST3 runtime makes a plugin's bundle
so (`bundle.js`, from the CLI's `bundle.mjs`); the runtime's own modules (`src/**/*.js`) are lowered
while building, into the build directory (`soundor_embed_module()`, with
`cmake/SoundorLowerJs.mjs`), each statement on the line it has in `src/`, so
that their stack traces point at the module as written. So a native build
needs Node, with this repository's or a plugin project's dependencies
installed: `SOUNDOR_NODE_EXE`, or the `node` on PATH (plugin builds pass the
one running the CLI).

Soundor resolves every `require`; the engine never touches the filesystem.

- `soundor:*` specifiers are reserved for runtime-provided native modules. They
  resolve inside the `Context` and never reach the loader. An unregistered one
  fails with `Unknown Soundor module`.
- Everything else goes to the context's `ModuleLoader`. The built-in
  `MemoryModuleLoader` serves a bundled plugin. It resolves relative and absolute
  paths and rejects bare specifiers (`react`, `node:fs`), because npm packages
  are bundled at build time, not resolved at runtime.

Native modules use a private registration API (`src/js/NativeModule.h`), and
generated bindings are written against the helpers in `src/js/Bindings.h`.

### Bytecode

JavaScript is compiled to Hermes bytecode while building, by the `hermesc` of
the same Hermes build as the VM, with `-O -fno-inline` (`SOUNDOR_HERMESC_FLAGS`;
`SoundorCompileJs.cmake`) and always the checks the time limit needs
(`-emit-async-break-check`): the runtime's own modules (`soundor_embed_module()`)
and a plugin's UI bundle (`soundor_embed_ui()`, used by the generated plugin
project). The engine then runs the bytecode in place instead of compiling
source.

- **Names and lines:** the module's name ("/bundle.js", "soundor:ui") is its
  file name in stack traces (a `sourceURL` comment); the bytecode keeps line
  and column numbers, not the source. Without `-fno-inline`, `-O` would inline
  small functions and drop their frames from stack traces; measured with
  `tools/benchmark`, inlining saved no time.
- **Only from the build:** Hermes runs bytecode without defending against a
  hostile writer, so only bytecode compiled into the binary is read
  (`Resources::builtIn()`): a UI in a directory (`soundor dev`) is always
  read as source. The bytecode ends with an epilogue naming the Hermes
  revision (`src/js/Bytecode.h`); another revision's is refused with an error,
  and Hermes itself refuses another bytecode version. Both LF and Windows
  CRLF marker line endings are accepted; the revision must still match exactly.
- **Where the build cannot run hermesc** (cross-compiling), or with
  `-DSOUNDOR_PRECOMPILE_JS=OFF`, source is embedded instead, and the VM with
  the compiler is needed.
- **Loaders:** `ModuleLoader::loadBytecode()` (none by default) offers a
  module's bytecode; `ResourceModuleLoader` finds `bundle.js.hbc` next to
  `bundle.js` in built-in resources.
- `build/<preset>/soundor-compile-js.cmake` compiles a module as the build
  does: `cmake -DINPUT=bundle.js -DOUTPUT=bundle.js.hbc -DNAME=/bundle.js -P …`.

### `soundor:native`

The config's `native` API is implemented by the plugin's
[Rust controller](#rust-controller-hosting). Its methods are bound
generically (`js/RustMethods.h`): one binding per method of the controller's
contract, which the controller descriptor (`describeController()`) gives, so
nothing is generated per plugin. The engine's typed C++ bindings
(`js/Bindings.h`: `bind::read`, `bind::write`, `bind::invoke`) apply the same
rules to C++ types; the native tests' fixture (`tests/generated`) binds a
native API with every supported shape through them, and the generic bindings
match it, error messages included:

- **Validation.** Every argument is type-checked before C++ runs, and a mismatch
  is a `TypeError` naming the path, e.g. `centroid(): points[1].y: expected
  float64, got undefined`; a number beyond its type's range is a `RangeError`
  (`echoUint8(): value: 256 is out of range for uint8 (0 to 255)`). Missing
  arguments are errors; extra ones are ignored, as for any JavaScript function.
  The web runtime checks with the same rules and messages
  (`web-runtime/src/client/native-values.ts`).
- **Numbers** convert exactly (`js/Bindings.h`): integers of up to 32 bits
  from numbers that are integers in range, `int64`/`uint64` from bigints
  through JSI's `BigInt` (`isInt64`/`isUint64`, so the whole range is
  lossless), `float32` rounded to nearest, as `Math.fround`. Results go back
  the same way.
- **Nullable** values are `std::optional`: `null` is `std::nullopt` both
  ways; `undefined` is read as a value and fails.
- **Buffers.** A `buffer<T>` argument arrives as a read-only `std::span` into
  the JavaScript typed array (exactly that type, by its internal class):
  zero-copy, valid until the method returns. A buffer in a struct is copied
  into a `std::vector`. Returned `std::vector`s move into JavaScript-owned
  `ArrayBuffer`s (a `jsi::MutableBuffer` that keeps the vector) under a typed
  array, without a copy, freed by the garbage collector; nothing native
  outlives the call in JavaScript's hands. Hermes can back an `ArrayBuffer`
  with external memory this way, but a borrowed or shared buffer would need a
  lifetime contract the API does not have, so there is none.
- **Errors.** A C++ exception from a method becomes a JavaScript `Error`
  (`"fail(): disk full"`); only `jsi::JSError`, JSI's own, reaches the engine.
- **Async.** `async` methods receive a `js::Promise<T>` to settle later, on the
  runtime's thread. The first settle wins. A promise dropped unsettled rejects,
  and settling after the context is gone does nothing.

#### Events

The generated Rust `TaskContext::events` publishers encode event fields
using the same wire format as native method results. The controller
descriptor identifies events and their field types. Both native runtimes
use the engine's generic bindings:

- **Publishing.** The Rust controller's host callback queues the encoded
  bytes through `js::EventSource`. Each open editor has a queue of up to
  1024 events. A full editor queue drops newer events and logs the count
  on its next delivery. The publisher returns whether any editor queued
  the event.
- **Connecting.** `bind::connectRustEvents` connects the controller to a
  JavaScript context. Closing or reloading an editor destroys its queue.
- **Delivering.** `RuntimeHost::tick()` drains queues in publication order.
  The engine decodes the payload using the controller descriptor and calls
  `soundor:internal/native-events` with the resulting JavaScript object.

The web runtime decodes the same wire payload in its WASM controller host
and queues it alongside events published by the web project's native API.
The browser delivers them on a later turn of the event loop.

#### Streams

`native.streams` adds `soundor::native::Streams`, a struct with one member
per stream: `js::ValueStream<T>` for a number, `js::BufferStream<T>` (its
`maxLength` given in the member's initializer) for a buffer. Both are
`js/Streams.h`, header-only on the publishing side so it inlines into the
audio callback:

- **A triple buffer.** A stream has three slots, each with storage for
  `maxLength` elements, its length and its sequence number, allocated when
  the stream is made. The producer owns one (`back`), the UI thread one
  (`front`), and the third (`middle`) is the one handed between them: an
  atomic word holding its index and a _fresh_ bit. Publishing writes the
  value into `back` (`publish()` copies; `buffer()` is `back` itself, written
  in place, then `commit(length)`), numbers it, and exchanges `back` with
  `middle`, setting _fresh_. The UI, when _fresh_ is set, exchanges `front`
  with `middle`, clearing it. Each side only ever touches the slot it owns,
  so neither waits for the other, and the UI never reads a slot the producer
  is writing: a double buffer cannot promise that, since the producer would
  have to wait for the UI to let go of the other slot.
- **Memory order.** Both exchanges are acquire-release: the producer's
  release publishes the slot's contents to the UI's acquire, and the UI's
  release orders its reads of the slot it gives back before the producer's
  acquire of it, and so before any write to it.
- **Realtime-safe:** publishing is a copy into memory the producer owns, two
  plain stores and one atomic exchange (`std::atomic<std::uint32_t>`,
  checked lock-free at compile time), plus a relaxed counter. No lock, no
  allocation, no system call, no JavaScript. The producer side assumes one
  thread at a time (a host moving the audio callback between threads still
  runs one at a time); the UI side runs on the UI thread only.
- **Connecting.** `install(context, api, events, streams)` gives the
  context a connection holding each stream's shared state and the sequence
  number of the value it last received (`bind::connectStreams`). The state
  is shared: a stream and its contexts may go in either order. The
  module's initializer (`bind::installStreams`) creates the JavaScript
  `streams` (`src/modules/native/streams.js`) and sets each to the value
  published last, so a UI that opens or reloads starts with it.
- **Delivering.** `RuntimeHost::tick()` calls `js::deliverStreams()` after
  the events: for each stream it takes the newest slot if there is one, and
  if its sequence number is newer than the context's, copies it into a typed
  array JavaScript owns (one allocation and one copy, the size of the value;
  numbers are a `jsi::Value`) and calls the module's update function, which
  sets `get()`'s value and calls the subscribers. Several contexts of one
  stream (several editors) each receive the newest; the slot stays the
  UI's until a newer one is taken, at their next tick.
- **Coalescing.** Values published between two takes replace each other in
  `back` and `middle`; nothing is queued, so a closed, hidden or stalled UI
  costs nothing and holds three slots. `Stream::statistics()` counts what
  was published and taken; JavaScript sees the gaps in sequence numbers.
- **Runtime-independent.** Nothing here knows a plugin format: the streams,
  the events and their installation are the engine's, and a runtime only owns
  them (the VST3 adapter's, from the descriptor) and installs them into each
  context it creates. The Rust processor publishes to them from the audio
  callback through its ABI.

`tests/native/NativeStreamsTests.cpp` checks the semantics, and has a
producer thread publishing values that carry their own number and length
while the UI delivers, checking every element of every value received, with
and without JavaScript.

`soundor_stream_benchmark` (`tests/tools/StreamBenchmark.cpp`, built by
the `bench` preset, and run briefly by ctest, where it fails if publishing
allocates or a value arrives torn) measures a producer thread publishing at
a fixed rate and a UI thread ticking and delivering to a subscriber. In a
Release build on a 4-core laptop CPU (Linux, 2 s per row):

| Producer | Value                    | UI                    | Published | Delivered | Coalesced | Publish (mean) | Deliver (per value) | Latency p50 / p99 |
| -------- | ------------------------ | --------------------- | --------- | --------- | --------- | -------------- | ------------------- | ----------------- |
| 60 Hz    | `float32`                | 60 Hz                 | 120       | 103       | 17        | 198 ns         | 10.6 µs             | 0.06 / 16.7 ms    |
| 60 Hz    | `buffer<float32>` × 2048 | 60 Hz                 | 120       | 103       | 17        | 505 ns         | 16.0 µs             | 16.6 / 16.7 ms    |
| 120 Hz   | `buffer<float32>` × 256  | 60 Hz                 | 240       | 119       | 121       | 264 ns         | 13.5 µs             | 0.09 / 8.4 ms     |
| 375 Hz   | `float32`                | 60 Hz                 | 750       | 119       | 631       | 113 ns         | 8.8 µs              | 1.35 / 2.7 ms     |
| 375 Hz   | `buffer<float32>` × 2048 | 60 Hz                 | 751       | 119       | 632       | 319 ns         | 15.6 µs             | 1.33 / 2.7 ms     |
| 375 Hz   | `buffer<float32>` × 2048 | 15 Hz                 | 751       | 29        | 722       | 303 ns         | 25.5 µs             | 0.09 / 2.7 ms     |
| 375 Hz   | `buffer<float32>` × 2048 | 60 Hz, 30 ms listener | 760       | 67        | 693       | 319 ns         | (30 ms listener)    | 31.3 / 32.6 ms    |

- Publishing includes writing the value (2048 floats is 8 KiB) and two clock
  reads; it never allocated. Its rare maxima, a few microseconds, are the
  thread being preempted, not the stream.
- Delivering a value is about 9 µs of JavaScript call and conversion plus
  the copy: 2048 floats add about 6 µs. Hermes allocates the typed array; the
  publisher never does.
- Latency is from the start of the publication delivered to its subscriber
  returning: at most a tick plus the delivery, less when the producer
  publishes more often than the UI ticks, since the newest value is always
  the one taken. A UI slower than the producer, or a subscriber that takes
  30 ms, only skips more values; the producer's cost is unchanged.

The fixture covering every type is checked in under `tests/generated` and
compiled by the native tests; it is maintained by hand.

### `soundor:parameters`

The config's parameters as typed objects, shared with the DSP and the host:

```ts
import { parameters } from 'soundor:parameters';

parameters.gain.get(); // number, in the declared range
parameters.mode.set('stereo'); // enums are their string values
const stop = parameters.gain.subscribe((gain) => draw(gain));
parameters.gain.beginGesture(); // ...set()s while dragging... endGesture()
parameters.gain.info; // { id, label, type, min, max, default, unit }
```

- **One parameter store.** A backend implements `parameters::Host` over its own
  parameter system: the VST3 adapter's `UiParameters` over its edit controller's
  parameters.
  Values pass in plain units; `set()` validates the JavaScript type, then clamps
  (and rounds, for discrete kinds). Functional updaters run once on the UI thread
  against the current host value. After constraining, an unchanged value is skipped;
  a changed automatable value gets a one-shot host gesture unless an explicit
  gesture is already active. Host-originated changes bypass this user write path.
- **Realtime-safe change propagation.** Backend listeners, which may run on the
  audio thread, only set a lock-free `ChangeFlags` bit. On the UI thread,
  `RuntimeHost::tick()` drains the flags and calls each changed parameter's
  subscribers once, with the latest value; bursts coalesce. JavaScript never
  polls, and nothing runs JavaScript off the UI thread.
- **Lifetimes.** Subscriber lists live in JavaScript and die with the context,
  so reloads cannot accumulate listeners. Nested gestures reach the host as one
  gesture, an unmatched `endGesture()` is ignored, and a gesture still open when
  the runtime is destroyed (a reload mid-drag) is ended.
- The module's JavaScript layer (`src/modules/parameters/parameters.js`) is
  embedded at build time. It uses `soundor:internal/parameters`, which only
  runtime modules may import.

### The Web platform layer

`RuntimeHost` installs a deliberate subset of Web APIs. These are the ones a
standard already solves a generic problem with; Soundor never pretends to be a
browser or Node. There is no `window`, `document`, `process` or `require`.

| Globals                                                                | Notes                                                                                                                                                                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `globalThis`, `self`                                                   | `self === globalThis`                                                                                                                                                                                         |
| `console`                                                              | log/info/debug/warn/error, trace, assert, group, count, time; printf-style `%s %d %i %f %j %o %O`; objects formatted like Node's `util.inspect`. Goes to the runtime's log sink (the `soundor dev` terminal). |
| `setTimeout`, `setInterval`, `clear*`, `queueMicrotask`, `reportError` | Timers fire from `RuntimeHost::tick()`, so they have frame resolution. String callbacks are rejected (no implied eval).                                                                                       |
| `performance.now()`, `performance.timeOrigin`                          | The same monotonic clock as the timers.                                                                                                                                                                       |
| `Event`, `CustomEvent`, `EventTarget`                                  | The DOM event model without a tree: target-only dispatch, `once`/`signal`/`passive`, listener errors reported.                                                                                                |
| `AbortController`, `AbortSignal`                                       | Including `abort()`, `timeout()` and `any()`.                                                                                                                                                                 |
| `TextEncoder`, `TextDecoder`                                           | WHATWG UTF-8, with streaming and `fatal`.                                                                                                                                                                     |
| `URL`, `URLSearchParams`                                               | WHATWG URL via [ada](https://github.com/ada-url/ada), including IDNA.                                                                                                                                         |
| `atob`, `btoa`, `DOMException`                                         | `src/web/js/base64.js`, `src/web/js/dom-exception.js`.                                                                                                                                                        |
| `structuredClone`                                                      | Including `transfer`. Functions, symbols and similar values throw `DataCloneError`.                                                                                                                           |
| `crypto.getRandomValues()`, `crypto.randomUUID()`                      | From the OS CSPRNG. `crypto.subtle` is not provided.                                                                                                                                                          |
| `fetch`, `Headers`, `Request`, `Response`, `Blob`, `File`, `FormData`  | Through the backend's `HttpClient` (`platform::systemHttpClient()` in both native runtimes). Bodies are buffered (no Web Streams yet). `data:` URLs resolve locally; redirects are always followed.           |

Not provided: the DOM (canvas contexts come with `soundor:ui`'s canvas
nodes), Workers, IndexedDB/`localStorage`,
`XMLHttpRequest`, WebSocket, Web Streams, WebAudio.

Anything that would block, such as network or file I/O, is asynchronous. Work
runs on backend or worker threads and carries only an operation id and plain
C++ results back. The UI thread settles the promise in `tick()`. A runtime torn
down mid-operation is therefore safe: in-flight requests are cancelled, file
writes already started complete, and late results are dropped. File work runs
on the module's one worker (`soundor-files`), which every runtime shares; a
runtime's teardown waits for the jobs it posted, so what it wrote is written
once it is gone.

### `soundor:host`, `soundor:storage`, `soundor:fs`

```ts
import { readText, writeText } from 'soundor:fs';
import {
  plugin,
  getHostState as snapshot,
  subscribeHostState as subscribe,
} from 'soundor:host';
import { storage } from 'soundor:storage';

subscribe(({ transport }) => drawPlayhead(transport?.ppqPosition));
await storage.set('lastPreset', 'warm');
await writeText('presets/warm.json', JSON.stringify(preset));
```

- **`soundor:host`:** the plugin's id and name, plus host snapshots (sample
  rate, block size, host name, transport). The backend captures the transport
  on the audio thread without locking. Subscribers receive each changed
  snapshot, once per frame while playing.
- **`soundor:storage`:** persistent JSON key/value storage in
  `<data>/storage.json`. It is private to the plugin and safe across instances
  in one process.
- **`soundor:fs`:** asynchronous file access confined to `<data>/files`. Paths
  are relative; `..`, absolute paths and symlinks leading outside are refused.
  Writes are atomic. Errors are `DOMException`s (`NotFoundError`,
  `NotAllowedError`, …). `saveFile()` and `openFiles()` write and read
  elsewhere, the files the user chooses ([File windows](#file-windows)).

`<data>` is the plugin's private data directory, chosen by the backend (the
VST3 adapter's: `<user application data>/Soundor/<plugin.id>`).

### `soundor:ui`

The plugin view is a tree of nodes, laid out with flexbox
([Yoga](https://www.yogalayout.dev)), with DOM-style events.

```ts
import { root, createView, createText } from 'soundor:ui';

const knob = createView({ width: 48, height: 48, margin: 8 });
knob.focusable = true;
knob.addEventListener('pointerdown', (event) => startDrag(event.clientY));
knob.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowUp') (nudge(+1), event.preventDefault());
});
root.style = { flexDirection: 'row', alignItems: 'center', padding: 12 };
root.appendChild(knob);
root.appendChild(createText('Gain', { fontSize: 13 }));
```

- **Nodes:** `UiNode`s are views, text runs, images, text inputs, canvases or
  SVG viewports. A view scrolls when its style says so. They are
  `EventTarget`s with `appendChild`, `insertBefore`, `removeChild`, `style`,
  `layout` (box relative to the parent) and `getBoundingClientRect()`. A
  detached node that nothing references is released, natively too, when it is
  garbage-collected.
- **Style:** React Native's flexbox: column by default, `flex: n`, the margin,
  padding and border shorthands, percentages, absolute positioning, gaps,
  `pointerEvents`, and the text properties used to measure text. Lengths are
  numbers (logical pixels), CSS pixels (`'120px'`, kept as the number) or
  percentages. An invalid value throws a `TypeError` naming the property.
  `node.style = {…}` replaces the style. `node.style.width = 120` changes one
  property, as on the Web; `''`, `null` or `delete` removes it.
- **Restyling costs what changed:** assigning what a style already is does
  not reach native code. A change that only looks different (colors, border
  radius, outline, shadows, opacity, text color, `pointerEvents`, `zIndex`) is drawn again but
  not laid out; text is measured again only when its font changes. A
  `cursor` change is neither: the backend reads it.
- **Input:** the backend hands `ui::Surface` normalized input (`ui/Input.h`).
  Positions are in logical pixels, and buttons and keys use their Web names.
  The surface routes the input:
  - **Hit testing:** later siblings sit on top; `overflow` clips;
    `pointerEvents` applies.
  - **Pointer capture:** implicit from press to release, set before the
    `pointerdown` listeners run.
  - **Clicks:** a release of the primary button, once every button is up,
    clicks the deepest node holding both the press and the release. The
    platform counts presses: `PointerInput::clicks` on the first button's
    down (1 a single press, 2 the second of a series), which the click
    carries as `detail`; the second is followed by a `DoubleClick`
    (`dblclick`) to the same node, unless the click's listeners removed it.
    The native input reports it: AppKit's `clickCount` on macOS, and
    elsewhere Soundor's own count (`input::ClickCounter`), by Windows'
    double-click time, or on Linux the XSETTINGS `Net/DoubleClickTime`, else
    400 ms (see [native input](#native-input)); synthetic input says its count
    (`clickCount`).
  - **Movement:** each pointer event's `movement` is how far the pointer moved
    since its previous input (`movementX`/`movementY`).
  - **Screen:** `PointerInput::screen` is where the pointer is on the screen
    in the editor's logical pixels (`screenX`/`screenY`), which the native
    input reports. Without one, the position is reported.
  - **Pointer lock:** `Surface::requestPointerLock()` moves a mouse or pen
    press to the node asking (it or a node in it must be pressed). Until the
    release, a cancel, `exitPointerLock()` or the node leaving the tree, its
    events carry the position the lock began with, only `movement` changing.
    The backend reads `Surface::pointerLock()` after input and every tick:
    `input::PointerLock` (`include/soundor/input/PointerLock.h`, moving the
    native input's pointer through `input::pointerSource()`) keeps the locked pointer
    in the view, where
    the editor shows no cursor: when it strays from where the lock began it is
    moved back, and drags carry on past the view's edges as if nothing stopped
    them (a cursor is a window's on Linux, so a pointer that left the view
    would show). However the press ends (a missed release, a reload, the
    editor closing), the pointer is put back where the lock began.
  - **Hover:** `pointerenter`/`pointerleave`. It also follows what changes
    under a pointer that did not move, as in browsers: when the revision
    changed (the tree, a layout, a scroll, an animation),
    `Surface::refreshHover()`, which `RuntimeHost::tick()` calls after the
    animation frame callbacks, hit-tests each mouse or pen in the view and
    not pressed again, and fires enter and leave as for a move, with no
    `pointermove`.
  - **Cursor:** `Surface::cursor()` is the style's `cursor` of the pressed
    node, or else of the deepest hovered one, or of their nearest ancestor
    with one (a text input's I-beam, the arrow where none has one). `editor::Editor`
    reads it after input and every tick and sets it through its platform
    (`editor::Platform::setCursor()`) when it changed.
  - **Clicks:** a `click` goes to the deepest node common to press and release.
  - **Focus:** a press focuses the nearest `focusable` node unless
    `pointerdown` is prevented. Tab and Shift+Tab cycle through focusable
    nodes that are Tab stops (`Surface::setTabStop`, `node.tabStop`); from
    one that is not, they go on from where it is in the tree. `Surface::focusVisible()` is CSS's `:focus-visible`: the Surface
    remembers whether the last input was a pointer press or the keyboard (or
    assistive technology), and focus a press moved is not shown until a key
    other than a shortcut or a lone modifier is pressed; a text input always
    shows it. A `FocusVisibleChange` event goes to each node whose
    visibility changes. The web and test runtimes keep the same rules.
  - **Keys and text:** `keydown`/`keyup` go to the focused node (else the
    root). Typed text arrives as `beforeinput`.
  - **Disabled subtrees:** input routing checks `accessibility.state.disabled`
    along the physical parent chain after hit testing, so hover keeps the same
    target. Activation and wheel do not dispatch or fall through. Disabling a
    subtree blurs its focused node and sends `pointercancel` to captured nodes.
- **The view's size:** the backend gives the Surface its logical size
  (`Surface::setSize`, which ignores an unchanged size) and its scale
  (`Surface::setScale`); Yoga lays both roots out at that size. Every
  runtime's editor does so through `editor::Editor`, every frame and from
  `resized()`. `RuntimeHost::tick()` calls
  `ui::notifyViewSize()` after parameter changes and before pending jobs
  and animation frames: when the size or scale differs from what
  JavaScript was last told, it calls the module's internal listener once,
  and `viewSize()` replaces its frozen snapshot and calls the
  `subscribeViewSize()` listeners. So a burst of resizes between two ticks
  is one notification, and what the listeners change is laid out in the
  same tick's frame. The last size told lives with the context's binding,
  so a reloaded runtime starts afresh.
- **The pixel grid:** Yoga lays out unrounded (its point scale factor is
  0); `Surface::snapToPixels()` then rounds each tree, after Yoga laid it
  out or the scale changed (a new scale does not lay out again: text is
  measured in logical pixels). Each frame is stored relative to its parent's
  rounded box (`Node::frame()`).
  - Every edge is rounded where it is in the view, to the nearest device
    pixel, halves up, by one rule for every node: nodes with the same exact
    edges get the same pixels whatever their type, and a box is never moved
    by its parent's rounding. (Yoga rounded a node's offset in its parent
    apart from the parent's place, and rounded every measured node, `Svg`,
    `Image` and `Canvas` too, down as text.)
  - Children exactly centred in their parent's box, with nothing beside them
    on that axis (absolutely positioned; on the cross axis of a line that
    does not wrap; on the main axis as the only child in the flow), share
    one rounded centre, on the grid for even sizes and halfway between two
    lines for odd ones. Their own sizes decide which, never the parent's
    place (whose rounded size depends on it): the first of them that keeps
    its size, or else the first of them; the centre is the parent's, or half
    a device pixel from it. So a centred box has the same size wherever its
    parent lands. An `Image`, `Canvas` or `Svg` at a whole number of device
    pixels keeps its size (it is drawn from its own pixels: resized it would
    blur or stretch) and sits as near that centre as the grid allows; every
    other one is its own size rounded, or the nearest size of the other
    parity, so off by up to one device pixel.
  - Text and inputs are rounded up to at least their measured size, never
    below, so they do not wrap or clip.
  - Border widths, outline widths and outline offsets are "snapped as a
    border width", CSS's rule (`snapBorderWidth()`): a whole number of
    device pixels, rounded down, at least one when not zero (a negative
    offset as its size). `Surface::setStyle()` keeps the widths it was given
    (`Node::setWidths`) and stores the snapped ones in the node's style,
    which Yoga, the renderer and the inspector read; `setScale()` snaps them
    again, laying out again where a border changed. The browser applies the
    same rule to the widths the DOM adapter writes, so both draw the same.
  - The web runtime's DOM adapter puts the view's origin on a device pixel
    (`#alignOrigin()`: the root and the overlay moved by less than one, with
    `left` and `top`) on every measure, window resize and scroll, since the
    page may put the view between two; positions in the view are measured
    from `origin()`. Not with `translate`: Chromium puts a translated
    subtree's edges on device pixels before it moves them, which moves them
    off again.
  - The E2E suite's `drawing.test.ts` compares what the native renderer and
    Chromium (headed, at a real device scale) draw of the same tiles, text
    aside, at 125 %, 137.5 % and 150 %.
- **The safe area and the editor's size:** with the size, the backend gives
  the Surface the view's safe area (`Surface::setSafeArea`, nullopt for the
  whole view; layout never reads it) and the size of the editor it shows
  the view in (`Surface::setEditorSize`, in the editor's logical pixels,
  0×0 until set). `editor::Editor` sets both every frame from `editor::place()`:
  the configured size centred in the layout when the editor scales with
  `fit: 'cover'` (the UI then covers the whole editor), the maximum centred
  in the editor when one that lays out again is beyond it, and the editor's
  logical size. The safe area travels in `viewSize()`'s snapshot and
  `notifyViewSize()`; the editor's size has its own,
  `ui::notifyEditorSize()`, called right after it in `tick()` with the same
  rules (once per change, the last size told kept with the binding).
- **Asking for the editor's size:** the backend says whether the editor's
  size can be asked for (`Surface::setEditorResizable`, false by default;
  part of `editorSize()`'s snapshot and its notification).
  `requestEditorSize()` checks and rounds the size in `ui.js` (any finite
  number), and the binding holds it to what converts to an int (1 to
  `0x3FFFFFFF`), then with the backend's hold
  (`Surface::setEditorSizeHold`, the editor's limits), keeps it as the
  surface's request (`Surface::requestEditorSize`, the latest winning;
  nothing where it cannot be asked) and returns it as `{ width, height }`,
  or `null`. No JSI value or callback is kept: the backend takes the request
  (`takeEditorSizeRequest()`) after the input or the tick that ran the
  code, and resizes the editor, which tells the surface the new size as
  any resize does. `editor::Editor::frame()` takes it once a frame, after the
  tick, and hands it to the editor (`editor::Platform::requestSize()`: a VST3
  view's `IPlugFrame::resizeView()`).
- **Events:** capture and bubble as in the DOM, as `PointerEvent`,
  `WheelEvent`, `KeyboardEvent`, `FocusEvent` and `InputEvent`.
  `preventDefault()` tells the backend the input was handled; unhandled keys
  and wheel input go on to the host.
  At the target, capture listeners run before bubble listeners.
  `stopPropagation()` prevents visiting other nodes while allowing the remaining
  listeners on that target; `stopImmediatePropagation()` stops those listeners
  too. `preventDefault()` independently prevents the runtime's default action.

Beyond views and text there are the primitives a plugin UI is made of:

- **`createImage(asset, style)`:** a bundled image (PNG, JPEG or WebP). It is
  sized by its pixels unless styled; `resizeMode` is `cover`, `contain`,
  `stretch` or `center`.
  Decoding makes its mipmaps once, and it is drawn between the two nearest:
  an image drawn much smaller than its pixels averages them, not aliasing.
- **Scrolling:** a view whose style has `overflow: 'scroll'` (or
  `overflowX`/`overflowY`, `Style::overflowX`/`overflowY`, resolved by
  `UiModule`) scrolls its children by wheel, by its scrollbar, or by
  `scrollTo()` and `scrollTop`/`scrollLeft`, on those axes
  (`Node::scrolls()`; no node type of its own). It fires `scroll`, clips, and
  draws thin scroll indicators inside the border, over the padding. Their
  thumbs show the content-box fraction in view; padding does not inset the
  tracks or change the scroll range. Yoga gets one overflow, `scroll` when either
  axis scrolls (`Style::layoutOverflow()`). A style that stops scrolling an
  axis puts it back at 0 and queues `scroll` (`Surface::scrollingChanged()`).
  Smooth `scrollTo()` (`ScrollBehavior::Smooth`) moves in
  `Surface::deliverScrolls()` each tick, on the animation timeline's clock,
  over `smoothScrollMilliseconds` eased in and out; any other move of the node
  ends it (`moveScroll()`). `Surface::scrollIntoView()` aligns a node in each
  scrolling ancestor, innermost first, by layout boxes.
- **`createTextInput({ value, placeholder, style })`:** a focusable, single-line
  input.
  - **Editing:** it edits itself as the default action of its events, so a
    listener's `preventDefault()` takes over. That covers typing, selection
    with the mouse and Shift, word-wise moves and deletes, Home/End, and
    copy/cut/paste through the system clipboard. The VST3 editor
    supplies the engine's `platform::systemClipboard()` implementation. On
    X11, clipboard transfers run on a separate connection and thread so
    a host on the plugin's UI thread can respond to paste requests.
  - **Events:** it fires `input`, and `change` on Enter and on blur.
  - **Selection:** `value`, `selectionStart` and `setSelectionRange()` use
    UTF-16 indices, as on the Web.
- **`createCanvas(style)`:** pixels code draws, like an HTML `<canvas>`.
  - **Size:** `width` and `height` are the drawing buffer's (300 by 150 to
    begin with); setting either clears it and resets its context, even to the
    same value. The node's box is that size in logical pixels unless styled,
    and the pixels are stretched over it; size the buffer by `viewSize().scale`
    for crisp lines (`devicePixelRatio` does not count the host's scaling).
  - **`getContext('2d')`:** a `CanvasRenderingContext2D` drawn with Skia on
    the GPU where Ganesh is enabled, otherwise the CPU (`src/render/Canvas2D.cpp`), the same object every time; other
    types give null, as on the Web for a canvas that already has a
    context. The JavaScript side (`canvas.js`) converts arguments as WebIDL
    does and makes one native call per method, except for path commands
    (`beginPath` through `ellipse`, not `roundRect`): they draw nothing by
    themselves, so they are checked as they are made, gathered in a
    `Float64Array` and sent in one call before whatever comes next (or once
    65,536 numbers wait). Resizing the canvas drops those not sent, with the
    path. A waveform of 10,000 points is 7 native calls a frame, not 10,007.
  - **What it draws:** state (`save`/`restore`/`reset`, `globalAlpha`, every
    `globalCompositeOperation`), transforms, rectangles, paths (lines, curves,
    `arc`, `arcTo`, `ellipse`, `rect`, `roundRect`; `fill`, `stroke`, `clip`
    with either fill rule; `isPointInPath`/`isPointInStroke`), line styles
    and dashes, colors, linear, radial and conic gradients, patterns of a
    canvas, text (`font` shorthand, `textAlign`, `textBaseline`, `fillText`,
    `strokeText`, `measureText`: width and the font's ascent and descent),
    `drawImage` of a canvas or an image node, and `ImageData`
    (`createImageData`, `getImageData`, `putImageData`).
  - **What it does not:** shadows, `filter`, `Path2D`, `DOMMatrix`
    (`getTransform()` is a plain `{ a, b, c, d, e, f }`), `alpha: false`, and
    other `direction`s than `ltr`. They throw a `TypeError` saying so (only
    their default values are accepted), never draw something else.
  - **Rendering:** a canvas is drawn into the UI's layer; drawing marks only
    its box as changed.
  - **`getContext('webgl2')`:** a `WebGL2RenderingContext` on the GPU (see
    "WebGL"), or null where there is no acceptable GPU. `getContext('webgl')`
    (WebGL 1) is null.
- **`pressable(node, { onPress, onStateChange, … })`:** a press is a primary
  click, Enter/Space while focused, or an `activate` accessibility action. It
  reports pressed, hovered, focused and focus-visible state.
- **`requestAnimationFrame()`:** global, as on the Web. Callbacks run once on
  the view's next frame, before it is drawn.
- **`ResizeObserver`:** global, as on the Web, observing nodes
  (`src/modules/ui/resize.js`). The frame listener delivers it after the
  frame's `requestAnimationFrame` callbacks. It compares `Surface::revision()`
  first, so a frame with no change to the tree, a style or the size measures
  no node. Otherwise it reads each observed node's frame and content box
  (`resizeBoxes`), and loops by depth as the Web's does.

### Rendering

A frame goes through three stages, each with its own owner:

1. **Planning and rasterizing (the runtime).** `RuntimeHost::frame()` lays the
   surface out and returns a `render::Frame`: the view's size and its
   _layers_, bottom to top. A layer is content placed at device-pixel
   `bounds`, with a `transform`, `opacity` and rounded `clip`, and a stable
   `id` while it exists. The content is either CPU pixels (a
   `render::RasterSurface`) or a `render::GpuImage` (a GPU canvas or Ganesh
   UI layer). Without Ganesh, the UI (content and overlay) is one CPU layer.
   A GPU canvas the compositor can draw (see "WebGL") becomes a layer of its own, and the UI
   is cut around it, into what paints before it and what paints after. So a
   canvas drawing every frame re-rasterizes and re-uploads none of the UI.
   Damage is split the same way: a change to what paints above a canvas
   redraws only the layer above it, and only there. A UI layer that paints
   nothing (often the one above a canvas) is left out of the frame.
   `frame(capabilities)` takes the compositor's capabilities to know which
   GPU images it can draw.
2. **Damage.** Each layer says what changed since the previous frame, in
   device pixels (`render::Region`, a few merged rectangles). `ui::Surface`
   records which nodes changed (style, text, children, selection, scroll,
   focus); the damage tracker compares where every node drew last frame with
   where it draws now, so a node that moved, resized (by any fraction of a
   pixel) or went away is caught as well as one that changed. Only the damage
   is drawn again: each rectangle with Skia into a scratch surface with a
   margin, then copied in (GPU surfaces with Ganesh, CPU bitmaps otherwise). An unchanged frame rasterizes nothing.
   - Skia flattens a curve cut by a clip slightly differently, so where damage
     cuts a curve its edge pixels may differ from a full redraw by a few
     levels (tests bound it). Everything else is exact.
3. **Compositing (the backend).** A `render::Compositor` puts the layers
   together and presents them, again drawing only what changed (the layers'
   damage, and wherever a layer appeared, moved, went away or changed order).
   The backend owns it, so it outlives a reloaded runtime; `capabilities()`
   and `statistics()` say what it is and what the last frame cost (layers,
   bytes uploaded, texture allocations, draw calls, readbacks). The frame's
   own statistics count the layers rasterized, GPU layers, and GPU images
   read back for want of a compositor that could draw them.
   - `render::GpuCompositor` composites on the GPU and presents into a native
     view (see "The GPU"). CPU layers become textures, uploaded only where
     they changed; an unchanged frame uploads, draws and presents nothing.
     With GPU support disabled at build time, its factories return null and
     provide a diagnostic, so a caller can select the raster compositor.
   - `render::RasterCompositor` composites on the CPU with Skia into a
     `render::RasterTarget` (pixels the platform shows). It is the fallback
     that always works.

`editor::Editor` (see "`editor::Editor`") renders a frame from the editor's
60 Hz tick when `RuntimeHost::needsRender()` says the picture changed (a blinking caret
counts, twice a second). It makes its GPU device first
(`GpuCompositor::createDevice()`) and gives it to the `RuntimeHost`, so that
WebGL and the compositor share it. Once it has a native view, it asks for a
`GpuCompositor` on that device and logs which renderer it got, and why when it is the CPU
(`renderer: GPU compositor, ANGLE / Metal (…)`). Otherwise, and if the GPU is
lost later, it composites on the CPU into the platform's `render::RasterTarget`
(the VST3 editor's window shows it), at device resolution, of which only the
damaged parts are repainted. `SOUNDOR_RENDERER=cpu` forces the CPU. `RuntimeHost::render(bitmap)`
still draws the whole view in one go, for tests and tools.

`ui::Renderer` draws nodes with [Skia](https://skia.org). macOS, Windows and Linux builds
enable Ganesh's GLES backend by default (`SOUNDOR_ENABLE_GANESH`). Ganesh uses a
separate context on the compositor's existing ANGLE device, with an assembled GLES function table
and no native OpenGL loader or second ANGLE copy. Shared textures and ordered
submissions are required: ANGLE's D3D11 backend serializes virtual contexts on
one immediate device context. On Metal, ANGLE implements GPU-side fences
with shared Metal events. If these capabilities or Ganesh initialization are
unavailable, drawing stays on the CPU.

`render::DrawingSurface` keeps retained layers on the GPU when possible,
including animation segments. Damage repair uses padded GPU scratch surfaces
and GPU copies; unchanged layers are reused. `gpu::DrawingContext` and
`DrawingTexture` isolate GLES/EGL types and hand textures to the existing
`SharedImage` compositor protocol with producer/consumer fences. Skia types
stay in `src/render/`. CPU snapshots, the animation cache-budget fallback,
and the DevTools highlight overlay retain their raster paths.

Canvas 2D shares the Ganesh context through the renderer's image source. One
native canvas call makes the context current, including an entire batch of
path commands; frames flush pending drawing before composition or readback.
GPU snapshots preserve `drawImage()` self-copies and pattern immutability.
Pixel reads synchronize explicitly; writes ignore transforms and clips.
A GPU reset clears an immediate canvas's contents and resets its drawing
state on its next native operation, while retained layers repaint on the CPU.

Drawing behavior:

- **Output:** 32-bit premultiplied pixels, B, G, R, A in memory everywhere
  (`render::Bitmap`).
- **Boxes:** backgrounds, borders, per-corner radii, outlines, shadows, opacity,
  overflow clipping, scrolling, text, images, and inputs with selection and a
  caret.
- **Outlines** draw after the node's children and border, outside its box.
- **Shadows** (`Style::boxShadow`) draw with Skia's Gaussian blur mask
  (sigma half the CSS blur): outer ones before the background, clipped out
  of the border box unless the background is opaque (as Chromium does, so
  its antialiased edge shows no seam), inset ones after it, clipped to the
  padding box. What a node draws outside its box, outline and outer shadows,
  is `Style::inkOverflow()`, per edge (a shadow offset down reaches further
  below than above, its blur three sigmas past its shape): damage, the
  layers a promoted canvas splits a view into and animation groups all
  count that far around the box. Animations do not interpolate shadows.
- **Opacity** is a node's and everything in it, drawn as one picture into a
  layer. A view that paints a single shape (a background, without a border,
  outline, shadow or children) is drawn with the opacity in its paint
  instead, which looks the same; a view, image or canvas without children
  or anything drawn outside its box gets a layer only the size of its box.
- **Colors:** any CSS color: hex, `rgb()`, `hsl()`, names, `transparent`. An
  invalid one is a `TypeError` naming the property.
- **Text:** the platform's fonts (CoreText, DirectWrite, fontconfig/FreeType),
  with per-character fallback, so accents, symbols and CJK render, and the
  bundled ones `registerFont()` adds (`render::Fonts`, shared by the view's
  text engine and its canvases): a registered family shadows the platform's,
  its face chosen by CSS's weight and style matching, with Skia's fake bold
  and a quarter skew where none matches. `ui::Surface::addFont()` registers
  one with the surface's text engine and lays its text out again. While any
  `render::Fonts` exists, the process shares one font manager and one
  typeface per font file's bytes (`FontShare`), so an editor opened again
  reuses its typefaces and Skia's glyph caches for them; when the last one
  goes, so do they, and `SkGraphics::PurgeFontCache()` empties Skia's caches
  (the plugin's Skia is its own, so no other plugin's are touched). Shaping is
  simple: one glyph per code point, no ligatures or kerning, no complex scripts
  or bidi; those need HarfBuzz and ICU. The same text engine lays text out, so
  layout matches what is drawn. Tests that need machine-independent sizes use
  `ui::approximateTextEngine()`.

### The GPU

`src/gpu/` wraps ANGLE (see "Dependencies"), the only directory that includes
its headers.

- **`gpu::Device`:** a GPU device and ANGLE's EGL display over it. Each device
  has a display of its own, so destroying one never affects another plugin's.
  The editors of one thread share theirs (`Device::shared()`, which
  `GpuCompositor::createDevice()` uses, and WebGL where the compositor has no
  device): one GPU device, display and worker pool for all of them, rather
  than one each. It is made when the first editor opens, not when the module
  loads (hosts load plugins that never show an editor), and kept when the
  last one closes, until the module's release (see "What the module keeps"):
  an editor opened again starts none of ANGLE's threads or the driver's. A
  device a GPU reset lost (`markLost()`, from the compositor or a WebGL
  context) is not given to the next editor. ANGLE keeps every display it
  handed out for the process's life, so a display's key is used again once
  the display is terminated: a device made again initializes the display it
  had. It belongs to the thread that created it (the UI
  thread); debug builds assert that its contexts are used there only.
- **Which device:** the platform's backend: Metal, Direct3D 11 or Vulkan.
  `DevicePolicy` says whether software renderers (SwiftShader, llvmpipe,
  lavapipe, WARP, told apart by their names) are acceptable: `HardwareOnly`
  (the default, so a heavy scene never silently runs on the CPU),
  `AllowSoftware` or `SoftwareOnly` (tests, debugging). Without an acceptable
  device, `Device::create()` returns null and says why; the caller falls back
  to the CPU.
- **OpenGL on Linux:** ANGLE can also run on the system's EGL, but every user
  of EGL in the process shares the system's display, and ANGLE terminates it
  when a device goes away, taking the others' with it. So it is used only when
  asked for (`Backend::OpenGL`), for development machines without Vulkan.
- **`gpu::Context`:** an OpenGL ES 3.0 context without a surface: it draws into
  framebuffers it makes. With `webgl`, it is ANGLE's WebGL-compatible context
  (`EGL_CONTEXT_WEBGL_COMPATIBILITY_ANGLE`): WebGL's validation, robust
  resource initialization, and extensions only once requested.
  `gpu::CurrentContext` makes one current for a scope and restores what was
  current before.
- **The GPU compositor:** `render::GpuCompositor` (public, no GPU types) is
  a device, an ES context and an EGL window surface in a presentation. Its
  `gpu::LayerRenderer` is deliberately small: one textured quad per layer
  with the layer's transform, opacity and rounded clip (antialiased by
  distance; within a few levels of Skia's except along a clip's curves),
  premultiplied alpha, `GL_BGRA` textures uploaded row by row from the CPU
  surfaces' damage. It never waits for the GPU (`glFinish`). It wants a
  hardware device (`allowSoftware` is for tests) and reports a lost GPU
  through `healthy()`. It presents only when a layer changed or the window
  needs it again, `needsRedraw()`: placed or shown anew (the editor places it
  every frame; only a change counts), or exposed. The editor renders when
  the UI changed or the compositor needs a redraw, so a static UI is
  presented again too, and places and shows a new compositor before its
  first frame.
- **Presentation:** what the compositor presents into, inside the view the
  backend gives, without registering or subclassing anything:
  - macOS: a plain `CALayer` added on top of the `NSView`'s layer (ANGLE puts
    its `CAMetalLayer` inside). The view keeps its input and its own drawing
    underneath.
  - Windows: a child window of the system's `STATIC` class over the `HWND`,
    for ANGLE's Direct3D 11 swap chain; it answers `HTTRANSPARENT` to hit
    tests, so input goes to the view's window.
  - Linux: an X11 child window with an empty input shape, so the parent
    keeps pointer, scroll and focus handling. ANGLE's Vulkan XCB backend
    presents into it. XCB and XCB Shape load at run time; none is a mandatory
    engine dependency. X Shape 1.1 is required for input transparency. The
    child selects its own Expose events on its own connection
    (`Presentation::exposed()`): the host maps its window after attaching the
    editor, and the X server drops what was presented before the window was
    viewable, so an Expose makes the compositor present again. Wayland
    sessions work through XWayland when the host supplies an X11 editor
    window; native Wayland views are not supported. Without a display or an
    acceptable GPU, the editor uses CPU composition.
- **WebGL** (`src/gpu/webgl/`): a canvas's `WebGL2RenderingContext` is an
  OpenGL ES 3.0 context in ANGLE's WebGL compatibility mode, so ANGLE checks
  every call the way a browser's WebGL does. Its `*RobustANGLE` entry points
  bound every read and write of JavaScript memory.
  - **JavaScript:** `webgl.js` converts arguments the way WebIDL does. It
    checks WebGL objects: one from another context or a deleted one is an
    `INVALID_OPERATION`, and so is a uniform location of another program or
    an earlier link. Each method makes one native call
    (`webglCall(id, op, …)`), with no arrays made on the way; the generated
    ones look the context up once and convert their numbers inline. Methods
    whose arguments are only numbers,
    booleans and objects are generated from the Khronos IDL in `idl/`
    (`scripts/webgl-codegen.mjs`, `pnpm gen:webgl`, kept current by a test),
    and so are the TypeScript declarations. The rest are hand-written, in
    `webgl.js` and `WebGLModule.cpp`, numbered in the same order.
  - **Which GPU:** the device the host gives
    (`RuntimeHost::Options::gpuDevice`), or else one of WebGL's own, made
    with the first context. It must be hardware unless the host allows
    software (`allowSoftwareGpu`, for tests). Without one, `getContext()`
    returns null and the console says why.
  - **The drawing buffer:** WebGL's default framebuffer is a framebuffer
    Soundor makes, the canvas's size. It is multisampled with `antialias`
    and resolved before anything reads it. `bindFramebuffer(…, null)` binds
    it, and it cannot take attachments. The viewport starts at its size.
    Resizing the canvas resizes it and clears it. After it is shown, it is
    cleared unless `preserveDrawingBuffer` is set.
  - **Showing it:** after each `tick()`, a context that drew copies its
    drawing buffer on the GPU (resolving it if multisampled) into one of two
    presentation textures. That texture is the canvas's `gpuImage`. Every
    context of a device shares one texture namespace
    (`EGL_ANGLE_display_texture_share_group`, on Metal, Direct3D 11, Vulkan
    and OpenGL; EGLImages from textures don't exist on Metal). So a GPU
    compositor on the same device samples that texture directly, as a layer:
    there is no read-back, the UI is not redrawn, and neither side waits on
    the CPU. Where the device has EGL fences, they order the producer's and
    the compositor's GPU work. WebGL code reaches only its own textures,
    because it names objects through its context's wrappers. Anywhere else,
    the image is read back into the
    canvas's pixels when the frame is made, and drawn like a 2D canvas's
    (converted when `alpha` or `premultipliedAlpha` is false). That happens
    with another device, a CPU compositor (`SOUNDOR_RENDERER=cpu`, a
    lost GPU), `RuntimeHost::render()`, or a clip that one rounded
    rectangle can't express. The layer's clip is the canvas's own rounded
    box cut by each clipping ancestor's (inside its borders, its radii less
    their widths): an ancestor whose rounded corners the canvas stays clear
    of is left out, one inside the canvas (or the same box) becomes the clip
    (each corner the rounder one's), and anything else is read back.
    Read-backs are counted
    (`FrameStatistics::gpuReadbacks`, `WebGLContext::readbacks()`).
  - **Texture sources:** typed arrays, a `PIXEL_UNPACK_BUFFER` offset,
    `ImageData`, and canvas nodes (RGBA, `UNSIGNED_BYTE`), honoring
    `UNPACK_FLIP_Y_WEBGL` and `UNPACK_PREMULTIPLY_ALPHA_WEBGL`.
  - **Extensions,** where the device has them: `EXT_color_buffer_float`,
    `EXT_color_buffer_half_float`, `EXT_float_blend`,
    `EXT_texture_filter_anisotropic`, `EXT_texture_norm16`,
    `KHR_parallel_shader_compile` (everywhere: where the driver lacks it,
    compiling is done when it returns, and its status is always true),
    `OES_texture_float_linear`,
    `WEBGL_debug_renderer_info` and `WEBGL_lose_context`.
  - **Objects** live until deleted, or until their context goes. Textures
    included: a device's contexts share textures (see "Showing it"), so each
    WebGL context deletes the ones its code made when it goes. A released
    canvas, or a reloaded UI, leaves nothing on the editor's device. Dropping a
    wrapper does not delete the OpenGL object, because OpenGL keeps it in
    use while it is bound.
  - **Losing the GPU:** contexts are made to be lost on a GPU reset
    (`EGL_EXT_create_context_robustness`), and each tick asks whether they
    were. A lost context is reported to JavaScript at the next tick: calls
    then do nothing, `getError()` says `CONTEXT_LOST_WEBGL` once, and the
    canvas gets `webglcontextlost`. `WEBGL_lose_context`'s `loseContext()`
    loses the context the same way (`GL_CHROMIUM_lose_context`). The GPU
    compositor notices the reset too, and the editor composites on the CPU
    from then on.
  - **Diagnostics:** the first context logs which GPU WebGL runs on, and
    whether it can be composited without copies. Without an acceptable GPU,
    `getContext('webgl2')` logs why it returns null.
  - **Not there:** WebGL 1, `restoreContext()`, `drawingBufferStorage()`,
    color spaces other than sRGB, XR, and uploads from image nodes. They
    throw a `TypeError` saying so. `finish()` only flushes, because Soundor
    never waits for the GPU on the UI thread.
- **Three.js:** WebGL is tested against Three.js's `WebGLRenderer`, the
  unmodified npm package installed by pnpm as the engine's dev dependency,
  using the same workspace catalog version as the examples
  (`tests/gpu/ThreeTests.cpp`). The tests cover lights and shadows, physical
  materials, tone mapping, PMREM environments, multisampled, float, cube and
  depth render targets, instancing, morph targets, skinning, points, lines
  and sprites, transmission, and canvas, data, array and 3D textures. They
  also cover GLSL 3 shader materials with uniform blocks, clipping planes, a
  logarithmic depth buffer, `setSize()`, the animation loop, and
  asynchronous compiling and reading. Each case checks for no WebGL errors
  and no warnings from Three, and checks pixels where they are defined. An
  animated scene is composited without read-backs. Three needs nothing from
  the DOM for these. Its image loaders do (`document`), so images reach
  Three as canvas nodes or `ImageData` instead.
- **`soundor_run_ui`** (`tests/tools/RunUi.cpp`, built with the tests, and
  alone in Release by the `bench` preset) runs a built UI bundle headless on
  the GPU, as the editor would. It uses an offscreen GPU compositor on the
  UI's device, evaluates an expression (awaiting a promise), and times every
  frame in three parts: `tick()`, `frame()` and compositing (CPU times;
  nothing waits for the GPU). It reports them with GPU read-backs, CPU layers
  rasterized, bytes uploaded and the host's statistics (native calls, style
  changes, layouts, invalidations, engine allocations; see `RuntimeHost`), in
  total and per phase: a UI names what it is doing in
  `globalThis.soundorRunUiPhase`. Ticks that render nothing are counted and
  timed apart. `--json` writes the report, `--backend` picks ANGLE's backend,
  `--time-native-calls` times native calls. `tools/benchmark` uses it
  (`pnpm bench` there).
- **Tests:** the GPU tests run on whatever device there is, software ones
  included, and say they were skipped when there is none. CI provides one
  (lavapipe on Linux, WARP on Windows, Metal on macOS) and sets
  `SOUNDOR_REQUIRE_GPU=1`, which turns a missing device into a failure. The
  GPU compositor's output is compared with the CPU compositor's (order,
  alpha, opacity, transforms, clips), its uploads are counted, and on macOS
  and Windows it presents into a real window.

### Accessibility

Soundor owns its accessibility semantics: what a screen reader perceives of
the view is decided here, from the node tree, not by a plugin
framework. A platform adapter (Linux AT-SPI, Windows UIA, or an Apple bridge) only translates
the result.

```ts
knob.accessibility = {
  role: 'adjustable',
  label: 'Gain',
  value: { min: -60, max: 12, now: -3.5, text: '-3.5 dB' },
  actions: [{ name: 'increment' }, { name: 'decrement' }],
};
knob.addEventListener('accessibilityaction', (event) => {
  if (event.actionName === 'increment') nudge(+1);
});
```

- **`node.accessibility`** (`a11y::Properties`): `accessible`, `role`,
  `label`, `hint`, `keyShortcuts` (`aria-keyshortcuts`' form, carried
  as given), `state` (`disabled`, `selected`, `checked` incl.
  `'mixed'`, `busy`, `expanded`, `multiselectable`, kept on a
  listbox or tablist only), `value` (`min`, `max`, `now` as doubles,
  `text`), `actions` (standard names or custom ones with a label) and
  `modal`. Replaced as a whole; invalid values throw a `TypeError` naming
  them. UI Automation gives `keyShortcuts` as `AcceleratorKey`, AT-SPI as
  the `keyshortcuts` attribute; the Apple bridges, which have no property
  for it, append it to the help text in Apple's symbols
  (`a11y::hintWithKeyShortcuts`).
- **Announcements:** `announce(message, { priority })` queues an
  `a11y::Announcement` on the surface (`Surface::announce()`, at most
  `maxAnnouncements` kept). Every platform's `tick()` takes them
  (`SurfaceSemantics::takeAnnouncements()`) whether or not assistive
  technology is active, so none is spoken late, and speaks them only while it
  is: UIA notification events (looked up, Windows 10 1709 and later) raised
  last in `Session::update`, AT-SPI `object:announcement` from the focused
  element after the tree's updates, AppKit's
  `NSAccessibilityAnnouncementRequestedNotification` on the view's window,
  UIKit's `UIAccessibilityAnnouncementNotification`. The web adapter adds an
  entry to an ARIA live region, removed after 7 s.
- **The semantic tree** (`a11y::SurfaceSemantics`) is not the node tree:
  - A node is an element when it means something: a text node with text, an
    input, a node with a role (other than `'none'`), a label or
    `accessible: true`, or a modal. Views and images are not by default
    (images are decorative until labelled). `accessible: false` takes the
    node itself out, never its descendants.
  - An element of a leaf role (button, adjustable, checkbox, text…), or a
    role-less one made `accessible: true`, is read as a whole: without a
    label, it is labelled by its descendants' labels or text, in tree order,
    and they are not elements of their own. Container roles (dialog,
    toolbar, menu, radiogroup…) keep their elements as children.
  - Nodes with `display: 'none'` (or under one) and nodes outside the view
    are not read. `opacity: 0` is still read: it may be animating in.
  - `accessibilityParent` reads a node under another one rather than its
    parent: an overlay a portal opened from a modal is part of the modal.
    Parents that would loop are ignored.
  - While a `modal` element is shown, the tree holds only it and what it
    holds; the last one in reading order wins, so a modal opened from another
    supersedes it until it closes.
  - Reading order is tree order (not `zIndex`), the content before the
    overlay.
- **Identity:** an element keeps its `a11y::NodeId` while it is one. Ids are
  unique in the process and never reused, so a platform request naming an
  element that has gone (even from before a reload) finds nothing.
- **Updates:** `update()` walks the tree only when the surface changed
  (`Surface::revision()`) or focus moved, and returns just the elements
  that changed and the ids removed; nothing is computed until an adapter
  asks. Bounds are the view's logical pixels; adapters convert them to
  their platform's coordinates.
- **Actions:** `RuntimeHost::performAccessibilityAction()` checks the
  element still exists, offers the action and is not disabled, then
  dispatches a bubbling, cancelable `accessibilityaction` event
  (`actionName`, `value`) at its node. `preventDefault()` marks it handled.
  Left alone, `focus` and `blur` move keyboard focus, `activate` focuses an
  input, and `setValue` replaces an input's text; `pressable()` answers
  `activate` (and `longpress` with `onLongPress`).
- **Focus:** keyboard focus is reported as the element holding the focused
  node. Assistive technology moving its own cursor changes nothing in the
  view; only an explicit `focus` action requests keyboard focus.
- **Threading:** everything runs on the UI thread. An adapter whose
  platform calls from another thread marshals requests to it first.

#### Platform accessibility

`a11y::createPlatformAccessibility({ view, name })` presents a view's
semantic tree to the platform. A plugin framework only says where: the
native view (`NativeView`: the HWND on Windows), the surface's place and
scale in it (`ViewGeometry`), and whether its window has focus.
`editor::Editor` does this from its platform's native view; another framework
would pass its own view the same way. Call `tick(host)` after every
`RuntimeHost::tick()`.

| Platform | Backend                             | State                                                                         |
| -------- | ----------------------------------- | ----------------------------------------------------------------------------- |
| Web      | DOM / ARIA (`@soundor/web-runtime`) | built in                                                                      |
| Windows  | Native UI Automation                | built in                                                                      |
| Linux    | Native AT-SPI over GDBus            | system shared GIO; x64 and source builds on arm64                             |
| macOS    | Native NSAccessibility              | implemented                                                                   |
| iOS      | Soundor's Apple bridge              | implemented; simulator build checked, no iOS runtime or device validation yet |

Linux uses [`src/a11y/linux/`](/docs/contribute/linux-accessibility), a native C++
AT-SPI adapter with private GDBus connections per editor, on a GMainContext and
thread the module keeps.
It answers from a mirror of this same semantic tree and queues actions for
`tick()`; it never reaches UI objects from bus callbacks.

Windows uses [`src/a11y/windows/`](/docs/contribute/windows-accessibility), a
native C++ UI Automation provider. Each HWND has its own semantic snapshot,
stable COM identities, runtime IDs and action queue. Queries from any thread
read plain semantic data; actions are delivered by `tick()` on the UI thread.
Only the editor HWND is subclassed for `WM_GETOBJECT`. Shutdown invalidates and
disconnects only that editor's providers, without owning the host's COM apartment
or accessibility resources. Retained providers are unavailable after closing;
the module stays mapped once COM objects are exposed, as a vtable safeguard.

The macOS bridge (`src/a11y/apple/`) is Soundor's own: virtual
`NSAccessibilityElement`s, one runtime-created element class per binary
under a random 128-bit name, no swizzling, no explicit class disposal and no
artificial module pinning. Physical binary unloading remains a safety risk.
It activates while VoiceOver or Switch Control is on. Its
attachment, lifecycle and the manual VoiceOver checklist are in
[Apple bridge notes](/docs/contribute/apple-accessibility).

### Native input

The view's input is Soundor's own, where the engine has a backend for the
platform (Linux, macOS and Windows; iOS has none yet). It ends
in the same `ui::Surface` calls (`ui/Input.h`'s normalized input), so hit
testing, capture, hover, clicks, focus, keyboard navigation, scrolling and
every `soundor:ui` and React event are the same, and plugin code cannot tell
where input came from.

| Platform              | Pointer, wheel, keys, text, focus      | The native view (the VST3 editor's) |
| --------------------- | -------------------------------------- | ----------------------------------- |
| Linux (X11, XWayland) | Soundor (`src/input/linux/`, XInput 2) | An X11 child of the host's window   |
| macOS                 | Soundor (`src/input/apple/`, AppKit)   | An NSView in the host's             |
| Windows               | Soundor (`src/input/windows/`, Win32)  | A child HWND of the host's          |

Without a backend that can start (on Linux, an X server without XInput 2, or
no X11 libraries), the view shows its UI but takes no input, and the log says
why (`editor::Platform::inputFailed()`).

`input::createPlatformInput()` (`include/soundor/input/Platform.h`) makes
one `input::PlatformInput` for one native view, as
`a11y::createPlatformAccessibility()` does for accessibility, and returns
null where there is no backend (or it cannot start, saying why). The backend
reads its events (`read()`, into `input::Event`s: pointer, wheel, key with
the text it types, committed text, focus) and the framework adapter gives
them to the surface: `editor::Editor` delivers them with the editor's zoom,
DevTools, pointer lock and cursor.

**Event ownership (Windows).** The prebuilt engine subclasses the editor's
existing Unicode `HWND` with `SetWindowSubclass`, using per-instance reference
data. It creates no window, message loop, worker thread or global hook. The UI
thread's window callback appends normalized input; the editor drains it before
each runtime tick. Pointer messages outside the editor's geometry, non-input
messages and system shortcuts continue through `DefSubclassProc`. The
accessibility subclass still handles `WM_GETOBJECT`. The editor's platform
keeps embedding, window ownership, resize, painting and host integration.

**Windows pointer, capture and DPI.** `WM_MOUSEMOVE`, button messages (including
double-click variants and both X buttons), `WM_MOUSELEAVE` and
`TrackMouseEvent` supply pointer input. The first held button takes native
capture; dragging continues outside the editor, and the last release yields
capture. `WM_CAPTURECHANGED` cancels a stolen drag, without a synthetic up.
Chording follows the shared pointer contract: the first press is Down, the
last release is Up, and intermediate changes are Move events with updated
button bits. X buttons use Web button numbers 3/4 and masks 8/16.

Signed client coordinates are relative to the HWND. The editor's geometry
already includes the platform DPI factor and editor/host scaling; subtract
the editor origin and divide by that scale once. Wheel coordinates are
screen coordinates and go through `ScreenToClient` first. No additional
`GetDpiForWindow()/96` factor is applied. Event screen positions use
`ClientToScreen` in the HWND's DPI context, divided by the editor scale.
Pointer-lock anchors use `GetPhysicalCursorPos`/`SetPhysicalCursorPos`, so a
timer running in a different host DPI context does not virtualize the anchor.
Mixed-DPI, DPI-unaware host embedding and scale changes need real Windows
host testing.

**Windows scrolling.** `WM_MOUSEWHEEL` and `WM_MOUSEHWHEEL` retain the signed
native delta as floating-point lines (`delta / WHEEL_DELTA * 3`). Sub-120
deltas are delivered immediately, without accumulating integer notches or
rounding. Positive vertical wheel input means up; positive horizontal input
means right, normalized to the shared down/right convention. Both axes can
arrive in separate ordered messages. This uses the same three-lines-per-notch
contract as the other adapters, not a guessed touchpad pixel size.

These messages do not identify precise pixel deltas, gesture phases or
momentum reliably. Precision touchpads and drivers may expose fractional
wheel messages or already quantized input. Soundor preserves what Win32
supplies; it cannot reconstruct information the driver omitted. There is no
artificial inertia or invented phase metadata. Raw Input, pointer hooks and
Direct Manipulation are not introduced. Verify diagonal, small-delta and
continued touchpad scrolling on actual devices.

**Windows keyboard and text.** `WM_KEYDOWN/UP` and `WM_SYSKEYDOWN/UP` track
physical presses by scan code plus extended-key bit, keeping left/right
modifier and keypad identities distinct internally. Releases retain the
press's logical name across layout changes; repeat remains a down event.
`KeyboardEvent.code` is the scan code's Web name (`input/KeyCodes.cpp`,
0xE0xx for an extended key), or for a synthetic message without one, the
virtual key's on a US layout.
Named keys use the Win32 virtual-key map; character names use the active
layout with `ToUnicodeEx`'s no-state-change flag (Windows 10 1607+), so naming
does not mutate the dead-key buffer. Shift, Control, Alt/AltGr and Windows-key
state are read on the UI thread. Alt menu/host shortcuts and Windows system
keys also continue down the native window chain. Ordinary focused-editor
keys belong to Soundor, as on Linux; dispatch is asynchronous and does not
synchronously ask JavaScript whether the host should consume a key.

The host's normal `TranslateMessage`/dispatch path supplies `WM_CHAR` and
`WM_SYSCHAR`; Soundor does not call `TranslateMessage` a second time.
Adjacent matching character messages are attached to the pending key event,
so the surface can prevent the typed text. A commit without an adjacent
pending key becomes `TextInput` for the focused text node. UTF-16 surrogate
pairs and Unicode `WM_UNICHAR` are decoded without losing supplementary
characters. If a host drains Soundor between key and character messages,
that later character is a separate text commit, like an IME result.

Each adapter owns an IMM context, associates it only while text input is
focused and native input is enabled, and restores the HWND's previous
context on detach. Native `WM_IME_*` processing goes to `DefWindowProcW`
so Windows keeps its composition and
candidate UI. Soundor reads each complete `GCS_RESULTSTR` commit as one
`TextInput` and suppresses duplicate default character generation; direct
`WM_IME_CHAR` commits are also supported. Composition is
cancelled on focus loss, suspension or teardown. This preserves the existing
shared committed-text API; it adds no incompatible composition API. Inline
preedit, surrounding document text, document-range replacement and a precise
caret rectangle are not in that API. Candidate UI anchors at the editor's
lower edge. Full TSF document-store integration, context-sensitive IMEs and
dictation remain outside this adapter; test installed IMEs and dead-key
layouts manually in the target hosts.

**Windows lifecycle and verification.** Focus and visibility changes,
`WM_CANCELMODE` and editor teardown cancel capture/composition and release
held keys. Cancellation is repeatable. Subclasses are removed before the
callback state is destroyed and during `WM_NCDESTROY`; HWND destruction and
adapter destruction can occur in either order. The window procedure retains
only its own queue state across reentrant focus/capture/IMM calls. It holds no
runtime or surface pointer, and cannot dispatch into a destroyed runtime.
Callback address plus instance ID isolates independently linked engine
versions, without process-global mutable input state or registered classes.
Input and UIA have independent subclass entries and clean up independently.

Portable normalization tests cover fractions, axes, coordinate scaling,
physical pairing and UTF-16. Windows HWND tests cover messages, capture,
focus, IME commit callbacks, reentrant destruction, repeated attach/detach,
multiple editors and UIA coexistence. These protocol tests
do not establish DAW compatibility or validate a physical precision touchpad
or a complete IME session. Windows builds and runtime tests must run on a
Windows machine; manually verify host shortcuts, mixed DPI,
accessibility and repeated editor open/close with multiple plugins.

**Event ownership (macOS).** The prebuilt engine adds a transparent,
flipped child `NSView` over the editor's area of its native view.
AppKit hit testing delivers `NSEvent`s directly to its `NSResponder`
methods; the view draws nothing, and the editor's platform still owns the
window, embedding, rendering and accessibility attachment. There are no event
monitors, swizzles or per-plugin Objective-C++ sources. The child is hidden
while input is suspended (`setSuspended()`), cancelling pressed input.

AppKit callbacks append normalized `input::Event`s on the main thread.
The editor drains them before each runtime tick, in arrival order; there is
no file descriptor, worker thread or call into JavaScript from an AppKit
method. The child's native first-responder status follows
`requestFocus()`. Window key notifications and
responder changes release held keys and cancel an active pointer before
reporting lost focus. Notifications belong to that view's window, never a
process-wide event monitor. Geometry and window changes are sampled each
tick. A hidden or detached view ends its input too.

**macOS pointer and scrolling.** AppKit coordinates are points, independent
of Retina backing pixels. The child is flipped to a top-left origin and
its position and size follow `ViewGeometry`. Host scaling is removed once;
the editor applies its existing Soundor UI zoom when delivering events.
Primary, secondary and middle buttons follow the shared Web button masks;
additional buttons are ignored. Chorded buttons produce moves between the
first down and final up. AppKit counts clicks and delivers captured drags
and releases outside the view; no system-wide mouse grab is installed.
Existing pointer lock uses CoreGraphics cursor positions and warping in
matching desktop coordinates. Cursor warping remains subject to macOS and
host policy.

Scrolling reads `scrollingDeltaX`, `scrollingDeltaY` and
`hasPreciseScrollingDeltas`. Precise deltas remain fractional pixels in
editor units; conventional wheel deltas are lines (three per notch).
Signs are converted to Soundor's positive-down/right convention without
reversing the user's macOS scrolling preference. `phase` and `momentumPhase`
keep one gesture targeted at its initial position, through native momentum.
Each nonzero event stays in order with pointer and key events. Zero-delta
boundaries update gesture state but emit no wheel event. AppKit supplies
momentum; Soundor adds no inertia or smoothing. See Apple’s
[scrolling delta](https://developer.apple.com/documentation/appkit/nsevent/scrollingdeltax)
and [trackpad event](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/EventOverview/HandlingTouchEvents/HandlingTouchEvents.html) documentation. The shared `WheelInput`
currently exposes deltas, not gesture phase notifications.

**macOS keyboard and text.** Virtual key codes pair downs and ups even if
modifiers or the layout change while held; `KeyboardEvent.key` uses the
layout's Unicode characters or a Web named key, and `KeyboardEvent.code` the
virtual key code's Web name (`input/KeyCodes.cpp`). Repeat comes from AppKit and held-key
state. `flagsChanged:` reports modifier transitions, including separate
left/right keys, Caps Lock and Fn; the shared modifier mask remains Shift,
Control, Alt/Option and Meta/Command.

While a Soundor text input is focused, an `NSTextInputContext` drives the
view's [NSTextInputClient](https://developer.apple.com/documentation/appkit/nstextinputclient) methods. Ordinary input emits a key followed by
its committed text, preserving the surface's `preventDefault` behavior.
An IME keeps marked text in the client until it commits Unicode through
`insertText:replacementRange:`; composition keys stay with the input
method, and its editing commands return to Soundor's key path. Commits
without a key become `ui::TextInput`, as on Linux. Composition is discarded
on blur, suspension and teardown. Text editing Command shortcuts are
reserved only while the child is first responder and a text input is
focused; other menu equivalents remain available to AppKit and the host.

The current shared text abstraction accepts committed text at Soundor's
selection. It does not provide surrounding document text, document-range
replacement, inline marked-text rendering or a caret rectangle. The client
therefore exposes only its local composition buffer; candidate windows
anchor to the editor bounds. It rejects replacement outside that buffer
instead of appending text at the wrong position, with a debug diagnostic. IMEs requiring surrounding text, dictation
replacement and the press-and-hold accent panel need macOS testing and may
not work fully. This adapter does not add a separate text editing API or
claim full native text-editor compatibility.

**macOS isolation and teardown.** Accessibility and input share
`src/platform/apple/RuntimeClass.mm`: each hidden, independently linked
engine lazily registers its own class with 128 random bits from
`arc4random_buf`. Editor instances reuse their binary's `SoundorInputView`
class but own separate event queues, input contexts, held-key state and
tracking areas. Closing an editor removes window observers, clears the
view's C++ association before AppKit teardown, discards composition,
removes tracking areas and detaches the child. An externally retained view
or input context can no longer reach destroyed C++ state. Native input is
detached before the editor destroys its runtime.

Registered classes persist for the host process. There is no class disposal
or deliberate binary pinning. Physical unloading can still leave class
metadata with implementations pointing into unmapped code; input inherits
accessibility's [runtime lifecycle limitations](/docs/contribute/apple-accessibility#objective-c-runtime-lifecycle-and-macos-limitations).
Closing an editor and physically unloading a module are different events.

**macOS verification.** Portable translation tests cover fractional wheel
deltas, both axes, modifiers and key naming. `MacInputTests.mm` checks the
actual child view, event order, drags, key pairing/repeat, focus,
composition callbacks, suspension, multiple instances and retained-object
teardown. The two-module Apple host checks independent input classes for
independently linked engine copies; the C++-only archive consumer checks
prebuilt linkage. These tests use native protocols and synthetic events,
not external accessibility clients. They cannot prove host compatibility
or safe physical unloading. Before release, test real trackpads (natural
scrolling on/off, diagonal and momentum scrolling), Retina and mixed-scale
displays, drag capture, keyboard layouts/dead keys and Japanese/Chinese/
Korean IMEs, host menu shortcuts, VoiceOver, and repeated VST3 editor
open/close in DAWs with multiple plugin instances and versions.

**Event ownership (Linux).** The editor's window is an X11 child of the
host's, on the editor's own connection. Soundor opens a connection of its own
per view for input. On it, it puts an input-only window of its own over the
editor's area (`ViewGeometry`, following the editor's place and size) and
selects that window's pointer, button and crossing events with XInput 2, and
the view's key and focus events (keys go to the focused window, the view,
wherever the pointer is). The X server delivers a device event to the deepest
window that takes it, as XInput 2 events where a client selected those, and
then not as the core events another client selected there, so another client
selecting core events on the view (`X11InputTests.cpp` stands one in) no
longer receives the editor's presses, motion or keys, and each reaches Soundor
once. The input window has no cursor of its own, so it shows the one the
editor sets on its window. While input is suspended (`setSuspended()`), what
was in progress ends, the input window is unmapped and the view's keys
deselected. Two consumers never read one queue. The editor registers the
connection's descriptor with the host's run loop (VST3 `IRunLoop`) on its UI
thread, and also reads every tick; there is no thread of its own, and nothing
reaches the audio thread. Each editor's input selects only its own view's
events.

**Isolation.** Each editor's input has its own connection, selections,
device state and input context, gone with it: closing the connection
releases the selections, the input context and any implicit grab, even when
the host destroyed the window first. libX11, libXi and (optionally)
libxkbcommon are loaded with `dlopen` when the first view opens
(`src/input/linux/Xlib.h`, read-only once loaded), so an engine links no
X11 and a plugin loads without it. X errors on the connection go to an
error hook on that display (`XESetError`, found through the display's
extension list), never to the process's handler, which Xlib's default
would make exit; a lost connection (libX11 1.7's per-display
`XSetIOErrorExitHandler`) stops that view's input instead of the host.
No grab is taken but the X server's implicit one, from a press to its
release.

**Pointer.** Positions are the event's in the view (physical pixels,
fractional), converted to the editor's logical pixels with the geometry the
editor gives every tick and resize (`ViewGeometry`: its place and scale in
the native window, so a host's content scale and high-density displays
convert); `screen` is the root position over the same scale.
The first button pressed is the `Down`; others pressed or released while one
is held are moves with `button` set, and the last release the `Up`, as Web
pointer events chord them. The implicit grab carries moves and the release
outside the view. A press the view can no longer finish is cancelled: the
view unmapped or destroyed, a grab taking the pointer (`Leave` with mode
`Grab`/`Ungrab` while pressed), or a later event showing the buttons
released elsewhere. Clicks are counted by `input::ClickCounter` (same
button, within the double-click time and 4 pixels, not after a drag). Back
and forward buttons are not reported (as before).

**Scrolling.** XInput 2.1 scroll classes (`XIQueryDevice`,
`XIScrollClassInfo`) give each device's scroll valuators and their
increment: a valuator adds up what was scrolled, so a motion scrolls its
difference from the value before, over the increment, in notches
(`input::x11::ScrollDevices`, per slave device: a master's events say which
slave in `sourceid`). Values are taken from the device again whenever they
may have moved unseen: when the pointer enters the view, on
`XI_DeviceChanged` (a new slave behind the master, or a device's classes
changing) and on `XI_HierarchyChanged` (devices added or removed). Both
axes are read from one motion, so diagonal scrolling is one event, and
fractions are kept (`double`, then `float` pixels). XInput 2.1 also sends
older clients wheel buttons (4 to 7) emulated from those valuators, flagged
`XIPointerEmulated`; those are ignored, and only a wheel without scroll axes
scrolls by its buttons, so nothing scrolls twice. Whole notches are
`WheelInput::Unit::Line`s (three a notch), and
fractions (touchpads, high-resolution wheels) are pixels at the same
distance a notch (`3 × ui::pixelsPerLine`), so a device scrolls as far
however its scrolling comes. What was read together, at one place with the
same modifiers, is one wheel event. Touchpad scrolling follows the device
directly: no easing is added, and kinetic scrolling is the driver's or
compositor's. The surface's scrolling (nested views, Shift for horizontal,
Control as zoom, clamping) is unchanged and takes fractional offsets.

**Keys.** Key events come as XInput 2 events and are made into the core
events they replace (with XKB's effective modifiers and group, so the
current layout), for the input method and Xlib. `KeyboardEvent.key` is the
keysym of the key's level without Control (`XkbLookupKeySym`), as the Web
names it (`input/linux/Keys.cpp`: named keys, `"Dead"` for dead keys, else
the keysym's character, through xkbcommon's `xkb_keysym_to_utf8` where it is
loaded), and `KeyboardEvent.code` the keycode's (an evdev code plus 8;
`input/KeyCodes.cpp`); modifiers are Shift, Control, Alt (Mod1) and Meta (Mod4, Super),
a modifier key's own press holding it. Repeats are keys pressed again while
held; releases go to the keys whose press was reported. A keyboard layout
changing (`MappingNotify`, XKB's included) refreshes Xlib's map. Key events
sent to the view (an XEmbed embedder forwards keys so) arrive as core
events and are read the same. Losing the focus releases held keys first.
An unhandled key goes nowhere else: the X server delivered it to this
window alone; Soundor never grabs the keyboard or sees keys while the host
has the focus.

**Text and composition.** Text is an X input method's (XIM) on the same
connection: Xlib's own (dead keys and Compose sequences, by the locale's
Compose table, with no daemon) or the user's server (XMODIFIERS: IBus,
Fcitx). The context composes only while the view has the focus and its
focused node is a text input (`setTextInputFocused()`), so elsewhere keys
stay keys. A key the input method takes is not reported; what it gives back
is, and what it commits arrives as text (`ui::TextInput`). Preedit is the
input method's to show (`XIMPreeditNothing`): Soundor has no composition
events to show it in the field. A locale Xlib does not support means no
input method: keys still type their keysym's character. Xlib's locale
modifiers are the process's: they are set (`XSetLocaleModifiers("")`) only
where nothing in the process set them.

**Focus.** The native focus is the view's window having the X keyboard
focus (it or a window in it, after each `XI_FocusIn`/`XI_FocusOut`; a
keyboard grab by another client counts as lost). It is what the surface
(`Surface::setFocused`) and accessibility are told; which node has focus is
the surface's, as before.

**Where to add others.** Another platform adds `src/input/<platform>/` and
a case in `src/input/Platform.cpp`.
Native Wayland (a `wl_seat` on the compositor's surface) would be the next
on Linux; macOS uses AppKit responder methods and Windows uses the
existing HWND's subclass chain.

### `RuntimeHost`

`RuntimeHost` is what a backend creates per plugin view: a runtime and context
with `soundor:parameters` and the generated `soundor:native` installed. The
backend calls `tick()` from its UI thread every frame. A plugin editor owns
one through `editor::Editor` (below), which ticks it in `frame()`. Each host has
its own `ui::Surface` (`surface()`). The view sizes it every frame and
forwards mouse, wheel and keyboard input to it, then runs pending jobs.

`RuntimeHost` also loads the plugin's UI. Given `platform::Resources` (the UI
bundle compiled in with `soundor_embed_ui()`, as bytecode where the build can
compile it, or a directory in development) and an entry such as `/bundle.js`, it evaluates the entry after
installing the modules. A failing entry is logged and leaves the host usable.
`RuntimeHost::asset(id)` returns the bytes of a bundled image or font.
`RuntimeHost::frame()` renders the view for a compositor (see "Rendering").
`Options::gpuDevice` is the device canvases' WebGL contexts use (see "WebGL"),
and `tick()` shows what they drew.

### `editor::Editor`

`editor::Editor` (`include/soundor/editor/Editor.h`) is what a runtime's editor
does with the engine, in one place: the VST3 runtime's `IPlugView` makes one
and gives it an `editor::Platform`, its side of it. The editor owns the native
view and what drives it (a VST3 host's `IRunLoop` on Linux, a timer of the UI
thread elsewhere); the Editor owns the rest:

- **The runtime:** a `RuntimeHost`, or a `DevSession` that reloads it when
  `Options::bundleDirectory` is set, and the GPU device it shares with the
  compositor (`GpuCompositor::createDevice()`).
- **Placing the UI:** `editor::place()` (`include/soundor/editor/Layout.h`) takes
  soundor.config's `editor` (`editor::Layout`: the configured size,
  `resizable`, `resize`, `fit`, the maximum) and the editor's logical size,
  and returns the zoom, the area the UI is drawn in and the safe area. A
  fixed editor is all layout at a zoom of 1. One that lays out again fills
  the editor up to its maximum, then (`contain`) centres the maximum with
  bands or (`cover`) covers the editor with the maximum as the safe area.
  One that scales zooms the configured size by the smaller ratio, never
  beyond the maximum's, and centres it (`contain`) or covers the editor
  with the configured size as the safe area (`cover`).
- **The frame** (`frame()`), in this order: read the native input; place
  the UI (surface size, safe area, editor size, scale, visibility, focus);
  tick the runtime; hand a size the UI asked for to the editor; tell the
  native input whether a text input has the focus; update accessibility, the
  pointer lock and the cursor; tick the DevTools bridge; update the
  compositor; render when `needsRender()`. `resized()` places the UI at once
  and, on the GPU, presents at the new size, so a window being dragged larger
  does not show the last frame stretched; on the CPU the editor shows the
  last complete frame until the next one.
- **The compositor:** a `GpuCompositor` in the native view where there is
  one, else a `RasterCompositor` into the editor's `RasterTarget`; a new
  native view gets a new one, and a lost GPU the CPU one for good.
- **Input:** the platform's own (`input::PlatformInput`) for each native
  view, or, with `Options::nativeInput` off or where it could not start, the
  framework's, which the editor gives to `pointer()`, `wheel()`, `key()` and
  `text()`. Both arrive in the editor's logical pixels; the Editor follows a
  locked pointer, lets the DevTools picker take its input first, gives it to
  the Surface in the layout's coordinates and runs pending jobs.
- **The pointer lock, the cursor and accessibility**, from the Surface: the
  editor only shows a cursor (`Platform::setCursor()`) and, on macOS, lists
  the accessibility container as its view's child.

`editor::Platform::State` is what the editor says every frame: the native
view, the editor's logical size, its top-left corner in the native view and
native units per logical pixel (physical pixels; AppKit points on macOS),
its pixel density, its top-left on the screen for accessibility, whether it
is shown and focused, and whether the framework's own menus suspend native
input. The rest of `Platform` is hooks with defaults: holding and asking for
an editor size, the CPU pixel density during a resize, where the UI now is (for the editor's
`RasterTarget`), a press, the native input starting and stopping (to watch
its descriptor), the framework's pointer for a lock, and the accessibility
object's parent.

`RuntimeHost::statistics()` says what the host did since it was created, for
profiling and benchmarks; take differences for a frame or a phase. Counting is
always on and costs an increment:

- **`tick`:** the time each step of `tick()` took: Web timers and finished
  async work, parameter changes, the backend's modules (state, History), native events, native streams, promise jobs, animation frame callbacks,
  showing what WebGL drew.
- **`runtime`** (`js::RuntimeStatistics`): calls into `soundor:ui`, Canvas 2D
  and WebGL, counted at their native entry points. With
  `RuntimeOptions::timeNativeCalls` they are timed too (a clock read on entry
  and exit; only the outermost of nested calls). Hermes's collector counters
  report collections, cumulative allocated object bytes, and the current
  heap plus external bytes. These are engine measurements, not process RSS
  or GPU memory.
- **`surface`** (`ui::SurfaceStatistics`): style changes, Yoga layout passes
  and their time, nodes invalidated.

The headless `soundor_run_ui` runner reports frame mean, P50, P95, P99,
maximum and population standard deviation, plus separate startup measurements.
All compositor timings are CPU submission times, not GPU execution times.
For repeatable scenario comparisons, `--collect-between-phases` collects and
drains detached-stage finalizers once before each named phase, flushes setup
damage, and then resets timing/counter baselines. Collections triggered by the
measured workload remain included. Normal plugin execution does not use this
benchmark-only preparation. See [animation benchmarks](/docs/contribute/benchmark#animation-baselines)
for scenarios, recorded Hermes revisions and alternating saved-build comparisons.

### `DevSession`

In development the UI is not embedded. `DevSession` owns the `RuntimeHost`
instead: it loads the bundle directory `soundor dev` keeps rebuilding, polls its
`build-id` file (written last, after a complete build), and on a new id destroys
the host and creates a fresh one. Nothing of the old UI survives a reload. A
build whose entry fails is logged; the next good build recovers.
`platform::fileLogSink()` appends the log as JSON lines to a file that
`soundor dev` shows in its terminal. The VST3 editor uses both in a
`soundor dev` build, which names the UI's directory and the log file.

### Threading and lifetime

A `Runtime` and its `Context`s belong to the thread that created the runtime: the
UI/message thread. Debug builds assert this. Background work must hand results
back to that thread before touching JavaScript.

Each `Context` is a Hermes runtime of its own, and each has a thread of
Hermes's own: its collector (Hades) collects the old generation concurrently
there, while JavaScript keeps running. Native objects a collected one owned
(host functions, native state) are destroyed on a second thread, Hermes's
finalizer thread, which starts with the first of them and ends with the
context. Neither runs JavaScript, and Soundor's finalizers only queue:
FinalizationRegistry cells go to the context under a mutex, and are reported
on the context's thread when its jobs drain (`ContextState::runFinalizers`). A host
with ten plugin editors open has ten of each. Where the compiler is linked (development),
a third compiles source, and ends a second after its last use: production
plugins have none. With a time limit,
Hermes has one more thread per plugin binary (its `time-limit-monitor`),
asleep until a deadline passes, when it asks the engine to stop.

What the engine keeps for the plugin module rather than an editor (the GPU
device, the accessibility thread on Linux, the file worker) is in
`<soundor/platform/ModuleResources.h>`: made when first needed, never when the
module loads, and ended by `platform::releaseModuleResources()`, which the
runtime's adapter calls before the module is unloaded (the VST3 adapter from
`DeinitModule`, through the SDK's `ModuleTerminator`), with no editor or
runtime left. Starting and ending these threads with every editor left each
opening's allocations in other glibc arenas, so a host opening and closing an
editor grew with every open (by about 180 MB over 60 opens of a WebGL editor,
on one machine). Their holders are leaked
statics, never static destructors: those would end the threads during exit
or unloading, after the libraries they use are gone, or under Windows' loader
lock, where waiting for a thread deadlocks. Hermes's threads (above) still
start with each context.

A context's heap, with its jobs, is released when the context is destroyed;
the `Runtime` and its `Context`s may go in any order. Destroying everything and
creating fresh instances is the supported reload path. Tests cover repeated
create/destroy and teardown with jobs and rejections still pending. Debug
builds assert, when a context frees its Hermes runtime, that C++ holds none of
its values any more.

## Rust processor hosting

A plugin's audio processing is its Rust crate (`lib/`, the
[Rust SDK](/docs/rust-processor) in the `soundor` npm package). The engine
hosts it, natively and in the browser; the runtimes decide when, with which
configuration, and where its audio comes from and goes.

|                                                                         | Owns                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Rust SDK (`packages/cli/rust/soundor`)                              | The processor traits, the processing context, parameters, transport, streams, state, resources, and both ABIs it exports: the C ABI natively, `soundor_wasm_*` in WebAssembly                                                                                                           |
| The engine, native (`include/soundor/processor/`, `src/processor/`)     | `RustProcessorAbi.h`, the C ABI's declaration, and `processor::RustProcessor`, the bridge: contract and ABI checks, preparing, blocks longer than prepared in parts, in-place channels with copies only where an input shares an output's channel, published values, silence on failure |
| The engine, Web (`web/src/processor/`, `@soundor/engine/web/processor`) | `WasmProcessor` (the module's memory, views and calls) and the AudioWorklet that runs it, `createProcessorNode()`: registering the worklet once per context, instances, parameters and transport in, published values and streams out, errors, disposal                                 |
| A runtime (`vst3-runtime`, `web-runtime`)                               | The audio callback or the AudioContext, the plugin's lifecycle, its configuration (the contract, the buses, the parameters' values), host automation, state, and where published values and streams go                                                                                  |

The plugin's processor is never part of the engine: natively its static
library is linked into the plugin, and the bridge reaches it through a table
of the ABI's six functions (`processor::linkedRustProcessor()`, inline, so
the engine archive references none of them); in the browser the runtime
passes the module's bytes. The engine adds no MIDI transport, as the ABI
carries none.

```cpp
#include <soundor/processor/RustProcessor.h>

processor::RustProcessor rust { { parameters, published, streams, stateSize }, processor::linkedRustProcessor() };
rust.prepare(sampleRate, maxFrames, layout, values, state.acquire()); // off the audio thread
rust.process(channelPointers, frames, values, publishedValues,        // the audio callback
             transport, &streamSink, state.acquire());
```

`RustBusLayout` says, for each bus, which channel of the callback's channel
array holds each of its channels (the VST3 adapter arranges the host's
buffers so, inputs copied into the outputs' channels first).

**Threading.** Construct, prepare and destroy off the audio thread; process
and reset on it, never at once. `process()` and `reset()` neither allocate
nor lock (`soundor_processor_tests` counts allocations across preparing
again), and a failure is a status that the runtime reports off the audio
thread (`lastStatus()`). Published streams go through the sink the runtime
passes (`native::Streams`), never a callback into the UI. In the browser the
main thread posts and the worklet processes: no DOM, no UI engine, no
`SharedArrayBuffer`, and nothing allocated per block beyond the messages it
posts.

**State** (`processor::AudioState`, `include/soundor/processor/AudioState.h`).
The state fields declared with `audio: true`, of any lifetime, reach the processor
as one binary snapshot of `stateSize` bytes, laid out as a C struct
(`describeAudioState()` in `@soundor/core`: the fields in name order, each
array a `uint32` length then `maxLength` elements, an enum its value's index
in the config's list, a `uint32`), which the SDK reads as its
generated `#[repr(C)] StateSnapshot` (compile-time asserts check every
offset). The SDK checks the size, the alignment and that every enum's index is
in its list (read as raw memory: as a Rust enum, any other would be undefined
behavior; the snapshot is refused with `InvalidArgument`), and null is the config's
defaults. `AudioState` is the streams' triple buffer the other way round:
publishing (`publish()`, `publishWith()`, any thread but the audio thread, a
mutex between publishers) writes a whole snapshot into the slot only it
uses, then one atomic exchange; `acquire()` on the audio thread takes the
newest published slot if there is one, one relaxed load when there is none,
with no lock, allocation or copy, and what it returns stays unchanged until
the next `acquire()`: so a block sees one snapshot from start to end, and
snapshots in between are coalesced. The three slots are allocated with it and
freed with it, after audio stops, so nothing is reclaimed on the audio thread.
The VST3 adapter's processor owns one: each change of an audio field (a set,
History, a restore, a preset) is encoded with every audio field's committed
value, so a snapshot is coherent across the fields of one commit (a lifetime or
preset reset is one like any other), and
snapshots are published in commit order (`tests/processor/AudioStateTests.cpp`
checks tearing and order with concurrent writers). In the browser the page encodes the same layout
(`writeAudioState()`) once per batch of changes and posts it; the worklet's
`WasmProcessor.setState()` copies it, and writes it into the module before
the next block.

**Editors** (`SoundorBlock::editors`, `SoundorEditorsFlags`). Whether an editor
is open, and whether an open one is visible, for work only a display needs
(`ctx.editors`). `RustController`'s registry of editors is the source: it calls
`ControllerServices::editorsChanged()` when the flags of all of them together
change, with or without a controller, and the runtime passes them to
`RustProcessor::setEditors()`, an atomic that `process()` reads once, so every
part of a block has the same. The web runtime's registry
(`client/wasm-controller.ts`) does as much, and posts them to the worklet
(`WasmProcessor.editors`). Preparing does not pass them: they may change before
the first block. Whether an editor has the focus is left to the controller.

**Resources** (`native.resources`) live in the Rust SDK alone
(`src/resources.rs`): neither the engine, the runtimes nor the ABI know of
them, so they work the same natively and in WebAssembly. Each is a
`ResourceSlot`, single-reader RCU with deferred reclamation, three pointers:
`pending` (the latest publication not taken: a publisher swaps a new one in
and frees whatever it swaps out, which the reader never saw), `current` (the
reader's alone) and `retired` (the one the reader replaced, which only the
reader fills, and only when it is empty; a publisher, `prepare()` or the
slot's drop empties and frees it). At a block's start the reader takes
`pending` only when `retired` is empty, so the audio thread never frees, and
what it reads stays valid until its next take. Publishers may be any number
of threads at once. A plain atomic pointer swap would not be enough: the
reader could still hold what a publisher swapped out. The SDK's tests check
concurrent publishers against a reader, lengths up to 2 MiB elements, freeing
(each value's drop counted) and no allocator call per block. Its benchmark
(`cargo test --release --lib resources -- --ignored --nocapture`): taking
and reading an unchanged resource is about 0.35 ns a block, and publishing
then taking a 4096-element replacement about 86 ns, on a 4-core laptop CPU.

**Loading.** `@soundor/engine/web/processor` is apart from
`@soundor/engine/web`, and the web runtime imports it only once the plugin
has a processor and audio starts: a page that shows a UI alone loads none of
it. The worklet is plain bundled JavaScript (its module is written from its
own source, as a Blob URL), not another WebAssembly module.

**Tests.** The engine's own (`tests/processor/`) run the bridge on a C++
processor behind the function table. What needs a real Rust processor stays
with the runtimes, which reach the SDK: the VST3 runtime's test plugin
(`tests/plugin.test.ts`, in the VST3 host), the web runtime's `wasm-processor.test.ts` (Node) and
`worklet.browser.test.ts` (Chromium), and the end-to-end suite's native/WASM
parity tests (`tests/e2e/e2e/vst3/parity.test.ts`).

## Rust controller hosting

A plugin's [controller](/docs/rust-controller) is the Rust behind its
`soundor:native` methods. The engine hosts it natively; the VST3 runtime owns
its lifecycle.

|                                                                     | Owns                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The Rust SDK (`controller.rs`, `schedule.rs`, `executor.rs`, …)     | `Controller`, the contexts, the stores, `schedule()`'s state machine, the per-instance worker, the value encoding (`wire.rs`), state JSON (`json.rs`), and the controller's C ABI (`controller_ffi.rs`, `host.rs`), which `export!` defines                  |
| `soundor gen` (`packages/cli/src/library/controller-codegen.ts`)    | the generated `NativeMethods` trait and its dispatch (by method number, arguments decoded, results encoded), the native types, typed `ParameterAccess` and `StateAccess`, and the descriptor (`describeController()` in `@soundor/core`)                     |
| The engine (`processor/RustController.h`, `src/js/RustMethods.cpp`) | `RustControllerAbi.h`; `processor::RustController`: the descriptor check, create and destroy, calls, operations and their completions, the bounded `pump()`, the services as C callbacks; the generic bindings: one JavaScript function per described method |
| A runtime (`vst3-runtime`)                                          | when it is created and destroyed (with the plugin instance), its services (`ControllerServices`: parameter editors, the state store, History, presets), waking (`wake()` → its UI-thread timer or run loop → `pump()`), and installing it into each editor   |

**The descriptor** is the contract's bytes: the parameter count, the
declared types, the state fields and the methods with their argument and
result types, in the value encoding. The VST3 runtime embeds the same bytes in
the plugin's generated crate, and `gen` writes them into the SDK's
`plugin.rs`; `RustController` compares them with what
`soundor_controller_info` reports, so a crate built from another config is
refused (`present()` but not `active()`), never misread. The engine reads the
method names and types from it: it is never generated per plugin.

**Calls.** The generic bindings check each argument with the C++ bindings'
own `bind::read` functions (the same rules and messages), and encode it:
little-endian numbers, a `uint32` count before a string's bytes or an
array's or buffer's elements, a tag byte before a nullable, an enum's index,
a struct's fields in order. A synchronous method is
`soundor_controller_call()`, inside the JavaScript call. An async one makes a
promise, and `soundor_controller_start()` with an operation number; the SDK
spawns the method's future on the instance's worker. Each side copies the
other's bytes through a `SoundorWriter`, so neither frees the other's memory;
a Rust panic becomes a status and a message, a C++ exception in a service a
failure the controller sees.

**The control queue.** Scheduled callbacks and async completions are queued
in Rust; queuing calls the host's `wake()`, from any thread.
`RustController::pump()` (on the control thread) calls
`soundor_controller_run()` for one item at a time: a callback runs there with
a fresh `TaskContext`; a completion comes back to the engine, which settles
the operation's promise (`bind::resolvePromise`, `detail::rejectPromise`) and
then drains that context's jobs, the microtask checkpoint. `pump()` stops
after its budget (4 ms by default) and reports work left; it never reenters
itself, and the SDK refuses a call that would reenter the local store.
Cancelled callbacks are skipped without running.

**Lifecycle.** A context's binding (`setRustController()`, context data)
cancels its operations when the context goes; a cancelled operation's
completion is dropped in Rust, never delivered. `shutdown()` (the runtime
calls it first in the processor's destructor) destroys the Rust controller:
its queue is closed (queued callbacks resolve `ShutDown`), the wake is
disconnected under a lock before the call returns, the worker drops every
task's future and is joined, then the stores are dropped. The processor's
resources are shared with the controller (an `Arc` of the processor's
`ResourceSlots`, taken when the controller is created from the processor's
handle), so publishing from a task never reaches a freed processor.

**Editors and hooks.** The controller's hooks come from the runtime through
four functions of the ABI: `soundor_controller_initialized`,
`soundor_controller_editor` (opened, changed or closed, with a
`SoundorEditorState`), `soundor_controller_preset_loaded` and
`soundor_controller_audition_changed` (what plays as JSON, `null` for nothing).

- `RustController::editorOpened()` numbers the editors (a counter per
  controller, on the control thread) and keeps, by id, how to ask each for a
  size, until `editorClosed()`. The host table's `requestEditorSize` looks
  the id up, so a stale handle in Rust finds nothing: ids are all that
  crosses, never a pointer to an editor.
- `editor::Editor` registers itself (`Options::controller`), whatever the
  plugin format: opened before it makes its `RuntimeHost`, so before any
  UI code; closed by its `Registration`, a member made before the runtime and
  so destroyed after it, also when construction fails. It compares its state
  after placing and at the end of each frame, and tells what differs as one
  change. A reload under `soundor dev` replaces the runtime, not the editor.
- **Editor sessions** come from the same registry, not from the UI: the first
  `editorOpened()` calls `ControllerServices::editorSessionStarted()` before
  the controller hears of the editor, and the last `editorClosed()` calls
  `editorSessionEnded()`, where the runtime's state store resets the state of
  `lifetime: 'editor'` and publishes it, before the controller's
  `editor_closed`. The SDK stamps each async task with the session it started
  in, and refuses its later writes of editor state (`schedule.rs`, `host.rs`).
- `Editor::requestSize()` is `requestEditorSize()`'s path
  (`Surface::requestEditorSize()`); a request while no surface can take it
  (the UI starting or reloading) waits for the next frame.
- The Rust SDK (`editor.rs`) keeps the registry `ctx.editors()` reads. It
  changes right before the hook that tells of the change, and works out which
  of the three `changed` hooks to run. What the runtime tells during one of
  the controller's calls is queued, consecutive changes of an editor as one,
  and delivered by a later `run()`; no borrow is held while the host is
  called.
- `Presets::load()` tells `presetLoaded()` through
  `StateHistory::afterCommit()`, which waits for the outermost transaction
  and forgets a failed one. `@soundor/core` has the same two.
- **`preset` values** (`Tag::Preset`) are state only, so they never reach the
  bridge's JavaScript conversions. The runtime makes and checks them; the
  controller captures, reads and applies them as JSON documents, through
  `SoundorPresetOperation` (`RustControllerAbi.h`).
- The web runtime's `WasmController` does what `RustController` does here,
  with a queue of its own: a hook cannot enter the module during a call.

A hook's failure goes to `ControllerServices::hookFailed()`, which logs it.
`shutdown()` closes the editors still open, runs the controller's `shutdown`,
then destroys it as above.

**Tests.** `tests/native/RustControllerTests.cpp` runs the bridge on a C++
controller behind the function table, through the generated
`installController()` of the `soundor:native` fixture: every type both ways,
the generated bindings' error messages, completions and the microtask
checkpoint, cancellation when a context goes, the pump's budget, shutdown.
`tests/editor/EditorTests.cpp` runs an `editor::Editor` with such a controller:
the order of its hooks, size requests and closure.
The VST3 runtime's test plugin runs a real Rust controller in the VST3 host; the SDK's own tests (`tests/controller.rs`, and the
`compile_fail` examples of `src/compile_tests.rs`) cover the stores,
`schedule()`'s races, shutdown and what the compiler refuses.

## Dependencies

Native dependencies are fetched by CMake (`FetchContent`) from exact revisions,
verified by SHA-256, and built privately. See `cmake/SoundorDependencies.cmake`.
Three.js is installed by `pnpm install` from the workspace catalog; CMake
lowers its modules for the native GPU tests without downloading another copy.

| Dependency | Version                      | License          | Role                                                            |
| ---------- | ---------------------------- | ---------------- | --------------------------------------------------------------- |
| Hermes     | V1 260318099.0.9 (`68272ab`) | MIT              | JavaScript engine (shipped: the interpreter; built from source) |
| QuickJS-NG | v0.17.0 (`6d46d07`)          | MIT              | Unicode tables for Hermes on Linux (shipped: libunicode)        |
| ada        | v3.4.4 (`8d50724`)           | MIT / Apache-2.0 | WHATWG URL parser (shipped, ~370 KB stripped)                   |
| Yoga       | v3.2.1 (`042f501`)           | MIT              | flexbox layout (shipped)                                        |
| Skia       | m160 (`6a0ecb7`)             | BSD-3-Clause     | 2D rendering (shipped; built from source)                       |
| ANGLE      | M160 (`2172a75`)             | BSD-3-Clause     | OpenGL ES 3 on the GPU (shipped; built from source)             |
| doctest    | v2.5.3 (`2d0a935`)           | MIT              | test framework (tests only)                                     |
| three      | workspace catalog (npm)      | MIT              | WebGL compatibility tests (tests only)                          |

Hermes is built by its own CMake, once per machine and configuration
(revision, Soundor's patches, compiler, platform, architectures), into
Soundor's cache, like Skia (`SoundorHermes.cmake`; the first configure takes
several minutes; `SOUNDOR_HERMES_DIR` points at another build of it). It is
always an optimized build, whatever the configuration: its headers do not
depend on it. Its libraries are linked `PRIVATE`, and its API's
`JSI_EXPORT`/`HERMES_EXPORT` are defined empty on both sides, so nothing of it
is exported from a plugin. Sanitizer builds leave Hermes and ANGLE
uninstrumented; Skia uses a separate ASan-instrumented build. Cross-compiling
needs a Hermes for the target with a host `hermesc`, which the build does not
make yet (`SOUNDOR_HERMES_DIR`).

Yoga is compiled from its `yoga/` sources into `soundor_yoga` the same way.
`SoundorYogaPatch.cmake` changes it after download (and after the hash
check), failing the build where Yoga's code no longer matches:

- Upstream marks its C API `visibility("default")`, so the patch rewrites
  `YG_EXPORT`. That keeps every `YG*` symbol inside the plugin; the
  symbol-isolation test fails without it.
- Yoga sizes a box that fits its content into no room (zero or less) to its
  padding and border, without measuring the content, a shortcut that makes
  a squeezed button lose its label where browsers keep it. The patch removes
  it (`measureNodeWithFixedSize` keeps only the case of a size fixed in both
  axes); Yoga's own 767 tests pass with it.

The engine also clamps a fixed `width`/`height` to its minimum and maximum
before Yoga sees them (`Surface.cpp`), since a parent sized by its content
counted the unclamped size. Yoga is compiled with `-ffp-contract=off`: clang fuses
multiply-adds by default on arm64, whose rounding differs, and a layout near zero
free space could then differ by whole boxes from x86's and from the web runtime's.
What still differs from the web runtime is in
[Where layout differs](/docs/web-runtime#where-layout-differs).

### Released dependencies in CI

The Actions cache evicts, so CI keeps every Skia, ANGLE and Hermes build its
main branch made in immutable GitHub releases, `native-deps-<recipes>-r<n>`
(prereleases, never the latest; `.github/scripts/native-deps-release.mjs`).
No CI job builds one of them again until its recipe changes: Verify on any
branch, and the release workflow's engine builds.

- **The unit:** an install, as the engine's CMake names it in the cache:
  `skia-<...>`, `angle-<...>`, and each flavor of `hermes-<...>/<flavor>`.
  Install names carry the revision, recipe, platform and architectures, not the
  compiler's version, so each asset is one install of one _group_: the job's
  cache name and its toolchain (runner image and compiler on Linux, Xcode on
  macOS, the MSVC toolset on Windows).
- **Clean builds:** an install is compiled from its pinned sources alone. The
  engine's CMake builds it without the compiler cache the environment names
  (`SOUNDOR_DEPENDENCY_BUILD`), and on main a job restores no dependency cache:
  every install it holds is fetched from a release or built in the job. Only
  pull requests restore and save one, for the next push of a pull request that
  changes the recipes.
- **Fetching:** before CMake builds a missing install, it runs the program
  `SOUNDOR_DEPENDENCY_FETCH` names with the cache root and the install
  (`soundor_fetch_dependency`), which either leaves the complete install there
  or nothing; a failure stops the configure. CI's fetcher downloads the asset,
  checks its published digest, verifies its attestation (`verify.yml` on
  `refs/heads/main`, at the release's commit, on a hosted runner) before
  reading it, and unpacks it under a temporary name, refusing links and paths
  outside the install (`native-deps-archive.py`). Release engine builds
  (`release-build: true`) restore no cache and fetch the same way; what no
  release has, they build from clean sources.
- **Publishing:** on a push to main, each Verify job that passed offers the
  complete installs no release has, and Verify's `Release native dependencies`
  job attests and publishes what is still unreleased as the next revision: one
  copy of an install that several jobs offer, read to its end first. A
  release only adds: nothing is uploaded twice, and a later run completes what
  an earlier one did not build. Pull requests and release builds never publish.
- **Revoking:** delete the release that holds a bad install. Its tag is not
  reused; the next main run builds the install again and publishes it in a new
  revision.

The hosted runner is the one that attests and publishes. The macOS installs
themselves are compiled on Soundor's own `macos-tart` runners, which are
self-hosted.

The attestation authenticates the publishing workflow and the exact bytes; it does not
establish that the reviewed sources or the compiler are free of malicious
behavior.

### Skia

Skia is built from source at the pinned `chrome/m160` commit, with raster
support everywhere and Ganesh/GLES enabled by default on macOS, Windows and Linux.
The same integration supports offscreen GPU tests without an X11 display.
An overridden `SOUNDOR_SKIA_DIR`
must contain the matching variant (the build script takes `-DGANESH=ON`). It
gets its PNG, JPEG, WebP, zlib and Expat code, each at the commit Skia's `DEPS`
pins. SVG documents use `modules/svg`, resources and primitive shaping. The
build excludes PDF, ICU, HarfBuzz and Chromium's PartitionAlloc.

- **The build:** `cmake/SoundorSkiaBuild.cmake` runs gn and ninja.
  `cmake/SoundorSkia.cmake` runs it during the first configure on a machine
  (about two minutes on four cores) and caches the result in the user cache
  directory (override with `SOUNDOR_CACHE`), keyed by revision, build script,
  compiler and architectures. Every later configure reuses it.
- **Sanitizers:** the sanitizer preset uses a separate ASan-instrumented Skia
  cache. Skia's inline containers change layout under ASan, so the archive
  and its consumers must agree; ordinary and prebuilt release builds keep
  the uninstrumented archive.
- **Prerequisites:** git, Python 3 and ninja. `soundor doctor` checks them.
- **Using your own build:** set `SOUNDOR_SKIA_DIR` to a Skia install made by
  that script.
- **Flavours:** Windows gets one library per C runtime: `/MD` and `/MDd`, or `/MT` and `/MTd` (`SoundorWindowsCrt.cmake`), built with the project's `clang-cl` against its MSVC. Skia's CPU drawing uses SIMD only when Clang compiles it.
  macOS universal builds get one per architecture, merged with `lipo`.
- **Hiding symbols:** Skia's own symbols are hidden. libwebp exports its API
  unless `WEBP_EXTERN` is redefined, which the build does; the symbol test
  catches it otherwise.
- **Renamed image libraries:** Skia bundles libjpeg-turbo, libpng and libwebp
  with plain C names, and so do plugin frameworks (JUCE 9's copies, for
  one). Linked into one plugin, two definitions of `jpeg_read_header`
  fail the link whatever their visibility. So every file of Skia's build is
  compiled with `cmake/skia/SoundorSkiaPrefix.h` forced in, which renames each
  of the libraries' symbols to `soundor_<name>`; Skia's own callers see the
  same header, and anything else linked keeps its own copies. A `#define` cannot rename a
  name the library itself defines as a function-like macro: the header turns
  off libpng's read macros (`PNG_NO_USE_READ_MACROS`; the functions are built
  either way), and `SoundorSkiaBuild.cmake` patches libwebp's
  `VP8GetValue`/`VP8GetSignedValue` macros to expand to the prefixed names
  (failing the build when they no longer match). The header is generated by
  `cmake/skia/prefix.py` from Skia's archives of every platform (some names
  exist only on arm64 or Windows) and checked in; it is part of Skia's cache
  key. After a Skia update, the `soundor_skia_prefixes_bundled_libraries` test
  lists any name the header misses: run `prefix.py` on the new archives (the
  prebuilt engines of every platform have them under `skia/lib/`).
- **zlib for ANGLE too:** the install has the headers of the zlib inside the
  library (`zlib/`, Chromium's zlib with its `Cr_z_` names). ANGLE compiles
  against them and links Skia's zlib instead of its own (see ANGLE).

### Retained SVG scenes

`soundor:ui` exports `createSvg(style?)`. Its returned UiNode is one Yoga
leaf with the normal Style, debugId, events and accessibility. Shapes in its
vector scene have no UI ids, Yoga nodes, pointer targets or semantic nodes.
The scene protocol is version 1 and requires **engine 0.6.0 or later**, in
both source and prebuilt mode.

```ts
import { root, createSvg } from 'soundor:ui';

const icon = createSvg({ width: 24, height: 24 });
icon.setSvgScene({
  version: 1,
  viewBox: [0, 0, 24, 24],
  presentation: {
    fill: 'none',
    stroke: 'currentColor',
    color: 'blue',
    strokeWidth: 2,
  },
  children: [
    { type: 'circle', cx: 12, cy: 12, r: 10 },
    {
      type: 'path',
      d: 'M6 12L10 16L18 8',
      presentation: { strokeLinecap: 'round', strokeLinejoin: 'round' },
    },
  ],
});
root.appendChild(icon);
```

`setSvgScene(snapshot)` clones and validates a complete scene before installing
it; invalid input leaves the previous scene intact. `setSvgScene(null)` clears
its drawing, retaining the UiNode and Style. This interface is independent of
React and does not parse XML.

Shapes are `g` (with `children`), `path` (`d`), `circle` (`cx`, `cy`, `r`),
`rect` (`x`, `y`, `width`, `height`, `rx`, `ry`), `ellipse` (`cx`, `cy`, `rx`,
`ry`), `line` (`x1`, `y1`, `x2`, `y2`), and `polygon`/`polyline` (flat numeric
`points`). Geometry defaults to zero; one rectangle corner radius supplies
the other. Coordinates and lengths are numeric SVG user units.

The optional `presentation` on a scene or shape includes `fill`, `stroke`,
`color`, `strokeWidth`, `fillRule`, `strokeLinecap`, `strokeLinejoin`,
`strokeMiterlimit`, `strokeDasharray`, `strokeDashoffset`, `opacity`,
`fillOpacity`, `strokeOpacity`, and an affine `transform: [a,b,c,d,e,f]`.
Paint and stroke properties inherit; currentColor resolves using the child's
inherited color. Defaults follow SVG: black fill/color, no stroke, width 1,
nonzero winding, butt caps, miter joins/limit 4, opacity 1. Opacity isolates a
whole group or shape (including overlapping fill/stroke); it is not inherited.
Odd dash lists repeat; all-zero lists mean solid. Width zero draws no stroke.

Only the root's Style sizes its viewport. A viewBox supplies a ratio, not
intrinsic pixels: the default object size is 300×150, containing that ratio.
The viewport is the content box, clipped even with overflow visible, inside
rounded clipping from the node. `preserveAspectRatio` defaults to
`xMidYMid meet`; the nine Min/Mid/Max alignments, meet, slice and none are
supported. ViewBox origins may be nonzero. Internal transforms never enter
Yoga. Layout resize changes the viewport; scale resize and device density
change the existing renderer's physical resolution. Neither needs multiplying
scene dimensions by editor scale.

The native compiler retains SkPaths and resolved paints. A bounded weak cache
shares parsed path data across roots; unchanged geometry is reused during
paint updates. Resizing a viewport does not compile a scene or parse a path.
Damage tracking skips static roots outside a changed region. Web uses SVG
namespace elements and retains unchanged geometry attributes, without XML or
innerHTML. Its private vector elements do not join Soundor's UI tree.

Limits: 4,096 scene nodes, 64 nesting levels, 65,536 numeric values, 1 MiB of
strings (256 KiB per path), finite coordinates of magnitude at most one million,
and bounded accumulated transforms. The native path cache holds at most 4 MiB
of keys/4,096 entries and does not retain dead geometry. The native benchmark
runner reports per-frame `svgSceneUpdates`, `svgPathParses`, and `svgDraws`
under `surface`; older saved builds omit them.

This is a first-party vector subset. It has no text, gradients, patterns,
filters, masks, general CSS, external resources, animation elements or
shape-level input/accessibility. SVG files through Image use the separate
SkSVGDOM document path and can support richer artwork. Neither path promises
complete SVG specification compliance.

### ANGLE

[ANGLE](https://chromium.googlesource.com/angle/angle) implements OpenGL ES 3
(and WebGL's rules) on each platform's own graphics API: Metal on macOS,
Direct3D 11 on Windows, Vulkan on Linux. Soundor uses it for the GPU
compositor and WebGL (see "The GPU").

- **The pin:** the head of ANGLE's `chromium/8195` branch (Chrome 160),
  `2172a75`. Its third-party code comes at the commits ANGLE's `DEPS` pins,
  and only what the static libraries need: Chromium's `build/` configuration,
  abseil, zlib, and on Linux the Vulkan headers, SPIR-V tools, the Vulkan
  memory allocator and libdrm. `cmake/angle/deps.py` reads `DEPS` without
  executing it.
- **The build:** gn decides what ANGLE is made of for the platform
  (`gn gen --ide=json`), and `cmake/angle/targets.py` turns that into a CMake
  project that Soundor compiles with its own compiler, not Chromium's
  (`clang-cl` on Windows). So
  ANGLE gets the plugin's C runtime on Windows (`SoundorWindowsCrt.cmake`) and hidden
  visibility like everything else. gn itself is the version ANGLE's `DEPS`
  pins, downloaded from CIPD and checked against a SHA-256 per host platform.
  `cmake/SoundorAngleBuild.cmake` does all this during the first configure on
  a machine and caches the result in the user cache directory like Skia.
- **One zlib, Skia's:** ANGLE and Skia both bundle Chromium's zlib, at
  different commits. In one plugin the linker would keep one copy of each
  function and both libraries would call it, whichever zlib they were built
  with. So, as in Chromium, where both use one zlib, ANGLE's is not compiled:
  `targets.py` leaves out the gn targets under `third_party/zlib` (keeping
  `third_party/zlib/google`, ANGLE's helpers over it), the build puts Skia's
  zlib headers in place of ANGLE's, and `soundor_angle` links `soundor_skia`.
  ANGLE's cache key follows those headers, so a Skia update that changes
  them rebuilds ANGLE. A function ANGLE needs and Skia's zlib lacks fails the
  link. The `soundor_dependencies_share_no_symbols` test fails when two
  dependency archives define the same C symbol.
- **Patched:** `cmake/SoundorAnglePatch.cmake` enables Linux's Vulkan XCB
  presentation independently of GLX and Xlib GPU discovery. Its XCB calls go
  through `cmake/angle/XcbLoader.h`, which loads `libxcb.so.1` dynamically.
  `Display::terminate` joins ANGLE's worker threads before the
  backend terminates instead of after: on Vulkan, terminating destroys the
  instance and the loader unloads the driver, and a worker that had made
  Vulkan calls would then exit into the driver's unloaded thread-exit code
  (Mesa's Venus driver crashes the process on every `eglTerminate`).
  `WorkerThreadPool::Create` makes a display's asynchronous pool at most two
  threads, not one per CPU: the first task posted (a program link, a
  pipeline) starts all of them, and their glibc arenas kept the memory they
  freed after the editor closed. The patch
  fails the build when ANGLE's code no longer matches, so an ANGLE update has
  to revisit it.
- **Prerequisites:** git, Python 3 and ninja, as for Skia; Linux also needs
  XCB and XCB Shape development headers (plus X11 and Xext for tests). Native presentation tests use Xvfb
  when installed.
- **Using your own build:** set `SOUNDOR_ANGLE_DIR` to an install made by that
  script. Every engine is built with ANGLE: one without a usable GPU draws on
  the CPU at run time (see "The GPU"). iOS has no ANGLE build yet, so
  configuring the engine for iOS fails.
- **Backends:** only the platform's own. On macOS that excludes ANGLE's OpenGL
  backend, which defines an Objective-C class. Linux also has OpenGL through
  the system's EGL, used only when asked for (see "The GPU").
- **Runtime dependencies:** the Vulkan loader, EGL and Linux's X11/XCB
  libraries load at run time, so a plugin still loads without them; it uses
  CPU rendering when GPU presentation is unavailable.
- **Hiding symbols:** ANGLE marks its API `ANGLE_EXPORT` and the Khronos
  headers `KHRONOS_APICALL`. The build defines both to nothing
  (`ANGLE_EXPORT=`, `KHRONOS_STATIC`), so no EGL, GLES or ANGLE symbol leaves
  the plugin. The symbol test links ANGLE into the probe plugin.
- **Licenses:** a plugin binary contains ANGLE (BSD-3-Clause) and the
  third-party code above (abseil and SPIR-V tools: Apache-2.0; zlib; MIT and
  BSD for the rest). The install's `licenses/` directory has their notices;
  ship them with the plugin. `cmake/angle/notices.py` collects them, those
  that only a source file's heading has included, and fails the build when
  ANGLE compiles someone else's code without one.

### Native input dependencies

Linux builds need the X11 and XInput 2 headers (`libx11-dev` and
`libxi-dev` on Debian and Ubuntu, `libX11-devel` and `libXi-devel` on
Fedora); nothing is linked. At run time the input loads `libX11.so.6` and
`libXi.so.6`, which every X11 and XWayland desktop has (the editor's window
needs libX11 already), and `libxkbcommon.so.0` for keysyms' characters where
it is there (GTK and Qt require it); without libX11 or libXi the editor takes
no input and says so in the log. The native tests also link XTest
(`libxtst-dev`) and run under `xvfb-run`. All three libraries are MIT
licensed system libraries, not shipped with a plugin.

Windows native input uses the system `user32`, `comctl32` and `imm32`
libraries. They are propagated for source and prebuilt consumers through
`SoundorPlatformLibraries.cmake`; no third-party dependency or per-plugin
native compilation is added.

### Accessibility dependencies

Windows uses native UI Automation system libraries (`uiautomationcore`, `ole32`,
`oleaut32`, `user32` and `comctl32`), propagated for source builds and prebuilt
imports through `SoundorPlatformLibraries.cmake`. Linux uses system GIO and
Apple platforms use their native bridges. No Rust toolchain or Rust static
library is required for engine accessibility.

## Symbol isolation

Several Soundor plugins can be loaded into one host process, so nothing Soundor
or its dependencies define may be exported from a plugin binary:

- Everything is compiled with hidden visibility (`-fvisibility=hidden`,
  `-fvisibility-inlines-hidden`) and linked statically.
- Every Soundor C++ symbol lives in the inline namespace
  `soundor::SOUNDOR_ABI_NAMESPACE`. The namespace is generated from the exact engine npm version (for example,
  `0.1.0` gives `v0_1_0`); consumers cannot override it. The VST3 adapter
  references an out-of-line ABI anchor that also checks Debug/Release, DevTools
  layout, standard-library ABI and iterator debugging. Source code keeps writing
  `soundor::js::Context`; plugin copies of the same engine remain isolated by
  hidden visibility and final binary export restrictions.
- Linux VST3s use a linker export map that exposes only `GetPluginFactory`,
  `ModuleEntry` and `ModuleExit`. It also hides standard-library symbols
  emitted by GCC LTO outside the linked static archives.
- The `soundor_exported_symbols` test links the runtime into a plugin-shaped
  shared library and fails if it exports anything but its own entry point.
  Standard-library template instantiations are tolerated, because `std` headers
  force default visibility on them. A negative-control test proves the check
  catches a leaked symbol. The check runs on Linux and macOS.
- On Apple platforms the same check fails on any Objective-C class or
  category compiled into the binary. Classes share one process-wide namespace
  whatever their symbols' visibility, so two plugins defining one would
  collide, and a category changes a class every binary shares. Negative
  controls cover both checks.
- The probe library creates a full `RuntimeHost`, lays out and draws a UI and
  creates a GPU device and context, so Hermes, ada, Yoga, Skia and its
  codecs, and ANGLE are all linked into what is checked. A future ANGLE
  update that introduced an Objective-C class or category, or an exported
  EGL or GL symbol, fails the build.

## Coexistence

Plugins built with Soundor must run side by side in one host process, each
with its own copy of the runtime. Two tests prove it:

- **`soundor_coexistence` (CTest, every platform in CI).** It builds the
  same engine archive, under the same package ABI namespace, into two
  plugin-shaped modules. Each draws its own color and counts its own clicks.
  A host program loads both (`dlopen` with `RTLD_LOCAL`, or `LoadLibrary`). It
  runs two instances of one and one of the other interleaved, destroys them in
  mixed order, and unloads and reloads both. Every instance also draws its
  color on the GPU with a device of its own, through its own module's ANGLE
  (shader compiler included), and must keep doing so while instances of
  either plugin come and go. The two modules' exports are checked as well.
- **The VST3 runtime's `soundor_vst3_instances`.** A native test executable
  the runtime builds, which its plugin tests (`tests/plugin.test.ts`) run: it
  loads the test plugin and another build of it into one process, and their
  instances must stay independent while either comes and goes.

## Footprint

Historical measurements from the Hermes migration on Linux x64, Release, with
the stripped VST3 binary and the complete dependency set at that time, against
the same build with QuickJS-NG before it (both linked with `--gc-sections`):

| What                                     | QuickJS-NG | Hermes   | Difference |
| ---------------------------------------- | ---------- | -------- | ---------- |
| `examples/basic` (React UI), VST3 binary | 20.79 MB   | 21.84 MB | +1.05 MB   |
| `tools/benchmark` (React, Three.js)      | 21.44 MB   | 22.72 MB | +1.29 MB   |
| …its UI bundle's bytecode                | 832 kB     | 1,149 kB | +316 kB    |
| …the runtime's own modules' bytecode     | 205 kB     | 400 kB   | +195 kB    |
| `examples/basic`'s UI bundle's bytecode  | 184 kB     | 262 kB   | +78 kB     |

(MB and kB are 10⁶ and 10³ bytes.) So the engine itself (the VM without its
compiler) costs about 0.78 MB more than QuickJS-NG; the rest is bytecode,
which is larger for Hermes, and for the runtime's modules also the lowered
syntax and the language layer.
`--gc-sections` (`-dead_strip` on macOS, `/OPT:REF` on Windows), which the
VST3 runtime passes when it links a Release plugin, takes about 1.8 MB off a plugin (Skia and ANGLE
included); Hermes is compiled with a section per function for it. ThinLTO of
Hermes (`-DSOUNDOR_HERMES_LTO=ON`) made the plugin 84 KB larger, not smaller.
Unstripped, the binary also carries about 28 MB of symbol tables (no debug
information in Release).

## Building and testing

From the repository root:

```sh
pnpm test:native # native tests (the `dev` preset)
pnpm lint:native # clang-tidy (the `tidy` preset)
pnpm format    # includes clang-format 18 over these sources
pnpm check     # package checks without native compilation
pnpm check:native # native lint and tests
```

Or directly, from `engine/`:

```sh
cmake --workflow --preset dev        # Debug, -Werror, tests
cmake --workflow --preset sanitize   # + AddressSanitizer / UBSan / LeakSanitizer
cmake --workflow --preset tidy       # + clang-tidy (build only)
```

The VST3 runtime has its own native checks, against the engine it depends on
(see [its internals](/docs/contribute/vst3-runtime)):

```sh
pnpm --filter @soundor/vst3-runtime build:native   # the prebuilt adapter
pnpm --filter @soundor/vst3-runtime test:native    # its native tests
pnpm --filter @soundor/vst3-runtime lint:native    # clang-tidy
xvfb-run -a pnpm --filter @soundor/vst3-runtime test:plugin  # its test plugin in the VST3 host
```

CI runs them on Linux, macOS and Windows, and validates the test plugin and
the controller example with pluginval.

Requires CMake ≥ 3.25 for the presets (the library itself needs 3.22) and
Clang (Apple Clang on macOS, `clang-cl` in MSVC's environment on Windows): one
compiler for the engine and the dependencies it compiles. Configuring with
another, GCC and MSVC's `cl` included, stops with an error
(`cmake/SoundorCompilerOptions.cmake`); `engine()` and the VST3 runtime's source
builds pass `clang` and `clang++` on Linux and `clang-cl` on Windows unless `CC`
and `CXX` name a compiler. CI builds with Clang 18 on Linux, Apple Clang on
macOS, and `clang-cl` 20 on Windows, and runs the sanitizer preset on
Linux.

## Prebuilt engines

The engine's native libraries, compiled once per engine version and published
as a GitHub release, so that a plugin build links them instead of compiling
Hermes, Skia and ANGLE. A release has eight native archives: Debug and Release
for Linux and macOS, and both configurations for each Windows C runtime; and
one of the WebAssembly core, which the web runtime serves
([below](#the-webassembly-cores-archive)).

| Target            | Architectures    | Toolchain                                                        |
| ----------------- | ---------------- | ---------------------------------------------------------------- |
| `macos-universal` | arm64 and x86_64 | Apple Clang, macOS 12.0+                                         |
| `linux-x64`       | x86_64 (glibc)   | Clang 18 (Ubuntu 24.04)                                          |
| `windows-x64`     | x64              | clang-cl 20.1.8 with MSVC 14.44 (VS 2022 17.14), both C runtimes |

| Variant   | Configuration                             | Hermes                         | DevTools | Windows C runtime |
| --------- | ----------------------------------------- | ------------------------------ | -------- | ----------------- |
| `debug`   | Debug                                     | with its compiler (source too) | yes      | `/MDd`            |
| `release` | Release (also RelWithDebInfo, MinSizeRel) | bytecode only                  | no       | `/MD`             |

Windows has each variant twice: `debug` and `release` with the DLL C runtime, and
`debug-static` and `release-static` (`/MTd`, `/MT`) with the static one, which
is what a plugin links by default.

Skia, ANGLE and Hermes are always optimized builds; on Windows each is built
per C runtime, so the debug archive links the debug one. The C++ ABI identity
is the engine version (`soundor::v0_2_1`) plus the variant, standard library,
iterator debugging, C runtime and DevTools layout, all in the link-time anchor
(`requireEngineAbi()`): a consumer compiled for anything else does not link.

### An archive

`soundor-engine-<version>-<target>-<variant>.tar.gz` holds one directory:

```text
soundor-engine.json      what the archive is: version, ABI namespace, source commit,
                         variant, target, toolchain, features, Hermes, link order
lib/                           the engine, ada, Yoga
hermes/                  the variant's Hermes libraries, its headers (JSI), bin/hermesc
skia/  angle/            their static libraries; ANGLE's headers
include/soundor/Abi.h    the generated ABI header, for reference
licenses/                the notices of everything linked (licenses/README.md here)
```

The engine's own headers, sources and CMake come from this package; the archive
adds only what compiling would. `hermesc` is the archive's own build: it runs
where the archive's target runs (a universal binary on macOS).

### The WebAssembly core's archive

`soundor-engine-<version>-web-release.tar.gz` (target `web`, variant
`release`) holds the module and what identifies it, nothing else (no
JavaScript: `@soundor/engine/web` is in the npm package):

```text
soundor-engine.json      version, ABI namespace, source commit, input fingerprint,
                         protocol, toolchain (Emscripten), files.wasm (path, SHA-256, size)
soundor-core.wasm        the standalone module
licenses/                the engine's and Yoga's notices
```

Its input fingerprint is its own (`webInputs()` in `scripts/engine-inputs.mjs`):
the translation units of `cmake/SoundorCoreSources.cmake` and `wasm/`, every
header they reach by `#include`, `wasm/` itself (with `emscripten.json`, the
pinned Emscripten), the top `CMakeLists.txt` up to its Emscripten `return()`,
the CMake modules a wasm configure reads (Yoga's pin and patch), the `wasm`
preset and the engine version. Native-only sources do not change it, and it
is not part of the native fingerprint (`wasm/` is not either), so a change to
one side keeps the other's published artifacts. `manifest.json` and
`build-info.json` record it per artifact, with the protocol version
(`wasm/Engine.h`'s `protocolVersion`, `web/src/protocol.ts`'s
`PROTOCOL_VERSION`, which the module exports as `soundor_engine_protocol`):
a module built from other sources, or speaking another protocol, is never
accepted because its version matches.

`engine({ target: 'web' })` (`node/src/`) prepares it: the archive from the
manifest, downloaded into the same content-addressed cache as native archives,
verified, extracted aside and renamed into place, then checked on every use
(identity, module SHA-256, protocol). In the source checkout it compares
fingerprints first and builds when they differ (`engine.md`, "In Node").

### Using one

Plugin builds get their archive from `engine()` in Node (see
[Soundor Engine](/docs/engine)). A project that adds the engine's CMake can
also pass `-DSOUNDOR_ENGINE_MODE=prebuilt`: it compares build-input
fingerprints before selecting a released prebuilt or local source build. A
matching engine uses the release this package names in
`artifacts/manifest.json`; workspaces can resolve that manifest from the exact
published npm version: `cmake/SoundorEngineResolve.cmake` picks the
archive for the build's target and configuration (Debug: debug; any other:
release; a multi-configuration generator: what `CMAKE_BUILD_TYPE` names, else
both), downloads it into `<SOUNDOR_CACHE>/engine-prebuilts/<sha256>.tar.gz`,
verifies its SHA-256, extracts it once and checks it was built from the
commit the manifest names. A cached, verified archive is reused offline; a
corrupt or interrupted one is downloaded again; parallel configures wait for
each other. Modified inputs, unpublished versions and unsupported targets select
source. Explicit manifests and extracted archives must match the checkout;
download and checksum failures stop configuration without selecting source
(`tests/prebuilt/Resolve.cmake`).

Extracted archives can also be given directly, and the engine's CMake imports
them instead of compiling, with the same targets (`Soundor::Engine`,
`soundor::runtime_internal`, `soundor_hermesc`...):

```sh
cmake ... -DSOUNDOR_ENGINE_PREBUILT_DEBUG_DIR=<extracted debug archive> \
          -DSOUNDOR_ENGINE_PREBUILT_RELEASE_DIR=<extracted release archive>
```

A single-configuration build needs the archive its `CMAKE_BUILD_TYPE` uses; a
multi-configuration build (Visual Studio) uses both, and a configuration whose
archive is missing fails to build rather than link the other's C runtime.
Before anything links an archive, it is checked against this package and the
build: format, engine version, ABI namespace, variant, Hermes revision, target
platform and every target architecture (`CMAKE_OSX_ARCHITECTURES`, not the
machine the build runs on), the macOS deployment target, MSVC and its C
runtime, and that every listed library is there. Each mismatch fails the
configure, saying which (`tests/prebuilt/Rejects.cmake`). Where the build
machine cannot run the archive's `hermesc`, only the debug engine (which
evaluates source) can be used.

### Building them

```sh
SOUNDOR_ENGINE_SOURCE_COMMIT=$(git rev-parse HEAD) pnpm build:wasm   # → build/wasm/stage
node ../../.github/scripts/engine-prebuilts.mjs pack build/wasm/stage <out> --commit <sha> --target web
SOUNDOR_ENGINE_SOURCE_COMMIT=$(git rev-parse HEAD) cmake --workflow --preset prebuilt-debug
SOUNDOR_ENGINE_SOURCE_COMMIT=$(git rev-parse HEAD) cmake --workflow --preset prebuilt-release
node ../../.github/scripts/engine-prebuilts.mjs pack build/prebuilt-debug/stage <out> --commit <sha>
SOUNDOR_ENGINE_PREBUILT_DIR=<extracted> cmake --workflow --preset prebuilt-check-debug
SOUNDOR_ENGINE_PREBUILT_DIR=<extracted> cmake --workflow --preset prebuilt-check-release
```

Packing the web stage checks that its fingerprint is this checkout's web
inputs, its commit the planned one, its module the one `files.wasm` names,
and that it holds nothing but the module, its metadata and license notices.

The `prebuilt-*` presets stage a variant (`soundor_engine_stage`,
`cmake/SoundorEngineStage.cmake`); on macOS set
`CMAKE_OSX_ARCHITECTURES="arm64;x86_64"` and `MACOSX_DEPLOYMENT_TARGET=12.0`.
Packing checks the stage (variant, features, that the release engine has no
Hermes compiler, every library and license notice) and writes a deterministic
archive: sorted entries, fixed times and owners. The `prebuilt-check-*`
presets run the native tests against an extracted archive: all of them against
the debug engine (coexistence, symbol isolation, the macOS accessibility host,
ABI rejection...), and against the release engine those that run without
Hermes's compiler (two plugins running embedded bytecode, symbol isolation, no
DevTools code, ABI rejection).

### Releases

`.github/workflows/engine-prebuilts.yml` orchestrates releases and calls the
`engine.yml` workflow to build all nine archives, the macOS ones on
Soundor's own `macos-tart` runners and the others on GitHub's runners (the WebAssembly core with the pinned Emscripten, its Node and
Chromium suites run against the packed archive as `engine()` prepares it). The Windows dynamic and static C runtime families build on separate
runners with separate dependency caches. It tests the extracted archives with
the engine's own native tests (what uses the engine, such as the VST3
runtime's adapter, is tested by its own workflow), and releases them as one set, named
after the engine version, the commit and a build revision:

```text
engine-prebuilts-v<version>-<first 8 of the commit>-r<revision>
  soundor-engine-<version>-<target>-<variant>.tar.gz   ×8
  soundor-engine-<version>-web-release.tar.gz
  build-info.json   per archive: target, variant, toolchain, SHA-256...; the
                    engine version, ABI namespace, full source commit, revision
  SHA256SUMS        the same checksums, for sha256sum -c
```

The release notes are generated from the same data. Verify builds the same
archives through `engine.yml` as run artifacts, with no release; by hand,
`engine-prebuilts.yml`'s `validate` mode does too. The VST3 runtime's and the end-to-end suite's jobs download these
same-commit artifacts and set `SOUNDOR_ENGINE_MANIFEST` to a generated local
manifest. When the engine is unchanged and no published engine matches, PR
consumers can instead download complete artifacts from a successful `main` push
within the seven-day retention period. The planner matches native inputs and
build recipes, and consumers validate the original commit and archive integrity.
Missing or expired artifacts select a source build; engine changes still build
and run native checks. Releases continue using same-commit artifacts. New archives and manifests record `sourceFingerprint`, computed from
the native inputs and the lowering tool's dependency graph. The published
`dist/native-module.mjs` bundles Babel and its runtime dependencies, and
`dist/lowering-inputs.json` captures their graph at build time. Published engines
use that captured graph, so later Babel releases cannot alter prebuilt selection
or the lowering code. Babel is a build dependency only; public lowering options
use the engine-owned `NativeModuleSourceMap` type. Workspace builds use the installed graph and lowering
source, so local dependency changes still select a source build. Imports reject
a fingerprint that differs from the checkout. Tests and docs are excluded. From `main` only, `stage` (by hand) uploads them to a draft release,
verifies the draft and deletes it (the whole release path, published nowhere),
and `publish` (only from `release.yml`) publishes the release (never as the
repository's latest) and then downloads every asset anonymously to check it
against `build-info.json`.

A run first looks for the release of its commit: a published one is verified
and reused, never rebuilt or replaced; a draft left by an interrupted run is
finished; a release whose assets or metadata disagree fails the run. Published
releases are immutable (with the repository's release immutability setting):
a defective one is never edited. Only a release run given a higher revision
(`release.yml` run by hand with `engine-revision`) rebuilds a commit; without
one, a run reuses the highest published revision, or builds `r1`. So a rebuild replaces a defective release only until
the engine version is on npm, whose manifest is final: after that, the fix is
a new engine version. A new engine
version always needs its own release, even when only documentation changed,
since the version is the ABI namespace. This release is separate from the
engine's own npm release and its Changesets GitHub release.

`.github/workflows/release.yml` publishes it when a Changesets publish plan
includes `@soundor/engine`, in three stages. It builds: `engine-prebuilts.yml`
in `publish` mode, phase `build`, verifies and reuses the commit's published
release if it exists, or builds and tests its own engine artifacts. It tests
what uses them: `vst3.yml` builds the VST3 runtime's adapters and its test
plugin against exactly those archives (or that published release), and tests
the plugin in the VST3 host and with pluginval. Only when these and the checks of every other package it releases
have passed does it publish: phase `release` releases the same artifacts. It
then writes
`artifacts/manifest.json` from the release, downloaded anonymously and checked
archive by archive, packs the packages and checks that the packed engine
carries exactly that manifest, and only then publishes to npm. The manifest
is never committed. The release pipeline validates its own package build and
native outputs; it does not call or wait for standalone Verify, which runs
independently on PRs and main pushes. Releases that do not publish the engine
need no engine artifact build.

### Licenses

Every archive carries `licenses/`: the notices that ship with each linked
dependency (Skia, Hermes and ANGLE per third-party library), plus those
in this package's `licenses/` for what they leave out: Skia's image libraries
and SPIR-V headers, the code embedded in Hermes (LLVM's support library, dtoa, fast_float,
Dragonbox, zip, the iterator helpers and `Math.sumPrecise`,
OpenBSD's and libc++'s regular expressions), the Unicode data behind its and
ada's tables, ada, Yoga, the WebGL IDL and Babel's helpers. Staging fails when
a linked component has no notice, and when a pinned revision is not the one
`licenses/README.md` says its sources were last read at: a dependency's new
revision may embed code that only a file's heading names.
Skia and Hermes builds check the reviewed texts against the fetched sources.
Their standalone CI archives include those texts too. Changes to notices
invalidate the affected cache entries. Run `pnpm test:licenses` to build
the prerequisites and test notice collection and packaging. The release
check compares the reviewed files with the staged native and web archives.
Distributing a plugin means distributing these notices with it. Linux uses
the dynamically linked system GIO/GLib libraries (LGPL-2.1-or-later); they
are not copied into the engine archive. See the [Linux adapter notes](/docs/contribute/linux-accessibility).

## Native timing animations

`UiNode.animate()` submits one animation description. The native runtime advances
its per-view C++ timeline from `RuntimeHost::tick()`; the browser uses Web
Animations. Neither requires JavaScript or React reconciliation for intermediate
opacity or transform samples. Completion promises settle on the UI thread.

```ts
const animation = view.animate(
  [
    { opacity: 0, transform: [{ translateY: 20 }] },
    { opacity: 1, transform: [{ translateY: 0 }] },
  ],
  { duration: 300, easing: 'ease-out', fill: 'forwards' },
);
await animation.finished;
```

One keyframe means a target starting from the current presentation, including a
mid-flight animation. Two keyframes specify both endpoints. Supported properties
are `opacity` and `transform`: ordered entries `translateX`, `translateY`, `scale`,
`scaleX`, `scaleY`, `rotate`, each appearing at most once. Translations use logical
pixels; rotation accepts radians as a number, or `"90deg"`/`"1.57rad"`. Transforms
compose in array order around the center of the logical border box. Explicit
endpoints must retain operation order; target changes may add/remove operations
but retain the relative order of shared operations. Logical Yoga layout remains
unchanged; hit testing, pointer offsets and accessibility bounds follow the
presented transform. Nested transforms, group opacity, clipping and overlays
retain tree stacking order.

Timing defaults: `duration: 300`, `delay: 0`, `easing: 'linear'`, `fill: 'none'`.
Duration/delay are nonnegative milliseconds. Easing also accepts `ease`,
`ease-in`, `ease-out`, `ease-in-out`; fill accepts `backwards`, `forwards`, `both`.
`pause()`, `resume()`/`play()`, `cancel()` and `finish()` control playback.
`playState` and `currentTime` are readable. `finished` resolves at completion and
rejects with `AbortError` on cancellation; replay creates a new promise.
Cancellation restores the current application style. Forward fill retains the
endpoint until cancellation or a conflicting animation. Animations never rewrite
base style. Opacity and the complete transform list are independent ownership
groups; a conflict cancels the older animation as a whole, preserving overlapping
presentation for smooth retargeting and restoring its other properties.

`setReducedMotion(true)` finishes current animations and makes new animations
instantaneous. `prefersReducedMotion()` reads the effective preference. The browser
also follows its media query unless explicitly overridden. Native embedders can
set `RuntimeHost::Options::reducedMotion`; automatic native OS preference discovery
is not yet provided.

The native compositor selectively caches animated subtrees. Intermediate
presentation frames avoid Yoga, Skia repaint and GPU uploads when content is
unchanged; CPU fallback reuses cached pixels. Canvas 2D and WebGL remain supported,
with no WebGL readback on the ordinary compatible GPU path. Cache reservation
(source pixels and composition targets) is bounded to 64 MiB with a 16384-pixel
side limit; oversized scenes use viewport CPU rendering, which may repaint and
read back WebGL. Transformed bitmap edges can differ slightly from rerasterizing
vector edges. Reported `cachedRasterBytesMax` counts CPU source pixels only;
it is not process RSS, interpreter heap size or physical GPU memory.

## Advanced animations

The same timeline and handle support springs, multiple keyframes, repetition,
seeking, composition and paint. Application base style remains independent of
presentation; cancellation restores the latest base style.

```ts
import {
  animate,
  effect,
  sequence,
  parallel,
  stagger,
  delay,
  repeat,
} from 'soundor:ui';

const spring = view.animate([{ transform: [{ scale: 0.95 }] }], {
  type: 'spring',
  stiffness: 300,
  damping: 25,
  mass: 1,
  fill: 'forwards',
});
const program = animate(
  sequence(
    [
      parallel([
        effect(panel, [{ opacity: 1 }], { duration: 200 }),
        effect(meter, [{ transform: [{ scaleY: 1 }] }], { duration: 200 }),
      ]),
      delay(100),
      stagger(
        30,
        controls.map((control) => effect(control, [{ opacity: 0.5 }])),
      ),
    ],
    { fill: 'forwards' },
  ),
);
program.pause();
program.currentTime = 150; // milliseconds from the start, including delay
program.resume();
await program.finished;
```

Spring defaults are stiffness 100, damping 10, mass 1, initial velocity 0,
rest displacement 0.001 and rest velocity 0.001. Stiffness/mass/thresholds must
be positive, including damping. Native springs evaluate the analytic
under-, critically- or overdamped solution at absolute monotonic time; they
have no integration-step drift. The duration is a conservative bound at which
both displacement and velocity envelopes meet their thresholds. A zero-damping
spring cannot settle and is rejected. Duration/easing options do not override
spring physics. Springs animate numeric opacity/transforms only. A single target
retargets from current presentation and preserves the interrupted spring's
velocity, in property units per second; explicit endpoints start with the
specified initial velocity. Clamped opacity can conceal spring overshoot.

`iterations` defaults to 1 and accepts zero, fractional counts or `Infinity`.
`direction` is `normal`, `reverse`, `alternate` or `alternate-reverse`.
`finish()` rejects an infinite animation; cancellation always works. Reduced
motion finishes one cycle of infinite effects, including phases after delays.
`currentTime` is writable, finite and nonnegative. Seeking a finished effect
backwards pauses it and creates a new completion promise; replay does likewise.
A retained promise for the prior run still settles independently.

Keyframes accept `offset` in [0,1] and per-segment standard `easing`. Offsets
must be nondecreasing; missing offsets are distributed between anchors. Missing
properties do not split another property's interpolation track. An origin
missing at offset zero comes from current presentation; the last authored
value is held through offset one. Transforms preserve relative operation order,
inserting identity values for absent operations. Keyframes are limited to 4096;
spring effects accept only an origin and target.

`sequence`, `parallel`, `stagger`, `delay` and `repeat` build descriptions once.
An effect can name a node target, or inherit the node passed to `node.animate()`.
`animate(description)` uses the view root as the default target. The native
program owns phase progression, repeats and all targets without internal JS
callbacks. Sequence origins capture preceding final values. Parallel/stagger
children must own disjoint properties on each target; opacity, the entire
transform list, background color and border color are separate ownership groups.
A conflicting animation or destruction of any target cancels the whole program
and restores its other targets. One completion promise covers the entire program;
child fill settings do not override the program's root fill behavior. Infinite
sequence phases must be last; a composition of infinite children requires normal
direction and one outer iteration. Descriptions are bounded to depth 64 and
16384 phases. Targets cannot cross runtime/view ownership.

Timing paint effects support `backgroundColor` and `borderColor`. Native colors
interpolate straight sRGB red/green/blue/alpha channels, then round to eight-bit
channels; interpolation is neither linear-light nor premultiplied. Paint uses
existing damage tracking and repaints/uploads affected content. It is not a
compositor-only optimization and does not animate Yoga layout.

Browser timing/keyframes use Web Animations directly. Springs are sampled once
at up to 240 Hz (4096 points maximum) and submitted as a native browser curve.
Composed programs compile once into per-target Web Animation curves at up to
240 Hz (16384 points per curve, one million points per segment across targets).
Long curves use coarser sampling; phase boundaries and nonlinear easing may
differ slightly from native evaluation. Browser spring retargeting uses analytic
velocity for simple effects and sampled curve velocity for composed effects.
An infinite program uses a finite prefix and a repeating common period, with
microsecond period quantization; common periods beyond one hour are rejected.
Composition colors use straight sRGB; direct browser paint interpolation follows
browser CSS color semantics, which can differ for transparency or wide-gamut
colors. No browser animation executes a JavaScript frame loop or invokes JS for
an internal phase transition. Browser completion promises remain asynchronous.

## SVG document rendering

The engine privately builds the pinned Skia SVG module, `skresources`, primitive
`skshaper`, and Expat into the same hidden static Skia archive used in source and
prebuilt modes. It does not enable ICU, HarfBuzz, or a Unicode backend. Expat's C
symbols are prefixed alongside the image codecs, including in coexistence tests;
its pinned license notice is included in prebuilt staging.

`render::parseSvgDocument` is an internal document-loading boundary. It uses
Expat for a bounded validation pass and SkSVGDOM for document construction and
rendering; it does not implement SVG geometry or XML syntax. The document keeps
Skia's null resource provider: network, filesystem, data-URL images and external
fonts are unavailable. Scripts are not executed. DOCTYPE declarations are
rejected before expansion. Skia also rejects entity declarations independently.

Documents are limited to 1 MiB, 4,096 elements, 64 levels of nesting (including
local reference chains), 64 attributes/references per element, and 65,536 numeric
geometry values with magnitude at most 1,000,000. Local references are checked
for cycles and a 262,144-unit expanded element/geometry budget before Skia constructs its DOM.
IDs containing whitespace and duplicate IDs are rejected. Filter elements are
rejected because intermediate filter surfaces need their own allocation budget.
Unsupported or invalid documents return no image. These limits bound accepted
input; they are not a claim of complete SVG specification compliance.

Paths, groups, transforms, gradients, and clipping use Skia's implementation.
Browser support is broader, especially for CSS, text shaping, filters, and
resources. Rendering remains on the existing SkCanvas and compositor; the
foundation adds no UI node or public React API.

## History ownership and publication

The plugin instance (the VST3 adapter's controller) owns
`history::StateHistory` independently of its editor. Typed parameter controls and persistent-state fields register stable
identifiers and storage adapters; entries store before/after values rather
than JavaScript callbacks. Parameter `load()` and host automation still use
the existing atomics directly. Control-thread `get()` checks the transaction
buffer, and setters validate through their ordinary write pathway before
staging. Preparation allocates the complete entry and storage/event payloads;
installation replaces prepared values before host or state observers run.

Each editor bridge contributes its own gesture owner. Teardown cancels only
that owner's unfinished recordings and host gesture contribution. Project
restoration clears History before the application's `stateRestored()` hook.
Runtimes providing History implement this module and editing contract.
`StateHistory::onCommit()` tells which fields a commit, an undo or a redo
changed, after their own observers. Automation and restores never reach it, so
the presets use it to end an [audition](/docs/api/presets#audition) when a value
it replaces is edited.
See [History](/docs/api/history)
for transaction poisoning, automation, memory and notification semantics.

## How notifications reach JavaScript

Four paths carry what native code changes to the UI thread, each shaped by
what its subscribers are promised. They stay separate on purpose: each is
the cheapest that keeps its contract, and none is built on another.

| Path                                 | Producer                                   | Contract                                                | Mechanism                                                          |
| ------------------------------------ | ------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------ |
| [Parameters](#soundorparameters)     | host automation, the audio thread, the UI  | the latest value of each changed parameter, once a tick | a lock-free flag per parameter (`parameters::ChangeFlags`)         |
| [State and History](/docs/api/state) | the message thread (control-thread writes) | every write and status change, in order                 | a queue per store, under the History control mutex                 |
| [Events](#events)                    | any thread but a realtime one              | every event, in order, bounded                          | a bounded queue per context (`js::EventSource`)                    |
| [Streams](#streams)                  | one thread, the audio thread included      | the latest value, never torn                            | a triple buffer per stream (`js::BufferStream`, `js::ValueStream`) |

- **Parameters are already as cheap as they can be.** Marking a change is a
  relaxed store and a release store, from any thread, never a lock or an
  allocation; the tick drains the flags and reads each value once, so a
  thousand automation points between two ticks cost one notification. The
  value lives in the host's own atomic, so the flag carries no data. A
  stream per parameter would add three slots each and copy what the host
  already holds; an event per change would allocate on the audio thread.
  Unchanged.
- **State and History keep their queues.** Their API promises every write, in
  write order ([`soundor:state`](/docs/api/state), and History subscriptions
  report each commit), and writes happen on the control thread, under the
  mutex History already holds to publish them, so a queue costs nothing a
  lock-free path would save. Coalescing them like a stream would change what
  subscribers see. History's bridge queues a status only while a JavaScript
  subscriber exists. Unchanged, apart from the two points below.
- **Delivered inside the tick.** A runtime's own modules deliver their
  queues through `RuntimeHost::Options::dispatchModules`, which `tick()` calls
  right after the parameter changes: under the tick's one time limit (so a
  burst of slow subscribers takes one limit, not one each),
  timed as `TickStatistics::modules`, and in every runtime a dev reload makes.
  A runtime for another framework passes its own the same way.
- **Converted only when someone listens.** The state bridge converts a
  queued value to JavaScript only when the field has a subscriber; reads
  convert on demand (and cache) as before.
