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
import { ApplicationState, type Migrate } from './state';
import fixture from './testing/manifest.json';

let counter = 0;
function application(
  id = `dev.soundor.state-${++counter}`,
  schemaVersion = 1,
  migrate?: Migrate,
) {
  const schema = describeState(
    {
      selected: { type: 'string?', default: null },
      bands: { type: 'Band[]', default: [] },
      scratch: { type: 'int32', default: 0, lifetime: 'instance' },
      solo: { type: 'int32', default: 0, lifetime: 'editor' },
      audition: {
        type: 'int32',
        default: 0,
        lifetime: 'editor',
        preset: 'reset',
      },
      other: { type: 'preset?', default: null },
      slots: { type: 'preset[]', default: [], maxLength: 8 },
      versions: { type: 'Version[]', default: [] },
    },
    {
      types: {
        Band: { struct: { gain: 'float64' } },
        Version: { struct: { name: 'string', sound: 'preset' } },
      },
    },
  );
  const manifest: WebManifest = {
    ...fixture,
    plugin: { id, name: 'State' },
    state: schema,
    schemaVersion,
  } as WebManifest;
  const parameters = createParameterStore(manifest.parameters, behaviors);
  return new ApplicationState(
    manifest,
    parameters,
    migrate === undefined ? undefined : () => Promise.resolve(migrate),
  );
}

async function save(id: string, text: string): Promise<void> {
  await transaction(pluginDatabase(id), STORES.storage, 'readwrite', (s) =>
    result(s.put(text, 'soundor:snapshot:v1')),
  );
}

async function saved(id: string): Promise<unknown> {
  return transaction(pluginDatabase(id), STORES.storage, 'readonly', (s) =>
    result(s.get('soundor:snapshot:v1')),
  );
}

