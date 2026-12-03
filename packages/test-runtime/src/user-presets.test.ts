import { resolveConfig } from '@soundor/config';
import {
  describeState,
  presetFileId,
  presetOperation,
  stateJson,
} from '@soundor/core';
import { expect, it, vi } from 'vitest';

import { createTestRuntime } from './runtime';

function fixture(files: Record<string, string> = {}) {
  const config = resolveConfig({
    plugin: { id: 'test.user-presets', name: 'User presets', version: '1.2.0' },
    runtimes: [],
    userPresets: { extension: '.tone' },
    schema: {
      parameters: {
        gain: { type: 'float32', min: 0, max: 1, default: 0.5 },
        solo: { type: 'boolean', default: false, preset: false },
        bypass: { type: 'boolean', default: false, role: 'bypass' },
      },
      state: {
        pattern: { type: 'int32[]', default: [], maxLength: 8, preset: true },
        view: { type: 'int32', default: 0 },
      },
    },
    presets: [{ id: 'init', name: 'Init' }],
  });
  return createTestRuntime({
    plugin: {
      id: config.plugin.id,
      name: config.plugin.name,
      version: '1.2.0',
    },
    parameters: config.parameters,
    state: describeState(config.state),
    presets: JSON.parse(stateJson(config.presets)),
    userPresets: { extension: config.userPresets!.extension, files },
  });
}
const user = (id: string) => ({ source: 'user' as const, id });

it('saves what presets carry as a file, lists it after the factory ones and selects it', async () => {
  const r = fixture();
  await r.presets.ready;
  r.parameters.byId.gain!.set(0.75);
  r.parameters.byId.solo!.set(true);
  r.state.fields.pattern!.set([1, 2]);
  r.state.fields.view!.set(3);
  const ref = await r.presets.save({
    name: 'Warm',
    metadata: { author: 'Me' },
  });
  expect(ref).toEqual(user('Warm'));
  expect(r.presets.list().map((p) => p.name)).toEqual(['Init', 'Warm']);
  expect(r.presets.getSnapshot()).toEqual({
    selected: user('Warm'),
    name: 'Warm',
    modified: false,
    missing: false,
  });
  expect(JSON.parse(r.presetFiles.files.get('Warm')!)).toEqual({
    version: 1,
    kind: 'preset',
    schema: 1,
    plugin: { id: 'test.user-presets', version: '1.2.0' },
    name: 'Warm',
    metadata: { author: 'Me' },
    parameters: { gain: 0.75 },
    state: { pattern: [1, 2] },
  });
  // Loading it writes only what presets carry.
  r.presets.load({ source: 'factory', id: 'init' });
  r.parameters.byId.solo!.set(false);
  r.presets.load(ref);
  expect(r.parameters.byId.gain!.get()).toBe(0.75);
  expect(r.parameters.byId.solo!.get()).toBe(false);
  expect(r.state.fields.view!.get()).toBe(3);
  r.dispose();
});

it('numbers a name another user preset has, and makes names file names', async () => {
  const r = fixture();
  await r.presets.save({ name: 'Warm' });
  expect(await r.presets.save({ name: 'warm' })).toEqual(user('warm 2'));
  expect(r.presets.getSnapshot().name).toBe('warm 2');
  const slash = await r.presets.save({ name: 'A/B: test' });
  expect(slash).toEqual(user('A-B- test'));
  expect(r.presets.list().find((p) => p.ref.id === slash.id)!.name).toBe(
    'A/B: test',
  );
  expect(presetFileId('con')).toBe('con-');
  expect(presetFileId('...')).toBe('Preset');
  await expect(r.presets.save({ name: '  ' })).rejects.toThrow('nonempty');
  await expect(
    r.presets.save({ name: 'X', metadata: [] as never }),
  ).rejects.toThrow('metadata: expected a JSON object');
  r.dispose();
});

it('overwrites, renames and deletes user presets; factory ones are read-only', async () => {
  const r = fixture();
  const warm = await r.presets.save({ name: 'Warm', metadata: { a: 1 } });
  r.parameters.byId.gain!.set(0.25);
  expect(r.presets.getSnapshot().modified).toBe(true);
  expect(await r.presets.overwrite(warm)).toEqual(warm);
  expect(r.presets.getSnapshot().modified).toBe(false);
  expect(JSON.parse(r.presetFiles.files.get('Warm')!)).toMatchObject({
    metadata: { a: 1 },
    parameters: { gain: 0.25 },
  });
  // A rename moves the file; the selection follows it.
  const hot = await r.presets.rename(warm, 'Hot');
  expect(hot).toEqual(user('Hot'));
  expect([...r.presetFiles.files.keys()]).toEqual(['Hot']);
  expect(r.presets.getSnapshot()).toMatchObject({ selected: hot, name: 'Hot' });
  // Deleted, it stays selected, missing.
  await r.presets.delete(hot);
  expect(r.presetFiles.files.size).toBe(0);
  expect(r.presets.getSnapshot()).toEqual({
    selected: hot,
    name: 'Hot',
    modified: false,
    missing: true,
  });
  await expect(
    r.presets.delete({ source: 'factory', id: 'init' }),
  ).rejects.toThrow('read-only');
  await expect(r.presets.rename(user('nope'), 'X')).rejects.toThrow(
    "Unknown user preset 'nope'",
  );
  r.dispose();
});

