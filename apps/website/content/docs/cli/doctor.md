---
title: 'soundor doctor'
description: "Checks the machine, the config and each runtime's prerequisites, and says what to fix."
---

```sh
soundor doctor [--json] [--config <path>]
```

`doctor` checks that a project can build, and says what to fix when it
cannot:

- **The machine:** the Node.js version, the package manager (pnpm or npm), and Rust.
- **The config:** that `soundor.config.ts` loads and is valid, with every
  problem and its path.
- **Each runtime's prerequisites:** for VST3, the platform, Rust, the
  linker (and on Linux the static C++ runtime and libcurl) and the prebuilt
  adapters; for the web, Vite, the host project, and the `wasm32-unknown-unknown`
  Rust target if `lib/Cargo.toml` exists.

| Option            | What it does                                               |
| ----------------- | ---------------------------------------------------------- |
| `--json`          | Prints `{ status, exitCode, checks }`, for scripts and CI. |
| `--config <path>` | The config to use, instead of finding `soundor.config.ts`. |

Each check is `ok`, `warn` or `fail`, with a detail. `doctor` exits with 1
when any check fails, else 0: a warning does not fail it.

## Good to know

- **Run it first** on a new machine, or when a build fails in a way that
  looks like the environment.
- **In CI**, before `build`: a missing tool fails in seconds, not after a
  long native build.
- **Rust checks use the project root**, so they see the same rustup toolchain as
  Cargo does during a build, even when you run `doctor` from a subdirectory or
  point `--config` at another project. Without a project config, the baseline
  Rust check uses your current directory.
- **It never throws** on a failing check: a broken config or runtime is one
  more failed check, and the others still run.
