// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import {
  describeState,
  readSnapshot,
  stateJson,
} from '@soundor/runtime-sdk/client';
import { behaviors } from 'soundor:internal/parameters';
import { describe, expect, it, vi } from 'vitest';

import type { WebManifest } from './manifest';
import { createParameterStore } from './parameters';
import { pluginDatabase, transaction, result, STORES } from './persistence';
import { ApplicationState } from './state';
import fixture from './testing/manifest.json';

let counter = 0;
function application(id = `dev.soundor.state-${++counter}`) {
  const schema = describeState(
    {
      selected: { type: 'string?', default: null },
      bands: { type: 'Band[]', default: [] },
    },
    { types: { Band: { struct: { gain: 'float64' } } } },
  );
  const manifest: WebManifest = {
    ...fixture,
    plugin: { id, name: 'State' },
    state: schema,
  } as WebManifest;
  const parameters = createParameterStore(manifest.parameters, behaviors);
  return new ApplicationState(manifest, parameters);
}
describe('standalone persistence', () => {
  it('loads defaults, saves parameters and state, and hydrates a restarted application', async () => {
    const a = application();
    await a.ready;
    expect(a.store.fields.selected!.get()).toBeNull();
    a.store.fields.selected!.set((current: unknown) => current ?? 'Warm');
    a.store.fields.bands!.set((current: unknown) => [
      ...(current as { gain: number }[]),
      { gain: -3.125 },
    ]);
    a.parameters.byId.gain!.set(0.75);
    await a.flush();
    const b = application(a.manifest.plugin.id);
    const restored = vi.fn<(...args: unknown[]) => void>();
    b.store.onRestored(restored);
    await b.ready;
    expect(b.store.fields.selected!.get()).toBe('Warm');
    expect(b.store.fields.bands!.get()).toEqual([{ gain: -3.125 }]);
    expect(b.parameters.byId.gain!.get()).toBe(0.75);
    expect(restored).toHaveBeenCalledTimes(1);
    const c = application();
    await c.ready;
    expect(c.store.fields.selected!.get()).toBeNull();
    expect(c.parameters.byId.gain!.get()).not.toBe(0.75);
    b.reset();
    await b.flush();
    const d = application(a.manifest.plugin.id);
    await d.ready;
    expect(d.store.fields.selected!.get()).toBeNull();
    expect(d.parameters.byId.gain!.get()).toBe(
      d.parameters.byId.gain!.info.default,
    );
  });
  it('restores what it can of a persisted snapshot that no longer fits, and keeps live values on storage failure', async () => {
    const a = application();
    await a.ready;
    const data = {
      ...a.snapshot(),
      state: { selected: 'Kept', bands: [{ gain: 'bad', q: 1 }], removed: 1 },
    };
    await transaction(
      pluginDatabase(a.manifest.plugin.id),
      STORES.storage,
      'readwrite',
      (s) => result(s.put(stateJson(data), 'soundor:snapshot:v1')),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const b = application(a.manifest.plugin.id);
    await b.ready;
    expect(b.store.fields.selected!.get()).toBe('Kept');
    expect(b.store.fields.bands!.get()).toEqual([{ gain: 0 }]);
    expect(b.store.lastRestore()).toEqual({
      replaced: [{ path: 'state.bands[0].gain', reason: 'wrong type' }],
      ignored: ['state.removed', 'state.bands[0].q'],
    });
    b.store.fields.selected!.set('Keep');
    const database = await pluginDatabase(b.manifest.plugin.id);
    const failing = vi.spyOn(database, 'transaction').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    await b.flush();
    expect(b.store.fields.selected!.get()).toBe('Keep');
    failing.mockRestore();
    log.mockRestore();
  });
  it('computes every value before applying any and orders field notifications before restored', async () => {
    const a = application();
    await a.ready;
    const gain = a.parameters.byId.gain!;
    const report = a.restore(
      readSnapshot(
        stateJson({
          ...a.snapshot(),
          parameters: { ...a.snapshot().parameters, gain: 999 },
          state: { selected: 'Loud', bands: [] },
        }),
      ),
    );
    expect(report).toEqual({
      replaced: [{ path: 'parameters.gain', reason: 'out of range' }],
      ignored: [],
    });
    expect(gain.get()).toBe((gain.info as { max: number }).max);
    expect(a.store.fields.selected!.get()).toBe('Loud');
    const seen: string[] = [];
    a.store.fields.selected!.subscribe(() => {
      seen.push('field');
      expect(a.parameters.byId.gain!.get()).toBe(0.75);
    });
    a.store.onRestored((restored) => {
      seen.push('restored');
      expect(restored).toBe(a.store.lastRestore());
    });
    a.restore(
      readSnapshot(
        stateJson({
          ...a.snapshot(),
          parameters: { gain: 0.75 },
          state: { selected: 'Good' },
        }),
      ),
    );
    expect(seen).toEqual(['field', 'restored']);
    await a.flush();
  });
});

it('keeps gestures transient while updates and saves remain immediate', async () => {
  const app = application();
  await app.ready;
  const { selected, bands } = app.store.fields;
  const changed = vi.fn<(...args: unknown[]) => void>();
  selected!.subscribe(changed);
  selected!.beginGesture();
  selected!.beginGesture();
  bands!.beginGesture();
  selected!.set('Warm');
  expect(changed).toHaveBeenCalledWith('Warm');
  selected!.endGesture();
  expect(app.store.gestureDepth('selected')).toBe(1);
  expect(app.store.gestureDepth('bands')).toBe(1);
  await app.flush();
  const reopened = application(app.manifest.plugin.id);
  await reopened.ready;
  expect(reopened.store.fields.selected!.get()).toBe('Warm');
  expect(reopened.store.gestureDepth('selected')).toBe(0);
  app.restore(app.snapshot());
  expect(app.store.gestureDepth('selected')).toBe(0);
  expect(app.store.gestureDepth('bands')).toBe(0);
  selected!.endGesture();
  selected!.beginGesture();
  expect(app.store.gestureDepth('selected')).toBe(1);
  app.store.resetGestures();
});

it('restores DAW-style snapshots independently of the factory catalog and clears local history', async () => {
  const a = application();
  await a.ready;
  const manifest: WebManifest = {
    ...a.manifest,
    presets: [
      {
        id: 'warm',
        name: 'Warm',
        parameters: { gain: 0.75 },
        state: { selected: 'Warm', bands: [] },
      },
    ],
  };
  const b = new ApplicationState(
    manifest,
    createParameterStore(manifest.parameters, behaviors),
  );
  await b.ready;
  b.presets.factory.load('warm', { history: true });
  const saved = b.snapshot();
  expect(b.parameters.history.canUndo()).toBe(true);
  b.parameters.byId.gain!.set(0.2);
  b.restore(saved);
  expect(b.presets.getSnapshot()).toEqual({
    factoryId: 'warm',
    modified: false,
  });
  expect(b.parameters.history.canUndo()).toBe(false);
  b.restore({ ...saved, state: { selected: 'User preset', bands: [] } });
  expect(b.presets.getSnapshot()).toEqual({ factoryId: null, modified: false });
});
