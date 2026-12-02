import { expect, it } from 'vitest';

import { defineSoundorConfig, resolveConfig } from '../index';
const base = {
  plugin: { id: 'com.example.state', name: 'State' },
  runtimes: [],
};
it('infers defaults from native types and validates them at build time', () => {
  const config = defineSoundorConfig({
    ...base,
    schema: {
      types: {
        Band: { struct: { frequency: 'float32', name: 'string?' } },
      },
      state: {
        bands: { type: 'Band[]', default: [{ frequency: 1000, name: null }] },
      },
    },
  });
  expect(resolveConfig(config).state).toEqual(config.schema?.state);
  expect(() =>
    resolveConfig({
      ...base,
      schema: {
        state: { x: { type: 'uint8', default: 999 } },
      },
    }),
  ).toThrow(Error);
  defineSoundorConfig({
    ...base,
    schema: {
      state: {
        // @ts-expect-error string default must be a string
        x: { type: 'string', default: 1 },
      },
    },
  });
  defineSoundorConfig({
    ...base,
    schema: {
      state: {
        // @ts-expect-error every field requires a default
        x: { type: 'boolean' },
      },
    },
  });
  defineSoundorConfig({
    ...base,
    schema: {
      types: {
        Band: { struct: { frequency: 'float32' } },
      },
      state: {
        // @ts-expect-error nested struct members are checked
        bands: { type: 'Band[]', default: [{ frequency: 'invalid' }] },
      },
    },
  });
  // The state resolves through schema.types only: a native type is none of its.
  defineSoundorConfig({
    ...base,
    schema: {
      state: {
        // @ts-expect-error 'Analysis' is declared in native.types
        last: { type: 'Analysis', default: { peak: 0 } },
      },
    },
    native: { types: { Analysis: { struct: { peak: 'float32' } } } },
  });
});
