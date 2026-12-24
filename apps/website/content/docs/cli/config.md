---
title: 'Configuration'
description: 'Plugin identity, editor size, parameters, typed native API declarations, signing settings, and user settings.'
---

Source: [`packages/config/`](https://github.com/soundor/soundor/tree/main/packages/config).

Configuration helpers and schema validation for `soundor.config.ts` files.

## Install

```sh
pnpm add -D @soundor/config
```

## Usage

```ts
import { defineSoundorConfig } from '@soundor/config';

export default defineSoundorConfig({
  plugin: { id: 'com.acme.reverb', name: 'Acme Reverb' },
  runtimes: [],
  schema: {
    parameters: {},
  },
});
```

The config is declarative: it describes what the plugin is and exposes, never
how. `parseConfig` validates it and reports every problem with its path. A
property the schema does not have is one of them, never dropped: a typo, or a
setting of a newer Soundor release that this one, and its runtimes, would
otherwise ignore.

Install `soundor` and `@soundor/config` at the same version, as
`create-soundor-app` does: the CLI parses the config with its own
`@soundor/config`, and refuses a project whose `@soundor/config` is of another
release line (another minor before 1.0). Runtime packages declare supported
CLI releases through their `soundor` peer dependency; the package manager
handles mismatches
([Dependencies and compatibility](/docs/contribute/compatibility)).

### `env`

Optional explicit public values for [`soundor:env`](/docs/api/env). Keys use
letters, digits and underscores without a leading digit; values are strings,
booleans or finite numbers. `DEV`, `PROD` and `MODE` are reserved built-ins.
Nothing is copied from the process environment unless the config explicitly
reads it. Values are embedded in shipped JavaScript, so never include secrets.

```ts
env: {
  API_BASE_URL: process.env.API_BASE_URL ?? 'https://api.example.com',
  ENABLE_EXPERIMENTAL_UI: false,
}
```

### `plugin`

| Field  | Meaning                                                                                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`   | Stable, globally unique reverse-DNS id (`com.acme.reverb`). Runtimes derive format identities from it, and Soundor isolates the plugin's native code by it. Never change it after release. |
| `name` | The display name hosts show.                                                                                                                                                               |

`plugin.version` is an optional `major.minor.patch` string (for example `1.2.0`),
defaulting to `0.1.0`. Every runtime exposes it through `soundor:host`; the VST3
runtime also uses it as the plugin's version (`moduleinfo.json`, macOS's
`Info.plist`).

### Plugin classification and vendor

`plugin.kind` is one host-facing classification: `'effect'` (the default),
`'instrument'`, or `'midiEffect'`. It does not enumerate everything the DSP can
do. MIDI effects are reserved for the separate MIDI feature; current runtimes
reject that kind. No MIDI routing or controller mappings are implemented here.

`plugin.categories` is a list of `'eq'`, `'dynamics'`, `'delay'`, `'reverb'`,
`'modulation'`, `'distortion'`, `'filter'`, `'utility'`, `'analyzer'`, `'synth'`,
`'sampler'`, or `'generator'`. The VST3 runtime maps these and the kind to VST3
subcategories. A DAW decides how to display the metadata.

`plugin.vendor` declares `name`, optional `website` (a URL), and optional
`supportEmail`. `plugin.copyright` supplies a copyright notice. These are
shared metadata: the vendor's name is what hosts show (the vendor part of
`plugin.id` without one).

### `audio`

Optional audio buses, supported combinations, initial layout, latency, and tail:

```ts
audio: {
  buses: {
    input: { direction: 'input', name: 'Input' },
    output: { direction: 'output', name: 'Output' },
    sidechain: { direction: 'input', name: 'Sidechain', optional: true },
  },
  layouts: {
    mono: { input: 'mono', output: 'mono', sidechain: ['disabled', 'mono'] },
    stereo: {
      input: 'stereo', output: 'stereo',
      sidechain: ['disabled', 'mono', 'stereo'],
    },
  },
  defaultLayout: 'stereo',
  defaultBuses: { sidechain: 'disabled' },
  latency: { mode: 'fixed', samples: 0 },
  tail: { mode: 'dynamic' },
},
```

Every layout specifies every bus. Channel arrangements are `'mono'`, `'stereo'`,
`'5.1'`, `'7.1'`, or `'disabled'` (optional buses only). An optional bus may
provide a nonempty array of alternatives; main required buses have one
arrangement per layout. Declaration order determines the bus order within each
direction: its first bus is the main bus.

`defaultLayout` names the arrangement used initially, before the host negotiates
another supported combination. It never adds support for another arrangement.
A stereo-only plugin declares only its stereo layout and rejects mono requests.
`defaultBuses` selects the initial arrangement for every bus whose default layout
offers several alternatives; it is required for those buses.

Latency defaults to `{ mode: 'fixed', samples: 0 }`. `{ mode: 'dynamic' }` declares
latency that changes while the plugin runs; the VST3 runtime reports it as
zero for now. Tail defaults to `{ mode: 'fixed', seconds: 0 }`. With
`{ mode: 'dynamic' }`, the VST3 runtime reads the duration published by
`ctx.report_tail_seconds(seconds)` in the [Rust processor](/docs/rust-processor).
These declarations report processing behavior to hosts; they do not implement
DSP, buffering, or tail rendering.

With `audio` omitted, a plugin has a stereo input and output (mono with
mono), or none for a MIDI effect.

The Web runtime supports one main output, at most one main input, and mono/stereo
arrangements. It uses `defaultLayout` with explicit Web Audio channel counts and
rejects optional/auxiliary buses and surround layouts at generation time.
Latency and tail declarations are native host metadata; the browser has no
corresponding plugin-host reporting mechanism. A browser may mix plugin output
into the device's speaker arrangement.

### `presets`

An optional list of factory presets, each with a stable `id`, display `name`,
optional `parameters` and `state` values, and optional `metadata`: the
plugin's own JSON object about it (an author, a category, tags), at most
16 KiB, which Soundor returns and gives no meaning. A preset carries every parameter
except the bypass parameter, read-only ones and those declared with
`preset: false` or `'reset'`, and only the state fields declared with `preset: true`; what
it carries and omits resolves to config defaults, and loading it resets what is
declared `preset: 'reset'` and leaves everything else alone. Values and references are validated before generation.

```ts
presets: [
  { id: 'init', name: 'Init' },
  {
    id: 'quiet',
    name: 'Quiet',
    parameters: { gain: 0.25 },
    metadata: { category: 'Utility' },
  },
],
```

The same presets power [`soundor:presets`](/docs/api/presets) and the Rust
controller's presets. Loading is synchronous with opt-in History, and the
selected preset is saved with the instance.

### `userPresets`

The user's preset files: their `extension`, `.preset.json` by default. A
plugin's own (`.prism`) makes its files recognizable; they are JSON whatever
it is. Dot-separated letters, digits, `_` and `-`, at most 32 characters.

```ts
userPresets: { extension: '.prism' },
```

See [user presets](/docs/api/presets#user-presets) for where they are kept.

### `editor`

The plugin editor's size in logical pixels, and whether it can be resized.
It is the same in every runtime: the VST3 editor and the Web host's plugin
view open at this size and resize within these limits.

```ts
export default defineSoundorConfig({
  plugin: { id: 'com.acme.reverb', name: 'Acme Reverb' },
  editor: {
    width: 900,
    height: 560,
    minWidth: 640,
    minHeight: 400,
    maxWidth: 1600,
    maxHeight: 1000,
    resizable: true,
  },
  runtimes: [vst3Runtime(), webRuntime()],
  schema: {
    parameters: {},
  },
});
```

| Field                   | Meaning                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `width`, `height`       | The size the editor opens at. Default 800×600.                                                              |
| `resizable`             | Whether the user can resize the editor. Default `false`: a fixed-size editor.                               |
| `resize`                | With `resizable` only: `'scale'` (the default) zooms the UI; `'layout'` lays it out again. See below.       |
| `minWidth`, `minHeight` | The smallest a resizable editor can be made. Default: the opening size, so it only grows.                   |
| `maxWidth`, `maxHeight` | The largest size a resizable editor asks for. Default: none (`Infinity`). See below.                        |
| `fit`                   | With `resizable` only: what the UI does in a window larger than its maximum, or (scaling) of another shape. |
| `keepAspectRatio`       | For scaling editors only: whether the editor asks to keep its shape. Default `true`. See below.             |

Without `editor`, a plugin keeps a fixed 800×600 editor. Every size is a
positive whole number (a maximum may also be `Infinity`); a minimum may not
exceed its maximum, and a resizable editor must open within its limits. The
limits of a fixed editor are ignored.

With `resizable: true`, the editor scales by default: it draws the same
`width`×`height` layout larger or smaller and asks the host to keep its
aspect ratio. Controls and text grow together, keeping their positions
relative to one another:

```ts
editor: { width: 900, height: 560, resizable: true },
```

For a UI designed to reflow, set `resize: 'layout'`. A view with `flex: 1`
grows with the editor while text keeps its size. Use this setting to keep
the previous default behavior:

```ts
editor: { width: 900, height: 560, resizable: true, resize: 'layout' },
```

By default a resizable editor opens at its size and only grows, as far as
the host and the screen let it. Set `minWidth`/`minHeight` to let it shrink
below its opening size, and `maxWidth`/`maxHeight` where the UI stops
making sense larger.

Whether a user can actually resize the window is up to the host: most DAWs
let a plugin window that says it is resizable be dragged by its edges, some
never do.

#### Limits, `fit` and `keepAspectRatio`: windows the UI was not made for

The limits, and the aspect ratio of an editor that scales, are what the
editor **asks for**: it offers them to its host (VST3's
`checkSizeConstraint`), and the web host's resize handle keeps to them. Most hosts follow them. Some set a window of
any size or shape regardless (Ardour, for one, lets a plugin window grow
past its maximum and take any shape), and a web page that embeds the
editor (`?embed`) makes it the size of its iframe. The editor then takes
that window, keeping only to its minimum: rather than leave the host's
background beside it, its UI fills the window as `fit` says.

- `'contain'` (the default) keeps the UI as it was made: laid out at most at
  `maxWidth`×`maxHeight` (or, scaling, at `width`×`height`, zoomed by the
  smaller side, at most as far as the maximum allows), in the middle of the
  window, with bands of the editor's background around it. The UI needs to
  know nothing.
- `'cover'` lays the UI out over the whole window. Laying out again, the
  window's size; scaling, the window's size over the zoom. The part it was
  made for, in the middle, is its **safe area**: `viewSize().safeArea` (and
  `useViewSize()`) says where (at most the maximum, or scaling the
  `width`×`height`). The UI keeps its content there and decorates the rest
  (its background, a pattern, its branding).

`keepAspectRatio: false` (scaling only) asks for no shape at all: the
window may take any shape within its limits, everywhere, and `fit` decides
how the UI fills it. The settings are independent: `cover` with the aspect
ratio kept draws the UI edge to edge only where a host or a page imposes
another shape; `cover` with `keepAspectRatio: false` lets the user drag the
window to any shape and fills it.

```ts
editor: {
  width: 900,
  height: 560,
  resizable: true,
  fit: 'cover',
  keepAspectRatio: false,
},
```

```tsx
function App() {
  const { width, height, safeArea } = useViewSize();
  return (
    // The whole window: decorate it.
    <View style={{ width, height, backgroundColor: '#14161c' }}>
      {/* The safe area: the UI as designed, always shown whole. */}
      <View
        style={{
          position: 'absolute',
          left: safeArea.x,
          top: safeArea.y,
          width: safeArea.width,
          height: safeArea.height,
        }}
      >
        <Controls />
      </View>
    </View>
  );
}
```

Within its limits, and in its own shape, the safe area is the whole view, so
the same UI works whatever `fit` is. Without a maximum (the default) a
layout never goes beyond it, so `fit` matters only once a plugin sets one,
or scales. A fixed editor has no `fit`: hosts keep a view that says it
cannot be resized at its size (the VST3 standard), so there is nothing
beyond it to fill. `fit` is only allowed with `resizable: true`, and
`keepAspectRatio` only with a resizable editor that scales (whether `'scale'`
is explicit or omitted).

### `schema`

What a saved document (a project, a host preset) depends on: the parameters,
the persistent state, the types the state uses, and the version of their
shape. Changing anything here is the signal to think about the documents
earlier releases saved: see [Compatibility after release](/docs/compatibility).

```ts
schema: {
  version: 2, // an integer; 1 if omitted
  types: {
    Band: { struct: { frequency: 'float32', gain: 'float32' } },
  },
  parameterGroups: { output: { label: 'Output' } },
  parameters: {
    gain: { type: 'float32', min: -24, max: 24, default: 0, group: 'output' },
  },
  state: {
    bands: { type: 'Band[]', default: [] },
  },
},
```

| Field             | Meaning                                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`         | The schema's version, an integer from 1 (the default). Every saved document carries the one it was written with: see [Schema versions](/docs/schema-versions). |
| `types`           | The structs and enums the state uses, as `native.types` declares them.                                                                                         |
| `parameterGroups` | Host-visible parameter groups, by key.                                                                                                                         |
| `parameters`      | The parameters, by id.                                                                                                                                         |
| `state`           | The [persistent state](#persistent-state), by field.                                                                                                           |

`schema.types` and `native.types` are one namespace: a name is declared once.
Native methods, events and streams may use the schema's types; the state, and
the schema's types themselves, may only use `schema.types`, so saved data
never depends on a type outside the versioned schema. A state field that uses a
type declared in `native.types` is an error that says to move it. Moving a type
from `native.types` to `schema.types` is always safe: it was not saved before.

`parameters`, `parameterGroups` and `state` at the config's top level, where
they were before `schema`, are errors naming their place in `schema`.

#### `schema.parameters`

The plugin's parameters, by id: the key is the stable identity hosts store in
sessions and automation, so never rename one after release (see
[Compatibility after release](/docs/compatibility)).

```ts
parameters: {
  cutoff: {
    type: 'float32',
    label: 'Cutoff',
    min: 20,
    max: 20000,
    default: 1000,
    mapping: 'log',
    unit: 'Hz',
  },
  mode: {
    type: 'choice',
    options: [
      { value: 'clean', label: 'Clean' },
      { value: 'warm', label: 'Warm' },
    ],
    default: 'clean',
    access: 'manual',
  },
},
```

| Field             | Meaning                                                                                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`            | `float32`; `int8`, `uint8`, `int16`, `uint16`, `int32`, `uint32`; `boolean`; `choice`. `int64`, `uint64`, `float64` are refused.                                                                            |
| `label`           | What hosts show. Default: the id.                                                                                                                                                                           |
| `access`          | `'automatable'` (default), `'manual'` (not automated by hosts), or `'readOnly'` (set by the processing: a meter).                                                                                           |
| `preset`          | What [presets](/docs/api/presets#preset-behaviors) do with it: `true` (default) carries it, `false` leaves it as it is, `'reset'` sets its default. The bypass parameter and read-only ones are always out. |
| `min`, `max`      | The range of a numeric parameter. Integer values stay within ±2^24.                                                                                                                                         |
| `default`         | In the range and on the step's grid; a boolean; or one of a choice's option values.                                                                                                                         |
| `step`            | Values are `min + k · step`, and `max`; an integer's step divides its range.                                                                                                                                |
| `unit`            | Shown after the value (`'dB'`), and optional in typed text.                                                                                                                                                 |
| `mapping`         | `float32` only: `'linear'` (default), `'log'`, `{ type: 'power', exponent }`, `{ type: 'symmetricPower', exponent }`, or `{ type: 'custom', toValue, toNormalized }`.                                       |
| `format`, `parse` | A numeric parameter's text, as expressions. A `format` needs a `parse` (or `parse: 'default'`).                                                                                                             |
| `options`         | A choice's `{ value, label }` list. Saves store the `value`; automation the index, so adding or reordering options breaks it ([compatibility](/docs/compatibility)).                                        |

Loading the config checks each parameter and reports every problem with its
path, custom mappings and `format`/`parse` round trips included. See
[Parameters](/docs/parameters) for what each field does.

#### Parameter groups and bypass

`schema.parameterGroups` declares groups by stable key, each with a `label`.
A parameter's optional `group` references that key. The VST3 runtime makes them
VST3 units; the Web host groups its parameter controls. Grouping may change the
host's flattened parameter order; saved parameter identities remain their keys.
`parameter.info.group` exposes the group key in every runtime.

A single writable boolean parameter may declare `role: 'bypass'`. The VST3 runtime exposes
it as VST3's bypass parameter, and `parameter.info.role` reports the role.
The declaration identifies the parameter; implement bypass audio processing,
transitions, latency handling, and tails in DSP.

### `native`

The plugin's typed native API, implemented by the plugin's
[Rust controller](/docs/rust-controller) (or, in the Web runtime, TypeScript of its own) and imported by
JavaScript from `soundor:native`:

```ts
native: {
  types: {
    Analysis: { struct: { rms: 'float32', peak: 'float32' } },
    Curve: { enum: ['linear', 'exponential'] },
    Preset: { struct: { name: 'string', gains: 'float32[]' } },
  },
  methods: {
    analyze: { args: { samples: 'buffer<float32>' }, returns: 'Analysis' },
    getSpectrum: { returns: 'buffer<float32>' },
    setCurve: { args: { curve: 'Curve' } },
    loadPreset: { args: { path: 'string' }, returns: 'Preset?', async: true },
    applyPreset: { args: { preset: 'Preset' } },
    setSolo: { args: { slot: 'int32?' } },
  },
}
```

```ts
import { analyze, loadPreset, setSolo } from 'soundor:native';

const { rms } = analyze(samples);
const preset = await loadPreset('/presets/warm.json'); // Preset | null
setSolo(null);
```

`native.types` declares the types only methods, events and streams use. They
may also use [`schema.types`](#schema), the types the state uses, which share
one namespace with them.

Methods take positional arguments in the order declared and return `returns`
(default `void`); `async: true` methods return a `Promise`. The types say what
a value is, not what a language calls it, so the same declaration maps onto
TypeScript, C++ and any later runtime:

| Type                        | TypeScript               | C++                                                       |
| --------------------------- | ------------------------ | --------------------------------------------------------- |
| `boolean`                   | `boolean`                | `bool`                                                    |
| `string`                    | `string`                 | `std::string`                                             |
| `int8`, `uint8`, `int16`    | `number`                 | `std::int8_t`, `std::uint8_t`, `std::int16_t`             |
| `uint16`, `int32`, `uint32` | `number`                 | `std::uint16_t`, `std::int32_t`, `std::uint32_t`          |
| `int64`, `uint64`           | `bigint`                 | `std::int64_t`, `std::uint64_t`                           |
| `float32`, `float64`        | `number`                 | `float`, `double`                                         |
| a `struct` type             | interface (plain object) | `struct`                                                  |
| an `enum` type              | string literal union     | `enum class`                                              |
| `T[]`                       | `T[]`                    | `std::vector<T>`                                          |
| `buffer<T>`                 | typed array (see below)  | argument `std::span<const T>`, otherwise `std::vector<T>` |
| `T?`                        | `T \| null`              | `std::optional<T>`                                        |

`void` is only a return type. Method, argument and field names are camelCase;
type names are PascalCase.

- **Numbers have a size.** There is no plain `number`: an integer type takes
  an integer within its range, a float32 is rounded to the nearest float, and
  64-bit integers are `bigint`s, so their whole range is exact. Nothing is
  coerced: `1.5` for an `int32`, `'1'` for a `float64` or `1` for an `int64`
  is a `TypeError`, `256` for a `uint8` a `RangeError`.
- **`T[]` is a list of values:** primitives, enums or structs, copied across
  and checked element by element. Not nested (`T[][]`): put the inner list in
  a struct.
- **`buffer<T>` is contiguous binary numbers** of one sized numeric type:
  `buffer<int8>` is an `Int8Array`, `buffer<uint8>` a `Uint8Array`, and so on
  to `buffer<int64>` (`BigInt64Array`), `buffer<uint64>` (`BigUint64Array`),
  `buffer<float32>` (`Float32Array`) and `buffer<float64>` (`Float64Array`),
  exactly that type (not an `ArrayBuffer` or another typed array). It moves
  without per-element conversion, but it is not shared memory: a method
  argument is lent to C++ for the call, and a buffer anywhere else (a result,
  a struct field) is a copy JavaScript owns.
- **`preset` is state only:** a copy of the plugin's sound, in
  [`schema.state`](/docs/api/state#presets-as-state) and the structs it uses. A
  method, an event or a stream cannot carry one.
- **`T?` means nullable, not optional:** the value is `null` or a `T`, and an
  argument must still be passed. `undefined` is never a value. Any type but
  `void` can be nullable (`'Preset?'`, `'float32[]?'`, `'buffer<float32>?'`),
  except an array's elements.
- **Structs are values**, any of the types above as fields. One that needs to
  stand for something native, such as a loaded file, carries what the UI shows
  and an ID or path the native side looks it up by; there are no opaque
  native objects in JavaScript.

`events` declares what native code tells the UI: each event names the fields
of its value, of the types above. `soundor gen` generates typed Rust
publishers on `TaskContext::events` and a payload struct for each event
with fields (`presetLoaded` → `soundor::events::PresetLoadedEvent`).
The UI receives the payload as a TypeScript object:

```ts
native: {
  events: {
    presetLoaded: { path: 'string', preset: 'Preset?' },
    ready: {},
  },
}
```

```ts
import { events } from 'soundor:native';

events.presetLoaded.subscribe(({ path, preset }) => {});
```

Event names are camelCase. The `events` export is reserved, so a method
cannot use that name. See
[`soundor:native`](/docs/api/native#events) for how they are delivered.

`streams` declares values native code keeps publishing, of which the UI
reads the latest: each one number (`int8` … `float64`) or a `buffer<T>` of
numbers, which needs `maxLength`, the most elements one value holds (1 to
16777216; the storage for it is allocated once, so publishing never does):

```ts
native: {
  streams: {
    spectrum: { type: 'buffer<float32>', maxLength: 512 },
    peak: { type: 'float32' },
  },
}
```

| Stream `type`     | TypeScript (`get()`) | C++ (`native::Streams` member)   |
| ----------------- | -------------------- | -------------------------------- |
| `float32`         | `number`             | `js::ValueStream<float>`         |
| `uint64`          | `bigint`             | `js::ValueStream<std::uint64_t>` |
| `buffer<float32>` | `Float32Array`       | `js::BufferStream<float>`        |

Stream names are camelCase, and no method can be called `streams`. See
[`soundor:native`](/docs/api/native#streams) for how they are delivered.

`resources` declares immutable data of any length the Rust audio processor
reads, such as a wavetable or an impulse response: each a `buffer<T>` of one
number type, with no `maxLength`. They are for the processor alone, never
saved with the plugin, and not part of presets or History. See
[Audio resources](/docs/rust-processor#audio-resources).

```ts
native: {
  resources: {
    wavetable: { type: 'buffer<float32>' },
  },
}
```

### `signing`

How runtimes sign the binaries they build. Optional; nothing here is secret.

```ts
signing: {
  macos: { identity: 'Developer ID Application: Acme (ABCDE12345)' },
},
```

| Field            | Meaning                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `macos.identity` | The name of a code signing certificate in the macOS keychain, or its SHA-1 hash (`security find-identity -v -p codesigning` lists them). Defaults to ad-hoc (`-`). |

Two environment variables, read by every runtime, take part:

| Variable                         | Meaning                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| `SOUNDOR_MACOS_SIGNING_IDENTITY` | Overrides `signing.macos.identity`, e.g. to sign only in CI.                               |
| `SOUNDOR_MACOS_KEYCHAIN`         | A keychain to search besides the default list, for CI setups that do not add theirs to it. |

An identity is only a name: `codesign` finds the private key in the keychain,
so key material never goes in the config or these variables, and validation
rejects anything that looks like it. Ad-hoc signing is enough to use a plugin
on the Mac that built it; distributing one needs a Developer ID identity and
notarization (see [signing and distributing on macOS](/docs/vst3-runtime#signing-and-distributing-on-macos)).

### `licenses`

Third-party notices the build cannot find on its own. Every build ships the
notices of what it contains in `licenses/`, found from the build itself (see
[Third-party notices](/docs/licenses)); this adds to them and corrects them.
Optional.

```ts
licenses: {
  add: [
    { name: 'Hall impulse responses', license: 'CC-BY-4.0', file: './licenses/irs.txt' },
  ],
  packages: {
    'tiny-color-lib': { license: 'MIT', file: './licenses/tiny-color-lib.txt' },
    '@acme/internal-ui': false,
  },
  crates: {
    'dsp-kernels': { license: 'BSD-3-Clause', file: './licenses/dsp-kernels.txt' },
  },
},
```

| Field      | Meaning                                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add`      | Notices for what the build cannot see (samples loaded at run time, data a crate embeds, copied code): `name` (its folder under `licenses/project/`), `license`, `file`. |
| `packages` | By npm package name: `{ license, file }` replaces the notice found, for every version in the build; `false` ships none (a private package of your own).                 |
| `crates`   | The same by Rust crate name; `std` is Rust's standard library.                                                                                                          |

`license` is an SPDX expression; `file` is relative to the config and must
exist. An override that matches nothing in the build gets a warning.

## License

MIT

## User settings

Soundor reads optional JSON user settings from:

- Linux and other Unix platforms: `$XDG_CONFIG_HOME/soundor/config.json`, or
  `~/.config/soundor/config.json` when XDG_CONFIG_HOME is unset or relative.
- macOS: `~/Library/Application Support/Soundor/config.json`.
- Windows: `%APPDATA%\Soundor\config.json`, falling back to
  `~/AppData/Roaming/Soundor/config.json`.

```json
{
  "devtools": { "enabled": true, "port": 4545, "open": false }
}
```

These are the defaults; the file need not exist. A port must be an integer in
1–65535. `loadUserSettings()` validates the file using Soundor's config errors;
`parseUserSettings()` validates an object and `userConfigPath()` resolves its
location. An explicit path passed to the loader takes precedence over discovery.
User settings are separate from the plugin contract in `soundor.config.ts`.
The resolved `portSource` distinguishes an omitted port from an explicit 4545:
the DevTools server may choose a higher available port only for the default.

`locateConfig(cwd)` returns the nearest `soundor.config.ts` path by searching
`cwd` and its parent directories. It throws a `ConfigError` with kind
`not-found` when discovery fails. Integrations can reuse discovery before
calling `parseConfig({ path })`.

## Persistent state

The optional `schema.state` section declares typed application data, persisted
with the plugin unless its `lifetime` is shorter. Its types are `schema.types`'s,
the built-in ones and [`preset`](/docs/api/state#presets-as-state); every field requires a validated default. A number, a boolean, an enum
or an array of them may set `audio: true` for the Rust
audio processor to read it (`ctx.state`), and an array a `maxLength`, which an
audio array requires. Two more options say when a value is kept:

| Field      | Meaning                                                                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lifetime` | [How long it keeps its value](/docs/api/state#lifetimes): `'persistent'` (default, saved with the project), `'instance'` or `'editor'` (until the last editor closes).      |
| `preset`   | What [presets](/docs/api/presets#preset-behaviors) do with it: `false` (default) leaves it as it is, `true` carries it (persistent state only), `'reset'` sets its default. |

See [`soundor:state`](/docs/api/state) for
configuration and JavaScript/native examples. Runtime API 2 adds this feature;
a runtime implementing an older API is refused when state is declared.

## MIDI

```ts
midi: { input: true, output: true },
```

Both flags default to `false` and independently control host/plugin MIDI
capabilities. UI/controller-to-processor communication does not depend on them.
Hardware selection is a runtime host concern; a config does not automatically
route a physical device. No named MIDI buses are configured in v1.

A plugin with `plugin.kind: 'midiEffect'` defaults to no audio buses and can
produce MIDI without audio. See [MIDI](/docs/midi) for message conventions,
runtime routing and format-specific limitations.
