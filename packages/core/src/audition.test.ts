import { describe, expect, it, vi } from 'vitest';

import {
  PRESET_OPERATIONS,
  presetOperation,
  Presets,
  type PresetFiles,
} from './presets';
import {
  describeState,
  StateStore,
  type PresetValue,
  type RestorableParameter,
} from './state';

const restorable: RestorableParameter[] = [
  {
    id: 'gain',
    type: 'float32',
    default: 1,
    min: 0,
    max: 2,
    constrain: (v) => v,
  },
  { id: 'solo', type: 'boolean', default: false, constrain: (v) => v },
  { id: 'output', type: 'boolean', default: false, constrain: (v) => v },
];
const warm = { source: 'factory', id: 'warm' } as const;

function plugin(
  files = new Map<string, string>(),
  { open = true }: { open?: boolean } = {},
) {
  const store = new StateStore(
    describeState({
      curve: { type: 'int32[]', default: [], preset: true },
      delta: {
        type: 'boolean',
        default: false,
        preset: 'reset',
        lifetime: 'editor',
      },
      zoom: { type: 'int32', default: 1 },
    }),
  );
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
      set: (value: unknown) =>
        store.history.edit(id, () => value, { history: true }),
      subscribe: () => () => {},
    };
  });
  const presetFiles: PresetFiles = {
    list: async () => [...files].map(([id, text]) => ({ id, text })),
    write: async (id, text) => void files.set(id, text),
    remove: async (id) => void files.delete(id),
  };
  const presets = new Presets(
    [
      { id: 'init', name: 'Init', parameters: { gain: 1 }, state: {} },
      {
        id: 'warm',
        name: 'Warm',
        parameters: { gain: 1.5 },
        state: { curve: [1, 2] },
      },
    ],
    parameters,
    store,
    {
      presetParameters: ['gain'],
      resetParameters: ['solo'],
      restorable,
      files: presetFiles,
    },
  );
  if (open) store.beginEditorSession();
  const set = (id: string, value: unknown) =>
    parameters.find((p) => p.id === id)!.set(value);
  return { store, values, presets, set, files };
}

