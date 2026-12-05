import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { applyTokens, crateName, TESTS, type Choices } from './scaffold';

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

/** What a command that succeeded reports: its output only on failure. */
const passed = { status: 0, error: undefined, output: '' };
const temporary: string[] = [];

afterAll(() =>
  Promise.all(
    temporary.map((dir) => rm(dir, { recursive: true, force: true })),
  ),
);

/** Runs a command in `root`: what it reports, its output only on failure. */
function run(root: string, command: string, args: string[]) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  return {
    command: [command, ...args].join(' '),
    status: result.status,
    error: result.error?.message,
    output: result.status === 0 ? '' : result.stdout + result.stderr,
  };
}

/** A project made from the template, after `soundor gen`. */
async function scaffold(choices: Choices): Promise<string> {
  // Inside this package, so the project resolves @soundor/* and its tools
  // from its node_modules; under .cache, which git ignores.
  const cache = join(packageDir, 'node_modules/.cache');
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(join(cache, 'template-'));
  temporary.push(root);
  await cp(templateDir, root, { recursive: true });
  await rename(join(root, 'lib/_gitignore'), join(root, 'lib/.gitignore'));
  await applyTokens(root, 'Template Test', choices);
  // The crate depends on the SDK `soundor gen` writes, and the UI's types
  // on its declarations.
  const gen = run(root, process.execPath, [
    bin('soundor', 'dist/index.mjs'),
    'gen',
  ]);
  if (gen.status !== 0)
    throw new Error(`${gen.command} failed:\n${gen.output}`);
  return root;
}

const typecheck = (root: string) =>
  run(root, process.execPath, [bin('typescript', 'bin/tsc'), '-b']);

describe('a project made from the template, unedited', () => {
  let root: string;

  beforeAll(async () => {
    root = await scaffold({ runtimes: ['vst3', 'web'], tests: TESTS });
  }, 120_000);

  it('formats its Rust library, which passes its own tests', () => {
    expect(
      run(root, 'cargo', [
        'fmt',
        '--check',
        '--manifest-path',
        'lib/Cargo.toml',
      ]),
    ).toMatchObject(passed);
    expect(
      run(root, 'cargo', ['test', '--manifest-path', 'lib/Cargo.toml']),
    ).toMatchObject(passed);
  }, 300_000);

  it('typechecks, its end-to-end tests included', () => {
    expect(typecheck(root)).toMatchObject(passed);
  }, 120_000);

  it("passes its UI's tests", () => {
    expect(
      run(root, process.execPath, [bin('vitest', 'vitest.mjs'), 'run']),
    ).toMatchObject(passed);
  }, 120_000);
});

it.each<Choices>([
  { runtimes: ['vst3', 'web'], tests: [] },
  { runtimes: ['vst3'], tests: ['vst3'] },
  { runtimes: ['web'], tests: ['web'] },
  { runtimes: ['web'], tests: ['ui'] },
])(
  'a project with $runtimes and tests $tests typechecks',
  async (choices) => {
    expect(typecheck(await scaffold(choices))).toMatchObject(passed);
  },
  120_000,
);

it('a project without Rust tests still builds its library', async () => {
  const root = await scaffold({ runtimes: ['vst3'], tests: [] });
  expect(
    run(root, 'cargo', ['test', '--manifest-path', 'lib/Cargo.toml']),
  ).toMatchObject(passed);
}, 300_000);
