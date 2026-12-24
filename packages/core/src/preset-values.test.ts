import { describe, expect, it } from 'vitest';

import { PRESET_OPERATIONS, presetOperation, Presets } from './presets';
import {
  describeState,
  readSnapshot,
  restoreSnapshot,
  stalePresets,
  stateJson,
  StateStore,
  type PresetValue,
  type RestorableParameter,
  type StateDeclarations,
} from './state';

const restorable: RestorableParameter[] = [
  {
    id: 'gain',
    type: 'float32',
    default: 1,
    min: 0,
    max: 2,
    constrain: (v) => Math.fround(Math.min(2, Math.max(0, v))),
  },
  {
    id: 'mode',
    type: 'choice',
    default: 'clean',
    options: [{ value: 'clean' }, { value: 'warm' }],
    constrain: (v) => v,
  },
  { id: 'on', type: 'boolean', default: true, constrain: (v) => v },
  { id: 'solo', type: 'boolean', default: false, constrain: (v) => v },
  { id: 'meter', type: 'boolean', default: false, constrain: (v) => v },
];
const declarations: StateDeclarations = {
  curve: { type: 'Point[]', default: [], preset: true },
  seed: { type: 'uint64', default: 3n, preset: true },
  delta: { type: 'boolean', default: false, preset: 'reset' },
  zoom: { type: 'int32', default: 1 },
  compareOther: { type: 'preset?', default: null },
  slots: { type: 'preset[]', default: [], maxLength: 4 },
  versions: { type: 'Version[]', default: [] },
};
const native = {
  types: {
    Point: { struct: { x: 'float64', y: 'float64' } },
    Version: { struct: { name: 'string', sound: 'preset' } },
  },
} as const;

function plugin(schemaVersion = 2) {
  const store = new StateStore(describeState(declarations, native));
  const values = new Map<string, unknown>(
    restorable.map((p) => [p.id, p.default]),
  );
  const parameters = restorable.map((p) => {
    const id = `parameter:${p.id}`;
    store.history.register({
      id,
      label: p.id,
      read: () => values.get(p.id),
      equal: Object.is,
      prepare: (value) => ({
        install: () => values.set(p.id, value),
        notify: () => {},
      }),
    });
    return {
      id: p.id,
      get: () => store.history.read(id),
      set: (value: unknown) => store.history.edit(id, () => value),
      subscribe: () => () => {},
    };
  });
  const presets = new Presets(
    [
      {
        id: 'warm',
        name: 'Warm',
        parameters: { gain: 1.5, mode: 'warm', on: true },
        state: { curve: [{ x: 0, y: 1 }], seed: 9n },
      },
    ],
    parameters,
    store,
    {
      presetParameters: ['gain', 'mode', 'on'],
      resetParameters: ['solo'],
      restorable,
      schemaVersion,
    },
  );
  const set = (id: string, value: unknown) =>
    parameters.find((p) => p.id === id)!.set(value);
  return { store, values, presets, set };
}

const defaults = {
  version: 1,
  kind: 'preset',
  schema: 2,
  preset: null,
  parameters: { gain: 1, mode: 'clean', on: true },
  state: { curve: [], seed: 3n },
};

