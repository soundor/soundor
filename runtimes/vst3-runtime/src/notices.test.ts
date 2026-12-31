import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { nativeNotices } from './notices';

it('requires the native notices for release and warns during development', () => {
  const root = mkdtempSync(join(tmpdir(), 'vst3-notices-'));
  const input = {
    engineDirectory: join(root, 'engine'),
    adapterDirectory: join(root, 'adapter'),
  };
  const write = (directory: string, name: string, text: string) => {
    const folder = join(directory, 'licenses', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'LICENSE'), text);
  };
  try {
    for (const name of ['engine', 'skia', 'hermes', 'angle', 'yoga'])
      write(input.engineDirectory, name, name);
    write(input.adapterDirectory, 'vst3sdk', '');
    expect(() => nativeNotices(input)).toThrow('ada, VST3 SDK');
    const onMissing = vi.fn<(error: Error) => void>();
    expect(nativeNotices({ ...input, onMissing })).toHaveLength(5);
    expect(onMissing).toHaveBeenCalledOnce();
    write(input.engineDirectory, 'ada', 'ada');
    write(input.adapterDirectory, 'vst3sdk', 'Steinberg');
    expect(nativeNotices(input)).toHaveLength(7);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
