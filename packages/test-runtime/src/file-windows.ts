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

/** A file the user picks in a test. */
export interface TestFileInit {
  readonly name: string;
  /** What it holds; an Error is what reading it rejects with. */
  readonly data: string | ArrayBuffer | ArrayBufferView | Error;
  /** The size it says it has: its data's by default. */
  readonly size?: number;
}

/**
 * What the user does in an open window: the files they pick, null when they
 * cancel, or an Error when the window fails.
 */
export type OpenFilesAnswer = readonly TestFileInit[] | null | Error;

/** A file openFiles() (soundor:fs) gives. */
export interface OpenedTestFile {
  readonly name: string;
  readonly size: number;
  text(): Promise<string>;
  bytes(): Promise<Uint8Array>;
}

/** openFiles()'s options, checked as the runtimes check them. */
export function openFilesOptions(options: unknown): {
  types: string[];
  multiple: boolean;
} {
  if (options === null || typeof options !== 'object')
    throw new TypeError('openFiles(): expected { types, multiple }');
  const { types, multiple } = options as {
    types?: unknown;
    multiple?: unknown;
  };
  if (!Array.isArray(types) || types.length === 0)
    throw new TypeError('openFiles(): types must name at least one extension');
  for (const type of types as unknown[])
    if (typeof type !== 'string' || !/^(\.[\w+-]+)+$/.test(type))
      throw new TypeError(
        `openFiles(): types are extensions, as '.wav', not ${typeof type === 'string' ? `'${type}'` : typeof type}`,
      );
  return { types: [...(types as string[])], multiple: Boolean(multiple) };
}

function bytesOf(data: string | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
}

/** The files the user picked, checked as the runtimes check them. */
export function openedFiles(
  picked: readonly TestFileInit[],
  { types, multiple }: { types: string[]; multiple: boolean },
): readonly OpenedTestFile[] {
  if (!multiple && picked.length > 1)
    throw new TypeError(
      'openFiles(): only one file can be picked without multiple',
    );
  for (const { name } of picked)
    if (!types.some((type) => name.toLowerCase().endsWith(type.toLowerCase())))
      throw new TypeError(
        `openFiles(): '${name}' is none of ${types.join(', ')}`,
      );
  return Object.freeze(
    picked.map(({ name, data, size }) => {
      const held = data instanceof Error ? data : bytesOf(data);
      const bytes = async () => {
        if (held instanceof Error) throw held;
        return held.slice();
      };
      return Object.freeze({
        name,
        size: size ?? (held instanceof Error ? 0 : held.length),
        bytes,
        text: async () => new TextDecoder().decode(await bytes()),
      });
    }),
  );
}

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
  if (
    typeof data === 'string' ||
    data instanceof ArrayBuffer ||
    ArrayBuffer.isView(data)
  )
    return { name, data: bytesOf(data) };
  throw new TypeError(
    'saveFile(): data must be a string, an ArrayBuffer or a typed array',
  );
}