describe('schema versions', () => {
  it('stamps saved snapshots with the schema version', async () => {
    const a = application(undefined, 3);
    await a.ready;
    a.store.fields.selected!.set('Warm');
    await a.flush();
    expect(
      JSON.parse((await saved(a.manifest.plugin.id)) as string),
    ).toMatchObject({ version: 1, schema: 3 });
  });

  it("migrates an older snapshot with the plugin's migrate function first", async () => {
    const id = `dev.soundor.state-${++counter}`;
    await save(id, '{"version":1,"parameters":{},"state":{"chosen":"Warm"}}');
    const asked: number[] = [];
    const b = application(id, 2, (from, text) => {
      asked.push(from);
      return text.replace('"chosen"', '"selected"');
    });
    await b.ready;
    expect(asked).toEqual([1]);
    expect(b.store.fields.selected!.get()).toBe('Warm');
    expect(b.store.lastRestore()).toMatchObject({
      savedVersion: 1,
      currentVersion: 2,
      migrated: true,
      ignored: [],
    });
  });

  it('restores an older snapshot as it is when migrate fails, and says why', async () => {
    const id = `dev.soundor.state-${++counter}`;
    await save(id, '{"version":1,"state":{"selected":"Kept"}}');
    const b = application(id, 2, () => {
      throw new Error('panicked: no band');
    });
    await b.ready;
    expect(b.store.fields.selected!.get()).toBe('Kept');
    expect(b.store.lastRestore()).toMatchObject({
      migrated: false,
      migrationError: 'panicked: no band',
    });
  });

  it('migrates each preset value from its own version, whatever happens to the others', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const id = `dev.soundor.state-${++counter}`;
    const preset = (gain: number, extra = '') =>
      `{"version":1,"kind":"preset"${extra},"parameters":{"level":${gain}},"state":{}}`;
    // The project is of the current schema: only what it holds is older.
    await save(
      id,
      `{"version":1,"schema":3,"parameters":{},"state":{"other":${preset(0.25)},"slots":[${preset(0.5, ',"schema":2')},${preset(0.75, ',"broken":1')},${preset(0, ',"schema":3')}],"versions":[{"name":"First","sound":${preset(1)}}]}}`,
    );
    const asked: number[] = [];
    const a = application(id, 3, async (from, text) => {
      asked.push(from);
      if (text.includes('broken')) throw new Error('panicked: no level');
      return Promise.resolve(text.replace('"level"', '"gain"'));
    });
    await a.ready;
    expect(asked).toEqual([1, 2, 1, 1]);
    const { other, slots, versions } = a.store.snapshot() as Record<
      string,
      never
    >;
    const gain = (value: { parameters: Record<string, unknown> }) =>
      value.parameters['gain'];
    const initial = a.parameters.byId['gain']!.info.default;
    expect(gain(other!)).toBe(0.25);
    expect((slots! as never[]).map(gain)).toEqual([0.5, initial, initial]);
    expect(gain((versions![0] as { sound: never }).sound)).toBe(1);
    const report = a.store.lastRestore()!;
    expect(report).toMatchObject({ migrated: false, savedVersion: 3 });
    expect(report.replaced).toContainEqual({
      path: 'state.slots[1]',
      reason: 'not migrated',
    });
    expect(report.ignored).toEqual([
      'state.slots[1].parameters.level',
      'state.slots[2].parameters.level',
    ]);
    expect(warned).toHaveBeenCalledWith(
      expect.stringContaining('panicked: no level'),
    );
    warned.mockRestore();
    // Saved again as presets of this schema.
    await a.flush();
    expect(
      (
        JSON.parse((await saved(id)) as string) as {
          state: { slots: { schema: number }[] };
        }
      ).state.slots.map((slot) => slot.schema),
    ).toEqual([3, 3, 3]);
  });

  it("saves a newer schema's snapshot as it was until the first edit", async () => {
    const id = `dev.soundor.state-${++counter}`;
    const newer =
      '{"version":1,"schema":5,"parameters":{},"state":{"selected":"Later","added":[1,2]}}';
    await save(id, newer);
    const b = application(id, 2, () => {
      throw new Error('never asked: the snapshot is newer');
    });
    await b.ready;
    expect(b.store.lastRestore()).toMatchObject({
      savedVersion: 5,
      newer: true,
      preserved: true,
      ignored: ['state.added'],
    });
    await b.flush();
    expect(await saved(id)).toBe(newer);
    b.store.fields.selected!.set('Edited');
    await b.flush();
    expect(JSON.parse((await saved(id)) as string)).toMatchObject({
      schema: 2,
      state: { selected: 'Edited' },
    });
  });
});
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
      state: {
        ...a.snapshot().state,
        selected: 'Kept',
        bands: [{ gain: 'bad', q: 1 }],
        removed: 1,
      },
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
    expect(b.store.lastRestore()).toMatchObject({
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
          state: { ...a.snapshot().state, selected: 'Loud', bands: [] },
        }),
      ),
    );
    expect(report).toMatchObject({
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

it('saves persistent state only', async () => {
  const a = application();
  await a.ready;
  a.store.beginEditorSession();
  a.store.fields.selected!.set('Warm');
  a.store.fields.scratch!.set(1);
  a.store.fields.solo!.set(1);
  a.store.fields.audition!.set(1);
  await a.flush();
  const text = String(await saved(a.manifest.plugin.id));
  expect(JSON.parse(text).state).toEqual({
    selected: 'Warm',
    bands: [],
    other: null,
    slots: [],
    versions: [],
  });
  // Restored into the running instance, it keeps the rest, but for what is
  // declared `preset: 'reset'`.
  const report = a.restore(
    readSnapshot(text.replace('"state":{', '"state":{"scratch":9,"solo":9,')),
  );
  expect(report.ignored).toEqual(['state.scratch', 'state.solo']);
  expect(a.store.snapshot()).toMatchObject({
    scratch: 1,
    solo: 1,
    audition: 0,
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
  b.presets.load({ source: 'factory', id: 'warm' }, { history: true });
  const saved = b.snapshot();
  expect(saved).toMatchObject({
    version: 1,
    kind: 'project',
    schema: 1,
    plugin: { id: manifest.plugin.id },
    preset: { source: 'factory', id: 'warm', name: 'Warm' },
  });
  expect(b.parameters.history.canUndo()).toBe(true);
  b.parameters.byId.gain!.set(0.2);
  b.restore(saved);
  expect(b.presets.getSnapshot()).toEqual({
    selected: { source: 'factory', id: 'warm' },
    name: 'Warm',
    modified: false,
    missing: false,
  });
  expect(b.parameters.history.canUndo()).toBe(false);
  // The saved selection holds even when the values changed since.
  b.restore({ ...saved, state: { selected: 'User preset', bands: [] } });
  expect(b.presets.getSnapshot()).toMatchObject({
    name: 'Warm',
    modified: true,
  });
  // An older document's is inferred from its values.
  const { preset: _preset, ...older } = saved;
  b.restore({ ...older, state: { selected: 'User preset', bands: [] } });
  expect(b.presets.getSnapshot()).toEqual({
    selected: null,
    name: null,
    modified: false,
    missing: false,
  });
});
