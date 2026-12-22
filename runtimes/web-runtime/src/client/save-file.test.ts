// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { saveFile } from './save-file';

const activation = { isActive: true };
let downloads: { name: string; blob: Blob }[];
const revoke = vi.fn<(url: string) => void>();

beforeEach(() => {
  vi.useFakeTimers();
  activation.isActive = true;
  downloads = [];
  revoke.mockClear();
  const blobs = new Map<string, Blob>();
  vi.stubGlobal('navigator', { userActivation: activation });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:test/${blobs.size}`;
    blobs.set(url, blob as Blob);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoke);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ name: this.download, blob: blobs.get(this.href)! });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const read = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
  });

it('downloads the data under the suggested name', async () => {
  await expect(
    saveFile({ name: 'My preset.json', data: 'é' }),
  ).resolves.toEqual({ name: 'My preset.json' });
  await saveFile({ name: 'a.bin', data: new Uint8Array([65, 66, 67]) });
  await saveFile({ name: 'b.bin', data: new Uint8Array([68]).buffer });
  expect(downloads.map(({ name }) => name)).toEqual([
    'My preset.json',
    'a.bin',
    'b.bin',
  ]);
  const contents = Promise.all(downloads.map(({ blob }) => read(blob)));
  await vi.runAllTimersAsync();
  expect(await contents).toEqual(['é', 'ABC', 'D']);
  // Freed, once the browser has had time to read them.
  expect(revoke).toHaveBeenCalledTimes(3);
});

it('refuses what the native runtime refuses, with its errors', async () => {
  for (const [options, message] of [
    [undefined, 'expected { name, data }'],
    [{ data: '' }, 'name must be a non-empty string'],
    [{ name: '../x', data: '' }, 'name is a file name, not a path'],
    [{ name: 'a\\b', data: '' }, 'name is a file name, not a path'],
    [
      { name: 'a', data: 1 },
      'data must be a string, an ArrayBuffer or a typed array',
    ],
  ] as const)
    await expect(saveFile(options as never)).rejects.toThrow(
      new TypeError(`saveFile(): ${message}`),
    );
  activation.isActive = false;
  await expect(saveFile({ name: 'a', data: '' })).rejects.toMatchObject({
    name: 'NotAllowedError',
    message:
      'saveFile(): only in response to user input (a press, a key or an accessibility action)',
  });
  expect(downloads).toEqual([]);
});
