import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildWebDoctorReport, checkWasmTarget } from './doctor';
import { makeCtx, tempProject } from './testing';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn<typeof spawnSync>() }));

describe('buildWebDoctorReport', () => {
  beforeEach(() => vi.mocked(spawnSync).mockReset());

  it('probes the project toolchain and fails if its Wasm target is missing', async () => {
    const root = await tempProject();
    const { fs } = makeCtx(root);
    await fs.write('lib/Cargo.toml', '# test crate');
    vi.mocked(spawnSync).mockReturnValue({
      pid: 1,
      output: [],
      status: 0,
      signal: null,
      stdout: `${join(root, 'missing-target-libdir')}\n`,
      stderr: '',
    });

    const report = await buildWebDoctorReport(fs, 'web');

    expect(spawnSync).toHaveBeenCalledWith(
      'rustc',
      ['--print', 'target-libdir', '--target', 'wasm32-unknown-unknown'],
      { cwd: root, encoding: 'utf8' },
    );
    expect(report.checks).toContainEqual(
      expect.objectContaining({
        label: 'Rust WebAssembly target',
        status: 'fail',
      }),
    );
  });

  it('skips the Wasm target probe without lib/Cargo.toml', async () => {
    const { fs } = makeCtx(await tempProject());
    await fs.mkdir('lib');

    const report = await buildWebDoctorReport(fs, 'web');

    expect(spawnSync).not.toHaveBeenCalled();
    expect(report.checks.map((check) => check.label)).not.toContain(
      'Rust WebAssembly target',
    );
  });

  it.each([
    ['20.19.0', 'ok'],
    ['20.18.3', 'fail'],
    ['21.7.0', 'fail'],
    ['22.12.0', 'ok'],
    ['22.11.0', 'fail'],
    ['24.0.0', 'ok'],
  ])(
    'checks Node.js %s against what Vite supports',
    async (version, status) => {
      const ctx = makeCtx(await tempProject());
      const report = await buildWebDoctorReport(ctx.fs, 'web', {
        nodeVersion: version,
        viteVersion: '8.0.0',
      });
      expect(report.checks[0]).toMatchObject({ label: 'Node.js', status });
      expect(report.checks[1]).toMatchObject({
        label: 'Vite',
        status: 'ok',
        detail: expect.stringContaining('vite 8.0.0'),
      });
    },
  );
});

describe('checkWasmTarget', () => {
  it('passes an installed target, and says how to install a missing one', () => {
    expect(
      checkWasmTarget(['libstd-0123abcd.rlib', 'libcore-1.rlib']).status,
    ).toBe('ok');
    expect(checkWasmTarget([])).toMatchObject({
      status: 'fail',
      suggestion: 'rustup target add wasm32-unknown-unknown',
    });
    expect(checkWasmTarget(undefined)).toMatchObject({
      status: 'fail',
      suggestion: expect.stringContaining('rustup.rs'),
    });
  });
});
