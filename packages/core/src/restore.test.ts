import { describe, expect, it } from 'vitest';

import {
  describeState,
  projectDocument,
  readSnapshot,
  restoreLog,
  restoreParameters,
  restoreSnapshot,
  restoreState,
  stateJson,
  StateStore,
  type RestorableParameter,
  type RestoreReport,
} from './state';

const schema = describeState(
  {
    title: { type: 'string', default: 'Init' },
    seed: { type: 'uint64', default: 3n },
    offset: { type: 'int64', default: 0n },
    level: { type: 'float32', default: 0.5 },
    count: { type: 'int8', default: 1 },
    shape: { type: 'Shape', default: 'sine' },
    bands: {
      type: 'Band[]',
      default: [{ gain: 1, shape: 'sine', solo: false }],
      maxLength: 3,
    },
    compare: { type: 'Band?', default: null },
  },
  {
    types: {
      Shape: { enum: ['sine', 'saw'] },
      Band: { struct: { gain: 'float32', shape: 'Shape', solo: 'boolean' } },
    },
  },
);

function restore(state: Record<string, unknown>) {
  const log = restoreLog();
  const values = restoreState(schema, state, log);
  return { values, log };
}

const current = {
  title: 'Mine',
  seed: '7',
  offset: '-2',
  level: 0.25,
  count: 4,
  shape: 'saw',
  bands: [{ gain: 2, shape: 'saw', solo: true }],
  compare: null,
};

describe('restoring state', () => {
  it('reports nothing for a document that fits', () => {
    const { values, log } = restore(current);
    expect(log).toEqual({ replaced: [], ignored: [] });
    expect(values.seed).toBe(7n);
    expect(values.bands).toEqual([{ gain: 2, shape: 'saw', solo: true }]);
  });

  it('takes the default for a missing field and ignores an unknown one', () => {
    const { title: _title, ...rest } = current;
    const { values, log } = restore({ ...rest, removed: 1 });
    expect(values.title).toBe('Init');
    expect(log).toEqual({
      replaced: [{ path: 'state.title', reason: 'missing' }],
      ignored: ['state.removed'],
    });
  });

  it('ignores struct members no longer declared and gives missing ones their zero value', () => {
    const { values, log } = restore({
      ...current,
      bands: [{ gain: 2, shape: 'saw', solo: true, width: 3 }, { gain: 1 }],
      compare: { gain: 0.5, shape: 'sine', solo: false, q: 1 },
    });
    expect(values.bands).toEqual([
      { gain: 2, shape: 'saw', solo: true },
      { gain: 1, shape: 'sine', solo: false },
    ]);
    expect(log.ignored).toEqual(['state.bands[0].width', 'state.compare.q']);
    expect(log.replaced).toEqual([
      { path: 'state.bands[1].shape', reason: 'missing' },
      { path: 'state.bands[1].solo', reason: 'missing' },
    ]);
  });

  it('clamps, rounds, truncates and defaults what does not fit', () => {
    const { values, log } = restore({
      ...current,
      seed: '-1',
      offset: '99999999999999999999999',
      level: 1e39,
      count: 2.5,
      shape: 'square',
      bands: [
        { gain: 'loud', shape: 'noise', solo: 1 },
        { gain: 1, shape: 'sine', solo: false },
        { gain: 1, shape: 'sine', solo: false },
        { gain: 1, shape: 'sine', solo: false },
      ],
      compare: 'none',
      title: 'a\0b',
    });
    expect(values).toMatchObject({
      seed: 0n,
      offset: 9223372036854775807n,
      level: 3.4028234663852886e38,
      count: 3,
      shape: 'sine',
      compare: null,
      title: 'Init',
    });
    expect(values.bands).toEqual([
      { gain: 0, shape: 'sine', solo: false },
      { gain: 1, shape: 'sine', solo: false },
      { gain: 1, shape: 'sine', solo: false },
    ]);
    expect(log.replaced).toEqual([
      { path: 'state.bands[0].gain', reason: 'wrong type' },
      { path: 'state.bands[0].shape', reason: 'unknown value' },
      { path: 'state.bands[0].solo', reason: 'wrong type' },
      { path: 'state.bands', reason: 'too long' },
      { path: 'state.compare', reason: 'wrong type' },
      { path: 'state.count', reason: 'not an integer' },
      { path: 'state.level', reason: 'out of range' },
      { path: 'state.offset', reason: 'out of range' },
      { path: 'state.seed', reason: 'out of range' },
      { path: 'state.shape', reason: 'unknown value' },
      { path: 'state.title', reason: 'invalid string' },
    ]);
  });

  it('refuses only state over the resource limits', () => {
    expect(() =>
      restore({ ...current, bands: Array.from({ length: 100001 }, () => 0) }),
    ).toThrow(RangeError);
  });

  it('loads whatever can be saved, however many values it holds', () => {
    const curves = describeState(
      {
        a: { type: 'int32[]', default: [] },
        b: { type: 'int32[]', default: [] },
      },
      {},
    );
    const store = new StateStore(curves);
    const curve = Array.from({ length: 60_000 }, (_, i) => i);
    store.fields.a!.set(curve);
    store.fields.b!.set(curve);
    const text = stateJson({
      version: 1,
      parameters: {},
      state: store.snapshot(),
    });
    const log = restoreLog();
    expect(restoreState(curves, readSnapshot(text).state!, log)).toEqual({
      a: curve,
      b: curve,
    });
    expect(log.replaced).toEqual([]);
  });
});

