import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { resolveEditor } from '../editor';
import { ConfigError } from '../errors';
import { parseConfig } from '../parse';
import type { Runtime } from '../runtime';
import { validateConfig } from '../schema';
import type { ResolvedSoundorConfig } from '../types';

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../tests/fixtures',
);
const validConfig = resolve(fixtures, 'valid/soundor.config.ts');

const cleanups: string[] = [];
afterAll(() => {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
});

/** A structurally-valid runtime for driving validation in unit tests. */
function makeRuntime(id: string): Runtime {
  const noop = async (): Promise<void> => {};
  return {
    id,
    gen: noop,
    dev: noop,
    build: noop,
    doctor: async () => ({ checks: [] }),
  };
}

/** The serializable projection of a config (drops the live `runtime`). */
function projectData(config: ResolvedSoundorConfig): unknown {
  return {
    plugin: config.plugin,
    runtimes: config.runtimes.map((r) => ({ id: r.id, options: r.options })),
    parameters: config.parameters.map(({ semantics, ...parameter }) => {
      expect(semantics.format.type).toBe('string');
      return parameter;
    }),
    native: config.native,
  };
}

/** Expected serializable projection of the `valid` fixture. */
const expectedData = {
  plugin: { id: 'com.example.valid', name: 'Valid', version: '0.1.0' },
  runtimes: [{ id: 'vst3', options: { format: 'vst3' } }],
  parameters: [
    {
      id: 'gain',
      label: 'Gain',
      access: 'automatable',
      type: 'float32',
      min: -24,
      max: 24,
      default: 0,
      step: 0.01,
      unit: 'dB',
      mapping: { type: 'linear' },
    },
    {
      id: 'voices',
      label: 'Voices',
      access: 'manual',
      type: 'int32',
      min: 1,
      max: 16,
      default: 4,
      mapping: { type: 'linear' },
    },
    {
      id: 'bypass',
      label: 'bypass',
      access: 'automatable',
      type: 'boolean',
      default: false,
    },
    {
      id: 'mode',
      label: 'Mode',
      access: 'automatable',
      type: 'choice',
      options: [
        { value: 'mono', label: 'Mono' },
        { value: 'stereo', label: 'Stereo' },
      ],
      default: 'stereo',
    },
  ],
  native: {
    methods: { render: { args: { request: 'string' }, returns: 'float64' } },
  },
};

/** Asserts a parsed config carries a live runtime implementation for `id`. */
function expectRuntime(config: ResolvedSoundorConfig, id: string): void {
  const runtime = config.runtimes.find((r) => r.id === id)?.runtime;
  expect(runtime?.id).toBe(id);
  for (const method of ['gen', 'dev', 'build', 'doctor'] as const) {
    expect(typeof runtime?.[method]).toBe('function');
  }
}

async function rejectsWith(fn: () => Promise<unknown>): Promise<ConfigError> {
  let caught: unknown;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  return caught as ConfigError;
}

