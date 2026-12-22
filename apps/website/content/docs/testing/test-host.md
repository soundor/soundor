---
title: 'testHost'
description: 'Sets what the host reports in a test: its name, sample rate, transport; lists the pages it opened and the files it saved, and picks files for it.'
---

```ts
testHost.set(state: Partial<HostSnapshot>): void;
testHost.openedURLs(): readonly string[];
testHost.savedFiles(): readonly { name: string; data: Uint8Array }[];
testHost.answerSaveFile(answer: string | null | Error | Promise<…>): void;
testHost.answerOpenFiles(answer: readonly TestFileInit[] | null | Error | Promise<…>): void;
```

Merges `state` into the host's snapshot (`soundor:host`) and tells its
subscribers: a test's DAW name, sample rate, block size or transport.

```ts
testHost.set({ hostName: 'Test DAW', sampleRate: 96000 });
expect(screen.getByText(/Test DAW · 96000 Hz/)).toBeDefined();

testHost.set({
  transport: {
    playing: true,
    recording: false,
    looping: false,
    bpm: 120,
    timeSignature: { numerator: 4, denominator: 4 },
    ppqPosition: 8,
    barStartPpq: 8,
    timeInSeconds: 4,
    timeInSamples: 192000,
  },
});
```

## Opened pages

`openURL()` (`soundor:host`) opens nothing in a test: it checks the URL and
the user input as the runtimes do, and `testHost.openedURLs()` lists the
URLs it opened, in order, normalized as `URL` writes them.

```tsx
await render(<Link href="https://soundor.dev/docs">Docs</Link>);
await userEvent.setup().click(screen.getByRole('link', { name: 'Docs' }));
expect(testHost.openedURLs()).toEqual(['https://soundor.dev/docs']);
```

Input from `userEvent` (a click, a key, an accessibility action) allows one
page for 5 seconds of [virtual time](/docs/testing/advance-time); a call
without it rejects with a `NotAllowedError`, as in the runtimes.

## Saved files

[`saveFile()`](/docs/api/fs#savefile) (`soundor:fs`) shows no window and
writes nothing in a test: it checks its options and the user input as the
runtimes do, and the user saves under the suggested name.
`testHost.savedFiles()` lists the files, in order.

```tsx
await user.click(screen.getByRole('button', { name: 'Export' }));
const [file] = testHost.savedFiles();
expect(file?.name).toBe('Warm.json');
expect(new TextDecoder().decode(file?.data)).toBe('{"gain":0.5}');
```

`testHost.answerSaveFile()` says before what the user does instead in the
next window: the name they save under, `null` when they cancel, or an error
`saveFile()` rejects with. A promise keeps the window open until it settles.

```tsx
testHost.answerSaveFile(null);
await user.click(screen.getByRole('button', { name: 'Export' }));
expect(testHost.savedFiles()).toEqual([]);

testHost.answerSaveFile(new DOMException('Disk full', 'QuotaExceededError'));
```

## Opened files

`testHost.answerOpenFiles()` says what the user does in the next window
[`openFiles()`](/docs/api/fs#openfiles) shows: the files they pick, `null`
when they cancel, an error it rejects with, or a promise of one of these.
Without an answer `openFiles()` rejects, saying so.

```tsx
testHost.answerOpenFiles([{ name: 'Warm.preset.json', data: '{"gain":0.5}' }]);
await user.click(screen.getByRole('button', { name: 'Import' }));
```

A file is `{ name, data, size? }`. `data` is a string, an `ArrayBuffer` or a
typed array, or an error that reading it rejects with, as when the file went.
`size` stands for a large file without making one. The types and the number of
files are checked as in the runtimes.

## Good to know

- **`transport` is whole,** or `null` (no transport): give every field.
- **Initial values** for every test come from the plugin's options:
  `soundor({ runtime: { host: { sampleRate: 96000 } } })`
  ([`soundor()`](/docs/testing/vitest)).
