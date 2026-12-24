---
title: 'Rust controller'
description: "soundor:native's methods in Rust: typed by the config, on the control thread, with async tasks that schedule back onto it."
---

A plugin's Rust crate (`lib/`) holds its [processor](/docs/rust-processor),
on the audio thread, and its required **controller**, on the control thread
beside the UI: the Rust behind the methods `soundor:native` exports. The
controller has the plugin's parameters, persistent state, History and presets
as the UI has them, keeps data of its own between calls, and runs async work
whose results reach JavaScript as promises and the processor as audio
resources.

|            | Processor (`impl Processor`)               | Controller (`impl Controller`, `impl NativeMethods`)                      |
| ---------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| Runs on    | the audio thread, under its deadline       | the control thread (the message thread), and a worker for async methods   |
| Called by  | the host, every block                      | JavaScript, through `soundor:native`                                      |
| Reaches    | its block: parameters, state snapshot, I/O | parameters, persistent state, History, presets, the processor's resources |
| Keeps      | its own fields (`&mut self`)               | two stores Soundor owns: `LocalStore` and `SharedStore`                   |
| Exists     | once per plugin instance                   | once per plugin instance, editor open or not                              |
| Runs where | the VST3 runtime and the Web runtime       | VST3 natively and the Web runtime through WASM                            |

The [controller example](/docs/examples/controller) is a complete plugin.

## Declaring methods

`soundor.config.ts` stays the one declaration of the native API. For a
plugin with a `gain` parameter:

```ts
schema: {
  types: {
    Shape: { enum: ['sine', 'square'] },
  },
  state: {
    shape: { type: 'Shape', default: 'sine' },
  },
},
native: {
  methods: {
    reset: {},
    increment: { returns: 'int32' },
    loadTable: { args: { shape: 'Shape', size: 'uint32' }, returns: 'uint32', async: true },
  },
  resources: {
    wavetable: { type: 'buffer<float32>' },
  },
}
```

`soundor gen` generates JavaScript's types (`soundor:native`, as before) and,
in the Rust SDK, the `NativeMethods` trait, with one associated function per
method, its name in snake case:

```rust
pub trait NativeMethods: Controller + Sized {
    fn increment(ctx: &mut TaskContext<'_, Self>) -> i32;
    fn load_table(ctx: AsyncTaskContext<Self>, shape: types::Shape, size: u32)
        -> impl Future<Output = Result<u32, Error>> + Send;
    fn reset(ctx: &mut TaskContext<'_, Self>);
}
```

The compiler then enforces the contract: a method the config declares and the
controller does not implement, an argument or a result of another type, and a
synchronous method written as an async one (or the other way round) are
errors, as is an async method whose future is not `Send`. Nothing is
registered by hand, by name or by number. A config without methods generates
a trait every controller implements already: there is no empty `impl` to
write.

## A controller

```rust
use soundor::prelude::*;
use soundor::types::Shape;
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Default)]
pub struct LocalStore {
    counter: i32,
    selected: Option<Shape>,
}

#[derive(Default)]
pub struct SharedStore {
    requests: AtomicU64,
}

pub struct PluginController;

impl Controller for PluginController {
    type Local = LocalStore;
    type Shared = SharedStore;
}

impl NativeMethods for PluginController {
    fn increment(ctx: &mut TaskContext<Self>) -> i32 {
        ctx.store.local.counter += 1;
        ctx.store.local.counter
    }

    async fn load_table(ctx: AsyncTaskContext<Self>, shape: Shape, size: u32) -> Result<u32, Error> {
        ctx.store.shared.requests.fetch_add(1, Ordering::Relaxed);
        // Keep this computation bounded: browser futures run cooperatively.
        let table = render(shape, size);
        ctx.processor.resources().wavetable.publish(table);
        ctx.schedule(move |ctx| {
            ctx.store.local.selected = Some(shape);
            ctx.state.shape.set(shape);
        })
        .await?;
        Ok(size)
    }

    fn reset(ctx: &mut TaskContext<Self>) {
        ctx.store.local.counter = 0;
        ctx.params.gain.set(0.5);
    }
}

soundor::export!(PluginProcessor, PluginController);
```

`PluginController` is a type, never a value: Soundor never constructs it, and
its methods take their context rather than `self`. The names
`PluginProcessor` and `PluginController` are conventions; any names do.
Every plugin exports both types through
`soundor::export!(PluginProcessor, PluginController)`. A processor-only
export is a compile error, including for plugins without native methods.