describe('parseConfig — loading', () => {
  it('loads and normalizes a valid config', async () => {
    const config = await parseConfig({ path: validConfig });
    expect(projectData(config)).toEqual(expectedData);
    expectRuntime(config, 'vst3');
  });

  it('is deterministic: identical input yields identical output', async () => {
    const a = await parseConfig({ path: validConfig });
    const b = await parseConfig({ path: validConfig });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('applies defaults (options, native) deterministically', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'soundor-'));
    cleanups.push(dir);
    const path = resolve(dir, 'soundor.config.ts');
    // Written outside the workspace: no imports, so no resolution needed. The
    // runtime is defined inline so the entry is structurally valid.
    writeFileSync(
      path,
      `const noop = async () => {};
       const runtime = { id: 'vst3', gen: noop, dev: noop, build: noop, doctor: async () => ({ checks: [] }) };
       export default { plugin: { id: 'com.example.defaults', name: ' Defaults ' }, runtimes: [{ id: 'vst3', runtime }], schema: { parameters: {} } };`,
    );
    const config = await parseConfig({ path });
    expect(projectData(config)).toEqual({
      plugin: {
        id: 'com.example.defaults',
        name: 'Defaults',
        version: '0.1.0',
      },
      runtimes: [{ id: 'vst3', options: {} }],
      parameters: [],
      native: {},
    });
    expectRuntime(config, 'vst3');
  });

  it('discovers soundor.config.ts by walking up from cwd', async () => {
    const nested = resolve(fixtures, 'valid/deeply/nested');
    mkdirSync(nested, { recursive: true });
    cleanups.push(resolve(fixtures, 'valid/deeply'));
    const config = await parseConfig({ cwd: nested });
    expect(projectData(config)).toEqual(expectedData);
    expectRuntime(config, 'vst3');
  });

  it('throws not-found when no config exists up the tree', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'soundor-'));
    cleanups.push(dir);
    const error = await rejectsWith(() => parseConfig({ cwd: dir }));
    expect(error.kind).toBe('not-found');
    expect(error.message).toContain('soundor.config.ts');
  });

  it('throws load when the module has no default export', async () => {
    const error = await rejectsWith(() =>
      parseConfig({ path: resolve(fixtures, 'no-default/soundor.config.ts') }),
    );
    expect(error.kind).toBe('load');
  });

  it('throws load when the module fails to evaluate', async () => {
    const error = await rejectsWith(() =>
      parseConfig({ path: resolve(fixtures, 'broken/soundor.config.ts') }),
    );
    expect(error.kind).toBe('load');
  });

  it('surfaces validation errors end-to-end with structured issues', async () => {
    const error = await rejectsWith(() =>
      parseConfig({ path: resolve(fixtures, 'invalid/soundor.config.ts') }),
    );
    expect(error.kind).toBe('validation');
    expect(error.issues.length).toBeGreaterThan(0);
    expect(error.format()).toContain('parameters');
  });
});