describe('auditions', () => {
  it('plays what a load would set, and changes nothing', () => {
    const { presets, store, values, set } = plugin();
    presets.load(warm);
    set('gain', 0.25);
    set('solo', true);
    set('output', true);
    store.fields.delta!.set(true);
    const before = {
      values: new Map(values),
      state: store.snapshot(),
      selection: presets.getSnapshot(),
      history: store.history.snapshot(),
      capture: presets.capture(),
    };
    const selection = vi.fn<() => void>();
    const told = vi.fn<() => void>();
    presets.subscribe(selection);
    presets.audition.subscribe(told);
    expect(presets.auditioned()).toBeNull();

    presets.audition.start(warm);
    const playing = presets.audition.get()!;
    expect(playing).toEqual({
      ref: warm,
      name: 'Warm',
      value: presets.read(warm),
    });
    expect(Object.isFrozen(playing)).toBe(true);
    expect(presets.auditioned()).toEqual({
      parameters: { gain: 1.5, solo: false },
      state: { curve: [1, 2], delta: false },
    });
    presets.audition.start(warm);
    expect(told).toHaveBeenCalledTimes(1);
    expect(presets.audition.get()).toBe(playing);

    // A plain value, completed with defaults, replaces it.
    presets.audition.start(
      { parameters: { gain: 0.5 }, state: {} } as unknown as PresetValue,
      { name: 'B' },
    );
    expect(presets.audition.get()).toMatchObject({
      ref: null,
      name: 'B',
      value: { parameters: { gain: 0.5 }, state: { curve: [] } },
    });
    presets.audition.stop();
    presets.audition.stop();
    expect(told).toHaveBeenCalledTimes(3);
    expect(presets.audition.get()).toBeNull();
    expect(presets.auditioned()).toBeNull();
    expect(selection).not.toHaveBeenCalled();
    expect({
      values,
      state: store.snapshot(),
      selection: presets.getSnapshot(),
      history: store.history.snapshot(),
      capture: presets.capture(),
    }).toEqual(before);
  });

  it('refuses what it cannot play, and goes on with what plays', () => {
    const { presets, store } = plugin(undefined, { open: false });
    expect(() => presets.audition.start(warm)).toThrow(
      new TypeError('An audition needs an open editor'),
    );
    store.beginEditorSession();
    presets.audition.start(warm);
    for (const wrong of [
      () => presets.audition.start({ source: 'user', id: 'none' }),
      () => presets.audition.start({ kind: 'project' } as never),
      () => presets.audition.start(null as never),
      () => presets.audition.start(presets.capture(), { name: 1 } as never),
      () => presets.audition.start(presets.capture(), { label: 'B' } as never),
      () => presets.audition.start(warm as never, { name: 'B' }),
    ])
      expect(wrong).toThrow(TypeError);
    expect(presets.audition.get()?.ref).toEqual(warm);
  });

  it('ends with an edit, an undo or a redo of what it replaces only', () => {
    const { presets, store, set } = plugin();
    const plays = () => presets.audition.get() !== null;
    set('gain', 0.5);
    set('output', true);
    presets.audition.start(warm);
    store.history.undo();
    store.fields.zoom!.set(3);
    set('gain', 0.5);
    expect(plays()).toBe(true);
    store.history.undo();
    expect(plays()).toBe(false);
    presets.audition.start(warm);
    store.history.redo();
    expect(plays()).toBe(false);

    for (const edit of [
      () => set('gain', 0.75),
      () => set('solo', true),
      () => store.fields.curve!.set([4]),
      () => store.fields.delta!.set(true),
      () => store.history.transaction('Both', () => set('gain', 0.1)),
    ]) {
      presets.audition.start(warm);
      edit();
      expect(plays()).toBe(false);
    }

    // The controller's own writes; its undo is one like any other.
    presets.audition.start(warm);
    presets.controllerWrites(() => set('gain', 0.9));
    expect(plays()).toBe(true);
    presets.controllerWrites(() => store.history.undo());
    expect(plays()).toBe(false);
  });

  it('ends with a load, a value applied, a restore and the last editor', () => {
    const { presets, store } = plugin();
    const heard: unknown[] = [];
    presets.audition.subscribe(() => heard.push(presets.audition.get()?.name));
    presets.onLoaded(() => heard.push('loaded'));
    presets.load(warm);
    heard.length = 0;
    // Already what is set: still a load.
    for (const end of [
      () => presets.load(warm),
      () => presets.apply(presets.capture()),
      () => store.restore(store.prepare({})),
      () => store.endEditorSession(),
    ]) {
      presets.audition.start(warm);
      end();
      expect(presets.audition.get()).toBeNull();
    }
    expect(heard).toEqual([
      'Warm',
      undefined,
      'loaded',
      ...['Warm', undefined, 'Warm', undefined, 'Warm', undefined],
    ]);
    store.beginEditorSession();
    // One that fails loads nothing.
    presets.audition.start(warm);
    expect(() =>
      store.history.transaction('Fails', () => {
        presets.load({ source: 'factory', id: 'init' });
        throw new Error('no');
      }),
    ).toThrow('no');
    expect(presets.audition.get()?.name).toBe('Warm');
  });

  it('follows a user preset overwritten or renamed, and ends when it is gone', async () => {
    const { presets, set, files } = plugin();
    await presets.ready;
    set('gain', 0.25);
    const mine = await presets.save({ name: 'Mine' });
    set('gain', 0.75);
    presets.audition.start(mine);
    expect(presets.audition.get()?.value.parameters).toEqual({ gain: 0.25 });
    await presets.overwrite(mine);
    expect(presets.audition.get()?.value.parameters).toEqual({ gain: 0.75 });
    const other = await presets.rename(mine, 'Other');
    expect(presets.audition.get()).toMatchObject({ ref: other, name: 'Other' });
    // Another instance's change.
    files.set('Other', files.get('Other')!.replace('0.75', '0.5'));
    await presets.refresh();
    expect(presets.audition.get()?.value.parameters).toEqual({ gain: 0.5 });
    files.delete('Other');
    await presets.refresh();
    expect(presets.audition.get()).toBeNull();

    const again = await presets.save({ name: 'Again' });
    presets.audition.start(again);
    await presets.delete(again);
    expect(presets.audition.get()).toBeNull();
  });

  it("runs the controller's operations", () => {
    const { presets } = plugin();
    const run = (operation: number, input: unknown = '') =>
      presetOperation(
        presets,
        operation,
        input === '' ? '' : JSON.stringify(input),
      );
    expect(run(PRESET_OPERATIONS.audition)).toBe('null');
    expect(run(PRESET_OPERATIONS.auditionStart, warm)).toBe('');
    expect(JSON.parse(run(PRESET_OPERATIONS.audition))).toMatchObject({
      ref: warm,
      name: 'Warm',
      value: { state: { curve: [1, 2] } },
    });
    const value = JSON.parse(run(PRESET_OPERATIONS.capture)) as unknown;
    run(PRESET_OPERATIONS.auditionStart, { value, name: 'Now' });
    expect(presets.audition.get()).toMatchObject({ ref: null, name: 'Now' });
    run(PRESET_OPERATIONS.auditionStop);
    expect(presets.audition.get()).toBeNull();
  });
});
