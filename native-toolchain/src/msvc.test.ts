import { describe, expect, it } from 'vitest';

import {
  compilerEnvironment,
  findMsvc,
  generatorArguments,
  isNativeToolchainError,
  msvcLibraryPaths,
  msvcLinker,
  toolEnvironment,
  withNinja,
  withVariables,
  type MsvcDeps,
} from './index.ts';

const VS = 'C:\\Program Files\\Microsoft Visual Studio\\18\\Community';
const TOOLS = `${VS}\\VC\\Tools\\MSVC\\14.44.35207\\`;
const VSWHERE =
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe';

/** A Visual Studio whose vcvars64.bat prepends to PATH and sets the rest. */
function visualStudio(
  options: { versions?: string[]; calls?: string[][] } = {},
): MsvcDeps {
  const versions = options.versions ?? ['14.44'];
  return {
    exists: (path) => path === VSWHERE,
    run: (command, args, env) => {
      options.calls?.push([command, ...args]);
      if (command.endsWith('vswhere.exe'))
        return { status: 0, stdout: `${VS}\r\n` };
      const line = args.at(-1) ?? '';
      const pin = /-vcvars_ver=(\S+)/.exec(line)?.[1];
      if (pin !== undefined && !versions.includes(pin))
        return {
          status: 1,
          stdout: `[ERROR:vcvars.bat] Toolset directory for version '${pin}' was not found.\r\n`,
        };
      const path = env['Path'] ?? env['PATH'] ?? '';
      const set: Record<string, string | undefined> = {
        ...env,
        Path: `${TOOLS}bin\\Hostx64\\x64;${path}`,
        INCLUDE: `${TOOLS}include;C:\\Kits\\10\\include\\ucrt`,
        LIB: `${TOOLS}lib\\x64;C:\\Kits\\10\\lib\\ucrt\\x64`,
        VCToolsInstallDir: TOOLS,
        VCToolsVersion: '14.44.35207',
        VSCMD_ARG_TGT_ARCH: 'x64',
      };
      delete set['PATH'];
      return {
        status: 0,
        stdout: `**********\r\n__SOUNDOR_VCVARS__\r\n=C:=C:\\work\r\n${Object.entries(
          set,
        )
          .map(([key, value]) => `${key}=${value}`)
          .join('\r\n')}\r\n`,
      };
    },
  };
}

const BASE = {
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  PATH: 'C:\\Windows\\system32',
};