A new project's `lib/` has `src/lib.rs`, `controller.rs` and `processor.rs`;
only `lib.rs` registers the two modules. Its controller declares no methods,
so it has no `impl NativeMethods`: the generated trait supplies its blanket
implementation. Declaring a method in the config makes `impl NativeMethods
for PluginController` required, and the compiler names each method missing
from it.

## The stores

`Controller` names two stores, each `Default`. Soundor creates one of each
per plugin instance, when it is created, and drops them when it is
destroyed. Instances never share them.

- **`LocalStore`** (`type Local`) is the control thread's. Only synchronous
  methods and scheduled callbacks reach it, one at a time, through
  `ctx.store.local` (`&mut`). It needs no locks, and need not be `Send`: an
  `Rc` or a `RefCell` is fine.
- **`SharedStore`** (`type Shared`) is shared with async tasks, on any
  thread, through `ctx.store.shared` (`&`). It must be `Send + Sync`: atomics,
  a `Mutex`, channels.

Neither store is saved with the plugin, recorded in History, part of a
preset, or seen by the processor. Data that should last belongs in the
config's `schema.state`, which `ctx.state` reads and writes; data the processing
reads, in `state` with `audio: true` or in a resource. Ordinary methods on
the store types work as usual.

## `TaskContext`: synchronous work

A synchronous method, and every callback scheduled onto the control thread,
gets a `&mut TaskContext`, made for that one call:

| Field          | What it reaches                                                                                                                                                                                                                                                                                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `store.local`  | `&mut LocalStore`                                                                                                                                                                                                                                                                                                                                                                            |
| `store.shared` | `&SharedStore`                                                                                                                                                                                                                                                                                                                                                                               |
| `params`       | every parameter, typed as declared: `get()`, and `set()` for writable ones, as the UI edits them (constrained, recorded in History, told to the host)                                                                                                                                                                                                                                        |
| `state`        | every state field, typed as declared: `get()`, `set()` and `try_set()`, through the state store the UI uses                                                                                                                                                                                                                                                                                  |
| `events`       | typed [native event](/docs/api/native#events) publishers                                                                                                                                                                                                                                                                                                                                     |
| `history`      | `undo()`, `redo()`, `can_undo()`, `can_redo()`: the plugin's one History                                                                                                                                                                                                                                                                                                                     |
| `presets`      | `list()`, `load(&PresetRef)`, `load_recorded()`, `selection()`, [`capture()`, `read()`, `apply()` and `apply_recorded()`](#presets-as-values), and the user presets' `save()`, `overwrite()`, `rename()`, `delete()` and `export()`, and [`start_audition()`, `start_audition_value()`, `stop_audition()` and `audition()`](#auditions): the plugin's presets, as `soundor:presets` has them |
| `processor`    | `resources()`: the processor's audio resources, to publish                                                                                                                                                                                                                                                                                                                                   |
| `plugin`       | `id` and `name`                                                                                                                                                                                                                                                                                                                                                                              |

Its methods `editors()`, `editor(id)`, `editor_count()`,
`is_editor_visible()` and `is_editor_focused()` say which
[editors](#editors) are open.

These are the services the UI uses, not copies: a parameter set from Rust is
told to the host and to every editor as the UI's edits are, a state change
reaches the UI, History, the saved session and (for `audio: true` fields) the
processor's next block, and History undoes it like any other. `state.x.set()`
panics with the reason when the store refuses a value (an array beyond its
`maxLength`); `try_set()` returns it.

### Presets as values

`ctx.presets.capture()` returns the current sound as a `PresetValue`, and
`read(&PresetRef)` a preset's; `apply(&value)` sets one as a load does. State of
type [`preset`](/docs/api/state#presets-as-state) holds them:

```rust
let sound = ctx.presets.capture()?;
if let Some(other) = ctx.state.compare_other.get() {
    ctx.presets.apply(&other)?;
}
ctx.state.compare_other.set(Some(sound));
```

A `PresetValue` is owned and `Send`. `parameter_f64("gain")`,
`parameter_bool()`, `parameter_str()` and `state_value::<T>("pattern")` read
what it holds; `selected()` and `name()` say which preset it was. To
switch sides as one undo step, do it from the UI in a
[transaction](/docs/api/presets#ab-compare): the controller's calls are edits of
their own.

`TaskContext` is neither `Send` nor `Sync`, and borrowed for its call only:
it cannot be kept, moved to a thread, or held across an `.await` (async
methods get the other context). A synchronous method runs inside the
JavaScript call: it should be quick, as the UI waits for it (and the
[time limit](/docs/vst3-runtime#options) counts it). Work that takes time is
an async method.

## `AsyncTaskContext`: async work

An `async: true` method gets an owned `AsyncTaskContext`, `Clone`, `Send` and
`Sync`, to keep across `.await`s and to move to other threads:

| Field / method | What it reaches                                                   |
| -------------- | ----------------------------------------------------------------- |
| `store.shared` | the `SharedStore` (a `SharedStore<C>` handle, which dereferences) |
| `processor`    | `resources()`, as `TaskContext` has it                            |
| `plugin`       | `id` and `name`                                                   |
| `schedule(f)`  | runs `f` on the control thread, with a fresh `TaskContext`        |

It has no local store, and no parameters, state, History or presets: those
are the control thread's, and `schedule()` reaches them. It refers to
nothing an editor owns, so it stays valid when the editor that called the
method closes.

Natively, its future is polled by the controller's worker: one thread per plugin
instance, started by its first async call. The worker is an executor and
nothing more: no timers, no I/O reactor. Blocking work (a file, a decoder,
a long computation) goes to `soundor::unblock(|| ...)`, which runs it on a
thread of its own and resolves to its result, so that it does not hold up
the instance's other tasks. A plugin that wants a full runtime may run its
own; Soundor requires none.

The future's `Ok` value resolves the JavaScript promise, converted as
declared; its `Err(Error)` rejects it with an `Error` of its message
(`loadTable(): <message>`). `soundor::Error` converts from any
`std::error::Error`, so `?` works on I/O and parsing errors as on a
`ScheduleError`. A panic rejects the promise too.

## `schedule()`

```rust
let counter = ctx
    .schedule(|ctx| {
        ctx.store.local.counter += 1;
        ctx.store.local.counter
    })
    .await?;
```

`schedule(f)` returns a future of `Result<R, ScheduleError>`, `R` being what
`f` returns. The callback runs on the control thread with a `TaskContext` of
its own, at the thread's next opportunity, never inside another call: no
JavaScript and no other callback runs meanwhile, and it never interrupts
JavaScript that is running. Callbacks run in the order they were queued.

A callback's own failure is its return value: with a fallible service,
`ctx.schedule(|ctx| ctx.presets.load(&PresetRef::factory("warm"))).await??`, the first `?` for
scheduling, the second for the preset.

`ScheduleError` is why there is no value: `ShutDown` (the plugin instance was
destroyed before the callback ran, so it never will) or `Panicked(message)`.

### Laziness and cancellation

`schedule()` follows Rust's futures: it is lazy.

- **Created, never polled:** nothing is queued, and nothing runs.
- **First poll** (the first `.await`): the callback is queued.
- **Dropped while queued:** it is cancelled, and never runs. What it
  captured is dropped.
- **Dropped while running:** it runs to its end; dropping a future cannot
  interrupt it. What it returns is dropped, on the control thread.
- **The plugin instance destroyed:** every queued callback is dropped
  without running, and its future resolves to `Err(ScheduleError::ShutDown)`.

Taking a queued callback to run it, and cancelling it, hold the same lock:
exactly one of them wins. Cancellation stops what has not started, and
undoes nothing: a callback that ran has made its changes. To cancel a queued
callback, drop its future, as any Rust combinator does (a `select`, a
timeout):

```rust
// Record the table, unless the control thread does not get to it in time.
match within(Duration::from_secs(1), ctx.schedule(move |ctx| ctx.state.shape.set(shape))).await {
    Some(recorded) => recorded?,
    None => return Err(Error::new("not recorded in time")), // dropped while queued: it never ran
}
```

(`within` is the controller example's: it races the future with a timer.)
The worker polls a task only when it is woken, and drops a cancelled task's
future at its next suspension point, never in the middle of a poll.

## The control thread

JavaScript and the controller's synchronous code share one thread, the
control thread: the host's UI thread in the VST3 runtime. Its work is:

1. one task at a time, run to its end: a JavaScript event or timer, a
   scheduled callback, or an async method's completion;
2. after a completion has settled its promise, that editor's microtasks (the
   promise's reactions run then, not at the next frame);
3. notifications (state, History, parameters) reach JavaScript through their
   usual paths, at the editor's next tick.

A synchronous native call runs inside the JavaScript call that made it. A
scheduled callback never runs inline: the runtime is woken (the VST3 runtime
on a timer of the host's UI thread, or on Linux in the run loop the host
lends) and runs the controller's queue at the loop's next turn, one item at a time. It stops
after a few milliseconds of work and runs again at the next turn, so a
controller that schedules a lot never starves input, rendering or the host.
A call into the controller from inside one of its own calls (a service
calling back) is refused, rather than reentering the local store.

## Lifecycle

```text
plugin instance ─┬─ Processor           (audio thread)
                 ├─ LocalStore          (control thread)
                 ├─ SharedStore         (shared)
                 ├─ the controller's worker
                 └─ editors 0..n        (each its own JavaScript context)
```

The controller belongs to the plugin instance, not to an editor. The VST3
runtime creates it with the instance's edit controller, after its parameters,
state, History and presets; the web runtime once per page. Editors come and
go: opening one installs the controller's methods in its context, closing it
leaves the controller, its stores and the audio as they are, and every
editor of an instance calls the same controller. It may live long before the
first editor, long after the last, or without any.

**Async calls belong to the editor that made them.** When its context goes
(the editor closed, or reloaded in development), what it started is
cancelled: each task's future is dropped at its next suspension point, its
queued callbacks with it, and its promise never settles into the gone
context. Work that must outlive an editor belongs in the processor, or in
state the next editor reads.

**Shutdown** (the plugin instance destroyed) invalidates every queued
callback, drops every task on the worker, joins it, and drops the stores. No
callback runs after it, and no completion reaches JavaScript. An
`AsyncTaskContext` a detached `unblock` thread still holds stays memory-safe:
its `schedule()` then fails with `ShutDown`, and its resources reach no
processor.

### Hooks

`Controller` has a function for each moment of this life. All are optional
and do nothing by default:

| Hook                                       | Runs                                                                                                       |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `initialized(ctx)`                         | once, when the context is first available, before any other hook or method; no editor is open              |
| `restored(ctx, &RestoreReport)`            | after a saved document (a project) was restored, its values in place                                       |
| `preset_loaded(ctx, &PresetRef)`           | after one of the plugin's presets was loaded, its values in place                                          |
| `audition_changed(ctx, Option<&Audition>)` | an [audition](#auditions) started, plays something else, or ended (`None`)                                 |
| `editor_opened(ctx, &Editor)`              | once per editor, before its UI's code runs; it is in `ctx.editors()`                                       |
| `editor_visibility_changed(ctx, &Editor)`  | an editor was shown or hidden, where the runtime can tell                                                  |
| `editor_focus_changed(ctx, &Editor)`       | the keyboard focus entered or left an editor, not when it moves between its controls                       |
| `editor_geometry_changed(ctx, &Editor)`    | an editor's actual size, view size, scale, safe area or `resizable` changed, whoever caused it             |
| `editor_closed(ctx, &Editor)`              | once per editor, when it is gone from `ctx.editors()`; the argument has its last known properties          |
| `shutdown(ctx)`                            | once, when the plugin instance is destroyed, after its editors closed, before tasks and stores are dropped |

Every hook runs on the control thread, with a `TaskContext`, one at a time,
in the order things happened, and never inside another call into the
controller: what happens during one (a host that resizes the editor while
the controller asks, a preset the controller loads itself) is told once that
call ended. A hook that panics is logged; the others still run. In the
browser a panic ends the controller, as in any of its code: WebAssembly
cannot unwind.

**`shutdown` must not wait.** The host's thread is held meanwhile, and
nothing scheduled runs any more. Signal what must stop; the stores' own
`Drop` frees the rest. Do not count on what it changes being saved: the host
has already saved its project.

**`restored` or `preset_loaded`.** A restore replaces the whole instance: the
host loaded a project, or one of its own presets. Hosts may also restore a
new instance's own state right after creating it, so `restored` often runs
once at the start, and a controller created after a restore gets the last
report. `preset_loaded` is one of [the plugin's presets](/docs/api/presets)
loaded by the UI, the web host's page or the controller. One action never
calls both: a restored project that selects a preset is a restore. A load
that failed, a preset saved, parameters changed, undo and redo call neither.
A load inside a [History transaction](/docs/api/history) is told when the
transaction ends, once, with the last preset it loaded, and not when it
fails. What `preset_loaded` changes is a new edit after the load, not part of
its History entry.

`restored` gets what restoring the saved document
[replaced and ignored](/docs/api/state#restore-reports):

```rust
fn restored(ctx: &mut TaskContext<Self>, report: &RestoreReport) {
    // A project saved before `mix` existed: keep its sound dry.
    if report.replaced.iter().any(|r| r.path == "parameters.mix") {
        ctx.params.mix.set(0.0);
    }
}
```

## Editors

`ctx.editors()` returns the open editors, in the order they opened. Each is
an `Editor`:

| Property    | What it is                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------- |
| `id`        | `u64`: its identity in this controller                                                                               |
| `visible`   | whether it is shown, as `isVisible()` of [`soundor:ui`](/docs/api/ui)                                                |
| `focused`   | whether the keyboard focus is in it, as `isFocused()`                                                                |
| `size`      | `EditorSize { width, height, resizable }`: the editor's own size, as [`editorSize()`](/docs/api/ui#the-editors-size) |
| `view_size` | `ViewSize { width, height, scale, safe_area }`: what the UI is laid out at, as `viewSize()`                          |

An id is never used again: an editor closed and opened again is a new one.
Ids are not saved, and two plugin instances may use the same ones.

`ctx.editor(id)` finds one, `ctx.editor_count()` counts them, and
`ctx.is_editor_visible()` and `ctx.is_editor_focused()` say whether any is.
An instance usually has one editor, but write for any number: a host may open
several, or open the next before the last is gone. "The last editor closed"
is `ctx.editor_count() == 0` in `editor_closed`.

An `Editor` is a **snapshot**, and a reference that keeps nothing alive. Its
properties do not change under the code that holds it; `ctx.editor(id)` and
the next hook have later ones. It may be kept in the local store, but owns
neither the window nor the instance: once the editor closed, its requests
fail with `EditorError::Closed`. It is not `Send`, and the processor cannot
reach it.

**Units.** `size` is in the editor's logical pixels, before display density.
In an editor that lays out again (`resize: 'layout'`) the view has the same
size; in one that scales, `view_size` stays near the config's size while
`size` changes. `view_size.scale` is device pixels per view pixel, density
and scaling together: `view_size.width * view_size.scale` is the width to
render a bitmap at.

### Asking for a size

```rust
editor.request_size(900, 600)?;
```

`request_size(width, height)` is
[`requestEditorSize()`](/docs/api/ui#asking-for-a-size) from Rust, by the
same path: in the editor's logical pixels, rounded, held to the config's
limits, and asked of the host at the editor's next frame (the page's next
render on the web). Of several requests before that, from Rust or from the
UI, the last wins. It may be called in `editor_opened`.

`Ok(())` says that the host is going to be asked, not that it agreed. It may
give the editor that size, another one, or refuse, and the editor's `size`
stays the old one until it does. The size it then has reaches
`editor_geometry_changed`; when the host refuses, nothing changed and no hook
runs. The errors are those known at once:

| `EditorError`  | Why                                                                                    |
| -------------- | -------------------------------------------------------------------------------------- |
| `InvalidSize`  | a side is not a finite number of at least one pixel                                    |
| `NotResizable` | the editor's `size.resizable` is false: the config fixes it, or its page owns its size |
| `Closed`       | the editor closed, or the plugin instance shut down                                    |
| `Unsupported`  | the runtime cannot resize its editors                                                  |

Editors open and close, move, show and take the focus as the host and the
user decide: the controller hears of it, and cannot ask for it.

### Work only an editor needs

An analysis that only feeds a display can stop while nobody looks. This
controller runs one for as long as an editor is visible, lets it go when the
last one closes, remembers a size per preset, and prepares a bitmap at the
sharpest editor's scale:

```rust
use soundor::prelude::*;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Default)]
pub struct LocalStore {
    /// The size the user last gave the editor, by preset id.
    sizes: HashMap<String, (f64, f64)>,
    preset: Option<String>,
    background: Vec<u8>,
    background_scale: f64,
}

#[derive(Default)]
pub struct SharedStore {
    /// Read by the analysis, on the worker, between its steps.
    analysing: AtomicBool,
}

pub struct PluginController;

impl PluginController {
    fn update_analysis(ctx: &mut TaskContext<Self>) {
        let wanted = ctx.is_editor_visible();
        ctx.store.shared.analysing.store(wanted, Ordering::Relaxed);
    }

    fn update_background(ctx: &mut TaskContext<Self>) {
        let editors = ctx.editors();
        let scale = editors.iter().map(|e| e.view_size.scale).fold(1.0, f64::max);
        if scale != ctx.store.local.background_scale {
            ctx.store.local.background = render_background(scale);
            ctx.store.local.background_scale = scale;
        }
    }
}

impl Controller for PluginController {
    type Local = LocalStore;
    type Shared = SharedStore;

    fn initialized(ctx: &mut TaskContext<Self>) {
        ctx.store.local.sizes.insert("wide".into(), (1200.0, 600.0));
    }

    fn editor_opened(ctx: &mut TaskContext<Self>, _editor: &Editor) {
        Self::update_analysis(ctx);
        Self::update_background(ctx);
    }

    fn editor_visibility_changed(ctx: &mut TaskContext<Self>, _editor: &Editor) {
        Self::update_analysis(ctx);
    }

    fn editor_geometry_changed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        if let Some(preset) = ctx.store.local.preset.clone() {
            let size = (editor.size.width, editor.size.height);
            ctx.store.local.sizes.insert(preset, size);
        }
        Self::update_background(ctx);
    }

    fn editor_closed(ctx: &mut TaskContext<Self>, _editor: &Editor) {
        // The other editors, if any, still want it.
        Self::update_analysis(ctx);
        if ctx.editor_count() == 0 {
            ctx.store.local.background = Vec::new();
            ctx.store.local.background_scale = 0.0;
        }
    }

    fn preset_loaded(ctx: &mut TaskContext<Self>, preset: &PresetRef) {
        ctx.store.local.preset = Some(preset.id.clone());
        let Some(&(width, height)) = ctx.store.local.sizes.get(&preset.id) else {
            return;
        };
        for editor in ctx.editors() {
            // A fixed editor cannot, and keeps its size.
            let _ = editor.request_size(width, height);
        }
    }

    fn shutdown(ctx: &mut TaskContext<Self>) {
        ctx.store.shared.analysing.store(false, Ordering::Relaxed);
    }
}
```

The audio does not depend on any of this: stop what is for display only.
`editor_closed` comes from the editor itself, not from the UI's code, so it
also runs when the JavaScript failed or never started.

Do not write hooks to reset values: declare it in the config. State with
[`lifetime: 'editor'`](/docs/api/state#editor-state) returns to its default when
the last editor closes, and a parameter or state with
[`preset: 'reset'`](/docs/api/presets#preset-behaviors) when a preset loads
(instance and editor state also when a project is restored). By
the time a hook runs, it is done:

| Hook                                | Already happened                                                      |
| ----------------------------------- | --------------------------------------------------------------------- |
| `editor_opened`, the first editor's | the editor session started: editor state may be written               |
| `editor_closed`, the last editor's  | the session ended: editor state is at its default, and stays there    |
| `restored`                          | the document's values and the resets are in place, outside History    |
| `preset_loaded`                     | the preset's values and the resets are in place, in one History entry |

Everything else stays as it is, the stores included.

### Auditions

During an [audition](/docs/api/presets#audition) the processor gets a preset's
parameters and state without any help. The controller's `ctx.params` and
`ctx.state` stay the plugin's own, and what it sets does not end the audition.
`audition_changed` is for what the processor cannot get from them: a file to
read, a table to [publish](/docs/rust-processor#audio-resources). It gets the
audition's `value`, and `None` when the plugin's own settings play again:

```rust
fn audition_changed(ctx: &mut TaskContext<'_, Self>, audition: Option<&Audition>) {
    let path = match audition {
        Some(audition) => audition.value.state_value::<String>("impulse").unwrap_or_default(),
        None => ctx.state.impulse.get(),
    };
    // Starts reading the file on a worker thread, and publishes it when done.
    Self::load_impulse(ctx, path);
}
```

A user moving through a list changes the audition faster than files load. When
one is ready, check that it is still wanted: compare the preset it was read for
with `ctx.presets.audition()`, and drop it when another one plays by then.

The hook runs however the audition ended. When a load ended it, it runs before
`preset_loaded`. Changes during one of the controller's own calls are told
once, with the last.

### Editor state in async tasks

Closing an editor cancels the calls it made, but a task's work can still outlast
the editor session it started in: a context kept by a detached `unblock`
thread, for instance. What it then schedules cannot write editor state, even if a new session has started:
`try_set()` returns the error (`the editor session this task was started in is
over`), and `set()` panics. Use `try_set()` where that can happen:

```rust
async fn find_resonance(ctx: AsyncTaskContext<Self>) -> Result<(), Error> {
    let band = analyse().await;
    ctx.schedule(move |ctx| {
        // Refused when the last editor closed meanwhile.
        let _ = ctx.state.solo_band.try_set(band);
    })
    .await?;
    Ok(())
}
```

### In each runtime

|                | VST3                                                                  | Web                                                                     |
| -------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| An editor is   | the plugin's view, from the host attaching it to removing it          | the page's plugin view, one per host, from its start to its `dispose()` |
| `visible`      | true while it is open: VST3 does not say when a host hides its window | whether the page's tab is visible                                       |
| `focused`      | the keyboard focus is in the editor's window                          | the page has the focus                                                  |
| A size request | `IPlugFrame::resizeView()`; a refusal is not reported to the plugin   | resizes the host page's viewport; `NotResizable` in `?embed`            |
| Not told       | a process the host kills                                              | a tab closed or navigated away: neither `editor_closed` nor `shutdown`  |

`soundor dev` reloading the UI in a VST3 editor does not close it: it is the
same editor, with the same id.

## Types

Arguments and results are owned values:

| Config type          | Rust              | JavaScript          |
| -------------------- | ----------------- | ------------------- |
| `boolean`            | `bool`            | `boolean`           |
| `int8` … `uint32`    | `i8` … `u32`      | `number`            |
| `int64`, `uint64`    | `i64`, `u64`      | `bigint`            |
| `float32`, `float64` | `f32`, `f64`      | `number`            |
| `string`             | `String`          | `string`            |
| `T[]`                | `Vec<T>`          | `T[]`               |
| `buffer<T>`          | `Vec<T>` (copied) | a typed array       |
| `T?`                 | `Option<T>`       | `T \| null`         |
| a struct             | `types::Name`     | an object           |
| an enum              | `types::Name`     | its value, a string |
| `void`               | `()`              | `undefined`         |

Declared types are generated in `soundor::types` (structs with snake-case
fields, enums with `ALL`, `value()` and `from_value()`), and are the same
types `ctx.state` holds. JavaScript's values are checked as the C++ bindings
check them, with the same messages (`loadTable(): size: expected uint32, got
string`), before the controller is called.

## Runtimes

The VST3 runtime links the controller into the plugin. The web runtime
compiles that same crate to `wasm32-unknown-unknown`, creates one controller
on the browser main thread, and checks its generated contract before use.
Methods and stores have the same Rust types in both runtimes.

Browser futures run cooperatively through wake-driven event-loop tasks,
without workers or Tokio. `Send` futures and `Send + Sync` shared stores
remain required for portability; the browser adapter never treats a
non-`Send` JavaScript future as `Send`. Use asynchronous libraries compatible
with those bounds, and keep CPU work bounded or yield between chunks.
A CPU-heavy future that does not yield blocks browser rendering and input.
`unblock()` is unavailable when compiling to WASM: blocking work is never
silently run on the main thread. Native worker and `unblock()` behavior is
unchanged.

`schedule()` uses the same lazy queue and cancellation state machine in both
runtimes. Browser callbacks run serially on the main thread in later
event-loop tasks, with fresh contexts. They cannot interrupt a JS/WASM call.
Closing the plugin cancels pending futures and scheduled callbacks; closing
a UI call context rejects its pending calls without changing instance stores.
A callback already running finishes normally.

The browser's controller and AudioWorklet processor use separate WASM
instances. Resource publications are serialized by generated slot/type,
posted through the worklet's MessagePort, and installed between render
quanta. No Rust pointer crosses instances. The processor acquires complete
publications at block boundaries; replaced data is reclaimed outside the
audio callback. The newest publication is retained until audio starts or
restarts, and plugin destruction releases pending operations and resources.

## Migrating existing projects

Move processor code into `lib/src/processor.rs`; keep module declarations
and the two-type export in `lib.rs`. Add the default controller and stores
even if there are no methods. Run `soundor gen` and rebuild both runtimes.

Remove the production `WebNativeApi` implementation and the `native` option
from `startSoundorWebHost`. For example, this former browser method:

```ts
export const native = { add: (a: number, b: number) => a + b };
```

becomes the implementation of the config's `add` method in `controller.rs`:

```rust
impl NativeMethods for PluginController {
    fn add(_ctx: &mut TaskContext<Self>, a: f64, b: f64) -> f64 {
        a + b
    }
}
```

The UI still imports `add` from `soundor:native`. Start the browser host
with `await startSoundorWebHost()`; no JavaScript method glue is needed.

## Testing

`soundor::testing::TestController` runs the controller as a runtime runs it
(its stores, queue, worker and dispatch), with `TestHost` standing in for the
runtime's services:

```rust
use soundor::prelude::*;
use soundor::testing::{TestController, TestProcessor};

#[test]
fn counts() {
    let controller = TestController::<PluginController>::new();
    assert_eq!(controller.task(PluginController::increment), 1);
    // Polls the future here, running scheduled callbacks as the control thread would.
    let later = PluginController::increment_later(controller.async_context());
    assert_eq!(controller.block_on(later).unwrap(), 2);
}

#[test]
fn publishes_the_wavetable() {
    let mut processor = TestProcessor::<PluginProcessor>::new().build();
    let controller = TestController::<PluginController>::for_processor(&processor);
    controller.block_on(PluginController::load_table(controller.async_context(), Shape::Square, 64)).unwrap();
    processor.process(&[vec![1.0; 64]]); // reads the new table
}
```

`controller.host()` reads what the controller did to the parameters, state
(as JSON), History and presets; `call()` and `call_async()` call a method by
name as the runtime does, with encoded arguments; `restored(&report)` runs
`Controller::restored` as a restore does, after the resets, and `load_preset(&preset)`
`preset_loaded`; `start_audition(&preset)` and `stop_audition()` audition as
the UI does; `cancel()` and
`shutdown()` do what an editor closing and the plugin's destruction do.
Editor state and resets follow the config, as in a runtime: open an editor
before writing state with `lifetime: 'editor'`. Editors are the test's to open:

```rust
use soundor::testing::{TestController, TestEditor};

#[test]
fn analyses_while_an_editor_is_visible() {
    let controller = TestController::<PluginController>::new(); // initialized ran
    let analysing = || controller.task(|ctx| ctx.store.shared.analysing.load(Ordering::Relaxed));
    let id = controller.open_editor(TestEditor::new(800.0, 600.0));
    assert!(analysing());
    controller.load_preset(&PresetRef::factory("wide")).unwrap();
    assert_eq!(controller.host().editor_requests(), [(id, 1200.0, 600.0)]);
    controller.update_editor(id, |editor| editor.resize(1100.0, 600.0)); // the host's answer
    controller.close_editor(id);
    assert!(!analysing());
}
```

The UI's own tests mock the methods with
[`mockNative`](/docs/testing/mock-native).

## Under the hood

JavaScript calls a method of `soundor:native`; the engine's generic bindings
check and encode its arguments, by the types of the config's controller
descriptor, and call the controller's C ABI (`soundor_controller_*`, which
`export!` defines); the generated dispatch decodes them and calls your
method. Results come back the same way. The engine knows no plugin's method
names: it reads them from the descriptor, which the runtime's generated code
and the Rust SDK both get from `soundor gen`, and compares the two, so a
stale build is refused rather than misread. See
[Rust controller hosting](/docs/contribute/engine-reference#rust-controller-hosting).

## MIDI events

Opt in with `const MIDI_INPUT: bool = true` and implement
`fn midi(ctx: &mut TaskContext<Self>, batch: soundor::midi::MidiBatch)`.
Only explicit processor publications arrive, ordered through the existing
controller pump. This works with no native methods and with the editor closed.
Clear analysis state when `batch.reset` is true.

`ctx.midi.send(message)` works from task and async task contexts without accessing
mutable processor state. It delivers at the next block's offset zero and returns
`MidiError::Full` or `MidiError::Inactive` on refusal. See [MIDI](/docs/midi) and
[MIDI Lab](/docs/examples/midi) for routing, lifecycle and a controller monitor.
