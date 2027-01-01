/**
 * @soundor/native-toolchain: how Soundor's native builds find their
 * compilers. Private: the packages that run CMake or a linker on a user's
 * machine (the engine's source mode, the VST3 runtime, the VST3 host) inline
 * it when they are built, so each carries the copy it was tested with.
 *
 * It finds tools and sets up the environment they run in, and never adds a
 * compiler flag: what changes a build's output belongs in the CMake of what
 * is built (the engine's is in its input fingerprint).
 *
 * Generator: Ninja on every platform, unless CMAKE_GENERATOR names another.
 * Compilers: Clang on Linux (unless CC/CXX name one), Apple Clang on macOS,
 * clang-cl on Windows (./clang.ts), in MSVC's environment: the developer's, or
 * Visual Studio's vcvars64.bat's (./msvc.ts).
 */

import { findClangCl } from './clang.ts';
import { getVariable, withVariables } from './environment.ts';
import { findMsvc, type MsvcOptions } from './msvc.ts';

export {
  CLANG_VERSION_VARIABLE,
  findClangCl,
  type ClangCl,
  type ClangOptions,
} from './clang.ts';
export { getVariable, withVariables } from './environment.ts';
export { isNativeToolchainError, NativeToolchainError } from './errors.ts';
export {
  clearMsvcCache,
  findMsvc,
  MSVC_VERSION_VARIABLE,
  msvcLibraryPaths,
  msvcLinker,
  type Msvc,
  type MsvcDeps,
  type MsvcOptions,
} from './msvc.ts';

/**
 * The environment native builds run in (CMake's configure, build and tests,
 * which compile with it too). Soundor's native code builds with Clang only:
 *
 * - Linux: Clang wherever CC or CXX does not name a compiler, as `cc` may be
 *   GCC.
 * - Windows: MSVC's (findMsvc), which Ninja needs at every step, with
 *   clang-cl (findClangCl) unless CC or CXX names a compiler.
 * - macOS: as it is (Apple Clang).
 */
export function compilerEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  options: MsvcOptions = {},
): NodeJS.ProcessEnv {
  if (platform === 'linux')
    return {
      ...env,
      CC: env['CC'] || 'clang',
      CXX: env['CXX'] || 'clang++',
    };
  if (platform !== 'win32') return env;
  const msvc = findMsvc(env, options);
  const cc = getVariable(env, 'CC');
  const cxx = getVariable(env, 'CXX');
  if (cc && cxx) return msvc.env;
  const clang = findClangCl(msvc, options.deps ? { deps: options.deps } : {});
  // By name, its directory first on PATH: CC and CXX can hold arguments, so
  // a path with spaces in them is ambiguous.
  return withVariables(msvc.env, {
    PATH: `${clang.directory};${getVariable(msvc.env, 'PATH') ?? ''}`,
    CC: cc || 'clang-cl',
    CXX: cxx || 'clang-cl',
  });
}

/** CMake's generator arguments: Ninja, unless CMAKE_GENERATOR names one. */
export function generatorArguments(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return getVariable(env, 'CMAKE_GENERATOR') ? [] : ['-G', 'Ninja'];
}

/**
 * <env> with CMAKE_GENERATOR set to Ninja unless it names one: for what
 * cannot take -G (cmake --workflow, CMake presets without a generator).
 */
export function withNinja(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return getVariable(env, 'CMAKE_GENERATOR')
    ? env
    : withVariables(env, { CMAKE_GENERATOR: 'Ninja' });
}
