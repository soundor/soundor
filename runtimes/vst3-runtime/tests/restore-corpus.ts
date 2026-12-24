/**
 * The restore corpus the adapter's document reader is checked against
 * (native/tests/AdapterTests.cpp): saved documents that fit a plugin, and
 * ones that no longer do, each with what @soundor/core's restoreSnapshot()
 * makes of it (the parameters' plain values, the state's canonical JSON and
 * the report), or that it refuses it. Written as
 * `native/tests/generated/restore-corpus.json` with the plugin's descriptor
 * (checked in: the native tests run without Node; src/restore-corpus.test.ts
 * checks it is current, and writes it with UPDATE_GOLDEN=1). The adapter
 * must restore every document as the core does.
 */

import {
  inPreset,
  resolveConfig,
  type ResolvedParameter,
} from '@soundor/config';
import {
  describeState,
  readSnapshot,
  restoreSnapshot,
  stateJson,
  type RestorableParameter,
} from '@soundor/runtime-sdk/client';
import { compileJsFunction } from '@soundor/runtime-sdk/expression/js';

import { describePlugin } from '../src/descriptor';
import { resolveVst3Options } from '../src/options';

const config = resolveConfig({
  runtimes: [],
  plugin: { id: 'dev.soundor.test.restore', name: 'Restore' },
  schema: {
    types: {
      Shape: { enum: ['sine', 'saw', 'square'] },
      Band: {
        struct: { gain: 'float32', shape: 'Shape', solo: 'boolean' },
      },
      Snapshot: { struct: { bands: 'Band[]', label: 'string?' } },
      Version: { struct: { name: 'string', sound: 'preset' } },
    },
    parameters: {
      gain: { type: 'float32', min: 0, max: 2, default: 1 },
      detune: { type: 'float32', min: -1, max: 1, default: 0, step: 0.25 },
      octave: { type: 'int8', min: -2, max: 2, default: 0 },
      mode: {
        type: 'choice',
        options: [
          { value: 'clean', label: 'Clean' },
          { value: 'warm', label: 'Warm' },
        ],
        default: 'clean',
      },
      on: { type: 'boolean', default: true },
      // Presets do not carry it.
      trim: { type: 'float32', min: 0, max: 1, default: 0, preset: false },
    },
    state: {
      title: { type: 'string', default: 'Init' },
      level: { type: 'float32', default: 0.25 },
      count: { type: 'int8', default: 1 },
      seed: { type: 'uint64', default: 3n, preset: true },
      offset: { type: 'int64', default: 0n },
      precise: { type: 'float64', default: 0.5 },
      shape: { type: 'Shape', default: 'saw' },
      pattern: { type: 'int32[]', default: [1, 2], maxLength: 3 },
      bands: {
        type: 'Band[]',
        default: [{ gain: 1, shape: 'sine', solo: false }],
        preset: true,
      },
      compare: { type: 'Snapshot?', default: null },
      other: { type: 'preset?', default: null },
      slots: { type: 'preset[]', default: [], maxLength: 3 },
      versions: { type: 'Version[]', default: [] },
      // Not a document's: a value one has is ignored.
      scratch: { type: 'int32', default: 1, lifetime: 'instance' },
      solo: { type: 'int8?', default: null, lifetime: 'editor' },
      // Nor these, which a restore sets back to their defaults.
      selected: {
        type: 'int32',
        default: 2,
        lifetime: 'instance',
        preset: 'reset',
      },
      audition: {
        type: 'Shape',
        default: 'saw',
        lifetime: 'editor',
        preset: 'reset',
      },
      // Persistent: a restore is not a preset load.
      zoom: { type: 'int32', default: 1, preset: 'reset' },
    },
  },
});

