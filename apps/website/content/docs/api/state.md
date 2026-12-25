---
title: 'soundor:state'
description: "Typed application data: saved with the project, or kept as long as the plugin instance or its editor, with each field's behavior when a preset loads."
---

Declared state is application data, such as a note saved with the project or a list of bands.
[Parameters](/docs/api/parameters) represent values shared with host automation;
state has no host parameter ID, normalized range or implicit smoothing. State
gestures describe editing lifecycles only. State is saved with the project
unless its [lifetime](#lifetimes) is shorter. A change to persistent state, but
a host's restore, tells the host its project is modified (in VST3, `setDirty`),
so it offers to save it.

## Declare state

```ts
import { defineSoundorConfig } from '@soundor/config';

export default defineSoundorConfig({
  plugin: { id: 'com.acme.equalizer', name: 'Equalizer' },
  runtimes: [],
  schema: {
    types: {
      Band: { struct: { frequency: 'float32', gain: 'float32', q: 'float32' } },
    },
    state: {
      sessionNote: { type: 'string?', default: null },
      enabled: { type: 'boolean', default: true },
      bands: { type: 'Band[]', default: [] },
    },
  },
});
```

State uses the same type registry as [the native API](/docs/api/native):
`boolean`, `string`, `int8`/`uint8` through `int64`/`uint64`, `float32`,
`float64`, named structs and enums, arrays (`T[]`), and nullable values
(`T?`). A type of its own, [`preset`](#presets-as-state), holds a copy of the
plugin's sound. Structs may contain other structs and arrays. Recursive structs,
`void`, and binary `buffer<T>` state are unsupported. Nullable means `null`,
never `undefined`. Every field requires a default; Soundor checks nested
values and numeric widths when generating the plugin, as well as at runtime.
64-bit integers are JavaScript `bigint`s. Float32 values round to their native
precision. Floats must be finite. Strings must be valid Unicode without NUL.
Each processor/application initializes its own copy of mutable defaults.

A field's name is its persistent identity. Keep it stable after releasing a
plugin. Names used by the state infrastructure, including `onRestored` and
`lastRestore`, are reserved and rejected during validation.

## Lifetimes

`lifetime` says how long a field keeps its value. It defaults to
`'persistent'`:

| `lifetime`     | Keeps its value                                                | Saved in the project | In presets          | Undo and redo          |
| -------------- | -------------------------------------------------------------- | -------------------- | ------------------- | ---------------------- |
| `'persistent'` | with the project                                               | yes                  | with `preset: true` | when an edit asks      |
| `'instance'`   | as long as the plugin instance, with or without an editor      | no                   | never               | when its own edit asks |
| `'editor'`     | from the first editor opening to the last one closing, no more | no                   | never               | never                  |

```ts
schema: {
  state: {
    // The user's, saved with the project.
    sessionNote: { type: 'string?', default: null },
    // Survives closing the window; a new or reopened project starts at 0.
    selectedBand: { type: 'int32', default: 0, lifetime: 'instance' },
    // A listening aid: off as soon as nobody has the plugin open.
    deltaListening: {
      type: 'boolean',
      default: false,
      audio: true,
      lifetime: 'editor',
      preset: 'reset',
    },
  },
},
```

The runtime applies lifetimes itself, from the editors it has open. They do not
depend on the UI's JavaScript, so a field returns to its default also when the
UI failed or the host destroyed the window. Prefer them to resetting a value
from a component's cleanup or a controller's `editor_closed`: the declaration
covers every way a session ends, in every runtime, and the
[UI, the controller and the processor](#native-code) all see the same value.

### Instance state

An instance is one copy of the plugin in the host's project, or one page in
the browser. Its state survives closing the editor and the host stopping and
restarting the audio. It starts from its default in a new instance: a
duplicated track, a reopened project, a reloaded page. Instances do not share
it. [Restoring a project](#saving-and-restoration) into a running instance
leaves it as it is, unless it declares `preset: 'reset'`.

### Editor state

An **editor session** starts when an instance's first editor opens and ends
when its last one closes. All the editors of an instance share the session and
the value: closing one of two resets nothing.

- **The first editor opening** starts the session before the controller's
  [`editor_opened`](/docs/rust-controller#hooks) and the UI's code run.
- **The last editor closing** returns each field to its default, tells the
  subscribers and the audio processor, then runs `editor_closed`.
- **Losing the focus, hiding, minimizing, resizing or rescaling** an editor
  ends nothing, nor does a UI reload under `soundor dev`.
- **Outside a session** a field stays at its default: writing another value
  is an error (`state.deltaListening: editor state keeps its default while no
  editor is open`).
- **A late write** cannot reach a later session: one scheduled by a
  controller's async task is refused when the session the task started in is
  over (see [the controller](/docs/rust-controller#editor-state-in-async-tasks)).

## Parameters or state

A value the host should automate, map to a controller or show is a
[parameter](/docs/api/parameters), and always saved with the project:
parameters have a [preset behavior](/docs/api/presets#preset-behaviors) but no
lifetime. Everything else is state, which hosts do not see and cannot automate.

| The value                               | Declare                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------- |
| Auto gain, kept while browsing presets  | parameter, `preset: false`                                                 |
| Global output gain                      | parameter, `preset: false`                                                 |
| A trim each preset should start at 0 dB | parameter, `preset: 'reset'`                                               |
| Delta listening                         | state, `audio: true`, `lifetime: 'editor'`, `preset: 'reset'`              |
| Band solo                               | state, `audio: true`, `lifetime: 'editor'`, `preset: 'reset'`              |
| The selected band                       | state, `lifetime: 'instance'`, `preset: 'reset'` when presets change bands |
| Whether the analyzer shows              | state, persistent (the default)                                            |
| A temporary processing setting          | state, `audio: true`, `lifetime: 'instance'`                               |
| A step pattern, part of the sound       | state, `audio: true`, `preset: true`                                       |

## State in presets

State is the plugin's own: a [preset](/docs/api/presets) load leaves
it as it is, and it does not mark a preset modified. `preset` changes that:

- **`false`** (the default): not in presets, and kept when one loads.
- **`true`**: saved in presets and set by them. For a persistent field that is
  part of the sound but cannot be a fixed set of parameters, such as a step
  pattern, a curve or a table.
- **`'reset'`**: not in presets, and back to its default each time one loads.
  Instance and editor state also goes back to it when the host restores a
  project or one of its own presets.

```ts
schema: {
  state: {
    zoom: { type: 'float32', default: 1 }, // the editor's view: not in presets
    pattern: { type: 'int32[]', default: [], audio: true, maxLength: 16, preset: true },
    selectedStep: { type: 'int32', default: 0, lifetime: 'instance', preset: 'reset' },
  },
},
```

A factory preset may then set `pattern`; an entry that omits it resets it to
its default when loaded. `preset: true` needs a persistent field: with
`lifetime: 'instance'` or `'editor'` it is an error, as a preset cannot hold
what is never saved. A saved project holds every persistent field, whatever its
`preset`. See [Preset behaviors](/docs/api/presets#preset-behaviors).

## Presets as state

A field of type `preset` holds a copy of
[what presets carry](/docs/api/presets#what-presets-carry): the other side of
an A/B compare, a few slots, versions the user named. Use it instead of a
struct that repeats every parameter, which has to follow each change of them.

```ts
schema: {
  types: {
    Side: { enum: ['a', 'b'] },
    Version: { struct: { name: 'string', sound: 'preset' } },
  },
  state: {
    compareSide: { type: 'Side', default: 'a' },
    compareOther: { type: 'preset?', default: null },
    slots: { type: 'preset[]', maxLength: 8, default: [] },
    versions: { type: 'Version[]', maxLength: 16, default: [] },
  },
},
```

`soundor:presets` makes the values and sets them:
[`capture()`](/docs/api/presets#presets-as-values) returns the current sound,
`read(ref)` a preset's, and `apply(value)` sets one. See the
[A/B recipe](/docs/api/presets#ab-compare).

```ts
state.slots.set((slots) => [...slots, presets.capture()]);
state.slots.get()[0]?.parameters.gain; // typed, as the plugin declares it
```

- **It is ordinary state otherwise**: saved with the project, recorded in
  History when an edit asks, equal by value, with any
  [lifetime](#lifetimes).
- **A value is complete.** `set()` fills what a value lacks with its default,
  and refuses a parameter or a field presets do not carry, a value of the wrong
  type and one of another schema version.
- **Presets cannot carry it.** `preset: true` on a field that holds a preset, in
  a list or a struct too, is a config error, as a preset would then hold
  itself. `false` and `'reset'` work as for any field.
- **The processor cannot read it**: `audio: true` is an error. It reads the
  parameters and state `apply()` sets.
- **Its default holds no preset**: use `'preset?'` with `null`, or an empty
  list. A struct member an older project lacks becomes the plugin's defaults.
- **It is state only**: [native methods and events](/docs/api/native) cannot
  take or return one. The Rust controller reads and writes it as
  [`PresetValue`](/docs/rust-controller#presets-as-values).
- **It is migrated on its own**, from the schema version it was saved with: see
  [Presets inside a project](/docs/schema-versions#presets-inside-a-project).
- **Keep it to a few.** Each value is as large as a preset file, and in the VST3
  runtime a change of any state field sends the whole state from the plugin's
  controller to its processor. A handful of slots is fine; a library belongs in
  [user presets](/docs/api/presets#user-presets).

## State the audio processor reads

A field declared with `audio: true` is also visible to the
[Rust audio processor](/docs/rust-processor), as `ctx.state` in `prepare()`
and `process()`. It stays an ordinary state field, with its own
lifetime, preset behavior and History, and written by the UI and native code
as before. A reset, by a preset or at the end of an editor session, reaches
the processor as any other change does.
`audio` defaults to `false`, and the processor cannot read a field without it:
`ctx.state.selected_tab` is a compile error.

```ts
schema: {
  types: { FftSize: { enum: ['fft2048', 'fft4096', 'fft8192'] } },
  state: {
    selectedTab: { type: 'int32', default: 0 }, // the UI's own
    processingMode: { type: 'int32', default: 0, audio: true },
    fftSize: { type: 'FftSize', default: 'fft4096', audio: true },
    pattern: { type: 'int32[]', default: [60, 64, 67], audio: true, maxLength: 128 },
  },
},
```

```rust
fn process(&mut self, ctx: &mut ProcessContext) {
    let mode = ctx.state.processing_mode; // i32
    let size = match ctx.state.fft_size { // soundor::types::FftSize
        FftSize::Fft2048 => 2048,
        FftSize::Fft4096 => 4096,
        FftSize::Fft8192 => 8192,
    };
    let pattern: &[i32] = &ctx.state.pattern; // up to 128 steps
    // ...
}
```

- **Types.** A number (`int8` … `uint64`, `float32`, `float64`), a `boolean` or
  an enum, or an array of them with a `maxLength`. Strings, structs, presets,
  nullable values (a nullable enum too) and arrays without `maxLength` cannot be audio
  state.
- **Enums** arrive as the type the controller has, from `soundor::types`. The
  processor gets a value as its index in the config's list, but only within one
  build: projects and presets save its name, so adding or reordering values
  does not break them.
- **`maxLength`** is an array's capacity, from 1 to 1048576, not its length.
  Every value of the field is checked against it, from any path (a set, a
  restored project, a factory preset, History), and a longer one is refused
  like any invalid value. The processor's storage is allocated for it. Any
  array field may declare a `maxLength`; only `audio: true` requires it.
  In Rust, an array is a `StateArray<T, N>`, which reads as a `&[T]` of the
  current length.
- **When changes arrive.** A change reaches the processor at the start of its
  next block. A block sees one snapshot from start to end, never one changing
  or partly written. Changes made between two blocks are coalesced: the block
  sees the latest.
- **Coherent across fields.** Every change publishes all the audio fields as
  they are committed, so fields written together (one transaction, one
  restore, one preset, one undo) reach the same block together.
- **Real-time safe.** Reading `ctx.state` takes no lock, allocates nothing and
  copies nothing: the runtime hands the processor a snapshot it prepared off
  the audio thread. In the VST3 runtime, a change of an audio field is encoded
  off the audio thread and reaches the processor as a message, which it takes
  into a preallocated buffer. In the Web runtime, the page posts the snapshot to the AudioWorklet,
  which writes it into the processor's memory between render quanta.
- **Size.** All audio fields together may take up to 8 MiB.

## JavaScript

```ts
import { state } from 'soundor:state';

state.sessionNote.get(); // string | null
state.sessionNote.set('Vocal take 3');
state.bands.set((current) => [
  ...current,
  { frequency: 1000, gain: -3, q: 1.2 },
]);

const stop = state.sessionNote.subscribe((value) => console.log(value));
const stopRestored = state.onRestored((report) => {
  if (report.replaced.length > 0) showNotice('Some settings were reset');
});
// On cleanup:
stop();
stopRestored();
```

Reads and writes are synchronous. Writes copy and validate their input.
Read values are deeply frozen; repeated reads return the same object until
its value changes. Replace arrays and structs with `set()` to change them.
Equality is structural: struct fields and array elements are compared by
value, arrays in order. Writing an equivalent value does not notify.

Subscriptions receive changed field values and return an unsubscribe function.
In the VST3 runtime, notifications from both JavaScript and native writes are
queued in write order and delivered on the editor's next tick, like
parameter notifications. Web writes notify synchronously. Subscriber exceptions
are reported without preventing other subscribers from running.

Restoration installs every state field before delivering field notifications;
`onRestored` follows those notifications, including when all values were equal,
and receives the restore's [report](#restore-reports). Reads always return the
current store, which may include subsequent writes. No event is replayed for an
editor opened after restoration: its initial reads already return the saved
values, and `state.lastRestore()` returns the report (null when nothing was
restored). Restoration never creates an editor or starts Hermes. Initial Web
hydration completes before application modules run; read initial values
normally rather than waiting for an initial restoration event.

In React, use [`useStateValue`](/docs/hooks/use-state-value):

```tsx
import { Text, useStateValue } from '@soundor/react';
import { state } from 'soundor:state';

export function PresetName() {
  const name = useStateValue(state.sessionNote);
  return <Text>{name ?? 'No note'}</Text>;
}
```

## Editing gestures

Gestures are optional. `set()` works normally without them. Use a gesture to
mark a continuous user interaction, such as dragging an EQ band:

```ts
state.bands.beginGesture();
try {
  state.bands.set(updatedBands);
} finally {
  state.bands.endGesture();
}
```

Writes apply immediately and retain their usual notifications and persistence.
Gestures do not buffer writes or create History entries. A gesture describes the
lifetime of a user interaction; it does not decide whether it is undoable.

|                           | Parameter gesture    | State gesture |
| ------------------------- | -------------------- | ------------- |
| Defines editing lifecycle | Yes                  | Yes           |
| Updates immediately       | Yes                  | Yes           |
| DAW automation gesture    | Yes, where supported | No            |
| Creates History entry     | Not yet              | Not yet       |
| Future History grouping   | Yes                  | Yes           |

Nested begins form one logical interaction: only the first begin and final end
are outer boundaries. Each field has its own lifecycle. Extra or unmatched ends
are ignored, and gestures containing no writes are valid. Closing or reloading
the editor clears that UI session's unfinished gestures without changing state.
Native processor gestures survive editor closure. Restoration clears all active
gestures before notifying state subscribers, without replaying gesture boundaries.
Gesture metadata is never saved. Cleanup of an older editor cannot close a new
editor's gesture after restoration.

`useStateValue(state.bands)` still returns the value. React event handlers can
call `state.bands.beginGesture()`, `set()` and `endGesture()` directly. No History
options, transactions or rollback are provided yet.

## Native code

The plugin's [Rust controller](/docs/rust-controller) reads and writes the same
fields, on the control thread, with the same validation, gestures and History;
the processor reads the fields declared with `audio: true` as `ctx.state` (see
[above](#state-the-audio-processor-reads)). State access from the controller is
control-thread work, never real-time safe.

## Saving and restoration

The VST3 runtime saves parameters and persistent state as one snapshot, the component's
state, associated with the DAW's plugin slot. A duplicated track gets an
independent instance with copied values. No instance id is serialized.

Soundor computes every restored value before changing any (see
[Snapshot compatibility](#snapshot-compatibility) for a snapshot that no longer
fits). It then replaces the parameters and the persistent state, notifies the subscribers,
and tells the host to read the parameters back. A host's restore does not mark its project
modified; a change the UI or the controller makes does. Instance and editor
state is never in a snapshot: a restore ignores a value an older one holds.
What becomes of the instance's current value is the field's `preset`:

| State field                           | After a restore      |
| ------------------------------------- | -------------------- |
| Persistent, whatever its `preset`     | the snapshot's value |
| Instance or editor, `preset: 'reset'` | its default          |
| Instance or editor, without it        | the value it had     |

So a band solo ends when the host loads one of its own presets, as it does
with the plugin's. A host's undo may restore the plugin's state too, and ends
it as well. The resets are part of the restore: subscribers and the audio
processor get them with the restored values, before `onRestored` and the
controller's `restored`. They make no History entry and do not mark the
project modified. A restore that fails resets nothing.

Parameters can still change through host automation during a save or restore;
VST3 does not provide atomic visibility across multiple host parameters.
Soundor does not add locks to parameter processing or the audio callback.

## Web standalone persistence

The Web runtime uses one application context and one parameter/state store.
It hydrates from IndexedDB before loading native/audio/UI application modules,
then debounces automatic saves by 100 ms. UI bundle reloads retain the host
context. Browser reloads and application restarts hydrate the saved snapshot.
IndexedDB is namespaced by the config's stable `plugin.id` and browser origin;
unrelated applications should use different IDs. Storage errors are reported
while live in-memory values remain usable. A browser that denies storage starts
from defaults. Very recent writes can be lost if the browser terminates before
a debounced save completes.

The object returned by `startSoundorWebHost()` exposes `reset()` to restore and
save both parameter and state defaults. Instance and editor state is never written to IndexedDB. `dispose()` requests a final save.
Applications do not need multi-instance management or persistent instance IDs.

## Snapshot compatibility

Version 1 is UTF-8 JSON:

```json
{
  "version": 1,
  "kind": "project",
  "schema": 2,
  "plugin": { "id": "com.acme.equalizer", "version": "1.4.0" },
  "preset": { "source": "factory", "id": "warm", "name": "Warm" },
  "parameters": { "gain": 0.5 },
  "state": { "bands": [] }
}
```

- `kind` is `project` for an instance's state, which hosts save in their
  projects and their own presets; a document without one is a project. A
  `preset` document is one of the plugin's preset files, which holds only
  what presets carry: restoring one as an instance is refused.
- `schema` is the plugin's [`schema.version`](/docs/schema-versions) when the
  document was written; a document without it is schema version 1.
- `plugin` names the plugin and the release that wrote it.
- `preset` is the [selected preset](/docs/api/presets#the-selection), `null`
  for none. A document without one (written before the selection was saved)
  selects the first factory preset its values match.

Parameters use
plain numbers, booleans and choice strings. State follows its declared shape;
64-bit integers use canonical decimal strings on the wire to retain every bit.
A [`preset`](#presets-as-state) value is a preset document, with its own `kind`
and `schema`.
Null remains null. Save output uses stable generated field order and native
precision. Whitespace and object property order have no semantic meaning.

A snapshot saved by an earlier release of the plugin may no longer fit its
declarations: a parameter was removed, a range narrowed, a struct gained or lost
a member. Such a snapshot loads as far as it can, by the same rules in every
runtime:

| The snapshot has                                                               | Restored as                                                                                        |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| An unknown parameter, state field or struct member                             | ignored                                                                                            |
| A missing parameter or state field                                             | its default                                                                                        |
| A missing struct member                                                        | its type's zero value: `false`, `0`, `''`, an enum's first value, `null`, `[]` or a struct of them |
| A number out of range                                                          | clamped                                                                                            |
| A parameter's number off its step grid                                         | snapped                                                                                            |
| A fraction for an integer type                                                 | rounded, half up                                                                                   |
| An unknown choice or enum value                                                | the default                                                                                        |
| A value of the wrong type, or a string with a NUL character or invalid Unicode | the default (inside a struct or an array: the zero value)                                          |
| An array longer than its `maxLength`                                           | truncated                                                                                          |
| A value for state that is no longer persistent                                 | ignored                                                                                            |
| Envelope keys this version does not know                                       | ignored                                                                                            |

The values inside a [`preset`](#presets-as-state) are restored by the same rules,
one by one: a parameter that no longer fits takes its default there, and the
rest of the preset, and the other ones, are kept.

Only a document that is not a Soundor snapshot is rejected: not JSON, not an
object, another `version`, a `schema` that is not an integer from 1, a `kind`
other than `project` (a preset document, or one this version does not know),
`parameters` or `state` that is not an object, or one over the limits below.

A document of an older schema version is first rewritten by the plugin's Rust
[`migrate`](/docs/schema-versions#migrate) function, when it has one. One of a
newer schema version, saved by a later release, loads as far as it can, and
saving returns it as it was until the first edit. The previous live values then remain intact, and
the failure is logged.

Renaming a field creates a new field with its default, and the old value is
ignored. What each kind of change does to saved state, and to automation,
is in [Compatibility after release](/docs/compatibility).

### Restore reports

Each restore says what it replaced and ignored:

```ts
interface RestoreReport {
  readonly savedVersion: number; // the document's schema version (1 without one)
  readonly currentVersion: number; // the plugin's schema.version
  readonly newer: boolean; // savedVersion > currentVersion
  readonly migrated: boolean; // migrate() rewrote it first
  readonly migrationError?: string; // why migrate() failed, when it did
  readonly preserved: boolean; // saving returns it as it was, until the first edit
  /** Values that were clamped, snapped, rounded, truncated or defaulted. */
  readonly replaced: readonly { path: string; reason: RestoreReason }[];
  /** Parameters, state fields and struct members the plugin does not declare or no longer saves. */
  readonly ignored: readonly string[];
}
```

Paths name the value: `parameters.gain`, `state.bands[2].gain`, and inside a
preset `state.slots[1].parameters.gain`. A reason is one
of `'missing'`, `'wrong type'`, `'out of range'`, `'off the step grid'`,
`'not an integer'`, `'unknown value'`, `'too long'`, `'invalid string'` and
`'not migrated'` (a [preset](#presets-as-state) of an older schema that
`migrate` failed on, read as it was saved). A
snapshot that fits has both lists empty.

The report goes to `state.onRestored` listeners, `state.lastRestore()` returns
the last one, and in React [`useLastRestore(state)`](/docs/hooks/use-last-restore)
re-renders with it. The [Rust controller](/docs/rust-controller) receives it in
`Controller::restored`, with the values already in place, to repair what
matters.

Test restoring snapshots earlier releases saved with Testing Library's
`testState.restore(document)`, which returns the report.

Snapshots are limited to 8 MiB, nesting to 64 levels and each array to 100,000
elements, however many values a snapshot holds in all. Keep application state modest; use file APIs for large assets.
Saving does not invoke restoration callbacks.

All mutations go through the store's setter/replacement path. History,
transactions and undo/redo are separate future features;
no `history` hook option exists in this API.

## Functional setters

A JavaScript field's `set()` accepts a direct value or a synchronous updater:

```ts
state.counter.set((current) => current + 1);
state.bands.set((current) => [...current, newBand]);
```

The updater runs once against the latest immutable store value, rather than the
value captured by a React render. Sequential calls see each preceding write,
and `get()` reflects a successful write immediately. Returned arrays and structs
are validated, detached and deeply frozen. Equivalent values do not notify.
Exceptions propagate without committing a value; async callbacks, thenables and
invalid results are rejected.

State setters create no automatic gesture. State gestures remain optional,
explicit Soundor editing boundaries and never automate the host. Subscription,
saving and restoration behavior is the same for direct and functional updates.

## Undo and redo

Pass `{ history: true }` to a setter for one undo entry, or
`{ history: { label: 'Edit' } }` to `beginGesture()` to group a continuous edit.
[History](/docs/api/history) also provides synchronous buffered
transactions across parameters and state. Recording remains opt-in.
Editor state is [never recorded](/docs/api/history#state-that-is-not-saved).
