/**
 * openFiles() of `soundor:fs` in the browser: its file window, through an
 * <input type="file">. The same checks, limits and errors as the VST3
 * runtime's.
 */

/** A file the user picked, read while the page lives. */
export interface OpenedFile {
  readonly name: string;
  readonly size: number;
  text(): Promise<string>;
  bytes(): Promise<Uint8Array>;
}

/** The most a file is read into memory: 1 GiB, as natively. */
const LARGEST_READ = 2 ** 30;

let windowOpen = false;

/** Whether openFiles()'s window shows: no other opens meanwhile. */
export function fileWindowOpen(): boolean {
  return windowOpen;
}

/** openFiles()'s options, checked. */
function checked(options: unknown): { types: string[]; multiple: boolean } {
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

/** Shows the browser's window: the files picked, none when cancelled. */
function pick(types: string[], multiple: boolean): Promise<File[]> {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = multiple;
  // Some browsers match the last part of a name only: '.json' too for
  // '.preset.json'. What was picked is checked anyway.
  input.accept = [
    ...new Set(
      types.flatMap((type) => [type, type.slice(type.lastIndexOf('.'))]),
    ),
  ].join();
  // In the page while the window shows: Safari forgets one that is not.
  input.hidden = true;
  document.body.append(input);
  return new Promise<File[]>((resolve) => {
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  }).finally(() => input.remove());
}

function openedFile(file: File): OpenedFile {
  const unreadable = (why: string) =>
    new DOMException(`cannot read '${file.name}': ${why}`, 'NotReadableError');
  const { name, size } = file;
  const bytes = async () => {
    if (size > LARGEST_READ) throw unreadable('it is larger than 1 GiB');
    let read: ArrayBuffer | undefined;
    try {
      read = await file.arrayBuffer();
    } catch {
      // Whatever the browser calls it.
    }
    if (read?.byteLength !== size)
      throw unreadable('it changed or went since it was picked');
    return new Uint8Array(read);
  };
  return Object.freeze({
    name,
    size,
    bytes,
    text: async () => new TextDecoder().decode(await bytes()),
  });
}

export async function openFiles(options: {
  readonly types: readonly string[];
  readonly multiple?: boolean;
}): Promise<readonly OpenedFile[] | null> {
  const { types, multiple } = checked(options);
  if (windowOpen)
    throw new DOMException(
      'openFiles(): a file window is already open',
      'InvalidStateError',
    );
  if (
    navigator.userActivation !== undefined &&
    !navigator.userActivation.isActive
  )
    throw new DOMException(
      'openFiles(): only in response to user input (a press, a key or an accessibility action)',
      'NotAllowedError',
    );
  windowOpen = true;
  let files: File[];
  try {
    files = await pick(types, multiple);
  } finally {
    windowOpen = false;
  }
  if (files.length === 0) return null;
  for (const { name } of files)
    if (!types.some((type) => name.toLowerCase().endsWith(type.toLowerCase())))
      throw new TypeError(
        `openFiles(): '${name}' is none of ${types.join(', ')}`,
      );
  return Object.freeze(files.map(openedFile));
}