describe('validateConfig — validation rules', () => {
  const plugin = { id: 'com.example.test', name: 'Test' };
  const base = {
    plugin,
    runtimes: [],
    schema: {
      parameters: {},
    },
  };

  it('accepts a valid config and normalizes it', () => {
    const runtime = makeRuntime('vst3');
    expect(
      validateConfig({ ...base, runtimes: [{ id: 'vst3', runtime }] }),
    ).toEqual({
      schemaVersion: 1,
      plugin: { ...plugin, version: '0.1.0' },
      midi: { input: false, output: false },
      editor: {
        width: 800,
        height: 600,
        minWidth: 800,
        minHeight: 600,
        maxWidth: 800,
        maxHeight: 600,
        resizable: false,
        resize: 'layout',
        fit: 'contain',
        keepAspectRatio: false,
      },
      runtimes: [{ id: 'vst3', options: {}, runtime }],
      parameters: [],
      state: {},
      native: {},
      signing: {},
      licenses: { add: [], packages: {}, crates: {} },
    });
  });

  it('resolves licenses from the config directory, sorted by name', () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'soundor-licenses-'));
    cleanups.push(dir);
    mkdirSync(resolve(dir, 'licenses'));
    writeFileSync(resolve(dir, 'licenses/tiny.txt'), 'MIT');
    writeFileSync(resolve(dir, 'licenses/irs.txt'), 'CC BY 4.0');
    const config = validateConfig(
      {
        ...base,
        runtimes: [{ id: 'vst3', runtime: makeRuntime('vst3') }],
        licenses: {
          add: [
            {
              name: 'Hall impulse responses',
              license: 'CC-BY-4.0',
              file: './licenses/irs.txt',
            },
          ],
          packages: {
            'tiny-lib': { license: 'MIT', file: './licenses/tiny.txt' },
            '@acme/internal': false,
          },
          crates: { std: { license: 'MIT', file: 'licenses/tiny.txt' } },
        },
      },
      { root: dir },
    );
    expect(config.licenses).toEqual({
      add: [
        {
          name: 'Hall impulse responses',
          license: 'CC-BY-4.0',
          file: resolve(dir, 'licenses/irs.txt'),
        },
      ],
      packages: {
        '@acme/internal': false,
        'tiny-lib': { license: 'MIT', file: resolve(dir, 'licenses/tiny.txt') },
      },
      crates: {
        std: { license: 'MIT', file: resolve(dir, 'licenses/tiny.txt') },
      },
    });
    expect(Object.keys(config.licenses!.packages)).toEqual([
      '@acme/internal',
      'tiny-lib',
    ]);
  });

  it('reports a missing license file, a bad name and a duplicate, with their paths', () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'soundor-licenses-'));
    cleanups.push(dir);
    writeFileSync(resolve(dir, 'a.txt'), 'A');
    let error: ConfigError | undefined;
    try {
      validateConfig(
        {
          ...base,
          runtimes: [{ id: 'vst3', runtime: makeRuntime('vst3') }],
          licenses: {
            add: [
              { name: 'Samples', license: 'CC0-1.0', file: 'a.txt' },
              { name: 'Samples', license: 'CC0-1.0', file: 'a.txt' },
            ],
            packages: { gone: { license: 'MIT', file: './missing.txt' } },
          },
        },
        { root: dir },
      );
    } catch (caught) {
      error = caught as ConfigError;
    }
    expect(error?.issues).toEqual([
      {
        path: 'licenses.add[1].name',
        message: "'Samples' is added twice",
      },
      {
        path: 'licenses.packages.gone.file',
        message: `no such file: ${resolve(dir, 'missing.txt')}`,
      },
    ]);
    const shape = expectValidation({
      ...base,
      runtimes: [{ id: 'vst3', runtime: makeRuntime('vst3') }],
      licenses: {
        add: [{ name: 'a/b', license: '', file: 'a.txt' }],
        packages: { x: true },
      },
    });
    expect(shape.issues.map((issue) => issue.path).sort()).toEqual([
      'licenses.add[0].license',
      'licenses.add[0].name',
      'licenses.packages.x',
    ]);
  });

  it('rejects a runtime entry with no implementation', () => {
    const error = expectValidation({ ...base, runtimes: [{ id: 'vst3' }] });
    expect(error.issues).toContainEqual(
      expect.objectContaining({ path: 'runtimes[0].runtime' }),
    );
  });

  it('requires a reverse-DNS plugin id and a display name', () => {
    for (const id of ['acme', 'com..acme', 'com.acme reverb', '']) {
      const error = expectValidation({ ...base, plugin: { id, name: 'X' } });
      expect(error.issues).toContainEqual(
        expect.objectContaining({ path: 'plugin.id' }),
      );
    }
    const unnamed = expectValidation({
      ...base,
      plugin: { ...plugin, name: ' ' },
    });
    expect(unnamed.issues).toContainEqual(
      expect.objectContaining({ path: 'plugin.name' }),
    );
    const missing = expectValidation({
      runtimes: [],
      schema: {
        parameters: {},
      },
    });
    expect(missing.issues).toContainEqual(
      expect.objectContaining({ path: 'plugin' }),
    );
  });

  it('reports native API issues with their config paths', () => {
    const error = expectValidation({
      ...base,
      native: {
        types: { Point: { struct: { x: 'float64' } } },
        methods: { move: { args: { to: 'Pointt' } }, delete: {} },
      },
    });
    expect(error.issues.map((issue) => issue.path)).toEqual([
      'native.methods.delete',
      'native.methods.move.args.to',
    ]);
  });

  it('keeps a valid native API as declared', () => {
    const native = {
      types: { Preset: { struct: { name: 'string', gains: 'float32[]' } } },
      methods: {
        load: { args: { path: 'string' }, returns: 'Preset?', async: true },
      },
    };
    expect(validateConfig({ ...base, native }).native).toEqual(native);
  });

  it('keeps a macOS signing identity, trimmed', () => {
    const identity = 'Developer ID Application: Acme (ABCDE12345)';
    expect(
      validateConfig({
        ...base,
        signing: { macos: { identity: ` ${identity} ` } },
      }).signing,
    ).toEqual({ macos: { identity } });
  });

  it('rejects a signing identity that looks like key material', () => {
    const error = expectValidation({
      ...base,
      signing: {
        macos: { identity: '-----BEGIN PRIVATE KEY-----\nMIIE...\n' },
      },
    });
    expect(error.issues).toContainEqual(
      expect.objectContaining({
        path: 'signing.macos.identity',
        message: expect.stringContaining('looks like key material'),
      }),
    );
    expect(
      expectValidation({ ...base, signing: { macos: { identity: ' ' } } })
        .issues,
    ).toContainEqual(
      expect.objectContaining({ path: 'signing.macos.identity' }),
    );
  });

  it('flags duplicate runtime ids', () => {
    const error = expectValidation({
      plugin,
      runtimes: [
        { id: 'vst3', runtime: makeRuntime('vst3') },
        { id: 'vst3', runtime: makeRuntime('vst3') },
      ],
    });
    expect(error.issues).toContainEqual(
      expect.objectContaining({ path: 'runtimes[1].id' }),
    );
  });
});

