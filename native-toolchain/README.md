# @soundor/native-toolchain

Workspace-only: finds the compilers Soundor's native builds use (Ninja and
Clang, on Windows clang-cl in MSVC's environment without a developer prompt) and sets up their
environment. Never published: the engine, the VST3 runtime and the VST3 host
inline it.

```sh
node native-toolchain/src/cli.ts run cmake --workflow --preset dev   # CMake in MSVC's environment on Windows
node native-toolchain/src/cli.ts msvc                                # the MSVC it finds
node native-toolchain/src/cli.ts clang                               # the clang-cl it finds
```

- [Guide and reference](https://soundor.dev/docs/contribute/native-toolchain)
- [Documentation](https://soundor.dev/docs)
