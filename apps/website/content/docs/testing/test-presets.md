---
title: 'testPresets'
description: "The user's preset files in a test: read what the plugin saved, and give it files another instance or an earlier release wrote."
---

```ts
testPresets.files(): Record<string, string>;
testPresets.write(id: string, text: string | null): Promise<void>;
testPresets.revealed(): number;
```

In a test, the user's [preset files](/docs/api/presets#user-presets) are in
memory, empty at first: `presets.save()` writes there, and nothing reaches
the real preset folder.

- **`files()`** returns every file's text by id: the preset's name made a
  file name, without the extension.
- **`write(id, text)`** writes a file, or removes it with `null`, as another
  instance would, and lets the plugin read the files again. Await it.
- **`revealed()`** counts the calls to `presets.reveal()`.

```tsx
import { presets } from 'soundor:presets';

test('saves the preset the user names', async () => {
  await render(<App />);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(JSON.parse(testPresets.files()['Init 2']!)).toMatchObject({
      kind: 'preset',
      name: 'Init 2',
    }),
  );
});

test('lists a preset an earlier release saved', async () => {
  await testPresets.write('Old', oldPreset);
  expect(presets.list().map((preset) => preset.name)).toContain('Old');
});
```

An [audition](/docs/api/presets#audition) changes no setting, so assert on what
plays: `presets.audition.get()`, and that the parameters stayed as they were.

Keep a preset file each release saved as a fixture, as you keep its
projects: `write` it, then check what loading it does.
