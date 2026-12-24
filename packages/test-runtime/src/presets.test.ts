import { resolveConfig } from '@soundor/config';
import { describeState, presetOperation, stateJson } from '@soundor/core';
import { expect, it, vi } from 'vitest';

import { setParameterAsHost } from './parameters';
import { createTestRuntime } from './runtime';

function fixture() {
  const config = resolveConfig({
    plugin: { id: 'test.presets', name: 'Presets' },
    runtimes: [],
    schema: {
      parameters: {
        gain: { type: 'float32', min: 0, max: 1, default: 0.5 },
        mode: {
          type: 'choice',
          options: [
            { value: 'clean', label: 'Clean' },
            { value: 'warm', label: 'Warm' },
          ],
          default: 'clean',
        },
        meter: {
          type: 'float32',
          min: 0,
          max: 1,
          default: 0,
          access: 'readOnly',
        },
      },
      state: {
        title: { type: 'string', default: 'Init', preset: true },
        large: { type: 'uint64', default: 18446744073709551615n, preset: true },
        view: { type: 'int32', default: 0 },
      },
    },
    presets: [
      { id: 'init', name: 'Init' },
      {
        id: 'warm',
        name: 'Warm',
        parameters: { gain: 0.75, mode: 'warm' },
        state: { title: 'Warm' },
        metadata: { author: 'Soundor', tags: ['warm'] },
      },
    ],
  });
  return createTestRuntime({
    schemaVersion: 1,
    parameters: config.parameters,
    state: describeState(config.state),
    presets: JSON.parse(stateJson(config.presets)),
  });
}
const factory = (id: string) => ({ source: 'factory' as const, id });
const NAMES: Record<string, string> = { init: 'Init', warm: 'Warm' };
const selected = (id: string, modified = false) => ({
  selected: factory(id),
  name: NAMES[id],
  modified,
  missing: false,
});
const NONE = { selected: null, name: null, modified: false, missing: false };

it('leaves what presets do not carry, and does not count it as a change', () => {
  const r = fixture();
  r.state.fields.view!.set(3);
  expect(r.presets.getSnapshot()).toEqual(selected('init'));
  r.presets.load(factory('warm'));
  expect(r.state.fields.view!.get()).toBe(3);
  expect(r.presets.getSnapshot()).toEqual(selected('warm'));
  r.dispose();
});

it("resets what `preset: 'reset'` declares with each load, in its undo entry", () => {
  const config = resolveConfig({
    plugin: { id: 'test.resets', name: 'Resets' },
    runtimes: [],
    schema: {
      parameters: {
        gain: { type: 'float32', min: 0, max: 1, default: 0.5 },
        trim: { type: 'float32', min: 0, max: 1, default: 0, preset: 'reset' },
        output: { type: 'float32', min: 0, max: 1, default: 0, preset: false },
      },
      state: {
        solo: { type: 'int32', default: 0, preset: 'reset' },
        delta: {
          type: 'boolean',
          default: false,
          lifetime: 'editor',
          preset: 'reset',
        },
      },
    },
    presets: [{ id: 'init', name: 'Init' }],
  });
  const r = createTestRuntime({
    schemaVersion: 1,
    parameters: config.parameters,
    state: describeState(config.state),
    presets: JSON.parse(stateJson(config.presets)),
  });
  const { trim, output } = r.parameters.byId;
  const { solo, delta } = r.state.fields;
  trim!.set(0.5);
  output!.set(0.25);
  solo!.set(2);
  delta!.set(true);
  expect(r.presets.getSnapshot().modified).toBe(false);
  // The selected preset again: a load like any other.
  r.presets.load(factory('init'), { history: true });
  expect([trim!.get(), output!.get()]).toEqual([0, 0.25]);
  expect([solo!.get(), delta!.get()]).toEqual([0, false]);
  r.history.undo();
  expect([trim!.get(), solo!.get()]).toEqual([0.5, 2]);
  expect(delta!.get()).toBe(false);
  r.dispose();
});

