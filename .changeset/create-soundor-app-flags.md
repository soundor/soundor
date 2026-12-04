---
'create-soundor-app': patch
---

`create-soundor-app` runs without a terminal: `--runtime vst3|web` (repeated or comma-separated) and `--pm pnpm|npm` answer its questions, and `--yes` takes the defaults for the rest (VST3, the package manager it was started with or else npm) and clears a non-empty current directory. Without a terminal or with `CI` set, a missing answer is an error naming its flag, and a cancelled question or input that ends early exits non-zero instead of exiting 0 having created nothing.
