import { expect, it } from 'vitest';

import {
  ConfigError,
  inPreset,
  resetsWithPreset,
  resolveConfig,
} from '../index';

function issues(config: unknown): { path: string; message: string }[] {
  try {
    resolveConfig(config);
  } catch (error) {
    if (error instanceof ConfigError)
      return error.issues.map(({ path, message }) => ({ path, message }));
    throw error;
  }
  return [];
}
const base = {
  plugin: { id: 'test.presets', name: 'Presets' },
  runtimes: [],
  schema: {
    parameters: {
      gain: { type: 'float32', min: 0, max: 1, default: 0.5, step: 0.25 },
      meter: {
        type: 'float32',
        min: 0,
        max: 1,
        default: 0,
        access: 'readOnly',
      },
      bypass: { type: 'boolean', default: false, role: 'bypass' },
      solo: { type: 'boolean', default: false, preset: false },
    },
    state: {
      title: { type: 'string', default: 'Init', preset: true },
      view: { type: 'int32', default: 0 },
    },
  },
};
it('resolves complete detached snapshots of what presets carry from defaults', () => {
  expect(
    resolveConfig({ ...base, presets: [{ id: 'init', name: ' Init ' }] })
      .presets,
  ).toEqual([
    {
      id: 'init',
      name: 'Init',
      parameters: { gain: 0.5 },
      state: { title: 'Init' },
      metadata: {},
    },
  ]);
});

it("keeps a preset's metadata, a JSON object of at most 16 KiB", () => {
  const metadata = {
    author: 'A',
    tags: ['warm', 'pad'],
    rating: 4,
    extra: null,
  };
  const [preset] = resolveConfig({
    ...base,
    presets: [{ id: 'one', name: 'One', metadata }],
  }).presets!;
  expect(preset!.metadata).toEqual(metadata);
  expect(preset!.metadata).not.toBe(metadata);
  const issueOf = (value: unknown) =>
    issues({ ...base, presets: [{ id: 'one', name: 'One', metadata: value }] });
  expect(issueOf(['a'])).toEqual([
    { path: 'presets[0].metadata', message: 'expected a JSON object' },
  ]);
  expect(issueOf({ when: new Date(0) })[0]!.message).toMatch(/JSON data/);
  expect(issueOf({ ratio: Number.NaN })[0]!.message).toMatch(/JSON data/);
  expect(issueOf({ missing: undefined })[0]!.message).toMatch(/JSON data/);
  expect(issueOf({ text: 'x'.repeat(17 * 1024) })[0]!.message).toMatch(
    /exceeds 16 KiB/,
  );
});

it('leaves out parameters and state that presets do not carry', () => {
  const [preset] = resolveConfig({
    ...base,
    presets: [{ id: 'one', name: 'One', parameters: { gain: 0.25 } }],
  }).presets!;
  expect(Object.keys(preset!.parameters)).toEqual(['gain']);
  expect(Object.keys(preset!.state)).toEqual(['title']);
});

it.each([
  ['meter', 'a read-only parameter is never in presets'],
  ['bypass', 'the bypass parameter is never in presets'],
  ['solo', "'solo' declares preset: false, so presets do not carry it"],
])('names why a preset cannot set %s', (key, message) => {
  expect(
    issues({
      ...base,
      presets: [{ id: 'bad', name: 'Bad', parameters: { [key]: false } }],
    }),
  ).toEqual([{ path: `presets[0].parameters.${key}`, message }]);
});

it('names the flag a preset needs to set a state field', () => {
  expect(
    issues({
      ...base,
      presets: [{ id: 'bad', name: 'Bad', state: { view: 1 } }],
    }),
  ).toEqual([
    {
      path: 'presets[0].state.view',
      message:
        "presets carry only state declared with preset: true, which 'view' is not",
    },
  ]);
});

it.each([
  [
    { type: 'boolean', default: false, role: 'bypass', preset: true },
    'the bypass parameter is never in presets',
  ],
  [
    {
      type: 'float32',
      min: 0,
      max: 1,
      default: 0,
      access: 'readOnly',
      preset: true,
    },
    'a read-only parameter is never in presets',
  ],
  [
    { type: 'boolean', default: false, preset: 'yes' },
    "expected true, false or 'reset'",
  ],
  [
    { type: 'boolean', default: false, role: 'bypass', preset: 'reset' },
    'a preset load never changes the bypass parameter',
  ],
  [
    {
      type: 'float32',
      min: 0,
      max: 1,
      default: 0,
      access: 'readOnly',
      preset: 'reset',
    },
    'a preset load cannot change a read-only parameter',
  ],
])('rejects a preset flag that cannot apply %#', (declaration, message) => {
  expect(
    issues({
      ...base,
      schema: { ...base.schema, parameters: { flag: declaration } },
    }),
  ).toEqual([{ path: 'schema.parameters.flag.preset', message }]);
});