describe('preset values', () => {
  it('captures what presets carry and the selection, frozen', () => {
    const { presets, store, set } = plugin();
    expect(presets.capture()).toEqual(defaults);
    presets.load({ source: 'factory', id: 'warm' });
    set('solo', true);
    store.fields.zoom!.set(4);
    const value = presets.capture();
    expect(value).toEqual({
      ...defaults,
      preset: { source: 'factory', id: 'warm', name: 'Warm' },
      parameters: { gain: 1.5, mode: 'warm', on: true },
      state: { curve: [{ x: 0, y: 1 }], seed: 9n },
    });
    expect(Object.isFrozen(value.parameters)).toBe(true);
    expect(Object.isFrozen(value.state)).toBe(true);
    expect(() => stateJson(value)).not.toThrow();
  });

  it("reads a preset's values without loading it", () => {
    const { presets, values } = plugin();
    const value = presets.read({ source: 'factory', id: 'warm' });
    expect(value.parameters).toEqual({ gain: 1.5, mode: 'warm', on: true });
    expect(value.preset?.name).toBe('Warm');
    expect(values.get('gain')).toBe(1);
    expect(presets.getSnapshot().selected).toBeNull();
    expect(() => presets.read({ source: 'user', id: 'none' })).toThrow(
      "Unknown user preset 'none'",
    );
  });

  it('applies a value as a load does, and selects its preset', () => {
    const { presets, store, values, set } = plugin();
    const loaded: unknown[] = [];
    presets.onLoaded((ref) => loaded.push(ref));
    const warm = presets.read({ source: 'factory', id: 'warm' });
    set('solo', true);
    store.fields.delta!.set(true);
    store.fields.zoom!.set(4);
    presets.apply(warm);
    expect(presets.capture()).toEqual(warm);
    expect(values.get('solo')).toBe(false);
    expect(store.fields.delta!.get()).toBe(false);
    expect(store.fields.zoom!.get()).toBe(4);
    expect(presets.getSnapshot()).toMatchObject({
      selected: { source: 'factory', id: 'warm' },
      modified: false,
    });
    expect(loaded).toEqual([]);
    expect(store.history.canUndo()).toBe(false);
    presets.apply({
      parameters: { gain: 5 },
      state: {},
    } as unknown as PresetValue);
    expect(presets.capture()).toEqual({
      ...defaults,
      parameters: { ...defaults.parameters, gain: 2 },
    });
  });

  it('refuses what is not a value of this plugin, changing nothing', () => {
    const { presets, store } = plugin();
    const refuse = (value: unknown, message: string) =>
      expect(() => presets.apply(value as PresetValue)).toThrow(message);
    refuse(null, 'preset: expected a preset value');
    refuse({ kind: 'project' }, 'preset: expected a preset value');
    refuse({ schema: 1 }, 'preset.schema: a value of schema 1');
    refuse({ parameters: { solo: true } }, 'preset.parameters.solo');
    refuse({ parameters: { gain: '1' } }, 'preset.parameters.gain');
    refuse({ parameters: { mode: 'hot' } }, 'preset.parameters.mode');
    refuse({ state: { zoom: 1 } }, 'preset.state.zoom');
    refuse({ state: { seed: 1 } }, 'preset.state.seed');
    refuse({ preset: 'warm' }, 'preset.preset');
    refuse({ extra: 1 }, 'preset.extra');
    expect(() =>
      store.fields.slots!.set([{ parameters: { gone: 1 } }]),
    ).toThrow('state.slots[0].parameters.gone');
    expect(presets.capture()).toEqual(defaults);
  });

  it('switches between A and B as one undo step', () => {
    const { presets, store, values, set } = plugin();
    const { compareOther } = store.fields;
    const toggle = () =>
      store.history.transaction('Switch', () => {
        const current = presets.capture();
        const other = compareOther!.get() as PresetValue | null;
        if (other) presets.apply(other);
        compareOther!.set(current);
      });
    presets.load({ source: 'factory', id: 'warm' });
    toggle();
    set('gain', 0.5);
    toggle();
    expect(values.get('gain')).toBe(1.5);
    expect(presets.getSnapshot().modified).toBe(false);
    toggle();
    expect(values.get('gain')).toBe(0.5);
    expect(presets.getSnapshot().modified).toBe(true);
    store.history.undo();
    expect(values.get('gain')).toBe(1.5);
    expect((compareOther!.get() as PresetValue).parameters).toMatchObject({
      gain: 0.5,
    });
    store.history.redo();
    expect(values.get('gain')).toBe(0.5);
  });

  it('serves the operations a Rust controller calls', () => {
    const { presets, store } = plugin();
    const call = (operation: number, input = '') =>
      presetOperation(presets, operation, input);
    const warm = call(
      PRESET_OPERATIONS.read,
      '{"source":"factory","id":"warm"}',
    );
    expect(JSON.parse(warm)).toMatchObject({ state: { seed: '9' } });
    call(
      PRESET_OPERATIONS.apply,
      `{"value":${warm},"history":{"label":"Apply"}}`,
    );
    expect(call(PRESET_OPERATIONS.capture)).toBe(warm);
    expect(store.history.undoLabel()).toBe('Apply');
    call(PRESET_OPERATIONS.apply, '{"value":{"version":1,"kind":"preset"}}');
    expect(presets.capture()).toEqual(defaults);
  });
});

