// @vitest-environment happy-dom
import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';

import { openFiles } from './open-files';
import { saveFile } from './save-file';

const activation = { isActive: true };
let click: MockInstance<HTMLInputElement['click']>;

/** The input whose window shows. */
const input = () => click.mock.contexts.at(-1) as HTMLInputElement;

beforeEach(() => {
  activation.isActive = true;
  vi.stubGlobal('navigator', { userActivation: activation });
  click = vi
    .spyOn(HTMLInputElement.prototype, 'click')
    .mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The user picks these files in the window that shows. */
function pick(...files: File[]): void {
  Object.defineProperty(input(), 'files', { value: files });
  input().dispatchEvent(new Event('change'));
}

it('shows the browser window and gives the files picked', async () => {
  const opening = openFiles({
    types: ['.preset.json', '.wav'],
    multiple: true,
  });
  expect(input()).toMatchObject({
    type: 'file',
    multiple: true,
    accept: '.preset.json,.json,.wav',
    isConnected: true,
  });
  pick(new File(['hé'], 'One.preset.json'), new File(['2'], 'TWO.WAV'));
  const files = (await opening)!;
  expect(files.map(({ name, size }) => [name, size])).toEqual([
    ['One.preset.json', 3],
    ['TWO.WAV', 1],
  ]);
  expect(await files[0]!.text()).toBe('hé');
  expect(await files[1]!.bytes()).toEqual(new Uint8Array([50]));
  expect(input().isConnected).toBe(false);
});

it('gives null when the user cancels, and none when a type is wrong', async () => {
  const cancelled = openFiles({ types: ['.wav'] });
  expect(input().multiple).toBe(false);
  input().dispatchEvent(new Event('cancel'));
  await expect(cancelled).resolves.toBeNull();

  const wrong = openFiles({ types: ['.wav', '.aiff'], multiple: true });
  pick(new File([''], 'a.wav'), new File([''], 'b.txt'));
  await expect(wrong).rejects.toThrow(
    new TypeError("openFiles(): 'b.txt' is none of .wav, .aiff"),
  );
});

it('rejects reading a file that changed, went or is too large', async () => {
  const gone = new File(['x'], 'gone.wav');
  vi.spyOn(gone, 'arrayBuffer').mockRejectedValue(
    new DOMException('?', 'NotFoundError'),
  );
  const changed = new File(['x'], 'changed.wav');
  vi.spyOn(changed, 'arrayBuffer').mockResolvedValue(new ArrayBuffer(2));
  const large = new File(['x'], 'large.wav');
  Object.defineProperty(large, 'size', { value: 2 ** 30 + 1 });
  const opening = openFiles({ types: ['.wav'], multiple: true });
  pick(gone, changed, large);
  const files = (await opening)!;
  const why = 'it changed or went since it was picked';
  for (const [index, message] of [
    `cannot read 'gone.wav': ${why}`,
    `cannot read 'changed.wav': ${why}`,
    "cannot read 'large.wav': it is larger than 1 GiB",
  ].entries())
    await expect(files[index]!.text()).rejects.toMatchObject({
      name: 'NotReadableError',
      message,
    });
});

it('refuses what the native runtime refuses, with its errors', async () => {
  for (const [options, message] of [
    [undefined, 'expected { types, multiple }'],
    [{ types: [] }, 'types must name at least one extension'],
    [{ types: ['wav'] }, "types are extensions, as '.wav', not 'wav'"],
    [{ types: ['audio/*'] }, "types are extensions, as '.wav', not 'audio/*'"],
    [{ types: [1] }, "types are extensions, as '.wav', not number"],
  ] as const)
    await expect(openFiles(options as never)).rejects.toThrow(
      new TypeError(`openFiles(): ${message}`),
    );
  expect(click).not.toHaveBeenCalled();

  const opening = openFiles({ types: ['.wav'] });
  await expect(openFiles({ types: ['.wav'] })).rejects.toMatchObject({
    name: 'InvalidStateError',
  });
  await expect(saveFile({ name: 'a', data: '' })).rejects.toMatchObject({
    name: 'InvalidStateError',
    message: 'saveFile(): a file window is already open',
  });
  input().dispatchEvent(new Event('cancel'));
  await opening;
  activation.isActive = false;
  await expect(openFiles({ types: ['.wav'] })).rejects.toMatchObject({
    name: 'NotAllowedError',
  });
});