describe('findMsvc', () => {
  it('runs vcvars64.bat and applies what it changes', () => {
    const msvc = findMsvc(BASE, { deps: visualStudio() });
    expect(msvc.toolsDir).toBe(TOOLS);
    expect(msvc.version).toBe('14.44.35207');
    expect(msvc.source).toBe(VS);
    // One PATH, whatever its spelling, with the tools first.
    const paths = Object.keys(msvc.env).filter(
      (key) => key.toUpperCase() === 'PATH',
    );
    expect(paths).toHaveLength(1);
    expect(msvc.env[paths[0]!]).toBe(
      `${TOOLS}bin\\Hostx64\\x64;C:\\Windows\\system32`,
    );
    expect(msvcLinker(msvc)).toBe(`${TOOLS}bin\\Hostx64\\x64\\link.exe`);
    expect(msvcLibraryPaths(msvc)).toEqual([
      `${TOOLS}lib\\x64`,
      'C:\\Kits\\10\\lib\\ucrt\\x64',
    ]);
  });

  it('asks vcvars64.bat for SOUNDOR_MSVC_VERSION', () => {
    const calls: string[][] = [];
    findMsvc(
      { ...BASE, SOUNDOR_MSVC_VERSION: '14.44' },
      { deps: visualStudio({ calls }) },
    );
    expect(calls.at(-1)?.at(-1)).toContain(
      'vcvars64.bat" -vcvars_ver=14.44 &&',
    );
  });

  it('names the toolset to install when the pinned one is missing', () => {
    expect(() =>
      findMsvc(BASE, { version: '14.38', deps: visualStudio() }),
    ).toThrow(/found no MSVC 14\.38.*Individual components.*Toolset directory/);
  });

  it('fails, saying what to install, without Visual Studio', () => {
    let error: unknown;
    try {
      findMsvc(BASE, { deps: { exists: () => false } });
    } catch (caught) {
      error = caught;
    }
    expect(isNativeToolchainError(error)).toBe(true);
    expect((error as Error).message).toMatch(/Desktop development with C\+\+/);
  });

  it('uses a developer environment as it is', () => {
    const env = {
      ...BASE,
      VCToolsInstallDir: TOOLS,
      VCToolsVersion: '14.44.35207',
      INCLUDE: 'x',
      LIB: 'y',
      VSCMD_ARG_TGT_ARCH: 'x64',
    };
    const msvc = findMsvc(env, {
      version: '14.44',
      deps: { exists: () => false },
    });
    expect(msvc.env).toBe(env);
    expect(msvc.source).toMatch(/developer environment/);
  });

  it('refuses a developer environment of another version or architecture', () => {
    const env = {
      ...BASE,
      VCToolsInstallDir: TOOLS,
      VCToolsVersion: '14.50.1',
      INCLUDE: 'x',
      LIB: 'y',
    };
    expect(() => findMsvc(env, { version: '14.44' })).toThrow(
      /has MSVC 14\.50\.1, but SOUNDOR_MSVC_VERSION asks for 14\.44/,
    );
    expect(() => findMsvc({ ...env, VSCMD_ARG_TGT_ARCH: 'x86' })).toThrow(
      /targets x86/,
    );
  });
});

describe('compilerEnvironment', () => {
  it('defaults to Clang on Linux', () => {
    expect(compilerEnvironment({ PATH: '/bin' }, 'linux')).toEqual({
      PATH: '/bin',
      CC: 'clang',
      CXX: 'clang++',
    });
    expect(compilerEnvironment({ CXX: 'clang++-19', CC: '' }, 'linux')).toEqual(
      {
        CC: 'clang',
        CXX: 'clang++-19',
      },
    );
  });

  it('leaves macOS as it is', () => {
    const env = { PATH: '/bin' };
    expect(compilerEnvironment(env, 'darwin')).toBe(env);
  });

  it("is MSVC's on Windows", () => {
    const env = compilerEnvironment(BASE, 'win32', { deps: visualStudio() });
    expect(env['VCToolsInstallDir']).toBe(TOOLS);
  });
});

describe('generatorArguments', () => {
  it('is Ninja unless CMAKE_GENERATOR names one', () => {
    expect(generatorArguments({})).toEqual(['-G', 'Ninja']);
    expect(generatorArguments({ CMAKE_GENERATOR: '' })).toEqual([
      '-G',
      'Ninja',
    ]);
    expect(generatorArguments({ CMAKE_GENERATOR: 'Unix Makefiles' })).toEqual(
      [],
    );
  });
});

describe('withNinja', () => {
  it('sets CMAKE_GENERATOR unless it names one', () => {
    expect(withNinja({ PATH: '/bin' })).toEqual({
      PATH: '/bin',
      CMAKE_GENERATOR: 'Ninja',
    });
    const env = { CMAKE_GENERATOR: 'Unix Makefiles' };
    expect(withNinja(env)).toBe(env);
  });
});

describe('toolEnvironment', () => {
  it("is MSVC's on Windows and chooses no compiler elsewhere", () => {
    const env = { PATH: '/bin' };
    expect(toolEnvironment(env, 'linux')).toBe(env);
    expect(
      toolEnvironment(BASE, 'win32', { deps: visualStudio() })[
        'VCToolsVersion'
      ],
    ).toBe('14.44.35207');
  });
});

describe('withVariables', () => {
  it('replaces every spelling of a name', () => {
    expect(withVariables({ Path: 'a', Other: 'b' }, { PATH: 'c' })).toEqual({
      Other: 'b',
      PATH: 'c',
    });
  });
});
