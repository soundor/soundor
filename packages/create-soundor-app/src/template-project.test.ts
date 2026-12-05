import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { applyTokens, crateName } from './scaffold';

const require = createRequire(import.meta.url);
const packageDir = fileURLToPath(new URL('..', import.meta.url));
const templateDir = join(packageDir, 'templates/base');

/** The executable script of an installed package's `bin`. */
const bin = (name: string, script: string) =>
  join(dirname(require.resolve(`${name}/package.json`)), script);

describe('crateName', () => {
  it('is the project id segment, starting with a letter', () => {
    expect(crateName('@acme/My Synth')).toBe('acme-my-synth');
    expect(crateName('3 Band')).toBe('plugin-3-band');
    expect(crateName('---')).toBe('plugin');
  });
});

describe('a project made from the template, unedited', () => {
  let root: string;
  /** What a command that succeeded reports: its output only on failure. */
  const passed = { status: 0, error: undefined, output: '' };

  beforeAll(async () => {
    // Inside this package, so the project resolves @soundor/* and its tools
    // from its node_modules; under .cache, which git ignores.
    const cache = join(packageDir, 'node_modules/.cache');
    await mkdir(cache, { recursive: true });
    root = await mkdtemp(join(cache, 'template-'));
    await cp(templateDir, root, { recursive: true });
    await rename(join(root, 'lib/_gitignore'), join(root, 'lib/.gitignore'));
    await applyTokens(root, 'Template Test', ['vst3', 'web']);
    // The crate depends on the SDK `soundor gen` writes, and the UI's types
    // on its declarations.
    const gen = run(process.execPath, [
      bin('soundor', 'dist/index.mjs'),
      'gen',
    ]);
    if (gen.status !== 0)
      throw new Error(`${gen.command} failed:\n${gen.output}`);
  }, 120_000);

  afterAll(() => rm(root, { recursive: true, force: true }));

  function run(command: string, args: string[]) {
    const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
    return {
      command: [command, ...args].join(' '),
      status: result.status,
      error: result.error?.message,
      output: result.status === 0 ? '' : result.stdout + result.stderr,
    };
  }

  it('formats its Rust library, which passes its own tests', () => {
    expect(
      run('cargo', ['fmt', '--check', '--manifest-path', 'lib/Cargo.toml']),
    ).toMatchObject(passed);
    expect(
      run('cargo', ['test', '--manifest-path', 'lib/Cargo.toml']),
    ).toMatchObject(passed);
  }, 300_000);

  it('typechecks, its end-to-end tests included', () => {
    expect(
      run(process.execPath, [bin('typescript', 'bin/tsc'), '-b']),
    ).toMatchObject(passed);
  }, 120_000);

  it("passes its UI's tests", () => {
    expect(
      run(process.execPath, [bin('vitest', 'vitest.mjs'), 'run']),
    ).toMatchObject(passed);
  }, 120_000);
});
