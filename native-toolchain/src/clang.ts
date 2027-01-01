/**
 * Clang on Windows: clang-cl, which takes MSVC's options, reads its headers
 * and keeps its ABI, so what it compiles links with MSVC's link.exe and C++
 * libraries. It runs in MSVC's environment (./msvc.ts). Looked for in:
 *
 *   1. Visual Studio ("C++ Clang Compiler for Windows"), the installation the
 *      MSVC in use is from, whose standard library it is made for.
 *   2. LLVM's own installer's directory (Program Files\LLVM).
 *   3. PATH.
 *
 * SOUNDOR_CLANG_VERSION (e.g. 20.1.8) takes the first of that version
 * instead: Soundor's CI builds what it releases with one version.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

import { getVariable } from './environment.ts';
import { NativeToolchainError } from './errors.ts';
import { matchesVersion, type Msvc, type MsvcDeps } from './msvc.ts';

/** The variable that pins Clang's version on Windows. */
export const CLANG_VERSION_VARIABLE = 'SOUNDOR_CLANG_VERSION';

export interface ClangCl {
  /** clang-cl.exe. */
  readonly path: string;
  /** Its directory, which has LLVM's other tools. */
  readonly directory: string;
  /** E.g. 20.1.8. */
  readonly version: string;
}

export interface ClangOptions {
  /** The version to use; default: SOUNDOR_CLANG_VERSION, else the first found. */
  readonly version?: string;
  readonly deps?: MsvcDeps;
}

const defaultRun: NonNullable<MsvcDeps['run']> = (command, args, env) => {
  const result = spawnSync(command, args, { encoding: 'utf8', env });
  return {
    status: result.error ? null : result.status,
    stdout: result.stdout ?? '',
  };
};

/**
 * clang-cl.exe, to run in <msvc>'s environment. Throws a
 * NativeToolchainError saying what to install.
 */
export function findClangCl(
  msvc: Pick<Msvc, 'toolsDir' | 'env'>,
  options: ClangOptions = {},
): ClangCl {
  const { env } = msvc;
  const exists = options.deps?.exists ?? existsSync;
  const run = options.deps?.run ?? defaultRun;
  const wanted =
    options.version ?? (getVariable(env, CLANG_VERSION_VARIABLE) || undefined);
  const directories = [
    // <installation>\VC\Tools\MSVC\<version> → <installation>\VC\Tools\Llvm
    win32.join(msvc.toolsDir, '..', '..', 'Llvm', 'x64', 'bin'),
    win32.join(
      getVariable(env, 'ProgramFiles') ?? 'C:\\Program Files',
      'LLVM',
      'bin',
    ),
    ...(getVariable(env, 'PATH') ?? '').split(';').filter(Boolean),
  ];
  const others: string[] = [];
  for (const directory of new Set(directories)) {
    const path = win32.join(directory, 'clang-cl.exe');
    if (!exists(path)) continue;
    const result = run(path, ['--version'], env);
    const version = /clang version (\d+(?:\.\d+)*)/.exec(result.stdout)?.[1];
    if (result.status !== 0 || version === undefined) continue;
    if (wanted === undefined || matchesVersion(version, wanted))
      return { path, directory, version };
    others.push(`${version} in ${directory}`);
  }
  throw new NativeToolchainError(
    wanted === undefined
      ? 'Clang was not found. Add "C++ Clang Compiler for Windows" under Individual components in the Visual Studio Installer, or install LLVM (winget install LLVM.LLVM).'
      : `Clang ${wanted} (${CLANG_VERSION_VARIABLE}) was not found${others.length > 0 ? ` (found ${others.join(', ')})` : ''}: install that version of LLVM, or unset ${CLANG_VERSION_VARIABLE}.`,
  );
}
