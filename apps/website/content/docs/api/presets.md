---
title: 'soundor:presets'
description: 'Config-defined factory presets, what they carry, host programs, and synchronous loading with opt-in undo/redo.'
---

Factory presets are declared in `soundor.config.ts`. JavaScript, native
processing and host program selectors use the same catalog. A preset holds
the sound: loading one writes what presets carry and leaves the rest of the
plugin (view settings, selections, A/B slots, bypass) as it is.

## What presets carry

|                                         | In presets      | Declare                          |
| --------------------------------------- | --------------- | -------------------------------- |
| Parameters                              | yes, by default | `preset: false` to leave one out |
| The bypass parameter (`role: 'bypass'`) | never           |                                  |
| Read-only parameters (meters, outputs)  | never           |                                  |
| State fields                            | no, by default  | `preset: true` to put one in     |

```ts
parameters: {
  gain: { type: 'float32', min: 0, max: 1, default: 0.5 },          // in
  solo: { type: 'boolean', default: false, access: 'manual', preset: false }, // out
  bypass: { type: 'boolean', default: false, role: 'bypass' },       // out
},
state: {
  zoom: { type: 'float32', default: 1 },                             // out
  pattern: { type: 'int32[]', default: [], audio: true, maxLength: 16, preset: true }, // in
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

Files referenced by state are not embedded or loaded by this API.

## JavaScript

```ts
import { history } from 'soundor:history';
import { presets } from 'soundor:presets';

const factory = presets.factory.list(); // frozen [{ id, name }, ...]
presets.factory.load('warm', { history: { label: 'Load Warm' } });

const selection = presets.getSnapshot();
// { factoryId: 'warm', modified: false }

const unsubscribe = presets.subscribe(() => {
  console.log(presets.getSnapshot());
});

history.undo();
history.redo();
unsubscribe();
```

`load()` is synchronous and returns `void`; an unknown id throws. It uses the
existing parameter and state setters, including host parameter notifications.
It does not invoke project restoration or the application's `stateRestored()`
hook. There is no second parameter/state store.

`getSnapshot()` returns a stable immutable object. `factoryId` is the selected
factory identity, or `null` for custom content. `modified` compares what
presets carry with that factory preset; anything else (read-only outputs,
bypass, state outside presets) does not mark a preset modified. Returning the
values to the preset's clears the flag.

Subscriptions report selection/modified changes, not every parameter change,
and do not call immediately. Unsubscribe when a consumer is destroyed. Native
UI notifications arrive through the normal runtime dispatch; native C++
subscriptions are delivered on the message thread and coalesce between ticks.

## History

Recording is opt-in. One recorded load groups the parameters, the state
fields presets carry and the selection into one entry. An unrecorded load
still applies the preset together and invalidates redo if it changes values.

```ts
history.transaction('Load Warm and Adjust Gain', () => {
  presets.factory.load('warm');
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

function FactoryPresets() {
  const selection = usePresetSelection(presets);
  return (
    <View>
      <Text>
        {selection.factoryId ?? 'Custom'}
        {selection.modified ? ' *' : ''}
      </Text>
      {presets.factory.list().map((preset) => (
        <Pressable
          key={preset.id}
          onPress={() => presets.factory.load(preset.id, { history: true })}
        >
          <Text>{preset.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}
```

## The Rust controller

The plugin's [Rust controller](/docs/rust-controller) reaches the same catalog:
it can load a factory preset and read the selection, on the control thread,
with the same History options. Snapshot checks run on the control thread,
never in the audio callback; the processor reads its parameters as usual.

## DAW programs and saved presets

When the catalog is nonempty, the VST3 runtime makes it the root unit's
program list. A host supporting plugin program lists can show their names and
load them, and shows the one the UI, the controller or History selected.
Program order follows config order; preserve it after release where hosts
store program indices.

Host program changes do not create local History entries. They are not sample-accurate MIDI program changes. Host UI presentation varies.

A DAW can save and restore plugin state using its normal preset system,
including VST3 preset files. The Soundor snapshot format is unchanged. Accepted
restoration clears local History and infers the first factory entry whose
values match what presets carry; otherwise the selection is Custom. Host preset filenames
are not assumed to be available to the plugin.

This API does not enumerate a DAW's preset files, generate/install `.vstpreset`
files, or save user presets. Those are separate storage/distribution features.
The Web and simulated runtimes use the same catalog and loading/history semantics.
The [Web runtime's host](/docs/web-runtime#the-host-ui) has a program selector
of its own, in its panel, which loads presets as a DAW's does: without a
History entry, and showing the one the UI, the controller or History selected.
