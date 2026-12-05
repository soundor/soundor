import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { applyTokens, crateName } from './scaffold';

const require = createRequire(import.meta.url);
const packageDir = fileURLToPath(new URL('..', import.meta.url));
const templateDir = join(packageDir, 'templates/base');
const temporary: string[] = [];

afterAll(async () => {
  await Promise.all(
    temporary.map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('crateName', () => {
  it('is the project id segment, starting with a letter', () => {
    expect(crateName('@acme/My Synth')).toBe('acme-my-synth');
    expect(crateName('3 Band')).toBe('plugin-3-band');
    expect(crateName('---')).toBe('plugin');
  });
});

describe("the template's Rust library", () => {
  it('formats, and passes its own tests, unedited', async () => {
    // Inside this package, so the config resolves @soundor/config and the
    // runtimes from its node_modules; under .cache, which git ignores.
    const cache = join(packageDir, 'node_modules/.cache');
    await mkdir(cache, { recursive: true });
    const root = await mkdtemp(join(cache, 'template-'));
    temporary.push(root);
    await cp(templateDir, root, { recursive: true });
    await rename(join(root, 'lib/_gitignore'), join(root, 'lib/.gitignore'));
    await applyTokens(root, 'Template Test', ['vst3', 'web']);

    // The crate depends on the SDK `soundor gen` writes.
    const cli = join(
      dirname(require.resolve('soundor/package.json')),
      'dist/index.mjs',
    );
    const steps: [string, string[]][] = [
      [process.execPath, [cli, 'gen']],
      ['cargo', ['fmt', '--check', '--manifest-path', 'lib/Cargo.toml']],
      ['cargo', ['test', '--manifest-path', 'lib/Cargo.toml']],
    ];
    for (const [command, args] of steps) {
      const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
      expect({
        command: [command, ...args].join(' '),
        status: result.status,
        error: result.error?.message,
        output: result.status === 0 ? '' : result.stdout + result.stderr,
      }).toMatchObject({ status: 0, error: undefined, output: '' });
    }
  }, 300_000);
});