const current = {
  title: 'Mine',
  level: 0.5,
  count: -3,
  seed: '18446744073709551615',
  offset: '-9223372036854775808',
  precise: 0.1,
  shape: 'square',
  pattern: [4, 5, 6],
  bands: [{ gain: 2, shape: 'saw', solo: true }],
  compare: {
    bands: [{ gain: 0.5, shape: 'square', solo: false }],
    label: 'A',
  },
  other: null,
  slots: [],
  versions: [],
  zoom: 4,
};
const parameters = {
  gain: 1.5,
  detune: -0.75,
  octave: 1,
  mode: 'warm',
  on: false,
  trim: 0.5,
};
/** A `preset` value of these. */
const { trim: _trim, ...carried } = parameters;
const preset = {
  version: 1,
  kind: 'preset',
  schema: 1,
  preset: { source: 'user', id: 'Mine', name: 'Mine' },
  parameters: carried,
  state: { bands: current.bands, seed: current.seed },
};
const document = (
  saved: { parameters?: object; state?: object },
  extra: object = {},
) => JSON.stringify({ version: 1, ...extra, ...saved });

/** Each document, by what it shows. */
const documents: Record<string, string> = {
  'a document that fits': document({ parameters, state: current }),
  'an empty document': '{"version":1}',
  'values of state that is no longer saved': document({
    parameters,
    state: { ...current, scratch: 7, solo: 'junk', selected: 9 },
  }),
  'envelope keys and values a later version added': document(
    {
      parameters: { ...parameters, width: 0.5 },
      state: { ...current, history: [] },
    },
    { written: '2027-01-01', schema: 2 },
  ),
  'parameters that no longer fit': document({
    parameters: { gain: 3, detune: 0.3, octave: 1.5, mode: 'hot', on: 'yes' },
    state: current,
  }),
  'parameters below their range and a float32 written with all its digits':
    document({
      parameters: { gain: 0.1, detune: -2, octave: -9, mode: 7, on: true },
      state: current,
    }),
  'struct members added and removed': document({
    parameters,
    state: {
      ...current,
      bands: [{ gain: 2, shape: 'saw', solo: true, width: 3 }, { gain: 1 }],
      compare: { bands: [{ shape: 'sine' }], label: null, slot: 'B' },
    },
  }),
  'nested values of the wrong type': document({
    parameters,
    state: {
      ...current,
      bands: [{ gain: 'loud', shape: 'noise', solo: 1 }, 4, null],
      compare: { bands: 'none', label: 5 },
    },
  }),
  'numbers out of range and fractions': document({
    parameters,
    state: {
      ...current,
      level: 1e39,
      count: 2.5,
      pattern: [1.5, -2.5, 3000000000],
      precise: -0,
    },
  }),
  'negative fractions and the other float32 bound': document({
    parameters,
    state: { ...current, level: -1e39, count: -2.5 },
  }),
  '64-bit integers out of range and malformed': document({
    parameters,
    state: { ...current, seed: '-5', offset: '99999999999999999999999' },
  }),
  'malformed 64-bit integers': document({
    parameters,
    state: { ...current, seed: '007', offset: '-0' },
  }),
  '64-bit integers as numbers': document({
    parameters,
    state: { ...current, seed: 7, offset: '9223372036854775808' },
  }),
  'an array longer than its maxLength': document({
    parameters,
    state: { ...current, pattern: [1, 2, 3, 4, 5] },
  }),
  'fields of the wrong type': document({
    parameters,
    state: {
      ...current,
      title: 7,
      shape: 'triangle',
      pattern: { 0: 1 },
      bands: 'all',
      compare: [],
    },
  }),
  'a string with a NUL character': document({
    parameters,
    state: { ...current, title: 'a\u0000b' },
  }),
  'a document a newer schema wrote': document(
    { parameters, state: { ...current, added: 1 } },
    { schema: 2 },
  ),
  'a document stamped with this schema': document(
    { parameters, state: current },
    { schema: 1 },
  ),
  'preset values that fit': document({
    parameters,
    state: {
      ...current,
      other: preset,
      slots: [preset, { ...preset, preset: null }],
      versions: [{ name: 'First', sound: preset }],
    },
  }),
  'preset values that no longer fit': document({
    parameters,
    state: {
      ...current,
      // Another envelope: what is missing takes its default.
      other: { version: 1, kind: 'preset', preset: 'Mine', name: 'Mine' },
      slots: [
        {
          ...preset,
          preset: { source: 'user' },
          parameters: {
            gain: 3,
            detune: 0.3,
            octave: 1.5,
            mode: 'hot',
            trim: 1,
          },
          state: {
            bands: [{ gain: 'loud', shape: 'noise', q: 1 }],
            seed: '-5',
            title: 'Not carried',
          },
        },
        preset,
        preset,
        preset,
      ],
      versions: [{ name: 'Empty' }, { name: 'Broken', sound: 7 }],
    },
  }),
  'values that are no preset': document({
    parameters,
    state: {
      ...current,
      other: { ...preset, kind: 'project' },
      slots: [
        { ...preset, version: 2 },
        { ...preset, parameters: [] },
        { ...preset, schema: 0 },
      ],
      versions: [{ name: 'A', sound: null }],
    },
  }),
  'a schema version of 0': '{"version":1,"schema":0}',
  'a schema version that is a string': '{"version":1,"schema":"2"}',
  'a schema version that is a fraction': '{"version":1,"schema":1.5}',
  'not an object': '[]',
  'another version': '{"version":2,"parameters":{},"state":{}}',
  'state that is not an object': '{"version":1,"state":[]}',
  'parameters that are not an object': '{"version":1,"parameters":7}',
  'not JSON': '<xml/>',
};

