---
title: soundor:host
description: Plugin identity, runtime environment, audio settings, track metadata and transport, and opening web pages.
---

```ts
import {
  plugin,
  environment,
  getHostState,
  subscribeHostState,
  openURL,
} from 'soundor:host';

plugin.version; // plugin.version in soundor.config; 0.1.0 by default
environment.format; // 'vst3', 'web', or 'unknown'
getHostState().sampleRate;
const stop = subscribeHostState(({ transport }) =>
  drawPlayhead(transport?.ppqPosition),
);
// In a press handler: the manual, in the user's browser.
await openURL('https://example.com/manual');
```

## Exports

| Export                         | Meaning                                                                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin`                       | Frozen `{ id, name, version }` from `soundor.config.ts`.                                                                                     |
| `environment`                  | Frozen `{ runtime, runtimeVersion, platform, arch, format }`, constant for the editor's lifetime.                                            |
| `getHostState()`               | The current immutable `HostSnapshot`. Returns the same object until state changes.                                                           |
| `subscribeHostState(listener)` | Reports new snapshots, every frame while playing. Returns an unsubscribe function; does not call the listener synchronously on registration. |
| `openURL(url)`                 | Opens a web page outside the plugin, in response to user input ([below](#openurl)). Returns a promise.                                       |

`getHostState` and `subscribeHostState` replace the previous `snapshot` and
`subscribe` exports. In React, [`useHostState()`](/docs/hooks/use-host-state)
reads them.

## openURL

```ts
openURL(url: string | URL): Promise<void>;
```

Opens `url` outside the plugin: in the user's default browser in the VST3
runtime (`NSWorkspace` on macOS, `ShellExecuteW` on Windows, and on Linux
the desktop's default handler through GIO, the XDG desktop portal inside a
Flatpak or Snap), in a new tab in the web runtime (`window.open()` with
`noopener` and `noreferrer`). A `mailto:` URL opens the mail client. The
[`Link`](/docs/primitives/link) primitive opens its `href` with it.

- **Only web pages and mail:** an absolute `http:`, `https:` or `mailto:`
  URL, given as a string or a `URL`. Anything else rejects with a
  `TypeError`, so a plugin cannot open local files or launch applications
  through custom schemes.
- **Only in response to user input,** like a browser's pop-up rule: a
  pointer pressed or released, a key pressed (not Escape, nor a modifier
  alone), or an accessibility action (not focus or blur) in the last
  5 seconds. Opening a page consumes that input: one press opens one page.
  Without it, the promise rejects with a `NotAllowedError`, so a plugin
  cannot open pages on its own. Call it from the press's handler.
- **The promise** resolves once the system took the URL, without waiting
  for the browser, and the UI never waits for it. It rejects with an `Error`
  saying why when the system could not open it (no application for the
  scheme), and a `NotSupportedError` where the runtime cannot open URLs.
  The web runtime cannot tell whether the browser blocked the tab: it
  resolves either way.
- **In tests** nothing opens: the simulated runtime checks the URL and the
  input as the runtimes do, and
  [`testHost.openedURLs()`](/docs/testing/test-host) lists what was opened.

| Rejection                                       | When                                                   |
| ----------------------------------------------- | ------------------------------------------------------ |
| `TypeError: openURL(): "…" is not a valid URL`  | Not an absolute URL (`/docs`, `soundor.dev`).          |
| `TypeError: openURL(): only http:, https: and…` | Another scheme (`file:`, `javascript:`, a custom one). |
| `NotAllowedError`                               | No user input in the last 5 seconds.                   |
| `NotSupportedError`                             | The runtime cannot open URLs (a backend without one).  |
| `Error: openURL(): <the system's reason>`       | The system did not open it.                            |

## Environment

| Field            | Values                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------- |
| `runtime`        | Runtime identifier: `vst3` or `web` (the simulator uses `test`).                        |
| `runtimeVersion` | Version of the runtime package that generated this plugin.                              |
| `platform`       | `macos`, `windows`, `linux`, `ios`, `android`, or `unknown`.                            |
| `arch`           | Native binary architecture: `arm64`, `x64`, or `unknown`. Always `unknown` in browsers. |
| `format`         | `vst3`, `web`, or `unknown`.                                                            |

The VST3 runtime reports the binary's target OS and architecture, not the
physical CPU's capabilities. Browser OS detection is best effort and may
return `unknown`. No `window`, `document` or `process` global is added by this API.

## HostSnapshot

| Field             | Type                                         | Meaning                                                                 |
| ----------------- | -------------------------------------------- | ----------------------------------------------------------------------- |
| `sampleRate`      | `number`                                     | Sample rate in Hz.                                                      |
| `blockSize`       | `number`                                     | Configured maximum block size in samples; actual blocks may be smaller. |
| `hostName`        | `string`                                     | Host identification. VST3 asks the host, and web reports `Soundor Web`. |
| `hostVersion`     | `string \| undefined`                        | Host version when supplied. Currently unavailable in VST3 and web.      |
| `samplePrecision` | `float32 \| float64 \| unknown`              | Processing sample representation.                                       |
| `processingMode`  | `realtime \| prefetch \| offline \| unknown` | VST3 exposes realtime, prefetch and offline, and web uses realtime.     |
| `track`           | `TrackInfo \| undefined`                     | Host-provided track metadata.                                           |
| `transport`       | `Transport \| null`                          | Transport; null until the native host supplies a position.              |

## Transport

| Field                             | Type                         | Meaning                                                                                    |
| --------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------ |
| `playing`, `recording`, `looping` | `boolean`                    | Playback, recording and loop state.                                                        |
| `bpm`                             | `number`                     | Tempo in beats per minute.                                                                 |
| `timeSignature`                   | `{ numerator, denominator }` | Musical time signature.                                                                    |
| `ppqPosition`                     | `number`                     | Position in quarter notes.                                                                 |
| `barStartPpq`                     | `number`                     | Current bar start in quarter notes.                                                        |
| `timeInSeconds`                   | `number`                     | Position in seconds.                                                                       |
| `timeInSamples`                   | `number`                     | Position in samples.                                                                       |
| `loopStartPpq`, `loopEndPpq`      | `number \| undefined`        | Loop boundaries in quarter notes, when available.                                          |
| `timecode`                        | `Timecode \| undefined`      | `{ framesPerSecond, dropFrame, smpteOffsetSubframes? }`. The offset uses 1/80-frame units. |

The basic transport fields retain their default or previous value if the native
host omits an individual field. Loop bounds and timecode are present when the
latest captured block provides them. VST3 captures transport on the
audio thread without locking. These snapshots are for UI display. In the VST3
runtime, sample rate, block size, processing mode, and transport are available
to the editor when the processor and controller share a process. In web,
transport belongs to the host page, which supplies its loop region.

## TrackInfo

| Field   | Type                  | Meaning                                                 |
| ------- | --------------------- | ------------------------------------------------------- |
| `name`  | `string \| undefined` | Track/channel display name.                             |
| `color` | `string \| undefined` | CSS hexadecimal RGBA, `#rrggbbaa`.                      |
| `index` | `number \| undefined` | One-based index within the host's channel namespace.    |
| `id`    | `string \| undefined` | Host-defined identifier; stability depends on the host. |

The VST3 runtime reads name, colour, index and ID from hosts
that report channel context. Fields can disappear when the host withdraws them.
Web has no track metadata.

The plugin observes this state; it does not control the DAW's transport.
Tests can supply `environment` through the simulated runtime options and
change snapshots through [testHost](/docs/testing/test-host).
