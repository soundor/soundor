/**
 * saveFile() of `soundor:fs` in the browser: a page has no save window every
 * browser offers, so the file is downloaded, under the suggested name, to
 * where the browser keeps downloads (or asks). The same checks and errors as
 * the VST3 runtime's.
 */

import { fileWindowOpen } from './open-files';

/** How long a download's Blob is kept: browsers read it after the click. */
const KEPT_MILLISECONDS = 60_000;

/** saveFile()'s options, checked. */
function checked(options: unknown): { name: string; data: BlobPart } {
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
    typeof data !== 'string' &&
    !(data instanceof ArrayBuffer) &&
    !ArrayBuffer.isView(data)
  )
    throw new TypeError(
      'saveFile(): data must be a string, an ArrayBuffer or a typed array',
    );
  return { name, data: data as BlobPart };
}

export async function saveFile(options: {
  readonly name: string;
  readonly data: string | ArrayBuffer | ArrayBufferView;
}): Promise<{ readonly name: string } | null> {
  const { name, data } = checked(options);
  if (fileWindowOpen())
    throw new DOMException(
      'saveFile(): a file window is already open',
      'InvalidStateError',
    );
  if (
    navigator.userActivation !== undefined &&
    !navigator.userActivation.isActive
  )
    throw new DOMException(
      'saveFile(): only in response to user input (a press, a key or an accessibility action)',
      'NotAllowedError',
    );
  // A type of its own for no browser to open it instead, or to change its
  // name's extension.
  const url = URL.createObjectURL(
    new Blob([data], { type: 'application/octet-stream' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), KEPT_MILLISECONDS);
  return { name };
}
