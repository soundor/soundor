---
title: 'Vitest plugin'
description: '@soundor/vitest: configuration, generated declarations, isolation, and consumer validation.'
---

Source: [`packages/vitest/`](https://github.com/soundor/soundor/tree/main/packages/vitest).

Vitest integration for the **simulated** Soundor runtime. Tests run in Node,
without a browser, Hermes, native libraries, or audio hardware. Vitest 5 is the
supported runner; Vite 8 is the supported transform backend.

## Quick start

```sh
pnpm add -D vitest @soundor/vitest vitest-environment-soundor @soundor/testing-library
```

```ts
import { soundor } from '@soundor/vitest';
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [soundor()],
  test: { environment: 'soundor' },
});
```

No aliases or setup file are needed. TS and TSX use Vite's automatic JSX
transform. Published `@soundor/react` is transformed through Vite so its
`soundor:ui` imports work too; React remains an application dependency.

The plugin enables the `soundor` package condition for transformed and
external dependencies, matching the CLI's UI bundle resolution. Libraries
with separate DOM and Soundor entries therefore use their Soundor entry in
tests. Include `"customConditions": ["soundor"]` in the test TypeScript
project too, or inherit it from the UI tsconfig, to select matching types.

```ts
import { createTextInput, root } from 'soundor:ui';
import { test, expect } from 'vitest';

test('focuses an input', () => {
  const input = createTextInput({ value: 'Soundor' });
  root.appendChild(input);
  input.focus();
  expect(input).toHaveFocus();
});
```

See [@soundor/testing-library](/docs/testing) for rendering, semantic
queries, and stateful user interactions.

## Matchers

These matchers take a connected Soundor node from the current test. They are
synchronous. For a change that happens later, use Testing Library's `findBy*`
queries or `waitFor()`.

| Matcher                                        | Passes when                                                   |
| ---------------------------------------------- | ------------------------------------------------------------- |
| [`toHaveFocus()`](/docs/testing/to-have-focus) | The node has keyboard focus                                   |
| `toHaveValueText(text)`                        | The accessible value text equals a string or matches a RegExp |
| `toBeChecked()`                                | The checked state is `true`                                   |
| `toBeExpanded()`                               | The expanded state is `true`                                  |

Value text is what assistive technology reads for a control's value (for
example, `50%` or `Mixed`). For text inputs without an explicit accessible
value text, it is the input's value. A missing value text never matches.
`toBeChecked()` does not pass for `mixed`, `false`, or an unset state;
`toBeExpanded()` does not pass for `false` or an unset state. Use an explicit
state assertion if you need to distinguish those cases.

## Configuration and declarations

`soundor()` discovers `soundor.config.ts` in the project or its parents. It uses
Soundor's existing configuration loader and declaration generator, and updates
`.soundor/generated`. Invalid configurations fail with the usual Soundor errors.
The file and imported native declarations describe the simulated API; no native
runtime starts. Include `.soundor/generated/*.d.ts` in the test TypeScript project
alongside the test files, using the same declarations as the application.

A library without a Soundor project can use `soundor({ config: false })`, or
supply `runtime.parameters`, `runtime.plugin`, and `native` declarations.
Without a discovered project, omitted options provide an empty test plugin.
`config: './soundor.config.ts'` selects an explicit file. A configured project
owns its parameter and native declarations; state changes belong in test hooks.
Configuration changes restart the test server in watch mode.

```ts
plugins: [soundor({ runtime: { host: { sampleRate: 96000 } } })];
```

Each test starts with this initial state. In tests:

```ts
import {
  testParameters,
  testHost,
  mockNative,
} from '@soundor/testing-library/react';
import { beforeEach, vi } from 'vitest';

beforeEach(() => {
  testParameters.set('gain', 0.75);
  testHost.set({ hostName: 'Test DAW' });
  mockNative(
    'loadPreset',
    vi.fn(async () => ({ name: 'Warm' })),
  );
});
```

Use the return shape declared by your native API. Unconfigured native methods
fail clearly; async declarations return promises. Ordinary module mocks use
`vi.mock` and function mocks use `vi.fn`.

## Isolation and cleanup

The environment owns a runtime per test, explicitly managed by Vitest's
`aroundEach` hook. Module factories, root bindings, parameter handles, storage,
and host subscriptions follow the active instance. Nodes and subscriptions from
an earlier test cannot be reused. Put state setup in `beforeEach`, rather than
`beforeAll` or module initialization. User cleanup hooks run before disposal,
even when a test fails. Soundor cleanup does not reset user mocks: Vitest's
`clearMocks`, `mockReset`, and `restoreMocks` retain their normal behavior.

Parallel **test files** are supported in standard forks/threads pools. Tests in
one file must run sequentially; `test.concurrent` is rejected. Keep
`test.isolate` enabled (the default). VM pools are not supported.

Animation time is explicit: `await advanceTime(250)`. The environment
provides `requestAnimationFrame`/`cancelAnimationFrame`, simulating 60 Hz frame
batches on that clock, with native ordering and cancellation semantics. This
also supports React's `useAnimationFrame`. Frame timestamps use runtime time;
Node timers and `performance.now()` remain on Node's clock. Vitest fake timers
can control Node timers independently; they do not advance native presentation.
Select `toFake` explicitly to keep the simulated frame functions when using
Vitest timers. `devicePixelRatio` defaults to 1; no pixels are rendered.
`ResizeObserver` observes nodes and checks its arguments, but never calls back,
since nothing is laid out and every node stays 0×0. To test what a component
does with sizes, stub it (`vi.stubGlobal('ResizeObserver', …)`) with one that
calls back.

## Simulation limits

UI trees, input, accessibility, parameters, host state, clipboard, JSON storage,
and animation lifecycle are simulated. Layout, rendering, Hermes execution,
audio, and DAW integration are unavailable. Of `soundor:fs`, `saveFile()` and `openFiles()` are
simulated ([`testHost`](/docs/testing/test-host#saved-files)); the others
reject with an explanation: supply a `vi.mock('soundor:fs')` when needed.
Storage is in memory and resets between tests. See
[@soundor/test-runtime](/docs/contribute/test-runtime) for the runtime's full limits.

The root plugin explicitly configures simulation. There is no native entry
point or backend switch. The plugin and testing tools do not require an
environment package as a peer; install the chosen environment directly.

pnpm's default automatic peer installation supplies the compatible Vite 8 peer. Projects
that disable automatic peer installation must install a compatible Vite version
as required by the plugin and Vitest (this repository uses Vite 8).

## Package consumer validation

```sh
pnpm build
pnpm --filter @soundor/vitest test:consumer
```

The smoke test packs the real packages, installs them in an external project
with isolated node_modules and strict peers, runs React interaction tests, and
checks public TypeScript declarations. No workspace aliases or direct
`@soundor/test-runtime` dependency are used.