it('loads one coherent snapshot with opt-in undo and redo, including selection', () => {
  const r = fixture();
  const gain = r.parameters.byId.gain!;
  expect(r.presets.getSnapshot()).toEqual(selected('init'));
  const listener = vi.fn<() => void>(() =>
    expect(r.state.fields.title!.get()).toBe('Warm'),
  );
  const off = gain.subscribe(listener);
  r.presets.load(factory('warm'), { history: true });
  off();
  expect(listener).toHaveBeenCalledOnce();
  expect(gain.get()).toBe(0.75);
  expect(r.state.fields.large!.get()).toBe(18446744073709551615n);
  expect(r.history.undoLabel()).toBe('Load Warm');
  r.history.undo();
  expect(gain.get()).toBe(0.5);
  expect(r.state.fields.title!.get()).toBe('Init');
  expect(r.presets.getSnapshot()).toEqual(selected('init'));
  r.history.redo();
  expect(r.presets.getSnapshot()).toEqual(selected('warm'));
  r.dispose();
});
it('composes synchronous loads in an outer transaction and rolls back failed loads', () => {
  const r = fixture();
  r.history.transaction('Load and adjust', () => {
    r.presets.load(factory('warm'));
    r.parameters.byId.gain!.set(0.9);
  });
  expect(r.history.undoLabel()).toBe('Load and adjust');
  expect(r.presets.getSnapshot()).toEqual(selected('warm', true));
  r.history.undo();
  expect(r.presets.getSnapshot().selected).toEqual(factory('init'));
  expect(() =>
    r.history.transaction('Failed', () => {
      r.presets.load(factory('warm'));
      r.presets.load(factory('missing'));
    }),
  ).toThrow("Unknown factory preset 'missing'");
  expect(r.parameters.byId.gain!.get()).toBe(0.5);
  expect(r.history.canRedo()).toBe(true);
  r.dispose();
});
it('does not record by default, observes host edits and ignores read-only outputs', () => {
  const r = fixture();
  const callback = vi.fn<() => void>();
  const off = r.presets.subscribe(callback);
  r.presets.load(factory('warm'));
  expect(r.history.canUndo()).toBe(false);
  expect(r.presets.getSnapshot()).toBe(r.presets.getSnapshot());
  setParameterAsHost(r.parameters.byId.meter!, 0.8);
  expect(r.presets.getSnapshot().modified).toBe(false);
  setParameterAsHost(r.parameters.byId.gain!, 0.2);
  expect(r.presets.getSnapshot().modified).toBe(true);
  expect(callback).toHaveBeenCalledTimes(2);
  off();
  r.dispose();
});
it('matches factory content on restoration and treats unknown content as custom', () => {
  const r = fixture();
  r.presets.load(factory('warm'), { history: true });
  r.state.restore(r.state.prepare({ title: 'Other' }));
  expect(r.history.canUndo()).toBe(false);
  expect(r.presets.getSnapshot()).toEqual(NONE);
  r.dispose();
});
it('rejects loading over an active History gesture without partial application', () => {
  const r = fixture();
  r.parameters.byId.gain!.beginGesture({ history: true });
  expect(() => r.presets.load(factory('warm'), { history: true })).toThrow(
    'History gesture',
  );
  expect(r.state.fields.title!.get()).toBe('Init');
  r.parameters.byId.gain!.endGesture();
  r.dispose();
});

it('notifies subscribers when a staged snapshot was read before commit', () => {
  const r = fixture();
  const listener = vi.fn<() => void>();
  r.presets.subscribe(listener);
  r.history.transaction('Load and inspect', () => {
    r.presets.load(factory('warm'));
    expect(r.presets.getSnapshot().selected).toEqual(factory('warm'));
    expect(listener).not.toHaveBeenCalled();
  });
  expect(listener).toHaveBeenCalledOnce();
  r.dispose();
});