it('keeps what a preset load resets out of the factory presets', () => {
  const config = {
    ...base,
    schema: {
      ...base.schema,
      parameters: {
        ...base.schema.parameters,
        delta: { type: 'boolean', default: false, preset: 'reset' },
      },
    },
  };
  const resolved = resolveConfig({
    ...config,
    presets: [{ id: 'a', name: 'A' }],
  } as never);
  const delta = resolved.parameters.find((p) => p.id === 'delta')!;
  expect([inPreset(delta), resetsWithPreset(delta)]).toEqual([false, true]);
  // Automation and access are none of a preset's business.
  expect(delta.access).toBe('automatable');
  expect(resolved.presets![0]!.parameters).not.toHaveProperty('delta');
  expect(
    issues({
      ...config,
      presets: [{ id: 'a', name: 'A', parameters: { delta: true } }],
    }),
  ).toEqual([
    {
      path: 'presets[0].parameters.delta',
      message: "'delta' declares preset: 'reset', so presets do not carry it",
    },
  ]);
});

it('gives parameters no lifetime', () => {
  expect(() =>
    resolveConfig({
      ...base,
      schema: {
        ...base.schema,
        parameters: {
          flag: { type: 'boolean', default: false, lifetime: 'instance' },
        },
      },
    } as never),
  ).toThrow('Invalid Soundor config');
});

it('rejects a state preset flag that is not a boolean', () => {
  expect(() =>
    resolveConfig({
      ...base,
      schema: {
        ...base.schema,
        state: { title: { type: 'string', default: '', preset: 1 } },
      },
    }),
  ).toThrow('Invalid Soundor config');
});
it.each([
  [{ id: 'bad', name: 'Bad', parameters: { gain: 0.1 } }],
  [{ id: 'bad', name: 'Bad', parameters: { gain: 2 } }],
  [{ id: 'bad', name: 'Bad', parameters: { missing: 1 } }],
  [{ id: 'bad', name: 'Bad', parameters: { meter: 0.5 } }],
  [{ id: 'bad', name: 'Bad', state: { title: 1 } }],
  [{ id: 'bad', name: 'Bad', state: { missing: true } }],
  [
    { id: 'same', name: 'First' },
    { id: 'same', name: 'Second' },
  ],
  [{ id: 'bad', name: 'Bad', unknown: true }],
])('rejects invalid factory snapshots %#', (...presets) => {
  expect(() => resolveConfig({ ...base, presets })).toThrow(
    'Invalid Soundor config',
  );
});

it('checks factory value types against the declared parameters and state', async () => {
  const { defineSoundorConfig } = await import('../index');
  const config = defineSoundorConfig({
    plugin: { id: 'test.typed-presets', name: 'Typed' },
    runtimes: [],
    schema: {
      parameters: {
        mode: {
          type: 'choice',
          options: [{ value: 'clean', label: 'Clean' }],
          default: 'clean',
        },
        meter: {
          type: 'float32',
          min: 0,
          max: 1,
          default: 0,
          access: 'readOnly',
        },
        bypass: { type: 'boolean', default: false, role: 'bypass' },
        solo: { type: 'boolean', default: false, preset: false },
        delta: { type: 'boolean', default: false, preset: 'reset' },
      },
      state: {
        title: { type: 'string', default: 'Init', preset: true },
        view: { type: 'int32', default: 0 },
        mode: { type: 'int32', default: 0, preset: 'reset' },
      },
    },
    presets: [
      {
        id: 'bad',
        name: 'Bad',
        parameters: {
          // @ts-expect-error choice values must belong to their declared options
          mode: 'missing',
          // @ts-expect-error processing outputs cannot be preset
          meter: 0.5,
          // @ts-expect-error the bypass parameter is never in presets
          bypass: true,
          // @ts-expect-error a parameter with preset: false is not in presets
          solo: true,
          // @ts-expect-error a parameter a load resets is not in presets
          delta: true,
        },
        state: {
          // @ts-expect-error nor is state a load resets
          mode: 1,
          // @ts-expect-error preset state follows the field's declared type
          title: 1,
          // @ts-expect-error presets carry only state with preset: true
          view: 1,
        },
      },
    ],
  });
  expect(() => resolveConfig(config)).toThrow('Invalid Soundor config');
});

it('checks a factory preset against an array field’s maxLength', () => {
  const config = {
    ...base,
    schema: {
      ...base.schema,
      state: {
        ...base.schema.state,
        pattern: {
          type: 'int32[]',
          default: [1],
          audio: true,
          maxLength: 2,
          preset: true,
        },
      },
    },
  };
  const preset = resolveConfig({
    ...config,
    presets: [{ id: 'ok', name: 'OK', state: { pattern: [3, 4] } }],
  }).presets?.[0];
  expect(preset?.state).toEqual({ title: 'Init', pattern: [3, 4] });
  expect(() =>
    resolveConfig({
      ...config,
      presets: [{ id: 'long', name: 'Long', state: { pattern: [1, 2, 3] } }],
    }),
  ).toThrow('Invalid Soundor config');
});

it("takes the user preset files' extension, .preset.json by default", () => {
  expect(resolveConfig(base).userPresets).toBeUndefined();
  expect(resolveConfig({ ...base, userPresets: {} }).userPresets).toEqual({
    extension: '.preset.json',
  });
  expect(
    resolveConfig({ ...base, userPresets: { extension: '.prism' } })
      .userPresets,
  ).toEqual({ extension: '.prism' });
  expect(
    issues({ ...base, userPresets: { extension: 'prism' } })[0]!.path,
  ).toBe('userPresets.extension');
  expect(issues({ ...base, userPresets: { folder: 'x' } })).not.toEqual([]);
});
