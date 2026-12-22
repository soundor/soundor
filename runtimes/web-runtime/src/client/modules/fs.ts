// `soundor:fs` in the browser: a private file tree in IndexedDB, confined to
// this plugin's id. Of the user's own files it only reaches those they choose:
// saveFile() downloads one, openFiles() reads some.

import { hostContext } from '../context';
import { createFileSystem } from '../fs';
import { pluginDatabase } from '../persistence';

const { plugin } = hostContext();

export const {
  readBytes,
  readText,
  writeBytes,
  writeText,
  readDir,
  mkdir,
  remove,
  stat,
  exists,
} = createFileSystem(() => pluginDatabase(plugin.id));

export { openFiles } from '../open-files';
export { saveFile } from '../save-file';

export type { DirectoryEntry, FileStat } from '../fs';
