---
title: 'soundor:presets'
description: 'The plugin's presets: what they carry, factory presets and their metadata, loading with opt-in undo/redo, and the selection saved with the instance.'
---

Presets are the plugin's own: JavaScript and the Rust controller use the same
list, loads and selection, in every runtime. A preset holds the sound:
loading one writes what presets carry and leaves the rest of the plugin (view
settings, selections, A/B slots, bypass) as it is.

Each preset is named by a ref, `{ source, id }`: its source, `'factory'` (the
config's, built into the plugin) or `'user'` (the user's files), and its id
there. Never by its name: a factory preset and a user preset can share one.

## What presets carry

|                                         | In presets      | Declare                          |
| --------------------------------------- | --------------- | -------------------------------- |
| Parameters                              | yes, by default | `preset: false` to leave one out |
| The bypass parameter (`role: 'bypass'`) | never           |                                  |
| Read-only parameters (meters, outputs)  | never           |                                  |
| State fields                            | no, by default  | `preset: true` to put one in     |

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
- **`modified`** compares only what presets carry: read-only outputs, bypass
  and state outside presets do not mark a preset modified. Returning the
  values to the preset's clears the flag.
- **Older documents**, saved before the selection was, select the first
  factory preset whose values they match, else none.

## History

Recording is opt-in. One recorded load groups the parameters, the state
fields presets carry and the selection into one entry. An unrecorded load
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
```

Snapshot checks run on the control thread, never in the audio callback; the
processor reads its parameters as usual.

## Host presets

A DAW's own presets (VST3 preset files, a host's preset menu) save and
restore the **whole instance**: every parameter and state field, whatever
presets carry, including the selected preset. Loading one is like copying
the plugin from another project, so it also restores, for example, "Vocal
Presence ● modified" and the view settings it was saved with. A host preset
is not one of the plugin's presets, and hosts do not tell the plugin which
file they loaded. Use the plugin's presets for presets.

Factory presets are not a host program list: the plugin's UI shows and loads
them. A program list identifies presets by index, shows only their names, and
presents them differently in every host. Without one, MIDI Program Change
reaches the plugin's [MIDI handler](/docs/midi) as any other message.

The Web and simulated runtimes use the same presets and loading/history
semantics. The [Web runtime's host](/docs/web-runtime#the-host-ui) has a
preset selector of its own, in its panel, a development tool which loads
presets without a History entry, and shows the one the UI, the controller or
History selected.
