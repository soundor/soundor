import { describe, expect, it, vi } from 'vitest';

import { Presets, type FactoryPreset, type PresetParameter } from './presets';
import {
  describeState,
  readSnapshot,
  restoreSnapshot,
  StateStore,
  type StateDeclarations,
} from './state';
import { renderStateDts } from './state-dts';

const declaration = {
  curve: { type: 'int32', default: 1, preset: true },
  notes: { type: 'string', default: '' },
  mode: { type: 'int32', default: 2, preset: 'reset' },
  scratch: { type: 'int32', default: 3, lifetime: 'instance' },
  audition: {
    type: 'int32',
    default: 4,
    lifetime: 'instance',
    preset: 'reset',
  },
  selected: { type: 'int32', default: 5, lifetime: 'editor' },
  solo: {
    type: 'int32?',
    default: null,
    lifetime: 'editor',
    preset: 'reset',
    audio: false,
  },
} as const satisfies StateDeclarations;

function setup() {
  const store = new StateStore(describeState(declaration));
  const fields = store.fields as Record<
    keyof typeof declaration,
    StateStore['fields'][string]
  >;
  return { store, history: store.history, fields };
}

describe('declarations', () => {
  it('describes only what differs from the defaults', () => {
    const [mode, notes] = ['mode', 'notes'].map((name) =>
      describeState({
        ...declaration,
        notes: { ...declaration.notes, lifetime: 'persistent', preset: false },
      }).fields.find((f) => f.name === name),
    );
    expect(mode).toMatchObject({ preset: 'reset' });
    expect(mode).not.toHaveProperty('lifetime');
    expect(notes).not.toHaveProperty('preset');
    expect(notes).not.toHaveProperty('lifetime');
  });

  it.each([
    [{ lifetime: 'forever' }, /state\.x\.lifetime: expected 'persistent'/],
    [{ lifetime: true }, /state\.x\.lifetime: expected/],
    [{ preset: 'keep' }, /state\.x\.preset: expected true, false or 'reset'/],
    [{ preset: null }, /state\.x\.preset: expected/],
    [{ lifetime: 'instance', preset: true }, /lifetime is 'instance'/],
    [{ lifetime: 'editor', preset: true }, /lifetime is 'editor'/],
    [{ automatable: false }, /'automatable' \(state is never automated/],
    [{ history: true }, /unknown declaration property 'history'/],
  ])('rejects %j', (extra, message) => {
    expect(() =>
      describeState({ x: { type: 'int32', default: 0, ...extra } } as never),
    ).toThrow(message);
  });

  it('types editor state without History options', () => {
    const dts = renderStateDts(declaration);
    expect(dts).toContain('readonly selected: EditorStateField<number>;');
    expect(dts).toContain('readonly scratch: StateField<number>;');
    expect(renderStateDts({ curve: declaration.curve })).not.toContain(
      'EditorStateField',
    );
  });
});

describe('documents', () => {
  it('saves persistent state only', () => {
    const { store, fields } = setup();
    fields.scratch.set(30);
    expect(store.saved()).toEqual({ curve: 1, notes: '', mode: 2 });
    expect(store.snapshot()).toMatchObject({ scratch: 30, selected: 5 });
  });

  const saved = {
    curve: 9,
    notes: 'a',
    mode: 7,
    scratch: 'junk',
    selected: 8,
    solo: 9,
  };
  const read = (store: StateStore, state: object) =>
    restoreSnapshot(
      readSnapshot(JSON.stringify({ version: 1, state })),
      [],
      store.schema,
    );

  it('ignores what an older document has of other lifetimes, and resets or keeps their values', () => {
    const { store, history, fields } = setup();
    store.beginEditorSession();
    fields.scratch.set(30);
    fields.audition.set(40, { history: true });
    fields.selected.set(50);
    fields.solo.set(1);
    fields.mode.set(20);
    const heard: unknown[] = [];
    fields.solo.subscribe((value) => heard.push(['solo', value]));
    const whole = {
      curve: 9,
      notes: 'a',
      // Persistent: the document's, as a restore is not a preset load.
      mode: 7,
      scratch: 30,
      audition: 4,
      selected: 50,
      solo: null,
    };
    store.onRestored(() => heard.push(store.snapshot()));
    const { state, report } = read(store, saved);
    store.restore(state, report);
    expect(report).toMatchObject({
      replaced: [],
      ignored: ['state.scratch', 'state.selected', 'state.solo'],
    });
    expect(heard).toEqual([['solo', null], whole]);
    expect(history.canUndo()).toBe(false);
  });

  it('resets nothing for a document it refuses', () => {
    const { store, fields } = setup();
    fields.audition.set(40);
    expect(() =>
      read(store, { ...saved, notes: 'x'.repeat(9 * 1024 * 1024) }),
    ).toThrow('exceeds 8 MiB');
    expect(fields.audition.get()).toBe(40);
  });
});

describe('editor sessions', () => {
  it('keeps editor state from the first editor to the last', () => {
    const { store, fields } = setup();
    const heard = vi.fn<(value: unknown) => void>();
    fields.selected.subscribe(heard);
    store.beginEditorSession();
    fields.selected.set(1);
    fields.scratch.set(1);
    store.endEditorSession();
    expect(fields.selected.get()).toBe(5);
    expect(fields.scratch.get()).toBe(1);
    expect(heard.mock.calls).toEqual([[1], [5]]);
    store.beginEditorSession();
    expect(fields.selected.get()).toBe(5);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('refuses to change editor state while no editor is open', () => {
    const { store, fields } = setup();
    expect(() => fields.selected.set(1)).toThrow(
      'state.selected: editor state keeps its default while no editor is open',
    );
    // Its default is what it has.
    fields.selected.set(5);
    store.beginEditorSession();
    fields.selected.set(1);
    store.endEditorSession();
    expect(() => fields.selected.set(1)).toThrow('no editor is open');
    expect(fields.selected.get()).toBe(5);
  });
});

describe('History', () => {
  it('never records editor state', () => {
    const { store, history, fields } = setup();
    store.beginEditorSession();
    expect(() => fields.selected.set(1, { history: true })).toThrow(
      'which History never records',
    );
    expect(() => fields.selected.beginGesture({ history: true })).toThrow(
      'which History never records',
    );
    history.transaction('Both', () => {
      fields.curve.set(10);
      fields.selected.set(10);
    });
    history.undo();
    expect(fields.curve.get()).toBe(1);
    expect(fields.selected.get()).toBe(10);
    // Changing it is no edit: there is still something to redo.
    fields.selected.set(11);
    expect(history.canRedo()).toBe(true);
    store.endEditorSession();
    expect(history.canRedo()).toBe(true);
    history.redo();
    expect(fields.curve.get()).toBe(10);
    expect(fields.selected.get()).toBe(5);
  });

  it('makes no entry of a transaction that changes editor state alone', () => {
    const { store, history, fields } = setup();
    store.beginEditorSession();
    history.transaction('Select', () => fields.selected.set(1));
    expect(fields.selected.get()).toBe(1);
    expect(history.canUndo()).toBe(false);
  });

  it('records instance state only when an edit asks for it', () => {
    const { history, fields } = setup();
    history.transaction('Both', () => {
      fields.curve.set(10);
      fields.scratch.set(10);
    });
    history.undo();
    expect(fields.curve.get()).toBe(1);
    expect(fields.scratch.get()).toBe(10);
    fields.scratch.set(11);
    expect(history.canRedo()).toBe(true);
    fields.scratch.set(12, { history: true });
    expect(history.canRedo()).toBe(false);
    history.undo();
    expect(fields.scratch.get()).toBe(11);
    history.transaction('Asked', () => {
      fields.curve.set(20);
      fields.scratch.set(20, { history: true });
    });
    history.undo();
    expect(fields.scratch.get()).toBe(11);
  });
});

describe('preset loads', () => {
  function presets() {
    const { store, history, fields } = setup();
    let gain: unknown = 0.5;
    const listeners = new Set<() => void>();
    history.register({
      id: 'p:gain',
      label: 'Gain',
      read: () => gain,
      equal: Object.is,
      prepare: (value) => ({
        install: () => {
          gain = value;
        },
        notify: () => {
          for (const listener of listeners) listener();
        },
      }),
    });
    const parameter = {
      id: 'gain',
      get: () => history.read('p:gain'),
      set: (value: unknown) => history.edit('p:gain', () => value),
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as PresetParameter;
    const catalog = [
      { id: 'a', name: 'A', parameters: {}, state: { curve: 7 } },
    ] as unknown as FactoryPreset[];
    const list = new Presets(catalog, [parameter], store, {
      presetParameters: [],
      resetParameters: ['gain'],
      restorable: [{ id: 'gain', default: 0.5 }] as never,
    });
    return { store, history, fields, parameter, list };
  }
  const ref = { source: 'factory', id: 'a' } as const;

  it('applies, keeps and resets as declared, each time, before telling', () => {
    const { store, fields, parameter, list } = presets();
    store.beginEditorSession();
    const seen: unknown[] = [];
    list.onLoaded(() => seen.push([parameter.get(), store.snapshot()]));
    const loaded = {
      curve: 7,
      notes: 'mine',
      mode: 2,
      scratch: 30,
      audition: 4,
      selected: 50,
      solo: null,
    };
    for (let round = 1; round <= 2; round++) {
      parameter.set(0.9 as never);
      fields.notes.set('mine');
      fields.mode.set(20);
      fields.scratch.set(30);
      fields.audition.set(40);
      fields.selected.set(50);
      fields.solo.set(1);
      list.load(ref);
      expect(seen).toHaveLength(round);
      expect(seen.at(-1)).toEqual([0.5, loaded]);
    }
    // Once: what changes afterwards stays.
    parameter.set(0.8 as never);
    expect(parameter.get()).toBe(0.8);
  });

  it('undoes the resets of parameters and persistent state with the load', () => {
    const { store, history, fields, parameter, list } = presets();
    store.beginEditorSession();
    parameter.set(0.9 as never);
    fields.mode.set(20);
    fields.audition.set(40);
    fields.solo.set(1);
    list.load(ref, { history: true });
    history.undo();
    expect(parameter.get()).toBe(0.9);
    expect(store.snapshot()).toMatchObject({
      curve: 1,
      mode: 20,
      audition: 4,
      solo: null,
    });
    fields.audition.set(41);
    history.redo();
    expect(parameter.get()).toBe(0.5);
    // A redo is not a load.
    expect(store.snapshot()).toMatchObject({ mode: 2, audition: 41 });
  });

  it('resets nothing when the load fails', () => {
    const { store, history, fields, parameter, list } = presets();
    const told = vi.fn<() => void>();
    list.onLoaded(told);
    parameter.set(0.9 as never);
    fields.audition.set(40);
    expect(() => list.load({ source: 'user', id: 'none' })).toThrow('Unknown');
    expect(() =>
      history.transaction('Abandoned', () => {
        list.load(ref);
        throw new Error('no');
      }),
    ).toThrow('no');
    expect(parameter.get()).toBe(0.9);
    expect(store.snapshot()).toMatchObject({ curve: 1, audition: 40 });
    expect(told).not.toHaveBeenCalled();
  });
});
