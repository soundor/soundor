---
title: useAudition
description: The preset being auditioned, its name and values, or null while the plugin's own settings play, re-rendering the component when that changes.
---

```ts
function useAudition(presets: AuditionSource): Audition | null;

interface Audition {
  readonly ref: PresetRef | null; // null for a plain value
  readonly name: string | null; // the preset's, or the one it was started with
  readonly value: PresetValue; // what plays
}
```

`useAudition(presets)` returns what is being
[auditioned](/docs/api/presets#audition), or `null` when the plugin's own
settings play. It re-renders the component when an audition starts, plays
something else or ends, also when it ends by itself: a load, an edit, a
restored project.

```tsx
import { Pressable, Text, useAudition, View } from '@soundor/react';
import { presets } from 'soundor:presets';

function AuditionBar() {
  const audition = useAudition(presets);
  if (audition === null) return null;
  return (
    <View>
      <Text>Listening to {audition.name ?? 'a preset'}</Text>
      <Pressable onPress={() => presets.audition.stop()}>
        <Text>Stop</Text>
      </Pressable>
    </View>
  );
}
```

- **Show that an audition plays.** The controls keep showing the plugin's own
  settings, which are not what is heard.
- **It is not the selection.** Auditions leave
  [`usePresetSelection`](/docs/hooks/use-preset-selection) as it is, and
  components that only show the selection do not re-render.

It takes `presets` from [`soundor:presets`](/docs/api/presets), as
`usePresetSelection` does. It reads `presets.audition.get()` and
`subscribe()`, which code outside React can use directly.