describe('validateConfig — editor', () => {
  const base = {
    plugin: { id: 'com.example.test', name: 'Test', version: '0.1.0' },
    runtimes: [],
    schema: {
      parameters: {},
    },
  };

  it('opens a fixed editor at its size, its limits being that size', () => {
    expect(
      validateConfig({ ...base, editor: { width: 640, height: 400 } }).editor,
    ).toEqual({
      width: 640,
      height: 400,
      minWidth: 640,
      minHeight: 400,
      maxWidth: 640,
      maxHeight: 400,
      resizable: false,
      resize: 'layout',
      fit: 'contain',
      keepAspectRatio: false,
    });
  });

  it('scales a resizable editor up without limit, keeping its aspect ratio by default', () => {
    expect(
      validateConfig({ ...base, editor: { resizable: true } }).editor,
    ).toEqual({
      width: 800,
      height: 600,
      minWidth: 800,
      minHeight: 600,
      maxWidth: Infinity,
      maxHeight: Infinity,
      resizable: true,
      resize: 'scale',
      fit: 'contain',
      keepAspectRatio: true,
    });
    // Explicit limits on one axis leave the other's defaults.
    expect(
      validateConfig({
        ...base,
        editor: { width: 300, height: 2000, minWidth: 200, resizable: true },
      }).editor,
    ).toMatchObject({
      minWidth: 200,
      maxWidth: Infinity,
      minHeight: 2000,
      maxHeight: Infinity,
    });
    // Infinity, said explicitly, is the same.
    expect(
      validateConfig({
        ...base,
        editor: { resizable: true, maxWidth: Infinity },
      }).editor,
    ).toMatchObject({ maxWidth: Infinity });
  });

  it('keeps explicit limits, and resolving again changes nothing', () => {
    const editor = {
      width: 900,
      height: 500,
      minWidth: 600,
      minHeight: 400,
      maxWidth: 1800,
      maxHeight: 1000,
      resizable: true as const,
      resize: 'scale' as const,
      fit: 'cover' as const,
      keepAspectRatio: false,
    };
    const resolved = validateConfig({ ...base, editor }).editor;
    expect(resolved).toEqual(editor);
    expect(validateConfig({ ...base, editor: resolved }).editor).toEqual(
      resolved,
    );
    expect(resolveEditor(resolved)).toEqual(resolved);
  });

  it('lets an explicit layout editor grow without keeping its aspect ratio', () => {
    expect(
      validateConfig({
        ...base,
        editor: { width: 901, height: 500, resizable: true, resize: 'layout' },
      }).editor,
    ).toEqual({
      width: 901,
      height: 500,
      minWidth: 901,
      minHeight: 500,
      maxWidth: Infinity,
      maxHeight: Infinity,
      resizable: true,
      resize: 'layout',
      fit: 'contain',
      keepAspectRatio: false,
    });
    // A fixed editor never scales.
    expect(
      validateConfig({ ...base, editor: { resize: 'scale' } }).editor,
    ).toMatchObject({ resizable: false, resize: 'layout' });
  });

  it('covers the window only with a resizable editor that asks for it', () => {
    for (const resize of ['layout', 'scale'] as const)
      expect(
        validateConfig({
          ...base,
          editor: { resizable: true, resize, fit: 'cover' },
        }).editor,
      ).toMatchObject({ resize, fit: 'cover' });
    // 'contain', the default, is what a fixed editor resolves to.
    expect(
      validateConfig({ ...base, editor: { fit: 'contain' } }).editor,
    ).toMatchObject({ resizable: false, fit: 'contain' });
    for (const editor of [
      { fit: 'cover' },
      { resize: 'scale', fit: 'cover' },
    ]) {
      expect(expectValidation({ ...base, editor }).issues).toContainEqual({
        path: 'editor.fit',
        message: "fit: 'cover' only applies with resizable: true",
      });
    }
    expect(
      expectValidation({
        ...base,
        editor: { resizable: true, resize: 'scale', fit: 'fill' },
      }).issues,
    ).toContainEqual(expect.objectContaining({ path: 'editor.fit' }));
  });

  it('keeps the aspect ratio of an editor that scales unless told not to', () => {
    for (const fit of ['contain', 'cover'] as const) {
      expect(
        validateConfig({
          ...base,
          editor: { resizable: true, fit, keepAspectRatio: true },
        }).editor,
      ).toMatchObject({ resize: 'scale', fit, keepAspectRatio: true });
      expect(
        validateConfig({
          ...base,
          editor: {
            resizable: true,
            fit,
            keepAspectRatio: false,
          },
        }).editor,
      ).toMatchObject({ resize: 'scale', fit, keepAspectRatio: false });
    }
    // No other editor has a ratio to keep: false is what they resolve to.
    expect(
      validateConfig({
        ...base,
        editor: { resizable: true, resize: 'layout', keepAspectRatio: false },
      }).editor,
    ).toMatchObject({ resize: 'layout', keepAspectRatio: false });
    for (const editor of [
      { keepAspectRatio: true },
      { resizable: true, resize: 'layout', keepAspectRatio: true },
      { resize: 'scale', keepAspectRatio: true },
    ]) {
      expect(expectValidation({ ...base, editor }).issues).toContainEqual({
        path: 'editor.keepAspectRatio',
        message:
          "keepAspectRatio only applies to resizable editors that scale (not resize: 'layout')",
      });
    }
    expect(
      expectValidation({
        ...base,
        editor: { resizable: true, resize: 'scale', keepAspectRatio: 'yes' },
      }).issues,
    ).toContainEqual(
      expect.objectContaining({ path: 'editor.keepAspectRatio' }),
    );
  });

  it('rejects an unknown resize', () => {
    expect(
      expectValidation({
        ...base,
        editor: { resizable: true, resize: 'zoom' },
      }).issues,
    ).toContainEqual(expect.objectContaining({ path: 'editor.resize' }));
  });

  it('ignores the limits of a fixed editor', () => {
    expect(
      validateConfig({
        ...base,
        editor: { width: 700, minWidth: 900, maxWidth: 1000 },
      }).editor,
    ).toMatchObject({ width: 700, minWidth: 700, maxWidth: 700 });
  });

  it.each([
    ['width', 0, 'positive'],
    ['height', -10, 'positive'],
    ['minWidth', 480.5, 'whole number'],
    ['minHeight', Number.POSITIVE_INFINITY, ''],
    ['maxHeight', 1.5, 'or Infinity'],
    ['maxWidth', Number.NEGATIVE_INFINITY, ''],
    ['width', Number.NaN, ''],
  ])('rejects %s = %s', (key, value, message) => {
    const error = expectValidation({
      ...base,
      editor: { resizable: true, [key]: value },
    });
    expect(error.issues).toContainEqual(
      expect.objectContaining({
        path: `editor.${key}`,
        message: expect.stringContaining(message),
      }),
    );
  });

  it('rejects a non-boolean resizable', () => {
    expect(
      expectValidation({ ...base, editor: { resizable: 'yes' } }).issues,
    ).toContainEqual(expect.objectContaining({ path: 'editor.resizable' }));
  });

  it('rejects a minimum over its maximum', () => {
    const error = expectValidation({
      ...base,
      editor: { minWidth: 900, maxWidth: 600, minHeight: 700, maxHeight: 500 },
    });
    expect(error.issues).toEqual([
      {
        path: 'editor.minWidth',
        message: 'minWidth (900) must be <= maxWidth (600)',
      },
      {
        path: 'editor.minHeight',
        message: 'minHeight (700) must be <= maxHeight (500)',
      },
    ]);
  });

  it('rejects a resizable editor opening outside its limits', () => {
    const error = expectValidation({
      ...base,
      editor: {
        width: 400,
        minWidth: 480,
        height: 1300,
        minHeight: 300,
        maxHeight: 1200,
        resizable: true,
      },
    });
    expect(error.issues).toEqual([
      {
        path: 'editor.width',
        message:
          'width (400) is outside the resize limits; set it within [480, Infinity]',
      },
      {
        path: 'editor.height',
        message:
          'height (1300) is outside the resize limits; set it within [300, 1200]',
      },
    ]);
  });

  it('rejects a maximum below the size the editor opens at', () => {
    const error = expectValidation({
      ...base,
      editor: { width: 800, height: 600, maxWidth: 100, resizable: true },
    });
    expect(error.issues).toEqual([
      {
        path: 'editor.maxWidth',
        message:
          'maxWidth (100) is below width (800), the size the editor opens at',
      },
    ]);
  });
});

