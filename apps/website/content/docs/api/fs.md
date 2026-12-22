---
title: soundor:fs
description: Files in the plugin's private data directory, and files the user saves or opens.
---

Asynchronous file access, confined to the plugin's own data directory:
presets, user content, caches. Of the user's other files, a plugin only
reaches those the user chooses: [`saveFile()`](#savefile) writes one, and
[`openFiles()`](#openfiles) reads some.

```ts
import { readText, writeText, readDir } from 'soundor:fs';

await writeText('presets/warm.json', JSON.stringify(preset));
const warm = JSON.parse(await readText('presets/warm.json'));
const presets = await readDir('presets');
```

## Functions

| Function                       | What it does                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `readText(path)`               | The file's text (UTF-8).                                                                                     |
| `readBytes(path)`              | The file's bytes, as a `Uint8Array`.                                                                         |
| `writeText(path, text)`        | Replaces the file with `text`, atomically, creating missing parent directories.                              |
| `writeBytes(path, data)`       | The same, with an `ArrayBuffer` or a typed array.                                                            |
| `readDir(path?)`               | The directory's entries (the root without `path`): `{ name, kind }`, `kind` being `'file'` or `'directory'`. |
| `mkdir(path, { recursive? })`  | Makes a directory; with `recursive`, its parents too.                                                        |
| `remove(path, { recursive? })` | Removes a file, or a directory (with `recursive`, and what is in it).                                        |
| `stat(path)`                   | `{ kind, size, modified }` (`modified` in milliseconds since 1970), or `null` when nothing is there.         |
| `exists(path)`                 | Whether something is there.                                                                                  |

Every function returns a promise.

- **Paths** are relative and `/`-separated (`'presets/warm.json'`). `..`,
  absolute paths, and symlinks leading out of the directory are refused.
- **Writes are atomic:** a file is replaced whole or not at all.
- **Errors** are `DOMException`s, as on the Web: `NotFoundError`,
  `NotAllowedError`, and the like, the same in every runtime.
- **Where:** natively, `files/` in the plugin's private data directory
  (`<user application data>/Soundor/<plugin.id>`); in the browser, a private
  file tree in IndexedDB.

## saveFile

```ts
saveFile({ name, data }): Promise<{ name: string } | null>;
```

Asks the user where to save a file, in the system's window, and writes `data`
there: an exported preset, a rendered wavetable, a report.

```tsx
import { saveFile } from 'soundor:fs';

async function exportPreset() {
  const file = await saveFile({
    name: 'Warm.json',
    data: JSON.stringify(preset),
  });
  if (file !== null) setStatus(`Saved ${file.name}`);
}

<Pressable onPress={exportPreset}>…</Pressable>;
```

- **`name`** is the file name the window starts with, extension included: a
  name, not a path. The user may change it.
- **`data`** is a string, written as UTF-8, an `ArrayBuffer` or a typed array,
  as it is when you call.
- **It resolves** once the file is written, to its name, or to `null` when the
  user cancelled. The plugin never learns the file's folder.
- **Only on user input:** call it in response to a press, a key or an
  accessibility action, at most 5 seconds after. Otherwise it rejects with a
  `NotAllowedError`, as [`openURL()`](/docs/api/host#openurl) does.
- **One window at a time:** while one is open, another call rejects with an
  `InvalidStateError`.
- **Other errors:** a `TypeError` for wrong options, a `NotSupportedError`
  where the system has no such window, and when the file cannot be written, the
  errors of the functions above (`NotAllowedError`, `QuotaExceededError`).

The UI and the audio go on while the window is open. Closing the plugin's
editor closes it, as if the user cancelled.

| Runtime | The window                                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| macOS   | `NSSavePanel`, a sheet on the host's window                                                                                                            |
| Windows | The system's Save As dialog                                                                                                                            |
| Linux   | The desktop's, through the XDG desktop portal; without a portal, `zenity`'s or `kdialog`'s. Without either, a `NotSupportedError`                      |
| Web     | None: the browser downloads the file under `name`, to where it keeps downloads (or asks, if the user set it to). It resolves once the download started |

## openFiles

```ts
openFiles({ types, multiple? }): Promise<readonly OpenedFile[] | null>;

interface OpenedFile {
  readonly name: string; // 'Warm.preset.json', never a path
  readonly size: number; // in bytes
  text(): Promise<string>;
  bytes(): Promise<Uint8Array>;
}
```

Asks the user which files to open, in the system's window: presets, samples,
impulse responses, wavetables.

```tsx
import { openFiles } from 'soundor:fs';
import { presets } from 'soundor:presets';

async function importPresets() {
  const files = await openFiles({ types: ['.preset.json'], multiple: true });
  for (const file of files ?? []) await presets.import(await file.text());
}

<Pressable onPress={importPresets}>…</Pressable>;
```

- **`types`** are the extensions it takes, at least one: `['.wav', '.aiff']`.
  Each is a dot and letters, digits, `_`, `-` or `+`, or several such parts
  (`.preset.json`). They are enforced: the window shows such files, but some
  windows let the user pick others, and then `openFiles()` rejects with a
  `TypeError` and gives none. Case does not matter.
- **`multiple`** lets the user pick more than one file.
- **It resolves** to the files, or to `null` when the user cancelled.
- **User input, one window at a time, and errors** are as for `saveFile()`: a
  `NotAllowedError` without input, an `InvalidStateError` while either's window
  is open.

What a file's extension says is not what is in it: check its contents, as
`presets.import()` does.

### What a file gives

- **Its name, size and contents, to read.** Not its folder, and nothing
  beside it. It cannot be written.
- **While the editor lives.** Nothing is remembered: to have a file again
  later, copy it into the plugin's directory with `writeBytes()`.
- **As it was picked.** When the file changed or went since, `text()` and
  `bytes()` reject with a `NotReadableError`.
- **Whole, in memory.** Check `size` first when a file can be large: `size` is
  known without reading. A file larger than 1 GiB rejects with a
  `NotReadableError`.

| Runtime | The window                                   |
| ------- | -------------------------------------------- |
| macOS   | `NSOpenPanel`, a sheet on the host's window  |
| Windows | The system's Open dialog                     |
| Linux   | The desktop's, found as for `saveFile()`     |
| Web     | The browser's, through `<input type="file">` |

## In tests

[`testHost`](/docs/testing/test-host#saved-files) lists the files saved and
says what the user does in either window, and in
[end-to-end tests](/docs/driver/interacting#file-windows)
`answerFileWindow()` does.