const options = resolveVst3Options({
  classIds: {
    processor: '0102030405060708090A0B0C0D0E0F10',
    controller: '1112131415161718191A1B1C1D1E1FAB',
  },
});

function restorable(parameter: ResolvedParameter): RestorableParameter {
  return {
    id: parameter.id,
    type: parameter.type,
    default: parameter.default,
    ...('min' in parameter ? { min: parameter.min, max: parameter.max } : {}),
    ...(parameter.type === 'choice' ? { options: parameter.options } : {}),
    constrain: compileJsFunction(parameter.semantics.constrain, {
      value: 'float64',
    }) as (value: number) => number,
  };
}

/** A parameter's JavaScript value as the adapter holds it: a plain number. */
function plain(parameter: ResolvedParameter, value: unknown): number {
  if (parameter.type === 'boolean') return value === true ? 1 : 0;
  if (parameter.type === 'choice')
    return parameter.options.findIndex((option) => option.value === value);
  return value as number;
}

export function renderRestoreCorpus(): string {
  const params = config.parameters.map(restorable);
  const schema = {
    ...describeState(config.state, config.native),
    contents: {
      schema: config.schemaVersion,
      parameters: params.filter((_, i) => inPreset(config.parameters[i]!)),
    },
  };
  const cases = Object.entries(documents).map(([name, text]) => {
    let snapshot;
    try {
      snapshot = readSnapshot(text);
    } catch {
      return { name, document: text, refused: true };
    }
    // The VST3 component saves a newer schema's document as it was.
    const restored = restoreSnapshot(snapshot, params, schema, {
      currentVersion: config.schemaVersion,
      preserved: snapshot.schema > config.schemaVersion,
    });
    return {
      name,
      document: text,
      parameters: restored.parameters.map((value, index) =>
        plain(config.parameters[index]!, value),
      ),
      state: Object.fromEntries(
        Object.entries(restored.state).map(([field, value]) => [
          field,
          stateJson(value),
        ]),
      ),
      report: restored.report,
    };
  });
  return `${JSON.stringify(
    {
      generatedBy: 'UPDATE_GOLDEN=1 vitest run src/restore-corpus.test.ts',
      descriptor: describePlugin(config, options),
      cases,
    },
    null,
    1,
  )}\n`;
}
