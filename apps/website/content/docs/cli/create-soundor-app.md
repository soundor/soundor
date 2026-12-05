---
title: 'create-soundor-app'
description: 'Creating a project from the template.'
---

Source: [`packages/create-soundor-app/`](https://github.com/soundor/soundor/tree/main/packages/create-soundor-app).

Project scaffolder for Soundor applications.

## Usage

```sh
pnpm create soundor-app my-plugin
# or
npm create soundor-app my-plugin
```

The scaffolder asks which runtimes the plugin targets: the VST3 runtime (the
default), the web runtime, or both. Then it asks which tests to include: the
UI tests and the Rust library's tests, ticked, and the end-to-end tests, not
ticked: one choice for the end-to-end tests of every runtime chosen (VST3,
web), which build the plugin before they run and need a display or a browser. The generated project includes a Soundor
config (plugin identity, parameters, the chosen runtimes), its
dependencies, and the Rust processor and controller crate in `lib/`, which
`soundor gen` then gives its SDK. VST3 and Web hosts are managed by their installed packages
and create no `runtimes/` directory. When adding custom browser inputs, add a separate
[`tsconfig.web.json`](/docs/web-runtime#browser-typescript-environment) and its
root solution reference; built-in inputs need neither. The scaffolder installs the dependencies with the package
manager it was started with, pnpm or npm, the two Soundor supports. Started
any other way, it asks which of them to use.

The project's UI is in `src/`, a folder per part of it (`app/`, `controls/`,
`ui/`), each with its tests in `__tests__/`, which `test` runs in the
[simulated runtime](/docs/testing) (`vitest.config.ts`). With the VST3
runtime, `e2e/vst3/` holds [end-to-end tests](/docs/testing/e2e) of the built
plugin, its UI and its audio, which `test:vst3` builds the Debug VST3 for and
runs in the VST3 host (`vitest.vst3.config.ts`); `@soundor/vitest-e2e` is a
devDependency only then. With the web runtime, `e2e/web/` holds Playwright
tests of the web build in Chromium, its UI and what it plays, which `test:web`
builds it for and serves with `scripts/serve.ts` (`playwright.config.ts`;
install the browser once with `pnpm exec playwright install chromium`). Both
kinds of end-to-end tests share `tsconfig.e2e.json`. `test:rust` runs the
Rust library's tests, in `lib/tests/`. Tests left out take their files,
scripts and packages with them, and Vitest too when none are left.

The project's `dev` script runs [`soundor dev`](/docs/cli/dev) with the first
runtime chosen (VST3 if both are); with both, `dev:web` runs the web runtime.
`build` builds every runtime; with both, `build:vst3` and `build:web` build
one. With the VST3 runtime, the project has `@soundor/vst3-host` as a
devDependency, the runtime's peer, which [`soundor dev`](/docs/cli/dev#what-soundor-dev-vst3-opens)
opens the plugin in.

## Options

Each question has a flag, so the scaffolder runs without a terminal: in CI,
scripts, Docker builds or a coding agent.

| Option                            | Answers                                                                                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<name>`                          | The project's directory and package name; `.` scaffolds into the current directory.                                                                                          |
| `--runtime <vst3\|web>`           | The runtimes. Repeat it (`--runtime vst3 --runtime web`) or separate them with commas (`--runtime vst3,web`).                                                                |
| `--rust-tests`, `--no-rust-tests` | Includes (the default) or leaves out the Rust library's tests (`lib/tests/`).                                                                                                |
| `--tests`, `--no-tests`           | Includes (the default) or leaves out the UI tests.                                                                                                                           |
| `--e2e`, `--no-e2e`               | Includes or leaves out (the default) the end-to-end tests of every runtime chosen: the VST3 plugin's in the VST3 host, the web build's in Chromium.                          |
| `--pm <pnpm\|npm>`                | The package manager, instead of the one the scaffolder was started with.                                                                                                     |
| `-y`, `--yes`                     | Uses the defaults for whatever no flag gives: VST3, then the package manager it was started with (npm when that is neither), and clears a non-empty current directory (`.`). |

```sh
npm create soundor-app@latest my-plugin -- --runtime vst3,web --pm npm
pnpm create soundor-app my-plugin --runtime vst3 --yes
pnpm create soundor-app my-plugin --runtime vst3,web --e2e --yes
```

npm passes options to the scaffolder only after `--`. When stdin is not a
terminal, or `CI` is set, the scaffolder asks nothing: an answer that no flag
(or `--yes`) gives is an error naming the flag, with a non-zero exit, and so
are a cancelled question and input that ends before every question is
answered. Tests are the exception: without a question, the project gets the
defaults for every kind no flag decides, the UI and Rust tests. The project name has no default, even with
`--yes`.

## Dependency versions

The project pins each direct Soundor dependency exactly. The scaffolder first
tries the versions it was built and tested with (the template's **golden
versions**). Each independent package has its own golden version: the VST3
runtime, web runtime and VST3 host need not share the CLI's version.

Before generating files, the scaffolder resolves the entire dependency tree
with the chosen package manager, without installing dependencies or running
install scripts. This checks transitive dependencies too, including the
engine required by the VST3 runtime. The check respects that manager's registry
and release-age policy; it never adds age exclusions or changes the policy.
For `.` it retains `.npmrc` and `pnpm-workspace.yaml` when clearing the directory.

If required versions are still awaiting publication or registry checks, or are
too young for the policy, the scaffolder tries older stable versions within
the template's declared compatibility bounds. It keeps CLI/config/React on the
same release while selecting independently versioned packages separately.
It never selects a direct Soundor dependency newer than its golden version.
A successful fallback is reported, and the generated project includes the
chosen manager's resolved lockfile so installation uses the checked tree.
Resolution checks registry metadata; the subsequent installation downloads
the packages and can still report download or install-script failures.

If no supported combination is ready, the scaffolder reports the package
manager's failure. Wait for publication or the release-age window to pass.
Changing an age policy can allow a published package; it cannot make an
unpublished version available. Network, authentication and other unrelated
failures are reported directly.

React, TypeScript and the Node and React types use the ranges Soundor itself
is built and tested with.

### Maintaining template compatibility

`packages/create-soundor-app/src/template-support.ts` declares a minimum
supported version for each direct Soundor release group. The initial minimum
is the current golden version. Subsequent compatible package releases advance
the golden version automatically at build time and leave the minimum unchanged.
When the template starts requiring a newer API or configuration, raise only
the affected minimum. Its Rust crate counts: `lib/` builds against the SDK
of the installed `soundor`, so a change to it that needs a newer SDK raises
the CLI/config/React minimum. Review compatibility before accepting a breaking package
release as a new golden version. The engine's constraints belong to the
selected VST3 runtime, rather than the template.

## License

MIT