function expectValidation(raw: unknown): ConfigError {
  let caught: unknown;
  try {
    validateConfig(raw);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  expect((caught as ConfigError).kind).toBe('validation');
  return caught as ConfigError;
}

describe('plugin version', () => {
  it('defaults the version and preserves an explicit release version', () => {
    const base = {
      plugin: { id: 'com.example.version', name: 'Version' },
      runtimes: [],
    };
    expect(validateConfig(base).plugin.version).toBe('0.1.0');
    expect(
      validateConfig({ ...base, plugin: { ...base.plugin, version: '2.3.4' } })
        .plugin.version,
    ).toBe('2.3.4');
  });
  it.each(['', '1.2', '1.2.3-beta', '1.2.3\n', '1;set(EVIL ON)'])(
    'rejects invalid plugin version %j',
    (version) => {
      expect(() =>
        validateConfig({
          plugin: { id: 'com.example.version', name: 'Version', version },
          runtimes: [],
        }),
      ).toThrow(ConfigError);
    },
  );
});

describe('public build environment configuration', () => {
  const base = { plugin: { id: 'com.example.env', name: 'Env' }, runtimes: [] };
  it('preserves explicit primitive values and detaches them from the input', () => {
    const env = { URL: 'https://example.test', FLAG: false, COUNT: 3 };
    const result = validateConfig({ ...base, env });
    expect(result.env).toEqual(env);
    env.URL = 'changed';
    expect(result.env?.['URL']).toBe('https://example.test');
    expect(validateConfig(base).env).toBeUndefined();
  });
  it.each([
    { DEV: false },
    { PROD: true },
    { MODE: 'custom' },
    { 'bad-key': true },
    { VALUE: {} },
    { VALUE: undefined },
    { VALUE: Infinity },
  ])('rejects invalid env %j', (env) => {
    expect(() => validateConfig({ ...base, env })).toThrow(ConfigError);
  });
});
