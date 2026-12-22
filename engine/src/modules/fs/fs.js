// soundor:fs — asynchronous file access confined to the plugin's private data
// directory. Paths are relative ('presets/warm.json'); there is no way to name
// a file outside that directory. saveFile() and openFiles() write and
// read elsewhere: the files the user chooses, in the system's window.

import {
  fsOperation,
  openFiles as open,
  readOpenedFile,
  saveFile as save,
} from 'soundor:internal/platform';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function path(value) {
  if (typeof value !== 'string')
    throw new TypeError('soundor:fs paths must be strings');
  return value;
}

/** The file's bytes. */
export function readBytes(file) {
  return fsOperation('readBytes', path(file), null, false);
}

/** The file's contents, decoded as UTF-8. */
export async function readText(file) {
  return decoder.decode(await readBytes(file));
}

function bytesOf(data) {
  return data instanceof ArrayBuffer
    ? new Uint8Array(data)
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/** Replaces the file atomically, creating missing parent directories. */
export function writeBytes(file, data) {
  if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
    throw new TypeError('writeBytes() expects an ArrayBuffer or a typed array');
  }
  return fsOperation('writeBytes', path(file), bytesOf(data), false);
}

/** Writes `text` as UTF-8, atomically. */
export function writeText(file, text) {
  return fsOperation(
    'writeBytes',
    path(file),
    encoder.encode(String(text)),
    false,
  );
}

/** The directory's entries ({ name, kind }), sorted by name. */
export function readDir(directory = '.') {
  return fsOperation('readDir', path(directory), null, false);
}

export function mkdir(directory, options = {}) {
  return fsOperation(
    'mkdir',
    path(directory),
    null,
    Boolean(options.recursive),
  );
}

/** Removes a file, or a directory (which must be empty unless `recursive`). */
export function remove(target, options = {}) {
  return fsOperation('remove', path(target), null, Boolean(options.recursive));
}

/** { kind, size, modified } of an entry, or null if it does not exist. */
export function stat(target) {
  return fsOperation('stat', path(target), null, false);
}

export async function exists(target) {
  return (await stat(target)) !== null;
}

/**
 * Asks the user where to save a file, in the system's window, and writes
 * `data` there: { name } of the file, or null when they cancelled.
 */
export async function saveFile(options) {
  if (options === null || typeof options !== 'object')
    throw new TypeError('saveFile(): expected { name, data }');
  const { name, data } = options;
  if (typeof name !== 'string' || name === '')
    throw new TypeError('saveFile(): name must be a non-empty string');
  if (
    name === '.' ||
    name === '..' ||
    ['/', '\\', '\0'].some((character) => name.includes(character))
  )
    throw new TypeError('saveFile(): name is a file name, not a path');
  if (typeof data === 'string') return save(name, encoder.encode(data));
  if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data)))
    throw new TypeError(
      'saveFile(): data must be a string, an ArrayBuffer or a typed array',
    );
  return save(name, bytesOf(data));
}

/**
 * Asks the user which files to open, in the system's window: { name, size,
 * text(), bytes() } of each, or null when they cancelled.
 */
export async function openFiles(options) {
  if (options === null || typeof options !== 'object')
    throw new TypeError('openFiles(): expected { types, multiple }');
  const { types, multiple } = options;
  if (!Array.isArray(types) || types.length === 0)
    throw new TypeError('openFiles(): types must name at least one extension');
  for (const type of types)
    if (typeof type !== 'string' || !/^(\.[\w+-]+)+$/.test(type))
      throw new TypeError(
        `openFiles(): types are extensions, as '.wav', not ${typeof type === 'string' ? `'${type}'` : typeof type}`,
      );
  const files = await open([...types], Boolean(multiple));
  if (files === null) return null;
  return Object.freeze(
    files.map(({ id, name, size }) =>
      Object.freeze({
        name,
        size,
        bytes: () => readOpenedFile(id),
        text: async () => decoder.decode(await readOpenedFile(id)),
      }),
    ),
  );
}
