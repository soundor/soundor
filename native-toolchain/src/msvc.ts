/**
 * MSVC, as Soundor's Windows builds use it: its headers, libraries and tools
 * (link.exe, rc.exe, ...) and the environment they run in (PATH, INCLUDE, LIB,
 * ...), which Ninja does not set up. Clang compiles in it (./clang.ts).
 *
 *   1. A developer environment that is already set up (a "x64 Native Tools"
 *      prompt, vcvars64.bat run before): used as it is.
 *   2. Otherwise the newest Visual Studio or Build Tools with the C++ x64
 *      tools (vswhere, which the Visual Studio Installer keeps at a fixed
 *      place), and its vcvars64.bat run once per process: what it changes
 *      is applied to the environment given.
 *
 * SOUNDOR_MSVC_VERSION (e.g. 14.44) asks for one toolset instead of the
 * newest (vcvars64.bat -vcvars_ver): Soundor's CI builds what it releases
 * with the oldest MSVC that can link it. A developer environment of another
 * version is an error rather than a silent mismatch.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

import { getVariable, withVariables } from './environment.ts';
import { NativeToolchainError } from './errors.ts';

/** The variable that pins the MSVC toolset (vcvars64.bat -vcvars_ver). */
export const MSVC_VERSION_VARIABLE = 'SOUNDOR_MSVC_VERSION';

export interface Msvc {
  /** VCToolsInstallDir: <installation>\VC\Tools\MSVC\<version>. */
  readonly toolsDir: string;
  /** VCToolsVersion, e.g. 14.44.35207. */
  readonly version: string;
  /** The environment to run MSVC's tools in. */
  readonly env: NodeJS.ProcessEnv;
  /** Where it came from, for logs and doctor checks. */
  readonly source: string;
}

/** For tests: what finding MSVC runs and reads. */
export interface MsvcDeps {
  readonly exists?: (path: string) => boolean;
  readonly run?: (
    command: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv,
  ) => { status: number | null; stdout: string };
}

export interface MsvcOptions {
  /** The toolset version to use; default: SOUNDOR_MSVC_VERSION, else the newest. */
  readonly version?: string;
  readonly deps?: MsvcDeps;
}

/** link.exe of a toolset, for x64 on an x64 machine. */
export function msvcLinker(msvc: Pick<Msvc, 'toolsDir'>): string {
  return win32.join(msvc.toolsDir, 'bin', 'Hostx64', 'x64', 'link.exe');
}

/** The linker's library directories (LIB). */
export function msvcLibraryPaths(msvc: Pick<Msvc, 'env'>): string[] {
  return (getVariable(msvc.env, 'LIB') ?? '')
    .split(';')
    .filter((path) => path.length > 0);
}

/** How vcvars64.bat changed a variable: a prefix (PATH and its kind) or a value. */
type Change = { readonly prefix: string } | { readonly value: string };

interface Found {
  readonly installation: string;
  readonly changes: ReadonlyMap<string, Change>;
}

const found = new Map<string, Found>();

/** Forgets what was found (tests). */
export function clearMsvcCache(): void {
  found.clear();
}

/** Whether <version> is <wanted>, or a more exact one of it. */
export function matchesVersion(version: string, wanted: string): boolean {
  return version === wanted || version.startsWith(`${wanted}.`);
}

function vswherePath(env: NodeJS.ProcessEnv): string {
  const programs =
    getVariable(env, 'ProgramFiles(x86)') ??
    getVariable(env, 'ProgramFiles') ??
    'C:\\Program Files (x86)';
  return win32.join(
    programs,
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe',
  );
}

const defaultRun: NonNullable<MsvcDeps['run']> = (command, args, env) => {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    env,
    // cmd.exe's command line is passed as written (it has its own quoting).
    windowsVerbatimArguments: /(?:^|[\\/])cmd(?:\.exe)?$/i.test(command),
  });
  return {
    status: result.error ? null : result.status,
    stdout: result.stdout ?? '',
  };
};

const MARKER = '__SOUNDOR_VCVARS__';

