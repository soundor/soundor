---
title: 'Testing'
description: 'Test a plugin UI in Node, without a DAW: render it, find what a user sees, act as a user, and check what happens.'
---

A Soundor UI is tested like a user uses it: render it, find a control by what
it is (a button called "Save"), act on it (click, type, press a key), and
check what happens. Tests run in Node with [Vitest](https://vitest.dev),
against a simulated Soundor runtime: no DAW, no plugin build, no browser.

Test audio separately with the [Rust processor harness](/docs/testing/rust-processor).
It runs the actual `lib/` crate, with lifecycle and allocation checks;
runtime integration tests then verify the VST3 plugin's FFI, WebAssembly and AudioWorklet audio.

```tsx
import {
  render,
  screen,
  testParameters,
  userEvent,
} from '@soundor/testing-library/react';
import { parameters } from 'soundor:parameters';
import { expect, test } from 'vitest';

import { App } from './App';

test('resets the gain', async () => {
  const user = userEvent.setup();
  testParameters.set('gain', 0.75);
  await render(<App />);
  await user.click(screen.getByRole('button', { name: 'Reset gain' }));
  expect(parameters.gain.get()).toBe(0.5);
  expect(screen.getByText('0.50')).toBeDefined();
});
```

## Set up

A new project from [`create-soundor-app`](/docs/cli/create-soundor-app) is
set up already. Otherwise, install the four packages:

```sh
pnpm add -D vitest @soundor/vitest vitest-environment-soundor @soundor/testing-library
```

and add the plugin and the environment to `vitest.config.ts`:

```ts
import { soundor } from '@soundor/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [soundor()],
  test: { environment: 'soundor' },
});
```

The plugin reads `soundor.config.ts`, so `soundor:parameters` and the native
API in tests are the plugin's own ([`soundor()`](/docs/testing/vitest)). Each
test gets a fresh runtime ([the environment](/docs/testing/vitest-environment-soundor)).

## What to use

| To…                              | Use                                                                                                                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render a component               | [`render`](/docs/testing/render)                                                                                                                                                       |
| Find what a user sees            | [queries](/docs/testing/queries): [`ByRole`](/docs/testing/by-role), [`ByText`](/docs/testing/by-text), [`ByLabelText`](/docs/testing/by-label-text), [`within`](/docs/testing/within) |
| Act as a user                    | [`userEvent`](/docs/testing/user-event): `click`, `dblClick`, `type`, `keyboard`, `tab`, `press`, `clear`, `pointer`                                                                   |
| Fire one event                   | [`fireEvent`](/docs/testing/fire-event)                                                                                                                                                |
| Wait for something               | [`waitFor`](/docs/testing/wait-for) and the `findBy` queries                                                                                                                           |
| Move animations forward          | [`advanceTime`](/docs/testing/advance-time)                                                                                                                                            |
| Set parameters, the host, native | [`testParameters`](/docs/testing/test-parameters), [`testHost`](/docs/testing/test-host), [`mockNative`, `emitNative`, `publishStream`](/docs/testing/mock-native)                     |
| Resize the view                  | [`testView`](/docs/testing/test-view)                                                                                                                                                  |
| Resize the editor                | [`testEditor`](/docs/testing/test-editor)                                                                                                                                              |
| Check focus                      | [`toHaveFocus`](/docs/testing/to-have-focus)                                                                                                                                           |
| Check accessible value or state  | [`toHaveValueText`, `toBeChecked`, `toBeExpanded`](/docs/testing/vitest#matchers)                                                                                                      |

[Best practices](/docs/testing/best-practices) says how to put them together.

## What a test can and cannot see

Simulated: the node tree, input and its default actions, focus,
accessibility, parameters, the host, the native API (mocked), the
clipboard, JSON storage, and animations on a virtual clock.

Not simulated: layout and pixels (no positions, nothing drawn; the view's
size is only what [`testView`](/docs/testing/test-view) sets), canvas
drawing, audio, a DAW, Hermes and the native engine, and the plugin's own
files in `soundor:fs` (mock it with `vi.mock('soundor:fs')`; `saveFile()` and
`openFiles()` are simulated). A test checks behavior; what it looks like,
and how it sounds, needs the plugin itself: that is what
[end-to-end tests](/docs/testing/e2e) are for.

Without React, the root entry `@soundor/testing-library` has the same
queries, interactions and helpers for tests of plain `soundor:ui` nodes.
