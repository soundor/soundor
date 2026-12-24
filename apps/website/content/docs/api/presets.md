---
title: 'soundor:presets'
description: "The plugin's presets: what they carry, factory presets and their metadata, the user's preset files, loading with opt-in undo/redo, listening to one without loading it, and the selection saved with the instance."
---

Presets are the plugin's own: JavaScript and the Rust controller use the same
list, loads and selection, in every runtime. A preset holds the sound:
loading one writes what presets carry and leaves the rest of the plugin (view
settings, selections, A/B slots, bypass) as it is.

Each preset is named by a ref, `{ source, id }`: its source, `'factory'` (the
config's, built into the plugin) or `'user'` (the user's files), and its id
there. Never by its name: a factory preset and a user preset can share one.

## What presets carry

|                                                        | In presets      | Declare                                       |
| ------------------------------------------------------ | --------------- | --------------------------------------------- |
| Parameters                                             | yes, by default | `preset: false` or `'reset'` to leave one out |
| The bypass parameter (`role: 'bypass'`)                | never           |                                               |
| Read-only parameters (meters, outputs)                 | never           |                                               |
| Persistent state fields                                | no, by default  | `preset: true` to put one in                  |
| [Instance and editor state](/docs/api/state#lifetimes) | never           | `preset: 'reset'` to reset it with each load  |

```ts
schema: {
  parameters: {
    gain: { type: 'float32', min: 0, max: 1, default: 0.5 },          // in
    solo: { type: 'boolean', default: false, access: 'manual', preset: false }, // out
    bypass: { type: 'boolean', default: false, role: 'bypass' },       // out
  },
  state: {
    zoom: { type: 'float32', default: 1 },                             // out
    pattern: { type: 'int32[]', default: [], audio: true, maxLength: 16, preset: true }, // in
  },
},
```

Leave a parameter out when it is not part of the sound: a listening aid such
as solo, or an editing mode. Put a state field in when it is part of the sound
but cannot be a fixed set of parameters: a step pattern, a curve, a table, a
modulation matrix. `audio: true` does not put a field in presets; the two
answer different questions.

### Preset behaviors

`preset` says what a preset does with a parameter or a state field:

| `preset`  | Saved in presets | Loading one                          | Default for |
| --------- | ---------------- | ------------------------------------ | ----------- |
| `true`    | yes              | sets it, to its default when omitted | parameters  |
| `false`   | no               | leaves it as it is                   | state       |
| `'reset'` | no               | sets it to the config's default      |             |

```ts
schema: {
  parameters: {
    drive: { type: 'float32', min: 0, max: 1, default: 0.2 },                    // the sound
    outputGain: { type: 'float32', min: -24, max: 24, default: 0, preset: false }, // the user's level
    trim: { type: 'float32', min: -12, max: 12, default: 0, preset: 'reset' },   // starts over
  },
  state: {
    soloBand: { type: 'int32', default: -1, audio: true, lifetime: 'editor', preset: 'reset' },
  },
},
```

- **A reset happens once per successful load**, of any preset, also of the one
  already selected. It is part of the load: observers see the preset's
  values and the resets together, before the controller's `preset_loaded`. A
  load that failed resets nothing, nor does saving, listing, undo or redo.
- **Restoring a project resets instance and editor state only.** It has the
  value of every parameter and persistent field, and sets those (see
  [Saving and restoration](/docs/api/state#saving-and-restoration)).
- **It is not a lock.** The value is free to change right after. Automation is
  not touched: when the host plays automation for a parameter, its next
  value replaces what the load set, whether by a preset's value or a reset.
- **`preset` is only about presets.** The project saves every parameter and
  every persistent field as before; the parameter's id, automation, range and
  text do not change.
- **A value in an older preset file** for something presets no longer carry is
  ignored: `false` keeps the current value, `'reset'` sets the default. The file
  is not changed.
- **`preset: true` on instance or editor state** is a config error.

Declare the behavior instead of resetting values in the controller's
`preset_loaded`: what that hook changes is a new edit after the load, with
its own notifications and outside the load's History entry.

## Declare factory presets

```ts
presets: [
  { id: 'init', name: 'Init' },
  {
    id: 'warm',
    name: 'Warm',
    parameters: { gain: 0.75 },
    state: { pattern: [0, 3, 7] },
    metadata: { author: 'Acme', category: 'Pads', tags: ['soft'] },
  },
],
```

`id` is a stable identifier; `name` is a display name. What presets carry and
an entry omits uses its config default, so each entry resolves to a complete
preset of the plugin's sound, and nothing else. An entry that sets a parameter
or state field presets do not carry is an error naming the flag it lacks.
Unknown fields, invalid values, values off a parameter's step grid, duplicate
ids, and oversized presets are rejected before generation.
`defineSoundorConfig()` also checks keys and value types when authoring the
config.

`metadata` is the plugin's own information about a preset: any JSON object of
at most 16 KiB (an author, a category, tags, a description). Soundor stores
and returns it and gives it no meaning; `{}` when an entry has none.

Files referenced by state are not embedded or loaded by this API.

## JavaScript

```ts
import { history } from 'soundor:history';
import { presets } from 'soundor:presets';

const list = presets.list();
// frozen [{ ref: { source: 'factory', id: 'init' }, name: 'Init', metadata: {} }, ...]
presets.load(
  { source: 'factory', id: 'warm' },
  { history: { label: 'Load Warm' } },
);

const selection = presets.getSnapshot();
// { selected: { source: 'factory', id: 'warm' }, name: 'Warm', modified: false, missing: false }

const unsubscribe = presets.subscribe(() => {
  console.log(presets.getSnapshot());
});

history.undo();
history.redo();
unsubscribe();
```

`list()` returns every preset, the factory ones in the config's order first.
It is frozen, and the same array until the list changes.

`load()` is synchronous and returns `void`; a ref that is not in the list
throws. It uses the existing parameter and state setters, including host
parameter notifications. It does not invoke project restoration or the
application's `stateRestored()` hook. There is no second parameter/state
store.

Subscriptions report changes of the selection, its modification and the
list, not every parameter change, and do not call immediately. Unsubscribe
when a consumer is destroyed. Native UI notifications arrive through the
normal runtime dispatch; native C++ subscriptions are delivered on the
message thread and coalesce between ticks.

## Presets as values

A preset can also be a value, which the plugin keeps where it wants:

| Method                   | What it does                                                           |
| ------------------------ | ---------------------------------------------------------------------- |
| `capture()`              | Returns what presets carry as it is now, with the selected preset.     |
| `read(ref)`              | Returns a factory or user preset's values, without loading it.         |
| `apply(value, options?)` | Sets a value, as `load()` sets a preset. `options` are `load()`'s own. |

```ts
import { presets, type PresetValue } from 'soundor:presets';

const before: PresetValue = presets.capture();
before.parameters.gain; // typed: only what presets carry
const warm = presets.read({ source: 'factory', id: 'warm' });
presets.apply(before, { history: { label: 'Back to before' } });
```

- **Keep one in state** of type [`preset`](/docs/api/state#presets-as-state), and
  it is saved with the project.
- **A value is a preset document**, complete, detached and deeply frozen. It
  holds only what presets carry: bypass, `preset: false` and `'reset'` things
  are not in it.
- **`apply()` follows `load()`**: what a value lacks goes to its default, what is
  declared `preset: 'reset'` is reset, and the whole is one History entry when
  recorded. A value of another plugin schema, or one with something presets do
  not carry, throws and changes nothing.
- **It remembers the selection.** `apply()` selects the preset that was selected
  at `capture()`, and `modified` is computed from its values as always, so
  side B can be "Warm ●" while side A is "Init". A value from `read()` selects
  its preset.
- **It is not a load** of a preset: the controller's `preset_loaded` does not
  run.

### A/B compare

The current settings are one side; state holds the other:

```ts
// soundor.config.ts
schema: {
  types: { Side: { enum: ['a', 'b'] } },
  state: {
    compareSide: { type: 'Side', default: 'a' },
    compareOther: { type: 'preset?', default: null }, // null: the same as this one
  },
},
```

```ts
import { history } from 'soundor:history';
import { presets } from 'soundor:presets';
import { state } from 'soundor:state';

export function switchSides() {
  const next = state.compareSide.get() === 'a' ? 'b' : 'a';
  history.transaction(`Switch to ${next.toUpperCase()}`, () => {
    const current = presets.capture();
    const other = state.compareOther.get();
    if (other) presets.apply(other);
    state.compareOther.set(current);
    state.compareSide.set(next);
  });
}

/** Makes the other side the same as this one. */
export function copyToOther() {
  state.compareOther.set(presets.capture(), { history: { label: 'Copy A/B' } });
}
```

The transaction makes a switch one undo step, and both sides are saved with the
project. Loading a preset changes the side that plays and leaves the other, as
`compareOther` is not in presets.

### Slots and versions

```ts
// slots: { type: 'preset[]', maxLength: 8, default: [] }
state.slots.set((slots) => [...slots, presets.capture()], { history: true });

// versions: { type: 'Version[]', maxLength: 16, default: [] },
// with Version: { struct: { name: 'string', sound: 'preset' } }
state.versions.set((all) => [...all, { name, sound: presets.capture() }]);
presets.apply(state.versions.get()[0]!.sound, { history: true });
```

These belong to the project. What the user should find in every project is a
[user preset](#user-presets).

## Audition

A user choosing a preset wants to hear it first. An audition plays a preset
without loading it: only the processing gets its values, and the plugin's
settings stay as they are.

```ts
presets.audition.start({ source: 'factory', id: 'warm' }); // plays it
presets.audition.start({ source: 'factory', id: 'init' }); // plays this one instead
presets.audition.start(state.compareOther.get()!, { name: 'B' }); // or a value
presets.audition.stop(); // the plugin's own settings again
```

| Method                   | What it does                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start(ref)`             | Plays a preset of the list. One that is not in it throws, and what plays goes on.                                                                          |
| `start(value, options?)` | Plays a [value](#presets-as-values). `name` in `options` is what your UI calls it.                                                                         |
| `stop()`                 | Plays the plugin's own settings, as they are by now.                                                                                                       |
| `get()`                  | What plays, `{ ref, name, value }`, or `null`. `ref` is `null` for a value. In React, [`useAudition(presets)`](/docs/hooks/use-audition).                  |
| `subscribe(listener)`    | Reports that an audition started, plays something else or ended, also by itself. Does not call immediately; returns a function which removes the listener. |

**What plays** is what `load()` would set, by the
[preset behaviors](#preset-behaviors): the preset's value, or the default it
omits, for `preset: true`, and the default for `'reset'`. Bypass and what is
declared `preset: false` play the plugin's own values, and follow them.

**What stays the plugin's own** is everything else that reads settings: the
controls, `get()`, the host's parameters and automation, saved projects and
presets, `capture()`, the selection, `modified` and History. A project saved
during an audition holds the plugin's settings, and `save()` saves those, not
what is heard. After `stop()` there is nothing to undo.

The Rust processor needs no code for it: `ctx.params` and `ctx.state`
[have the auditioned values](/docs/rust-processor#auditions). A processor that
gets more than those from the controller, such as a file the state names, needs
the controller's [`audition_changed`](/docs/rust-controller#auditions).

### When it ends

An audition needs an open editor; without one, `start()` throws. Besides
`stop()`, the runtime ends it when:

- a preset is loaded, or a value applied. Loading the preset that plays goes
  from one to the other without the old settings being heard between them;
- the user edits a value it replaces, or undoes or redoes such an edit: they
  hear what they change. Any other edit leaves it playing;
- the editor that started it closes, even with another one open; one the
  controller started ends with the last editor;
- a project is restored;
- its user preset is deleted. An overwritten one goes on with its new values.

Host automation, bypass and what the Rust controller sets do not end it.

### Rendering

An offline render ignores auditions: it plays the plugin's own settings. A
host that bounces in real time does not say so, and what it records is what is
heard: stop the audition first. Closing the editor does that too.

### A preset browser

A press plays a preset, a second one loads it, and leaving the browser goes
back to the plugin's own settings:

```tsx
import { Pressable, Text, useAudition, View } from '@soundor/react';
import { useEffect } from 'react';
import { presets, type PresetRef } from 'soundor:presets';

const same = (a: PresetRef, b: PresetRef | null | undefined) =>
  a.source === b?.source && a.id === b.id;

function PresetBrowser({ onClose }: { onClose: () => void }) {
  const audition = useAudition(presets);
  useEffect(() => () => presets.audition.stop(), []);

  const load = (ref: PresetRef) => {
    presets.load(ref, { history: true }); // ends the audition
    onClose();
  };
  return (
    <View>
      {presets.list().map(({ ref, name }) => {
        const playing = same(ref, audition?.ref);
        return (
          <Pressable
            key={`${ref.source}:${ref.id}`}
            accessibilityState={{ selected: playing }}
            onPress={() => (playing ? load(ref) : presets.audition.start(ref))}
          >
            <Text>{playing ? `${name} (press again to load)` : name}</Text>
          </Pressable>
        );
      })}
      <Pressable onPress={onClose}>
        <Text>Cancel</Text>
      </Pressable>
    </View>
  );
}
```

Only the load is a History entry, however many presets the user listened to.
To hear the other side of an [A/B comparison](#ab-compare) without switching,
audition `compareOther`.

## The selection

`getSnapshot()` returns a stable immutable object:

| Member     | What it is                                                                                |
| ---------- | ----------------------------------------------------------------------------------------- |
| `selected` | The selected preset's ref, or `null` for none (custom).                                   |
| `name`     | Its name; for a missing preset, the name it was saved with. `null` with none selected.    |
| `modified` | Whether what presets carry differs from the preset's values.                              |
| `missing`  | The selected preset is not in the list any more. The values are still the instance's own. |

- **It is saved with the instance**, in the document hosts keep in their
  projects (`"preset"`), and restored exactly: a project whose view settings
  changed comes back with its preset, and a modified one comes back
  modified.
- **A missing preset** keeps its saved name: a user preset deleted or renamed
  elsewhere, a factory preset a later release removed. `modified` is false,
  as there is nothing to compare with.
- **`modified`** compares only what presets carry: read-only outputs, bypass,
  and parameters and state outside presets (`preset: false` or `'reset'`) do not
  mark a preset modified. Returning the
  values to the preset's clears the flag.
- **Older documents**, saved before the selection was, select the first
  factory preset whose values they match, else none.

## User presets

The user saves presets of their own, which every instance of the plugin
lists after the factory ones, in name order:

```ts
const mine = await presets.save({
  name: 'Vocal Air',
  metadata: { tags: ['vocal'] },
});
// { source: 'user', id: 'Vocal Air' }, now selected

await presets.overwrite(mine); // the current values, same name and metadata
const renamed = await presets.rename(mine, 'Vocal Air 2');
await presets.delete(renamed);
```

| Method                      | What it does                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `save({ name, metadata? })` | Saves what presets carry as a new user preset, and selects it. Resolves with its ref once written.                              |
| `overwrite(ref, details?)`  | Replaces a user preset's values with the current ones (and its `name` or `metadata`, when given), and selects it.               |
| `rename(ref, name)`         | Renames it; resolves with its new ref. The selection follows it.                                                                |
| `delete(ref)`               | Deletes it. Selected, it stays selected, `missing`.                                                                             |
| `export(ref)`               | Any preset as a file: `{ fileName, text }`, to download, attach or share.                                                       |
| `import(text)`              | Adds a file's text (an export, from any instance or runtime) as a user preset. Another plugin's file, or a project, is refused. |
| `reveal()`                  | Opens the preset folder in the system's file manager. In the browser it rejects with a `NotSupportedError`.                     |
| `refresh()`                 | Reads the files again, for changes made outside the plugin.                                                                     |

- **A user preset is a file**, one per preset, named after it: UTF-8 JSON
  with the plugin's extension (`.preset.json`, or the config's
  [`userPresets.extension`](/docs/cli/config#userpresets)). It holds only
  what presets carry, with its name and metadata, and is stamped with the
  plugin's id and release and the [schema version](/docs/schema-versions):
  `migrate` updates a file an earlier release wrote, and one that no longer
  fits loads as far as it can, as projects do.
- **Its id is its file name**, without the extension. A name with characters
  files cannot hold keeps its name, and its file replaces them (`A/B` is
  `A-B.preset.json`). A name another user preset has gets a number:
  `Warm 2`. A factory preset and a user preset can share a name; they are
  different presets.
- **Where:** natively, `Documents/<vendor>/<plugin name>/Presets` (`Soundor`
  as the vendor when the config names none), which the user can open,
  back up and share; on Linux, the documents folder is `XDG_DOCUMENTS_DIR`.
  In the browser, IndexedDB, per `plugin.id` and site.
- **Several instances** share them: what one saves, renames or deletes, the
  others list within a second (natively), or at once (another tab of the
  site). Writes are atomic: a file is replaced whole or not at all.
- **Files added by hand** (copied from another machine) are listed as they
  appear. A file of another plugin, a broken one, or a project is left
  out, with a warning in the log.
- **Saving, renaming and deleting** are not History entries: files are not
  undone. Loading a user preset is, as loading a factory preset.
- Factory presets are read-only: `overwrite`, `rename` and `delete` reject
  them.

## History

Recording is opt-in. One recorded load groups the parameters, the state
fields presets carry, what it resets and the selection into one entry, so one
undo returns all of them. Instance and editor state it resets is
[not in the entry](/docs/api/history#state-that-is-not-saved). An unrecorded load
still applies the preset together and invalidates redo if it changes values.

```ts
history.transaction('Load Warm and Adjust Gain', () => {
  presets.load({ source: 'factory', id: 'warm' });
  parameters.gain.set(0.8);
});
```

The outer transaction owns the entry and label. Getters see staged values;
observers see the complete committed preset. Validation/gesture conflicts
abort the load without partial writes. A failed preset operation poisons an
outer transaction even if its error is caught. Async callbacks are not allowed.
As with other History transactions, several audio-thread parameter atomics
are not guaranteed to change at the same sample.

## React

```tsx
import { Pressable, Text, usePresetSelection, View } from '@soundor/react';
import { presets } from 'soundor:presets';

function PresetBrowser() {
  const { name, modified } = usePresetSelection(presets);
  return (
    <View>
      <Text>
        {name ?? 'Custom'}
        {modified ? ' *' : ''}
      </Text>
      {presets.list().map((preset) => (
        <Pressable
          key={`${preset.ref.source}:${preset.ref.id}`}
          onPress={() => presets.load(preset.ref, { history: true })}
        >
          <Text>{preset.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}
```

## The Rust controller

The plugin's [Rust controller](/docs/rust-controller) reaches the same list,
loads and selection, on the control thread:

```rust
let list = ctx.presets.list()?; // Vec<Preset { preset, name, metadata }>
ctx.presets.load(&PresetRef::factory("warm"))?;
ctx.presets.load_recorded(&PresetRef::factory("warm"), "Load Warm")?;
let selection = ctx.presets.selection()?; // PresetSelection { selected, name, modified, missing }
let mine = ctx.presets.save("Vocal Air", None)?; // and overwrite, rename, delete, export
let sound = ctx.presets.capture()?; // and read(&preset): a PresetValue
ctx.presets.apply(&sound)?; // or apply_recorded(&sound, "label")
ctx.presets.start_audition(&mine)?; // or start_audition_value(&sound, Some("B"))
let playing = ctx.presets.audition()?; // Option<Audition { preset, name, value }>
ctx.presets.stop_audition()?;
```

A controller's user preset calls change the list at once; the file is
written by the time they return natively, and right after in the browser.
A controller cannot import files.

Its [`preset_loaded`](/docs/rust-controller#hooks) hook runs after each load,
whoever loaded the preset: not after a save, an undo or a restored project.
[`audition_changed`](/docs/rust-controller#auditions) runs when an
[audition](#audition) starts, changes or ends.

Snapshot checks run on the control thread, never in the audio callback; the
processor reads its parameters as usual.

## Host presets

A DAW's own presets (VST3 preset files, a host's preset menu) save and
restore the **whole instance**: every parameter and persistent state field,
whatever presets carry, including the selected preset. Loading one is like copying
the plugin from another project, so it also restores, for example, "Vocal
Presence ● modified" and the view settings it was saved with. Instance and
editor state declared `preset: 'reset'`, such as a band solo, goes back to its
default. A host preset is not one of the plugin's presets, and hosts do not
tell the plugin which file they loaded. Use the plugin's presets for presets.

Factory presets are not a host program list: the plugin's UI shows and loads
them. A program list identifies presets by index, shows only their names, and
presents them differently in every host. Without one, MIDI Program Change
reaches the plugin's [MIDI handler](/docs/midi) as any other message, and a
release may add, reorder and rename factory presets freely; their `id` is
what instances remember (see [Compatibility after release](/docs/compatibility)).

The Web and simulated runtimes use the same presets and loading/history
semantics. In tests, the user's preset files are in memory: a test reads
and writes them with Testing Library's [`testPresets`](/docs/testing/test-presets). The [Web runtime's host](/docs/web-runtime#the-host-ui) has a
preset selector of its own, in its panel, a development tool which loads
presets without a History entry, and shows the one the UI, the controller or
History selected.
