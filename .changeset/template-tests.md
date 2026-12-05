---
'create-soundor-app': minor
---

New projects are laid out like Soundor's own plugins, with tests at every level. The UI is a folder per part (`src/app/`, `src/controls/`, `src/ui/`), its entry is `src/main.tsx`, and each part's tests are in `__tests__/`. `pnpm test` runs those tests in the simulated runtime. With the VST3 runtime, `e2e/vst3/` holds end-to-end tests of the built plugin, its UI and its audio, which `pnpm test:vst3` builds the Debug VST3 for and runs in the VST3 host. The scaffolder asks which tests to include, all of them by default, and `--tests` / `--no-tests` and `--e2e` / `--no-e2e` answer without asking.
