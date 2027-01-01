import { createProjectPaths, type CommandProbe } from '@soundor/runtime-sdk';
import { describe, expect, it, vi } from 'vitest';

import { vst3Doctor, vst3Runtime } from './index';
import { windowsLibraryProblem } from './link';
import { resolveVst3Options } from './options';

const probe = () => ({
  ok: true as const,
  version: '/usr/lib/gcc/libstdc++.a',
});

const paths = createProjectPaths({
  root: '/project',
  config: 'soundor.config.ts',
  runtimeId: 'vst3',
});

describe('vst3Runtime', () => {
  it('declares the DevTools its Debug builds have (soundor build vst3 --debug)', () => {
    expect(vst3Runtime.runtime.capabilities?.devtools).toMatchObject({
      inspector: true,
      input: true,
      capture: true,
    });
  });
});

describe('vst3Doctor', () => {
  const report = (present: string[]) =>
    vst3Doctor(
      {} as never,
      { options: {}, paths },
      {
        platform: 'linux',
        arch: 'x64',
        probe,
        exists: (path) => present.includes(path),
      },
    );

  it('probes Cargo and rustc from the project root', async () => {
    const versionProbe = vi.fn<CommandProbe>(probe);
    await vst3Doctor(
      {} as never,
      { options: {}, paths },
      {
        platform: 'linux',
        arch: 'x64',
        probe: versionProbe,
        exists: () => false,
      },
    );

    expect(versionProbe).toHaveBeenCalledWith('cargo', ['--version'], {
      cwd: paths.root,
    });
    expect(versionProbe).toHaveBeenCalledWith('rustc', ['--version'], {
      cwd: paths.root,
    });
  });

  it("finds the system's libcurl, fetch()'s HTTP stack", async () => {
    const { checks } = await report(['/usr/lib64/libcurl.so.4']);
    expect(checks.find((check) => check.label === 'libcurl (fetch)')).toEqual({
      label: 'libcurl (fetch)',
      status: 'ok',
      detail: '/usr/lib64/libcurl.so.4',
    });
  });

  it('accepts the GnuTLS build, as the plugins do', async () => {
    const { checks } = await report([
      '/usr/lib/x86_64-linux-gnu/libcurl-gnutls.so.4',
    ]);
    expect(
      checks.find((check) => check.label === 'libcurl (fetch)')?.status,
    ).toBe('ok');
  });

  it('warns, without failing, where there is none', async () => {
    const { checks } = await report([]);
    const check = checks.find((entry) => entry.label === 'libcurl (fetch)');
    expect(check?.status).toBe('warn');
    expect(check?.suggestion).toContain('libcurl');
  });
});

describe('source mode', () => {
  it('checks CMake and Ninja instead of the prebuilt adapters', async () => {
    const { checks } = await vst3Doctor(
      {} as never,
      { options: { engine: { mode: 'source' } }, paths },
      {
        platform: 'linux',
        arch: 'x64',
        probe: (cmd) =>
          cmd === 'ninja'
            ? { ok: false as const, error: 'not found' }
            : probe(),
        exists: () => false,
      },
    );
    const labels = checks.map((check) => check.label);
    expect(labels).toContain('CMake (source mode)');
    expect(labels.some((label) => label.startsWith('Prebuilt adapter'))).toBe(
      false,
    );
    expect(
      checks.find((check) => check.label === 'Ninja (source mode)'),
    ).toMatchObject({
      status: 'fail',
      suggestion: expect.stringContaining('ninja'),
    });
  });

  describe('Clang on Linux', () => {
    const versions: Record<string, string> = {
      clang: 'Ubuntu clang version 18.1.3 (1ubuntu1)',
      'clang++': 'Ubuntu clang version 18.1.3 (1ubuntu1)',
      gcc: 'gcc (Ubuntu 13.3.0-6ubuntu2~24.04) 13.3.0',
      'g++': 'g++ (Ubuntu 13.3.0-6ubuntu2~24.04) 13.3.0',
    };
    const clang = async (env: NodeJS.ProcessEnv) =>
      (
        await vst3Doctor(
          {} as never,
          { options: { engine: { mode: 'source' } }, paths },
          {
            platform: 'linux',
            arch: 'x64',
            env,
            probe: (cmd) =>
              cmd in versions
                ? { ok: true as const, version: versions[cmd] }
                : cmd === 'cmake' || cmd === 'ninja'
                  ? probe()
                  : { ok: false as const, error: `${cmd}: not found` },
            exists: () => false,
          },
        )
      ).checks.find((check) => check.label === 'Clang (source mode)');

    it('checks clang and clang++ where CC and CXX are unset', async () => {
      expect(await clang({})).toEqual({
        label: 'Clang (source mode)',
        status: 'ok',
        detail: `clang: ${versions['clang']}; clang++: ${versions['clang++']}`,
      });
    });

    it('fails on a compiler that is not Clang', async () => {
      expect(await clang({ CC: 'gcc', CXX: 'g++' })).toMatchObject({
        status: 'fail',
        detail: expect.stringContaining('gcc is not Clang'),
      });
    });

    it('fails without one', async () => {
      expect(await clang({ CXX: 'clang++-19' })).toMatchObject({
        status: 'fail',
        detail: 'clang++-19: not found',
        suggestion: expect.stringContaining('apt install clang'),
      });
    });
  });

  it('accepts only prebuilt or source', () => {
    expect(resolveVst3Options({ engine: { mode: 'source' } }).engineMode).toBe(
      'source',
    );
    expect(resolveVst3Options(undefined).engineMode).toBe('prebuilt');
    expect(() =>
      resolveVst3Options({ engine: { mode: 'local' } } as never),
    ).toThrow(/expected \{ mode: 'prebuilt' \} or \{ mode: 'source' \}/);
  });
});

