import { expect, it } from 'vitest';

import { ConfigError } from '../errors';
import { resolveConfig } from '../index';

const base = {
  plugin: { id: 'com.example.schema', name: 'Schema' },
  runtimes: [],
};

function issues(config: object): string[] {
  try {
    resolveConfig({ ...base, ...config });
  } catch (error) {
    if (error instanceof ConfigError)
      return error.issues.map(({ path, message }) => `${path}: ${message}`);
    throw error;
  }
  return [];
}

it('resolves the schema: its version, parts and types', () => {
  const config = resolveConfig({
    ...base,
    schema: {
      version: 3,
      types: { Band: { struct: { gain: 'float32' } } },
      parameterGroups: { main: { label: 'Main' } },
      parameters: {
        gain: { type: 'float32', min: 0, max: 1, default: 0.5, group: 'main' },
      },
      state: { bands: { type: 'Band[]', default: [] } },
    },
    native: {
      types: { Analysis: { struct: { peak: 'float32', bands: 'Band[]' } } },
      methods: { analyze: { returns: 'Analysis' } },
    },
  });
  expect(config.schemaVersion).toBe(3);
  expect(config.parameters.map((p) => p.id)).toEqual(['gain']);
  expect(config.parameterGroups).toEqual({ main: { label: 'Main' } });
  expect(config.state).toEqual({ bands: { type: 'Band[]', default: [] } });
  // Runtimes receive every type, in one namespace.
  expect(Object.keys(config.native?.types ?? {})).toEqual(['Band', 'Analysis']);
  expect(resolveConfig(base).schemaVersion).toBe(1);
});

it('takes an integer version from 1', () => {
  expect(issues({ schema: { version: 0 } })).toEqual([
    'schema.version: expected an integer from 1',
  ]);
  expect(issues({ schema: { version: 1.5 } })).toEqual([
    'schema.version: expected an integer',
  ]);
});

it('keeps saved data to schema types, and says where each type goes', () => {
  expect(
    issues({
      schema: {
        version: 2,
        types: {
          Band: { struct: { gain: 'float32', q: 'float32' } },
          CompareSnapshot: {
            struct: { bands: 'Band[]', analysis: 'Analysis' },
          },
        },
        state: {
          lastAnalysis: { type: 'Analysis?', default: null },
          history: { type: 'Analysis[]', default: [], maxLength: 8 },
          curve: { type: 'Curve', default: 'linear' },
        },
      },
      native: {
        types: {
          Analysis: { struct: { peak: 'float32', spectrum: 'float32[]' } },
          Band: { struct: { gain: 'float32' } },
        },
        methods: { analyze: { returns: 'Analysis' } },
      },
    }),
  ).toEqual([
    "native.types.Band: 'Band' is already declared in schema.types; a type is declared once, in schema.types if saved data uses it",
    "schema.types.CompareSnapshot.struct.analysis: uses 'Analysis', a native type; saved data may only use schema types: move 'Analysis' to schema.types",
    "schema.state.lastAnalysis: uses 'Analysis', a native type; saved data may only use schema types: move 'Analysis' to schema.types",
    "schema.state.history: uses 'Analysis', a native type; saved data may only use schema types: move 'Analysis' to schema.types",
    expect.stringMatching(
      /^schema\.state\.curve: unknown type 'Curve'; use boolean, string, .*, a type declared in schema\.types, 'T\[\]' or 'T\?'$/,
    ),
  ]);
});

it('names the native types a schema type brings along', () => {
  expect(
    issues({
      schema: { state: { compare: { type: 'Snapshot?', default: null } } },
      native: {
        types: {
          Snapshot: { struct: { bands: 'Band[]' } },
          Band: { struct: { gain: 'float32' } },
        },
      },
    }),
  ).toEqual([
    "schema.state.compare: uses 'Snapshot', a native type; saved data may only use schema types: move 'Snapshot' to schema.types",
    'native.types.Band: used by state (through Snapshot), so it is declared in schema.types',
  ]);
});

it('refuses the old places of the schema, saying where each part goes', () => {
  expect(
    issues({
      parameters: {
        outputGain: { type: 'float32', min: -24, max: 24, default: 0 },
      },
      parameterGroups: { main: { label: 'Main' } },
      state: { compareOther: { type: 'CompareSnapshot?', default: null } },
      native: {
        types: {
          Band: { struct: { gain: 'float32', q: 'float32' } },
          CompareSnapshot: { struct: { bands: 'Band[]' } },
          Analysis: { struct: { peak: 'float32' } },
        },
        methods: { analyze: { returns: 'Analysis' } },
      },
    }),
  ).toEqual([
    'parameters: parameters are declared in schema.parameters',
    'parameterGroups: parameter groups are declared in schema.parameterGroups',
    'state: state is declared in schema.state',
    'native.types.CompareSnapshot: used by state, so it is declared in schema.types',
    'native.types.Band: used by state (through CompareSnapshot), so it is declared in schema.types',
  ]);
});

it('reports a schema type’s own mistakes at its place', () => {
  expect(
    issues({
      schema: { types: { Band: { struct: { gain: 'Curve' } } } },
      native: { methods: { flat: { returns: 'float32' } } },
    }),
  ).toEqual([
    expect.stringMatching(
      /^schema\.types\.Band\.struct\.gain: unknown type 'Curve'; use .*, a type declared in schema\.types, 'T\[\]' or 'T\?'$/,
    ),
  ]);
});
