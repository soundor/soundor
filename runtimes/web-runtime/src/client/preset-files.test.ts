// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { behaviors } from 'soundor:internal/parameters';
import { expect, it, vi } from 'vitest';

import type { WebManifest } from './manifest';
import { createParameterStore } from './parameters';
import { browserPresetFiles } from './preset-files';
import { ApplicationState, type Migrate } from './state';
import fixture from './testing/manifest.json';

let counter = 0;
function application(id: string, schemaVersion = 1, migrate?: Migrate) {
  const manifest = {
    ...fixture,
    plugin: { id, name: 'Presets', version: '2.0.0' },
    schemaVersion,
    userPresets: { extension: '.tone' },
  } as WebManifest;
  return new ApplicationState(
    manifest,
    createParameterStore(manifest.parameters, behaviors),
    migrate === undefined ? undefined : () => Promise.resolve(migrate),
  );
}

it("keeps the user's preset files in IndexedDB, and tells the site's other tabs", async () => {
  const id = `dev.soundor.preset-files-${++counter}`;
  const a = browserPresetFiles(id);
  const b = browserPresetFiles(id);
  const heard = vi.fn<() => void>();
  const off = b.watch!(heard);
  await a.write('Warm', '{"x":1}');
  await a.write('Cold', '{"x":2}');
  expect(await b.list()).toEqual([
    { id: 'Cold', text: '{"x":2}' },
    { id: 'Warm', text: '{"x":1}' },
  ]);
  await a.remove('Cold');
  expect((await b.list()).map((file) => file.id)).toEqual(['Warm']);
  await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(3));
  off();
  expect(b.reveal).toBeUndefined();
});

it('saves user presets that a later page lists, and migrates older ones', async () => {
  const id = `dev.soundor.preset-files-${++counter}`;
  const a = application(id);
  await a.ready;
  a.parameters.byId['gain']!.set(0.25);
  const ref = await a.presets.save({ name: 'Mine' });
  expect(ref).toEqual({ source: 'user', id: 'Mine' });
  expect(a.presets.export(ref).fileName).toBe('Mine.tone');
  expect(JSON.parse(a.presets.export(ref).text)).toMatchObject({
    kind: 'preset',
    schema: 1,
    plugin: { id, version: '2.0.0' },
    name: 'Mine',
  });
  await expect(a.presets.reveal()).rejects.toMatchObject({
    name: 'NotSupportedError',
  });
  // A page of a later release, whose migrate renames the parameter back.
  const migrate = vi.fn<Migrate>((_from, document) => document);
  const b = application(id, 2, migrate);
  await b.ready;
  expect(b.presets.list().map((preset) => preset.name)).toContain('Mine');
  expect(migrate).toHaveBeenCalledWith(1, expect.stringContaining('"Mine"'));
  b.presets.load(ref);
  expect(b.parameters.byId['gain']!.get()).toBe(0.25);
});