/** Finds Visual Studio and runs its vcvars64.bat, returning what it changes. */
function runVcvars(
  env: NodeJS.ProcessEnv,
  version: string | undefined,
  deps: MsvcDeps,
): Found {
  const exists = deps.exists ?? existsSync;
  const run = deps.run ?? defaultRun;
  const vswhere = vswherePath(env);
  if (!exists(vswhere))
    throw new NativeToolchainError(
      'Visual Studio was not found (no vswhere.exe). Install Visual Studio 2022 or later, or its Build Tools, with "Desktop development with C++".',
    );
  const query = run(
    vswhere,
    [
      '-latest',
      '-products',
      '*',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-property',
      'installationPath',
    ],
    env,
  );
  const installation = query.stdout.trim().split(/\r?\n/)[0] ?? '';
  if (query.status !== 0 || installation === '')
    throw new NativeToolchainError(
      'No Visual Studio with the C++ x64 build tools was found. Add "Desktop development with C++" to Visual Studio or its Build Tools.',
    );
  const vcvars = win32.join(
    installation,
    'VC',
    'Auxiliary',
    'Build',
    'vcvars64.bat',
  );
  const pin = version === undefined ? '' : ` -vcvars_ver=${version}`;
  // cmd's /s takes the outer quotes off, leaving the path quoted.
  const shown = run(
    getVariable(env, 'ComSpec') ?? 'cmd.exe',
    ['/d', '/s', '/c', `""${vcvars}"${pin} && echo ${MARKER} && set"`],
    env,
  );
  const lines = shown.stdout.split(/\r?\n/);
  const marker = lines.findIndex((line) => line.trim() === MARKER);
  if (shown.status !== 0 || marker < 0) {
    const said = lines
      .slice(0, marker < 0 ? undefined : marker)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join(' ');
    throw new NativeToolchainError(
      version === undefined
        ? `${vcvars} did not set up the C++ build tools: repair the Visual Studio installation.${said ? ` (${said})` : ''}`
        : `${vcvars} found no MSVC ${version} (${MSVC_VERSION_VARIABLE}): add "MSVC v14x - VS C++ x64/x86 build tools (v${version})" under Individual components in the Visual Studio Installer.${said ? ` (${said})` : ''}`,
    );
  }
  const changes = new Map<string, Change>();
  for (const line of lines.slice(marker + 1)) {
    const equals = line.indexOf('=');
    // cmd's per-drive directories (=C:=C:\...) are not variables.
    if (equals <= 0) continue;
    const name = line.slice(0, equals);
    const value = line.slice(equals + 1);
    const before = getVariable(env, name);
    if (before === value) continue;
    changes.set(
      name,
      before !== undefined &&
        before.length > 0 &&
        value.length > before.length &&
        value.endsWith(before)
        ? { prefix: value.slice(0, value.length - before.length) }
        : { value },
    );
  }
  if (
    ![...changes.keys()].some(
      (name) => name.toUpperCase() === 'VCTOOLSINSTALLDIR',
    )
  )
    throw new NativeToolchainError(
      `${vcvars} did not set up the C++ build tools: repair the Visual Studio installation.`,
    );
  return { installation, changes };
}

function apply(
  env: NodeJS.ProcessEnv,
  changes: ReadonlyMap<string, Change>,
): NodeJS.ProcessEnv {
  const values: Record<string, string> = {};
  for (const [name, change] of changes) {
    if ('value' in change) values[name] = change.value;
    else {
      const current = getVariable(env, name);
      values[name] = current
        ? `${change.prefix}${current}`
        : change.prefix.replace(/;$/, '');
    }
  }
  return withVariables(env, values);
}

/**
 * MSVC and the environment to run it in: the developer environment <env>
 * already is, or the newest (or SOUNDOR_MSVC_VERSION's) Visual Studio's,
 * applied to <env>. Throws a NativeToolchainError saying what to install.
 */
export function findMsvc(
  env: NodeJS.ProcessEnv = process.env,
  options: MsvcOptions = {},
): Msvc {
  const wanted =
    options.version ?? (getVariable(env, MSVC_VERSION_VARIABLE) || undefined);
  const tools = getVariable(env, 'VCToolsInstallDir');
  if (tools && getVariable(env, 'INCLUDE') && getVariable(env, 'LIB')) {
    const version = getVariable(env, 'VCToolsVersion') ?? '';
    const arch = getVariable(env, 'VSCMD_ARG_TGT_ARCH');
    if (arch !== undefined && arch !== 'x64')
      throw new NativeToolchainError(
        `The developer environment targets ${arch}: Soundor builds for x64. Use the "x64 Native Tools Command Prompt", or run vcvars64.bat.`,
      );
    if (wanted !== undefined && !matchesVersion(version, wanted))
      throw new NativeToolchainError(
        `The developer environment has MSVC ${version || '(unknown version)'}, but ${MSVC_VERSION_VARIABLE} asks for ${wanted}: run vcvars64.bat -vcvars_ver=${wanted}, or build outside it.`,
      );
    return {
      toolsDir: tools,
      version,
      env,
      source: `the developer environment (${tools})`,
    };
  }
  const key = wanted ?? '';
  let result = options.deps === undefined ? found.get(key) : undefined;
  if (result === undefined) {
    result = runVcvars(env, wanted, options.deps ?? {});
    if (options.deps === undefined) found.set(key, result);
  }
  const msvcEnv = apply(env, result.changes);
  return {
    toolsDir: getVariable(msvcEnv, 'VCToolsInstallDir') ?? '',
    version: getVariable(msvcEnv, 'VCToolsVersion') ?? '',
    env: msvcEnv,
    source: result.installation,
  };
}
