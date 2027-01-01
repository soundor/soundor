// node native-toolchain/src/cli.ts <command>
//
//   run <program> [args...]   runs <program> in the environment native builds
//                             use (compilerEnvironment): Clang unless CC/CXX
//                             name a compiler; on Windows, clang-cl in MSVC's
//                             without a developer prompt; CMAKE_GENERATOR
//                             Ninja unless it names another. Exits with its
//                             status.
//   msvc                      prints the MSVC it finds (Windows)
//   clang                     prints the clang-cl it finds (Windows)
//
// For this repository's scripts and CI, which call CMake directly
// (`cmake --workflow --preset dev`): with Ninja, every configure, build and
// test needs MSVC's environment. Run from source: it is never built or
// published.

import { spawnSync } from 'node:child_process';

import {
  compilerEnvironment,
  findClangCl,
  findMsvc,
  isNativeToolchainError,
  withNinja,
} from './index.ts';

const [command, ...rest] = process.argv.slice(2);

try {
  if (command === 'run' && rest.length > 0) {
    const [program, ...args] = rest as [string, ...string[]];
    const result = spawnSync(program, args, {
      env: withNinja(compilerEnvironment(process.env)),
      stdio: 'inherit',
    });
    if (result.error) {
      console.error(`could not run ${program}: ${result.error.message}`);
      process.exit(127);
    }
    process.exit(result.status ?? 1);
  } else if (command === 'msvc') {
    const msvc = findMsvc(process.env);
    console.log(`MSVC ${msvc.version}: ${msvc.toolsDir} (${msvc.source})`);
  } else if (command === 'clang') {
    const clang = findClangCl(findMsvc(process.env));
    console.log(`Clang ${clang.version}: ${clang.path}`);
  } else {
    console.error(
      'usage: node native-toolchain/src/cli.ts run <program> [args...] | msvc | clang',
    );
    process.exit(2);
  }
} catch (error) {
  if (!isNativeToolchainError(error)) throw error;
  console.error(`error: ${error.message}`);
  process.exit(1);
}
