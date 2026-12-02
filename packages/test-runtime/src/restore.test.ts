import { resolveConfig } from '@soundor/config';
import { describeState, type RestoreReport } from '@soundor/core';
import { expect, it } from 'vitest';

import { createTestRuntime } from './runtime';

function fixture() {
  const config = resolveConfig({
    plugin: { id: 'test.restore', name: 'Restore' },
    runtimes: [],
    schema: {
      types: {
        Band: { struct: { gain: 'float32', active: 'boolean' } },
      },
      parameters: {
        gain: { type: 'float32', min: 0, max: 1, default: 0.5 },
        steps: { type: 'int8', min: -4, max: 4, default: 0 },
        on: { type: 'boolean', default: true },
      },
      state: {
        title: { type: 'string', default: 'Init' },
        bands: { type: 'Band[]', default: [], maxLength: 2 },
      },
    },
  });
  return createTestRuntime({
    parameters: config.parameters,
    state: describeState(config.state, config.native),
  });
}

it('restores a document as far as it fits and reports the rest', () => {
  const runtime = fixture();
  const heard: RestoreReport[] = [];
  runtime.state.onRestored((report) => heard.push(report));
  const report = runtime.restoreSnapshot({
    version: 1,
    parameters: { gain: 0.25, steps: 9, solo: true },
    state: {
      title: 'Saved',
      bands: [{ gain: 2, active: true, solo: true }, { gain: 1 }],
    },
  });
  expect(runtime.parameters.byId.gain!.get()).toBe(0.25);
  expect(runtime.parameters.byId.steps!.get()).toBe(4);
  expect(runtime.parameters.byId.on!.get()).toBe(true);
  expect(runtime.state.fields.bands!.get()).toEqual([
    { gain: 2, active: true },
    { gain: 1, active: false },
  ]);
  expect(report).toMatchObject({
    replaced: [
      { path: 'parameters.steps', reason: 'out of range' },
      { path: 'parameters.on', reason: 'missing' },
      { path: 'state.bands[1].active', reason: 'missing' },
    ],
    ignored: ['parameters.solo', 'state.bands[0].solo'],
  });
  expect(heard).toEqual([report]);
  expect(runtime.state.lastRestore()).toBe(report);
});

it('refuses what is not a Soundor document', () => {
  const runtime = fixture();
  expect(() => runtime.restoreSnapshot('{"version":3}')).toThrow(TypeError);
  expect(() => runtime.restoreSnapshot('<xml/>')).toThrow(SyntaxError);
  expect(runtime.state.lastRestore()).toBeNull();
});

it('compares the document with the schema version, without migrating it', () => {
  const runtime = createTestRuntime({ schemaVersion: 2 });
  expect(runtime.restoreSnapshot('{"version":1}')).toMatchObject({
    savedVersion: 1,
    currentVersion: 2,
    newer: false,
    migrated: false,
  });
  expect(runtime.restoreSnapshot('{"version":1,"schema":3}')).toMatchObject({
    savedVersion: 3,
    newer: true,
    preserved: false,
  });
});
