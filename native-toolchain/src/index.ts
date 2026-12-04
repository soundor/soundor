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
 * MSVC on Windows, from the developer environment or Visual Studio's
 * vcvars64.bat (./msvc.ts).
 */

import { getVariable, withVariables } from './environment.ts';
import { findMsvc, type MsvcOptions } from './msvc.ts';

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
 * which compile with it too):
 *
 * - Linux: Clang wherever CC or CXX does not name a compiler, as Soundor's
 *   native code builds with Clang only and `cc` may be GCC.
 * - Windows: MSVC's (findMsvc), which Ninja needs at every step.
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
  return toolEnvironment(env, platform, options);
}

/**
 * The environment to run build tools in without choosing a compiler: MSVC's
 * on Windows (findMsvc), which Ninja needs at every step; elsewhere <env> as
 * it is. For builds that take any C++ compiler (the VST3 host).
 */
export function toolEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  options: MsvcOptions = {},
): NodeJS.ProcessEnv {
  return platform === 'win32' ? findMsvc(env, options).env : env;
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
