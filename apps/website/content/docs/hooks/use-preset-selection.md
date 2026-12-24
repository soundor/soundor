---
title: usePresetSelection
description: Which preset is selected, its name, and whether it was modified or is missing, re-rendering the component when any of them changes.
---

```ts
function usePresetSelection(presets: PresetsLike): PresetSelection;

interface PresetSelection {
  readonly selected: PresetRef | null; // null for none (custom)
  readonly name: string | null; // a missing preset's saved name
  readonly modified: boolean; // what presets carry differs from the preset
  readonly missing: boolean; // the preset is not in the list any more
}
```

`usePresetSelection(presets)` returns the [selection](/docs/api/presets#the-selection)
of the plugin's presets and re-renders the component when it changes: a
load, an edit of a value the preset controls, an undo or a restored state.

```tsx
import { Pressable, Text, usePresetSelection, View } from '@soundor/react';
import { presets } from 'soundor:presets';

function PresetBrowser() {
  const { name, modified, missing } = usePresetSelection(presets);
  return (
    <View>
      <Text>
        {name ?? 'Custom'}
        {modified ? ' *' : ''}
        {missing ? ' (missing)' : ''}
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

- **Load with `presets.load(ref)`**; it needs no hook. Pass
  `{ history: true }` to record the load as one undo entry.
- **To let the user listen first**, use [`useAudition`](/docs/hooks/use-audition).
- **Equal selections keep one snapshot**, so the component re-renders only
  when the selection changed.
- **A plugin without presets** has an empty list and a `null` selection.

It takes `presets` from [`soundor:presets`](/docs/api/presets), as
[`useParameter`](/docs/hooks/use-parameter) takes a parameter, instead of
importing the module itself: a plugin that shows no presets needs nothing
from it. It reads `getSnapshot()` and `subscribe()`, which code outside React
can use directly.