describe('saved preset values', () => {
  const old = (gain: unknown, extra = {}) => ({
    version: 1,
    kind: 'preset',
    parameters: { level: gain, mode: 'warm', on: false, ...extra },
    state: { curve: [{ x: 1 }], seed: '5' },
  });
  const project = (state: object) =>
    readSnapshot(JSON.stringify({ version: 1, schema: 2, state }));
  /** Schema 2 renamed `level`; one marked `broken` fails. */
  const migrate = (text: string) => {
    if (text.includes('"broken"')) throw new Error('no such level');
    return text.replace('"level"', '"gain"');
  };

  it('migrates each from its own version, wherever it is', () => {
    const { store } = plugin();
    const current = { ...old(0), schema: 2 };
    const snapshot = project({
      compareOther: old(0.25),
      slots: [old(0.5), current, old(0.75, { broken: 1 }), null],
      versions: [{ name: 'First', sound: old(9) }],
    });
    const stale = stalePresets(snapshot, store.schema, 2);
    expect(stale.map((s) => [s.path, s.from])).toEqual([
      ['state.compareOther', 1],
      ['state.slots[0]', 1],
      ['state.slots[2]', 1],
      ['state.versions[0].sound', 1],
    ]);
    const unmigrated: string[] = [];
    for (const { path, text, replace } of stale)
      try {
        replace(migrate(text));
      } catch {
        unmigrated.push(path);
      }
    const { state, report } = restoreSnapshot(snapshot, [], store.schema, {
      currentVersion: 2,
      unmigrated,
    });
    const gains = (value: unknown) =>
      (value as PresetValue).parameters['gain' as never];
    expect(gains(state.compareOther)).toBe(0.25);
    const slots = state.slots as PresetValue[];
    // One that cannot be migrated is read as far as it fits.
    expect(slots.map(gains)).toEqual([0.5, 1, 1, 1]);
    expect(slots[2]!.parameters).toMatchObject({ mode: 'warm', on: false });
    expect(slots.map((slot) => slot.schema)).toEqual([2, 2, 2, 2]);
    const [version] = state.versions as { sound: PresetValue }[];
    expect(gains(version!.sound)).toBe(2);
    expect(report.replaced).toEqual(
      expect.arrayContaining([
        { path: 'state.slots[2]', reason: 'not migrated' },
        { path: 'state.slots[2].parameters.gain', reason: 'missing' },
        { path: 'state.slots[3]', reason: 'wrong type' },
        { path: 'state.slots[0].state.curve[0].y', reason: 'missing' },
        {
          path: 'state.versions[0].sound.parameters.gain',
          reason: 'out of range',
        },
      ]),
    );
    expect(report.ignored).toEqual([
      'state.slots[1].parameters.level',
      'state.slots[2].parameters.level',
      'state.slots[2].parameters.broken',
    ]);
    // What was restored is a value: it can be set again.
    store.fields.slots!.set(state.slots);
    expect(store.fields.slots!.get()).toEqual(state.slots);
  });

  it('refuses a migration that is no preset, and gives a missing one the defaults', () => {
    const { store } = plugin();
    const snapshot = project({
      compareOther: old(0.25),
      versions: [{ name: 'Empty' }],
    });
    const [stale] = stalePresets(snapshot, store.schema, 2);
    expect(() => stale!.replace('{"version":1}')).toThrow(TypeError);
    expect(() => stale!.replace('[]')).toThrow(TypeError);
    const { state } = restoreSnapshot(snapshot, [], store.schema);
    expect(state.versions).toEqual([{ name: 'Empty', sound: defaults }]);
  });
});

describe('declaring preset values', () => {
  it('takes no preset value as a default, nor in presets', () => {
    expect(() =>
      describeState({
        a: { type: 'preset', default: {} as never },
      }),
    ).toThrow('state.a.default: a preset value comes from soundor:presets');
    expect(() =>
      describeState({ a: { type: 'preset?', default: null, preset: true } }),
    ).toThrow('state.a.preset: the field holds presets');
    expect(() =>
      describeState(
        { a: { type: 'Version[]', default: [], preset: true } },
        native,
      ),
    ).toThrow('state.a.preset: the field holds presets');
    expect(() =>
      describeState({ a: { type: 'preset?', default: null, audio: true } }),
    ).toThrow('state.a');
  });
});
