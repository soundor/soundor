---
title: 'testHost'
description: 'Sets what the host reports in a test: its name, sample rate, transport; lists the pages it opened.'
---

```ts
testHost.set(state: Partial<HostSnapshot>): void;
testHost.openedURLs(): readonly string[];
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

## Good to know

- **`transport` is whole,** or `null` (no transport): give every field.
- **Initial values** for every test come from the plugin's options:
  `soundor({ runtime: { host: { sampleRate: 96000 } } })`
  ([`soundor()`](/docs/testing/vitest)).
