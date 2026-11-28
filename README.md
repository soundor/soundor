<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/soundor-logo-on-dark.svg">
  <img alt="Soundor" src="assets/brand/soundor-logo.svg" height="64">
</picture>

Build audio plugins with a React and TypeScript interface and Rust audio
processing, and run the same plugin as a native VST3 or in the browser.

A Soundor project declares its identity, parameters, typed native API, and
runtimes in `soundor.config.ts`. Soundor generates the shared contract, bundles
the UI, and builds each runtime. You write the audio processing once, in Rust:
it runs natively in the plugin and as WebAssembly in the browser.

[Website](https://soundor.dev) · [Documentation](https://soundor.dev/docs) · [Getting started](https://soundor.dev/docs/getting-started)

[![Verify](https://github.com/soundor/soundor/actions/workflows/verify.yml/badge.svg)](https://github.com/soundor/soundor/actions/workflows/verify.yml)

```tsx
import { Pressable, Text, View, render, useParameter } from '@soundor/react';
import { parameters } from 'soundor:parameters';

function Gain() {
  const gain = useParameter(parameters.gain);
  return (
    <View style={{ padding: 20, gap: 12 }}>
      <Text>Gain: {gain.toFixed(2)}</Text>
      <Pressable onPress={() => parameters.gain.set(0.5)}>
        <Text>Reset</Text>
      </Pressable>
    </View>
  );
}

render(<Gain />);
```

This UI expects a `gain` parameter in the project configuration. The
[getting started guide](https://soundor.dev/docs/getting-started) walks through
the configuration and a working project.

## Features

- **One UI, two runtimes.** The same React UI runs in a native VST3 plugin and
  in the browser: each runtime implements Soundor's `soundor:ui` interface.
- **Audio in Rust.** Your Rust processor runs natively in the plugin and, as
  WebAssembly, in an AudioWorklet; an optional Rust controller exposes typed
  native methods to the UI.
- **A native UI engine.** In the VST3 runtime, Hermes runs the UI, Yoga lays it
  out, and Skia draws it, with GPU composition where available. No C++ is
  compiled per plugin.
- **Parameters declared once.** Ranges, mapping, and formatting come from the
  configuration and behave the same in a DAW and in the browser.
- **Accessible controls.** UI semantics reach screen readers through ARIA on
  the web and the platform's accessibility APIs natively.
- **Tooling for the whole loop.** A CLI (`dev`, `build`, `doctor`), DevTools,
  Testing Library and Vitest integration, and end-to-end tests against a real
  VST3 host.

### Supported technologies

| Area             | Technology                                                                              |
| ---------------- | --------------------------------------------------------------------------------------- |
| UI               | TypeScript and React                                                                    |
| Audio processing | Rust                                                                                    |
| Native plugins   | [VST3 runtime](https://soundor.dev/docs/vst3-runtime): Linux x86-64, macOS, Windows x64 |
| Browser          | [Web runtime](https://soundor.dev/docs/web-runtime): DOM, Web Audio, and WebAssembly    |

### Built with Soundor

[Soundor Orbit](https://github.com/soundor/orbit) and
[Soundor Prism](https://github.com/soundor/prism) are audio plugins built with
Soundor, released as VST3 plugins and playable in the browser.

## Getting Started

Use Node.js 24 and pnpm 12; npm works too, Yarn and bun are not supported.
Install Rust stable; VST3 builds also need the platform's linker (a C++
compiler driver on Linux, Apple's Command Line Tools, or Visual Studio's Build
Tools).

```sh
pnpm create soundor-app my-plugin
cd my-plugin
pnpm doctor         # check the toolchain
pnpm dev            # run the plugin
```

The scaffolder asks for the runtimes, VST3 (the default), web or both, and
`pnpm dev` runs the first of them. It pins every Soundor package to an exact
version: Soundor is pre-1.0, and a minor release can change APIs. To add a
runtime later, follow the
[getting started guide](https://soundor.dev/docs/getting-started).

## Documentation

All guides and references are at [soundor.dev](https://soundor.dev/docs).
Start with:

- [The idea](https://soundor.dev/docs): what Soundor shares and what you implement.
- [Getting started](https://soundor.dev/docs/getting-started): create a plugin and run it.
- [Architecture](https://soundor.dev/docs/architecture): packages, runtime boundaries, rendering, and threading.
- [Project lifecycle](https://soundor.dev/docs/project-lifecycle): config, code generation, builds, and reloads.
- [React UI](https://soundor.dev/docs/react), [parameters](https://soundor.dev/docs/parameters), and [testing](https://soundor.dev/docs/testing).

The [basic example](https://soundor.dev/docs/examples/basic) implements a gain
plugin in both runtimes. The
[primitives example](https://soundor.dev/docs/examples/primitives)
demonstrates UI components, focus, accessibility, canvases, and animation.

## Development

Use Node.js 24 (exact version in [`.nvmrc`](.nvmrc)) with Corepack, which
provides the pnpm version pinned in [`package.json`](package.json). Native
checks build the engine; the first run compiles Skia, ANGLE, and Hermes. See
the [contributor setup](https://soundor.dev/docs/contribute/setup) for their
requirements, focused checks, and example commands.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm check          # format, lint, build, and tests: what CI's Verify job runs
pnpm check:native   # native lint and tests
```

## Contributing

Contributions, bug reports, and ideas are welcome. Open an
[issue](https://github.com/soundor/soundor/issues) to discuss a change before a
large pull request, and read the
[contributor guide](https://soundor.dev/docs/contribute).

## Ecosystem

| Project                                                     | Description                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------------ |
| **Soundor**                                                 | A framework for building audio plugins with React, TypeScript, and Rust. |
| [Soundor Components](https://github.com/soundor/components) | A UI component library designed for audio applications.                  |
| [Soundor Icons](https://github.com/soundor/icons)           | Open-source icon collections for Soundor applications.                   |
| [Soundor Orbit](https://github.com/soundor/orbit)           | A three-voice stereo delay.                                              |
| [Soundor Prism](https://github.com/soundor/prism)           | A parametric equalizer with real-time spectrum analysis.                 |

## License & Branding

Soundor is [MIT licensed](LICENSE). Native dependencies carry their own
notices; see
[engine attribution](https://soundor.dev/docs/engine#licenses-and-attribution).

The Soundor name and logos are not part of the software license: the logo
files in [`assets/brand`](assets/brand) have their own
[notice](assets/brand/LICENSE.md). You are free to build and sell plugins,
open source or proprietary, with Soundor under the MIT License, and to say
they are built with Soundor; please don't present them as official Soundor
releases. See [BRANDING.md](BRANDING.md), the
[Soundor Brand Guidelines](https://soundor.dev/brand), and the
[Privacy Policy](https://soundor.dev/privacy).