const parameters: RestorableParameter[] = [
  {
    id: 'gain',
    type: 'float32',
    default: 1,
    min: 0,
    max: 2,
    constrain: (v) => Math.fround(Math.min(2, Math.max(0, v))),
  },
  {
    id: 'steps',
    type: 'float32',
    default: 0,
    min: 0,
    max: 1,
    constrain: (v) => Math.min(1, Math.max(0, Math.round(v * 4) / 4)),
  },
  {
    id: 'mode',
    type: 'choice',
    default: 'clean',
    options: [{ value: 'clean' }, { value: 'warm' }],
    constrain: (v) => v,
  },
  { id: 'on', type: 'boolean', default: true, constrain: (v) => v },
];

describe('restoring parameters', () => {
  it('keeps values that fit, float32 ones written with more digits included', () => {
    const log = restoreLog();
    expect(
      restoreParameters(
        { gain: 0.1, steps: 0.75, mode: 'warm', on: false },
        parameters,
        log,
      ),
    ).toEqual([Math.fround(0.1), 0.75, 'warm', false]);
    expect(log).toEqual({ replaced: [], ignored: [] });
  });

  it('clamps, snaps and defaults the others', () => {
    const log = restoreLog();
    expect(
      restoreParameters(
        { gain: 3, steps: 0.3, mode: 'hot', on: 'yes', removed: 1 },
        parameters,
        log,
      ),
    ).toEqual([2, 0.25, 'clean', true]);
    expect(log).toEqual({
      replaced: [
        { path: 'parameters.gain', reason: 'out of range' },
        { path: 'parameters.steps', reason: 'off the step grid' },
        { path: 'parameters.mode', reason: 'unknown value' },
        { path: 'parameters.on', reason: 'wrong type' },
      ],
      ignored: ['parameters.removed'],
    });
  });
});

describe('documents', () => {
  it('ignores envelope keys a later version added and reads absent members as empty', () => {
    expect(
      readSnapshot('{"version":1,"written":"2027","parameters":{"on":true}}'),
    ).toEqual({
      version: 1,
      kind: 'project',
      schema: 1,
      parameters: { on: true },
      state: {},
    });
    expect(() => readSnapshot('{"version":2}')).toThrow(TypeError);
    expect(() => readSnapshot('{"version":1,"state":[]}')).toThrow(TypeError);
    expect(() => readSnapshot('[]')).toThrow(TypeError);
  });

  it('reads the kind, the plugin and the saved preset selection', () => {
    const read = readSnapshot(
      '{"version":1,"kind":"preset","schema":2,"plugin":{"id":"p","version":"1.2.0"},"preset":null}',
    );
    expect(read.kind).toBe('preset');
    expect(read.plugin).toEqual({ id: 'p', version: '1.2.0' });
    expect(read.preset).toBeNull();
    expect(readSnapshot('{"version":1}').kind).toBe('project');
    expect('preset' in readSnapshot('{"version":1}')).toBe(false);
    expect(readSnapshot('{"version":1,"plugin":"p"}').plugin).toBeUndefined();
    expect(() => readSnapshot('{"version":1,"kind":"bank"}')).toThrow(
      TypeError,
    );
    expect(() => restoreSnapshot(read, [], schema)).toThrow(
      'A preset document is not a saved instance',
    );
    expect(
      projectDocument({
        schema: 2,
        plugin: { id: 'p', version: '1.0.0' },
        preset: null,
        parameters: {},
        state: {},
      }),
    ).toEqual({
      version: 1,
      kind: 'project',
      schema: 2,
      plugin: { id: 'p', version: '1.0.0' },
      preset: null,
      parameters: {},
      state: {},
    });
  });

  it('reads the schema version a document was written with: 1 without one', () => {
    expect(readSnapshot('{"version":1,"schema":3}').schema).toBe(3);
    expect(readSnapshot('{"version":1}').schema).toBe(1);
    for (const schema of ['0', '1.5', '"2"', 'null'])
      expect(() => readSnapshot(`{"version":1,"schema":${schema}}`)).toThrow(
        TypeError,
      );
  });

  it('reports the versions, a newer document and what the runtime did', () => {
    const newer = restoreSnapshot(
      readSnapshot('{"version":1,"schema":3,"parameters":{},"state":{}}'),
      [],
      schema,
      { currentVersion: 2, preserved: true },
    ).report;
    expect(newer).toMatchObject({
      savedVersion: 3,
      currentVersion: 2,
      newer: true,
      migrated: false,
      preserved: true,
    });
    expect(newer).not.toHaveProperty('migrationError');
    const migrated = restoreSnapshot(
      readSnapshot('{"version":1,"parameters":{},"state":{}}'),
      [],
      schema,
      { currentVersion: 2, migrated: true },
    ).report;
    expect(migrated).toMatchObject({
      savedVersion: 1,
      newer: false,
      migrated: true,
      preserved: false,
    });
    const failed = restoreSnapshot(readSnapshot('{"version":1}'), [], schema, {
      currentVersion: 2,
      migrationError: 'panicked: no band',
    }).report;
    expect(failed).toMatchObject({
      migrated: false,
      migrationError: 'panicked: no band',
    });
  });

  it('hands the report to onRestored listeners and keeps the last one', () => {
    const store = new StateStore(schema);
    const heard: RestoreReport[] = [];
    store.onRestored((report) => heard.push(report));
    expect(store.lastRestore()).toBeNull();
    const restored = restoreSnapshot(
      readSnapshot(
        '{"version":1,"parameters":{"on":false},"state":{"level":0.75}}',
      ),
      parameters,
      schema,
    );
    store.restore(restored.state, restored.report);
    expect(heard).toEqual([restored.report]);
    expect(store.lastRestore()).toBe(restored.report);
    expect(Object.isFrozen(restored.report.replaced)).toBe(true);
    expect(restored.report.replaced.map((r) => r.path)).toContain(
      'state.title',
    );
    expect(store.fields.level!.get()).toBe(0.75);
  });
});
