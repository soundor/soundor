---
'create-soundor-app': minor
---

New projects with the web runtime get end-to-end tests of their web build: `e2e/web/` holds Playwright tests that drag the slider with the browser's input and measure what the processor, compiled to WebAssembly, plays in Chromium. `pnpm test:web` builds the web version and runs them, serving it with `scripts/serve.ts`. The scaffolder offers each runtime's end-to-end tests separately, and `--e2e` / `--no-e2e` now include or leave out the end-to-end tests of every runtime chosen, so `--e2e` no longer requires the VST3 runtime.

The Rust library's tests (`lib/tests/`, `pnpm test:rust`) are a kind of tests too: the scaffolder offers them with the others, and `--rust-tests` / `--no-rust-tests` answer without asking.

End-to-end tests are now left out by default: they build the plugin before they run, and need a display or a browser. The scaffolder's question has only the UI and Rust tests ticked, and without a question a project gets those two; `--e2e` adds the end-to-end tests.