it('reads files an earlier release or another instance wrote, as far as they fit', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const r = fixture({
    Old: JSON.stringify({
      version: 1,
      kind: 'preset',
      plugin: { id: 'test.user-presets', version: '1.0.0' },
      name: 'Old',
      parameters: { gain: 9, removed: 1 },
      state: { pattern: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
    }),
    Renamed: JSON.stringify({
      version: 1,
      kind: 'preset',
      plugin: { id: 'test.user-presets', version: '1.0.0' },
      name: 'Before',
      parameters: {},
    }),
    Foreign: JSON.stringify({
      version: 1,
      kind: 'preset',
      plugin: { id: 'other', version: '1' },
      name: 'Foreign',
    }),
    Project: JSON.stringify({ version: 1, kind: 'project' }),
    Broken: '{',
  });
  await r.presets.ready;
  expect(r.presets.list().map((p) => p.ref.id)).toEqual([
    'init',
    'Old',
    'Renamed',
  ]);
  // A file renamed outside the plugin takes the file's name.
  expect(r.presets.list()[2]!.name).toBe('Renamed');
  r.presets.load(user('Old'));
  expect(r.parameters.byId.gain!.get()).toBe(1);
  expect(r.state.fields.pattern!.get()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(warn).toHaveBeenCalledTimes(3);
  // Another instance's changes, once read again.
  r.presetFiles.files.delete('Old');
  await r.presets.refresh();
  expect(r.presets.getSnapshot()).toMatchObject({ missing: true, name: 'Old' });
  warn.mockRestore();
  r.dispose();
});

it('imports and exports preset files, refusing another plugin’s', async () => {
  const r = fixture();
  const exported = r.presets.export({ source: 'factory', id: 'init' });
  expect(exported.fileName).toBe('Init.tone');
  expect(JSON.parse(exported.text)).toMatchObject({
    kind: 'preset',
    name: 'Init',
  });
  expect(await r.presets.import(exported.text)).toEqual(user('Init'));
  expect(await r.presets.import(exported.text)).toEqual(user('Init 2'));
  expect(JSON.parse(r.presetFiles.files.get('Init 2')!).name).toBe('Init 2');
  await expect(
    r.presets.import(exported.text.replace('test.user-presets', 'other')),
  ).rejects.toThrow("This preset belongs to another plugin ('other')");
  await expect(r.presets.import('{"version":1}')).rejects.toThrow(
    'This is not a preset file',
  );
  await r.presets.reveal();
  expect(r.presetFiles.revealed).toBe(1);
  r.dispose();
});

it('saves and restores a user preset selection with the instance', async () => {
  const r = fixture();
  const warm = await r.presets.save({ name: 'Warm' });
  const saved = r.presets.saved();
  r.presets.load({ source: 'factory', id: 'init' });
  r.restoreSnapshot({
    version: 1,
    parameters: { gain: 0.5 },
    state: {},
    preset: saved,
  });
  expect(r.presets.getSnapshot().selected).toEqual(warm);
  r.dispose();
});

it("runs a Rust controller's user preset operations, changing the list at once", async () => {
  const r = fixture();
  const saved = JSON.parse(presetOperation(r.presets, 3, '{"name":"Rusty"}'));
  expect(saved).toEqual(user('Rusty'));
  expect(r.presets.list().at(-1)!.name).toBe('Rusty');
  expect(
    JSON.parse(
      presetOperation(
        r.presets,
        5,
        '{"source":"user","id":"Rusty","name":"Iron"}',
      ),
    ),
  ).toEqual(user('Iron'));
  expect(
    JSON.parse(
      JSON.parse(
        presetOperation(r.presets, 7, '{"source":"user","id":"Iron"}'),
      ),
    ).name,
  ).toBe('Iron');
  expect(
    JSON.parse(presetOperation(r.presets, 4, '{"source":"user","id":"Iron"}')),
  ).toEqual(user('Iron'));
  expect(presetOperation(r.presets, 6, '{"source":"user","id":"Iron"}')).toBe(
    '',
  );
  await Promise.resolve();
  expect(r.presets.list().map((p) => p.ref.id)).toEqual(['init']);
  expect(() =>
    presetOperation(r.presets, 6, '{"source":"factory","id":"init"}'),
  ).toThrow('read-only');
  r.dispose();
});
