import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { parseConfig } from '@soundor/config';
import { createConsoleLogger } from '@soundor/core';
import { afterEach, describe, expect, it } from 'vitest';

import { checkRust } from '../doctor/env';
import { cliVersion } from '../version';
import {
  buildLibrary,
  cargoArguments,
  libraryBuildContext,
  libraryManifest,
  type SpawnCargo,
} from './cargo';
import { renderPluginRs, rustField } from './codegen';
import { crateName, libraryScaffoldFiles } from './scaffold';
import { rustSdk, rustSdkFiles, sdkSourceDir } from './sdk';

const FIXTURE = resolve(__dirname, '../../rust/fixture/soundor.config.ts');
const GOLDEN = resolve(__dirname, '../../rust/soundor/src/plugin.rs');

const temporary: string[] = [];
afterEach(async () => {
  for (const dir of temporary.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function project(config: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'soundor-library-'));
  temporary.push(dir);
  await writeFile(join(dir, 'soundor.config.ts'), config);
  return dir;
}

describe('the generated Rust contract', () => {
  it('is the SDK fixture its own tests compile against', async () => {
    const generated = renderPluginRs(await parseConfig({ path: FIXTURE }));
    // UPDATE_GOLDEN=1 rewrites it; the SDK's cargo tests check it compiles.
    if (process.env['UPDATE_GOLDEN'] === '1')
      await writeFile(GOLDEN, generated);
    expect(generated).toBe(await readFile(GOLDEN, 'utf8'));
  });

  it('names fields as Rust does, and escapes keywords', () => {
    expect(rustField('gain')).toBe('gain');
    expect(rustField('sideChainGain')).toBe('side_chain_gain');
    expect(rustField('HPFCutoff')).toBe('hpf_cutoff');
    expect(rustField('type')).toBe('r#type');
    expect(rustField('self')).toBe('self_');
  });

  it('refuses parameters that would be the same field', async () => {
    const dir = await project(`export default {
      plugin: { id: 'dev.soundor.clash', name: 'Clash' },
      runtimes: [],
      schema: {
        parameters: {
          lowCut: { type: 'boolean', default: false },
          low_cut: { type: 'boolean', default: false },
        },
      },
    };`);
    const config = await parseConfig({ path: join(dir, 'soundor.config.ts') });
    expect(() => renderPluginRs(config)).toThrow(
      /parameters.lowCut and parameters.low_cut are both a Rust field named low_cut/,
    );
  });

  it('types a config without parameters, streams or audio', async () => {
    const dir = await project(`export default {
      plugin: { id: 'dev.soundor.empty', name: 'Empty' },
      runtimes: [],
    };`);
    const source = renderPluginRs(
      await parseConfig({ path: join(dir, 'soundor.config.ts') }),
    );
    expect(source).toContain('pub const PARAMETER_IDS: &[&str] = &[];');
    expect(source).toContain('pub const LAYOUTS: &[Layout] = &[];');
    expect(source).toContain('pub const DEFAULT_INPUTS: &[usize] = &[2];');
  });
});

describe('the SDK a project gets', () => {
  it('is the shipped sources, at version 0.0.0, with its plugin.rs', async () => {
    const config = await parseConfig({ path: FIXTURE });
    const files = rustSdkFiles(config);
    const paths = files.map((file) => file.path);
    expect(paths).toContain('rust/soundor/Cargo.toml');
    expect(paths).toContain('rust/soundor/src/lib.rs');
    expect(paths).toContain('rust/soundor/src/ffi.rs');
    expect(paths).toContain('rust/soundor/src/testing.rs');
    expect(paths.filter((path) => path.endsWith('plugin.rs'))).toEqual([
      'rust/soundor/src/plugin.rs',
    ]);
    expect(paths.some((path) => path.includes('/tests/'))).toBe(false);
    const manifest = files.find((file) => file.path.endsWith('Cargo.toml'))!;
    // Never this CLI's version: a project's Cargo.lock would change at each
    // release. Its notice says what it is (rustSdk).
    expect(manifest.contents).toContain('version = "0.0.0"');
    expect(manifest.contents).toBe(
      readFileSync(join(sdkSourceDir(), 'Cargo.toml'), 'utf8'),
    );
    expect(sdkSourceDir()).toBe(resolve(__dirname, '../../rust/soundor'));
    expect(rustSdk('/p')).toEqual({
      manifest: resolve('/p/.soundor/generated/rust/soundor/Cargo.toml'),
      version: cliVersion(),
    });
  });

  it('is in the package npm publishes', async () => {
    const pkg = JSON.parse(
      await readFile(resolve(__dirname, '../../package.json'), 'utf8'),
    ) as { files: string[] };
    expect(pkg.files).toEqual(
      expect.arrayContaining(['rust/soundor/Cargo.toml', 'rust/soundor/src']),
    );
  });
});

describe('the Rust library scaffold', () => {
  it('is a crate that depends on the generated SDK', async () => {
    const config = await parseConfig({ path: FIXTURE });
    const files = libraryScaffoldFiles(config);
    expect(files.map((file) => file.path)).toEqual([
      'rust-toolchain.toml',
      'lib/Cargo.toml',
      'lib/.gitignore',
      'lib/src/lib.rs',
      // The fixture declares native methods: a controller for them.
      'lib/src/controller.rs',
      'lib/src/processor.rs',
      'lib/tests/controller.rs',
      'lib/tests/processor.rs',
      'lib/tests/realtime.rs',
    ]);
    const manifest = files[1]!.contents;
    expect(manifest).toContain('name = "sdk-fixture"');
    expect(manifest).toContain(
      'soundor = { path = "../.soundor/generated/rust/soundor" }',
    );
    expect(files[0]!.contents).toContain('channel = "stable"');
    expect(files[3]!.contents).toContain(
      'soundor::export!(PluginProcessor, PluginController);',
    );
    expect(files[5]!.contents).toContain('impl Processor for PluginProcessor');
    expect(files[5]!.contents).toContain('ctx.params.gain');
    const controller = files[4]!.contents;
    expect(controller).toContain('impl NativeMethods for PluginController');
    expect(controller).toContain(
      '    fn increment(_ctx: &mut TaskContext<Self>) -> i32 {',
    );
    expect(controller).toContain(
      '    async fn load_table(_ctx: AsyncTaskContext<Self>, _length: u32) -> Result<Vec<f32>, Error> {',
    );
    expect(controller).toContain(
      '    fn reset(_ctx: &mut TaskContext<Self>) {\n        // TODO: implement it.\n    }',
    );
    expect(files[6]!.contents).toContain('TestController::<PluginController>');
    expect(files[7]!.contents).toContain('use sdk_fixture::PluginProcessor;');
    expect(files[8]!.contents).toContain(
      'static ALLOCATOR: CountingAllocator = CountingAllocator;',
    );
    expect(files[8]!.contents).toContain('use sdk_fixture::PluginProcessor;');
  });

  it('requires a controller without methods and uses the blanket NativeMethods implementation', async () => {
    const config = await parseConfig({ path: FIXTURE });
    const files = libraryScaffoldFiles({
      ...config,
      native: { ...config.native, methods: {} },
    });
    expect(files.map((file) => file.path)).toContain('lib/src/controller.rs');
    expect(files[3]!.contents).toContain(
      'soundor::export!(PluginProcessor, PluginController);',
    );
    expect(files[4]!.contents).not.toContain('impl NativeMethods');
  });

  it('compiles unedited scaffolds with and without methods, and a gain in decibels, for native and WASM', async () => {
    const fixture = await parseConfig({ path: FIXTURE });
    // create-soundor-app's gain: in decibels, which the processor converts.
    const decibels = await parseConfig({
      path: join(
        await project(`export default {
          plugin: { id: 'dev.soundor.decibels', name: 'Decibels' },
          runtimes: [],
          schema: {
            parameters: {
              gain: { type: 'float32', label: 'Gain', min: -60, max: 12, default: 0, step: 0.1, unit: 'dB' },
            },
          },
        };`),
        'soundor.config.ts',
      ),
    });
    expect(libraryScaffoldFiles(decibels)[5]!.contents).toContain(
      'linear(ctx.params.gain)',
    );
    for (const config of [
      fixture,
      { ...fixture, native: { ...fixture.native, methods: {} } },
      decibels,
    ]) {
      const root = await mkdtemp(
        join(tmpdir(), 'soundor-controller-scaffold-'),
      );
      temporary.push(root);
      const files = [
        ...libraryScaffoldFiles(config),
        ...rustSdkFiles(config).map((file) => ({
          ...file,
          path: `.soundor/generated/${file.path}`,
        })),
      ];
      for (const file of files) {
        const target = join(root, file.path);
        await mkdir(join(target, '..'), { recursive: true });
        await writeFile(target, file.contents);
      }
      for (const args of [
        ['fmt', '--check', '--manifest-path', 'lib/Cargo.toml'],
        ['test', '--manifest-path', 'lib/Cargo.toml'],
      ]) {
        const result = spawnSync('cargo', args, {
          cwd: root,
          encoding: 'utf8',
        });
        expect({
          status: result.status,
          error: result.error?.message,
          stderr: result.stderr,
        }).toMatchObject({ status: 0, error: undefined });
      }
      const ctx = libraryBuildContext(root, createConsoleLogger('test'))!;
      expect(ctx.manifest).toBe(join(root, 'lib/Cargo.toml'));
      const native = await ctx.build({
        crateType: 'staticlib',
        profile: 'debug',
      });
      const wasm = await ctx.build({
        crateType: 'cdylib',
        profile: 'release',
        target: 'wasm32-unknown-unknown',
      });
      expect((await stat(native.path)).size).toBeGreaterThan(0);
      expect(native.path).toContain(join('.soundor', 'cache', 'lib', 'target'));
      expect(wasm.target).toBe('wasm32-unknown-unknown');
      expect(wasm.path).toContain(join('wasm32-unknown-unknown', 'release'));
      const compiled = await WebAssembly.compile(
        new Uint8Array(await readFile(wasm.path)),
      );
      const exports = WebAssembly.Module.exports(compiled).map(
        (entry) => entry.name,
      );
      expect(exports).toEqual(
        expect.arrayContaining([
          'soundor_processor_create',
          'soundor_web_controller_create',
        ]),
      );
    }
  }, 120_000);

  it('derives a crate name from any plugin name', () => {
    expect(crateName('Soundor Basic')).toBe('soundor-basic');
    expect(crateName('OrbitDelay')).toBe('orbit-delay');
    expect(crateName('3 Band')).toBe('plugin-3-band');
    expect(crateName('---')).toBe('plugin');
  });
});

describe('Cargo', () => {
  it('discovers only lib/Cargo.toml and diagnoses legacy and ambiguous layouts', async () => {
    const root = await project('export default {};');
    expect(libraryManifest(root)).toBeUndefined();
    await mkdir(join(root, 'native'));
    await writeFile(join(root, 'native/Cargo.toml'), '# legacy');
    expect(() => libraryManifest(root)).toThrow(/rename native\/ to lib\//);
    await mkdir(join(root, 'lib'));
    await writeFile(join(root, 'lib/Cargo.toml'), '# current');
    expect(() => libraryManifest(root)).toThrow(
      /Both lib\/Cargo.toml and native\/Cargo.toml/,
    );
    await rm(join(root, 'native'), { recursive: true });
    expect(libraryManifest(root)).toBe(join(root, 'lib/Cargo.toml'));
  });

  it('watches lib sources and the manifest, ignores Cargo output, and stops cleanly', async () => {
    const root = await project('export default {};');
    await mkdir(join(root, 'lib/src'), { recursive: true });
    await mkdir(join(root, 'lib/target'));
    await writeFile(join(root, 'lib/Cargo.toml'), '# current');
    const ctx = libraryBuildContext(
      root,
      createConsoleLogger('test'),
      undefined,
      { watch: true },
    )!;
    let changes = 0;
    const stop = ctx.onChange!(() => {
      changes++;
    });
    try {
      await writeFile(join(root, 'lib/src/controller.rs'), '// controller');
      await expect.poll(() => changes).toBe(1);
      await writeFile(join(root, 'lib/Cargo.toml'), '# changed');
      await expect.poll(() => changes).toBe(2);
      await writeFile(join(root, 'lib/target/output'), 'artifact');
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(changes).toBe(2);
      stop();
      await writeFile(join(root, 'lib/src/processor.rs'), '// stopped');
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(changes).toBe(2);
    } finally {
      stop();
    }
  });

  it('builds the crate type and target asked for, in the project cache', () => {
    const { args, targetDir } = cargoArguments(
      '/p',
      '/p/lib/Cargo.toml',
      { crateType: 'staticlib', profile: 'release' },
      'x86_64-unknown-linux-gnu',
    );
    expect(targetDir).toBe(join('/p', '.soundor', 'cache', 'lib', 'target'));
    expect(args).toEqual([
      'rustc',
      '--manifest-path',
      '/p/lib/Cargo.toml',
      '--lib',
      '--crate-type',
      'staticlib',
      '--target',
      'x86_64-unknown-linux-gnu',
      '--target-dir',
      targetDir,
      '--message-format=json-render-diagnostics',
      '--release',
    ]);
  });

  it('links the C runtime statically for MSVC, in a directory of its own', () => {
    const { args, targetDir } = cargoArguments(
      'C:/p',
      'C:/p/lib/Cargo.toml',
      { crateType: 'staticlib', profile: 'debug', staticCrt: true },
      'x86_64-pc-windows-msvc',
    );
    expect(targetDir).toMatch(/target-crt-static$/);
    expect(args).toContain(
      'target.x86_64-pc-windows-msvc.rustflags=["-C", "target-feature=+crt-static"]',
    );
    expect(args).not.toContain('--release');
    const gnu = cargoArguments(
      '/p',
      '/p/lib/Cargo.toml',
      { crateType: 'staticlib', profile: 'debug', staticCrt: true },
      'x86_64-unknown-linux-gnu',
    );
    expect(gnu.args).not.toContain('--config');
  });

  it("finds the crate's library among Cargo's artifacts", async () => {
    const root = await project('export default {};');
    const manifest = join(root, 'lib', 'Cargo.toml');
    const spawn: SpawnCargo = async (_, { onStdout }) => {
      onStdout(
        JSON.stringify({
          reason: 'compiler-artifact',
          package_id: 'dependency',
          manifest_path: '/elsewhere/Cargo.toml',
          target: { kind: ['staticlib'] },
          filenames: ['/elsewhere/libdependency.a'],
        }),
      );
      onStdout(
        JSON.stringify({
          reason: 'compiler-artifact',
          package_id: 'plugin',
          manifest_path: manifest,
          target: { kind: ['staticlib'] },
          filenames: ['/t/libplugin.a'],
        }),
      );
      onStdout('not json');
      return 0;
    };
    const library = await buildLibrary({
      root,
      manifest,
      request: { crateType: 'staticlib', profile: 'debug' },
      logger: createConsoleLogger('test'),
      spawn,
      host: () => 'x86_64-unknown-linux-gnu',
    });
    expect(library).toEqual({
      path: '/t/libplugin.a',
      target: 'x86_64-unknown-linux-gnu',
    });
  });

  it('fails with what Cargo reported', async () => {
    const root = await project('export default {};');
    await expect(
      buildLibrary({
        root,
        manifest: join(root, 'lib', 'Cargo.toml'),
        request: {
          crateType: 'cdylib',
          profile: 'release',
          target: 'wasm32-unknown-unknown',
        },
        logger: createConsoleLogger('test'),
        spawn: async () => 101,
      }),
    ).rejects.toThrow(/failed to compile for wasm32-unknown-unknown/);
  });

  it('is given to runtimes only for a project with a crate', async () => {
    const root = await project('export default {};');
    expect(
      libraryBuildContext(root, createConsoleLogger('test')),
    ).toBeUndefined();
  });
});

describe('the Rust doctor check', () => {
  it('passes a recent Rust, and explains what is missing or old', () => {
    const probe =
      (versions: Record<string, string | undefined>) => (cmd: string) =>
        versions[cmd] === undefined
          ? { ok: false, error: 'not found' }
          : { ok: true, version: versions[cmd] };
    expect(
      checkRust(
        probe({
          cargo: 'cargo 1.90.0',
          rustc: 'rustc 1.90.0 (abc 2026-01-01)',
        }),
      ).status,
    ).toBe('ok');
    const missing = checkRust(probe({ rustc: 'rustc 1.90.0' }));
    expect(missing).toMatchObject({ status: 'fail' });
    expect(missing.suggestion).toContain('rustup');
    expect(
      checkRust(probe({ cargo: 'cargo 1.80.0', rustc: 'rustc 1.80.0' })),
    ).toMatchObject({
      status: 'fail',
      suggestion: 'Update it: rustup update stable.',
    });
  });
});