it('lists the presets with their metadata, frozen', () => {
  const r = fixture();
  const list = r.presets.list();
  expect(list).toEqual([
    { ref: factory('init'), name: 'Init', metadata: {} },
    {
      ref: factory('warm'),
      name: 'Warm',
      metadata: { author: 'Soundor', tags: ['warm'] },
    },
  ]);
  expect(r.presets.list()).toBe(list);
  expect(Object.isFrozen(list[1]!.metadata)).toBe(true);
  expect(() => r.presets.load({ source: 'user', id: 'warm' })).toThrow(
    "Unknown user preset 'warm'",
  );
  expect(() => r.presets.load('warm' as never)).toThrow(
    'expected a preset ref',
  );
  r.dispose();
});

it('restores the selection a document saved, a missing one, or infers it', () => {
  const r = fixture();
  const document = (preset?: unknown) => ({
    version: 1 as const,
    parameters: { gain: 0.75, mode: 'warm' },
    state: { title: 'Warm' },
    ...(preset === undefined ? {} : { preset }),
  });
  // Saved: exact, even when the values match another preset.
  r.restoreSnapshot(document({ source: 'factory', id: 'init', name: 'Init' }));
  expect(r.presets.getSnapshot()).toEqual(selected('init', true));
  // None selected.
  r.restoreSnapshot(document(null));
  expect(r.presets.getSnapshot()).toEqual(NONE);
  // A preset no longer in the list keeps its saved name.
  r.restoreSnapshot(document({ source: 'user', id: 'gone', name: 'Mine' }));
  expect(r.presets.getSnapshot()).toEqual({
    selected: { source: 'user', id: 'gone' },
    name: 'Mine',
    modified: false,
    missing: true,
  });
  // Older documents, and selections this version cannot read: inferred.
  r.restoreSnapshot(document());
  expect(r.presets.getSnapshot()).toEqual(selected('warm'));
  r.restoreSnapshot(document({ source: 'pack', id: 'x', name: 'X' }));
  expect(r.presets.getSnapshot()).toEqual(selected('warm'));
  expect(r.presets.saved()).toEqual({
    source: 'factory',
    id: 'warm',
    name: 'Warm',
  });
  // A preset document is never restored as an instance.
  expect(() =>
    r.restoreSnapshot({ ...document(), kind: 'preset' } as never),
  ).toThrow('A preset document is not a saved instance');
  r.dispose();
});

it("runs a Rust controller's presets operations", () => {
  const r = fixture();
  expect(JSON.parse(presetOperation(r.presets, 0, ''))).toEqual(
    JSON.parse(JSON.stringify(r.presets.list())),
  );
  expect(
    presetOperation(
      r.presets,
      1,
      JSON.stringify({ ...factory('warm'), history: { label: 'Warm it' } }),
    ),
  ).toBe('');
  expect(r.history.undoLabel()).toBe('Warm it');
  expect(JSON.parse(presetOperation(r.presets, 2, ''))).toEqual(
    selected('warm'),
  );
  expect(() => presetOperation(r.presets, 1, '{"source":"factory"}')).toThrow(
    'expected a preset ref',
  );
  expect(() => presetOperation(r.presets, 99, '')).toThrow(
    'Unknown presets operation 99',
  );
  r.dispose();
});

it('auditions a preset, which automation leaves playing and a restore ends', () => {
  const r = fixture();
  const gain = r.parameters.byId['gain']!;
  r.presets.audition.start(factory('warm'));
  expect(r.presets.audition.get()?.name).toBe('Warm');
  setParameterAsHost(gain, 0.25 as never);
  expect(r.presets.audition.get()?.name).toBe('Warm');
  expect(r.presets.auditioned()?.parameters['gain']).toBe(0.75);
  // What the UI shows, and the selection, are the plugin's own.
  expect(gain.get()).toBe(0.25);
  expect(r.presets.getSnapshot()).toEqual(selected('init', true));
  expect(r.history.canUndo()).toBe(false);
  r.restoreSnapshot({ version: 1, parameters: {}, state: {} });
  expect(r.presets.audition.get()).toBeNull();
  expect(gain.get()).toBe(0.5);
});