describe('the Windows SDK', () => {
  const msvc = () => ({
    linker: 'C:/VS/VC/Tools/MSVC/14.44/bin/Hostx64/x64/link.exe',
    libraryPaths: [
      '/vc/lib/x64',
      '/kits/10/Lib/10.0.26100.0/ucrt/x64',
      '/kits/10/Lib/10.0.26100.0/um/x64',
    ],
    source: 'C:/VS',
  });
  const doctor = (present: string[]) =>
    vst3Doctor(
      {} as never,
      { options: {}, paths },
      {
        platform: 'win32',
        arch: 'x64',
        probe,
        msvc,
        exists: (path) => present.includes(path),
      },
    );
  const sdk = <T extends { label: string }>(checks: readonly T[]) =>
    checks.find((check) => check.label === 'Windows SDK and C runtime');

  it('is found beside the C++ tools', async () => {
    const { checks } = await doctor([
      '/vc/lib/x64/libcmt.lib',
      '/kits/10/Lib/10.0.26100.0/ucrt/x64/libucrt.lib',
      '/kits/10/Lib/10.0.26100.0/um/x64/kernel32.lib',
    ]);
    expect(sdk(checks)).toMatchObject({ status: 'ok' });
  });

  it('fails, naming what to add, when Visual Studio has the C++ tools without an SDK', async () => {
    const { checks } = await doctor(['/vc/lib/x64/libcmt.lib']);
    const check = sdk(checks)!;
    expect(check.status).toBe('fail');
    expect(check.detail).toMatch(
      /kernel32\.lib \(the Windows SDK\), libucrt\.lib/,
    );
    expect(check.detail).not.toMatch(/libcmt/);
    expect(check.suggestion).toMatch(/Windows 11 SDK/);
  });
});

describe('Clang on Windows (source mode)', () => {
  const clang = async (
    env: NodeJS.ProcessEnv,
    find: () => { path: string; directory: string; version: string },
  ) =>
    (
      await vst3Doctor(
        {} as never,
        { options: { engine: { mode: 'source' } }, paths },
        {
          platform: 'win32',
          arch: 'x64',
          probe,
          msvc: () => ({
            linker: 'C:/VS/link.exe',
            libraryPaths: [],
            source: 'C:/VS',
            env,
          }),
          clang: find,
          exists: () => false,
        },
      )
    ).checks.find((check) => check.label === 'Clang (source mode)');

  it('names the clang-cl builds use', async () => {
    expect(
      await clang({}, () => ({
        path: 'C:\\LLVM\\bin\\clang-cl.exe',
        directory: 'C:\\LLVM\\bin',
        version: '20.1.8',
      })),
    ).toMatchObject({
      status: 'ok',
      detail: '20.1.8: C:\\LLVM\\bin\\clang-cl.exe',
    });
  });

  it('fails, saying how to add it, when it is nowhere', async () => {
    expect(
      await clang({}, () => {
        throw new Error('Clang was not found.');
      }),
    ).toMatchObject({
      status: 'fail',
      detail: 'Clang was not found.',
      suggestion: expect.stringContaining('C++ Clang Compiler for Windows'),
    });
  });
});

describe('Ninja on Windows (source mode)', () => {
  const doctor = (present: string[]) =>
    vst3Doctor(
      {} as never,
      { options: { engine: { mode: 'source' } }, paths },
      {
        platform: 'win32',
        arch: 'x64',
        probe,
        msvc: () => ({
          linker: 'C:/VS/link.exe',
          libraryPaths: [],
          source: 'C:/VS',
          env: { Path: 'C:\\VS\\CMake\\Ninja;C:\\Windows' },
        }),
        exists: (path) => present.includes(path),
      },
    );
  const ninja = <T extends { label: string }>(checks: readonly T[]) =>
    checks.find((check) => check.label === 'Ninja (source mode)');

  it("is found on MSVC's PATH, where Visual Studio puts its own", async () => {
    const { checks } = await doctor(['C:\\VS\\CMake\\Ninja\\ninja.exe']);
    expect(ninja(checks)).toMatchObject({
      status: 'ok',
      detail: 'C:\\VS\\CMake\\Ninja\\ninja.exe',
    });
  });

  it('fails, saying how to add it, when it is nowhere', async () => {
    const { checks } = await doctor([]);
    expect(ninja(checks)).toMatchObject({
      status: 'fail',
      suggestion: expect.stringContaining('C++ CMake tools for Windows'),
    });
  });
});

describe('windowsLibraryProblem', () => {
  it('names each missing library once, with one fix per component', () => {
    const message = windowsLibraryProblem([], () => false);
    expect(message).toMatch(/kernel32\.lib.*libucrt\.lib.*libcmt\.lib/);
    expect(message?.match(/Windows 11 SDK/g)).toHaveLength(1);
    expect(message).toMatch(/repair "Desktop development with C\+\+"/);
    expect(windowsLibraryProblem(['/a'], () => true)).toBeUndefined();
  });
});
