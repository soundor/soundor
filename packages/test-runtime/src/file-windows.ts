/** A file the UI saved with saveFile() (soundor:fs) in a test. */
export interface SavedTestFile {
  readonly name: string;
  readonly data: Uint8Array;
}

/**
 * What the user does in a save window: the name they save under, null when
 * they cancel, or an Error when the window or the write fails.
 */
export type SaveFileAnswer = string | null | Error;

/** saveFile()'s options, checked as the runtimes check them; the data copied. */
export function saveFileOptions(options: unknown): SavedTestFile {
  if (options === null || typeof options !== 'object')
    throw new TypeError('saveFile(): expected { name, data }');
  const { name, data } = options as { name?: unknown; data?: unknown };
  if (typeof name !== 'string' || name === '')
    throw new TypeError('saveFile(): name must be a non-empty string');
  if (
    name === '.' ||
    name === '..' ||
    ['/', '\\', '\0'].some((character) => name.includes(character))
  )
    throw new TypeError('saveFile(): name is a file name, not a path');
  if (typeof data === 'string')
    return { name, data: new TextEncoder().encode(data) };
  if (data instanceof ArrayBuffer)
    return { name, data: new Uint8Array(data.slice(0)) };
  if (ArrayBuffer.isView(data))
    return {
      name,
      data: new Uint8Array(
        data.buffer,
        data.byteOffset,
        data.byteLength,
      ).slice(),
    };
  throw new TypeError(
    'saveFile(): data must be a string, an ArrayBuffer or a typed array',
  );
}
