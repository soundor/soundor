import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

import { TEMPLATE_VERSIONS } from './versions';

export interface ProjectTarget {
  readonly isCurrentDirectory: boolean;
  readonly packageName: string;
  readonly targetDir: string;
}

export function resolveProjectTarget(name: string, cwd: string): ProjectTarget {
  if (name === '.') {
    return {
      isCurrentDirectory: true,
      packageName: basename(resolve(cwd)),
      targetDir: resolve(cwd),
    };
  }

  return {
    isCurrentDirectory: false,
    packageName: name,
    targetDir: resolve(cwd, name),
  };
}

export const PACKAGE_MANAGER_FILES = ['.npmrc', 'pnpm-workspace.yaml'];

export async function clearDirectory(dir: string): Promise<void> {
  const entries = await readdir(dir);
  await Promise.all(
    entries
      .filter((entry) => !PACKAGE_MANAGER_FILES.includes(entry))
      .map((entry) => rm(join(dir, entry), { force: true, recursive: true })),
  );
}

/**
 * A reverse-DNS segment derived from the project name, for the template's
 * `plugin.id`: `@acme/My Synth` → `acme-my-synth`.
 */
export function projectIdSegment(name: string): string {
  const segment = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return segment.length > 0 ? segment : 'plugin';
}

/**
 * A Cargo package name derived from the project name, for the template's
 * `lib/Cargo.toml`: `@acme/My Synth` → `acme-my-synth`, `3 Band` →
 * `plugin-3-band` (a name starts with a letter).
 */
export function crateName(name: string): string {
  const segment = projectIdSegment(name);
  return /^[a-z]/.test(segment) ? segment : `plugin-${segment}`;
}

/**
 * The file name of the plugin's VST3 bundle, `<name>.vst3`, as the VST3
 * runtime names it (`bundleName()` in `@soundor/vst3-runtime`): the end-to-end
 * tests' `vitest.vst3.config.ts` loads it.
 */
export function vst3BundleName(name: string): string {
  return name.replace(/[/\\\0]/g, '_').trim() || 'Plugin';
}

export const RUNTIMES = ['vst3', 'web'] as const;
export type Runtime = (typeof RUNTIMES)[number];

/** What each runtime adds to the project: its package and its config entry. */
export const RUNTIME_INFO: Readonly<
  Record<
    Runtime,
    {
      label: string;
      hint: string;
      package: string;
      factory: string;
      call: string;
    }
  >
> = {
  vst3: {
    label: 'VST3',
    hint: 'VST3 plugins for Linux, macOS and Windows',
    package: '@soundor/vst3-runtime',
    factory: 'vst3Runtime',
    call: 'vst3Runtime()',
  },
  web: {
    label: 'Web',
    hint: 'the plugin in a browser',
    package: '@soundor/web-runtime',
    factory: 'webRuntime',
    call: 'webRuntime()',
  },
};

export function tokenReplace(
  content: string,
  name: string,
  runtimes: readonly Runtime[],
): string {
  return content
    .replaceAll('__PROJECT_NAME__', name)
    .replaceAll('__PROJECT_ID__', projectIdSegment(name))
    .replaceAll('__CRATE_NAME__', crateName(name))
    .replaceAll('__VST3_BUNDLE__', vst3BundleName(name))
    .replaceAll(
      '__RUNTIME_IMPORTS__;',
      runtimes
        .map(
          (runtime) =>
            `import { ${RUNTIME_INFO[runtime].factory} } from '${RUNTIME_INFO[runtime].package}';`,
        )
        .join('\n'),
    )
    .replaceAll(
      '__RUNTIMES__',
      `[${runtimes.map((runtime) => RUNTIME_INFO[runtime].call).join(', ')}]`,
    );
}

type Dependencies = Record<string, string>;

/**
 * The template's dependencies with real versions: each `workspace:*` (a
 * Soundor package, pinned exactly) and `catalog:` (a range) replaced from
 * `versions`. A dependency without one is a bug in this package.
 */
export function resolveDependencies(
  dependencies: Dependencies,
  versions: Readonly<Record<string, string>> = TEMPLATE_VERSIONS,
): Dependencies {
  return Object.fromEntries(
    Object.entries(dependencies).map(([name, specifier]) => {
      if (specifier !== 'workspace:*' && specifier !== 'catalog:') {
        return [name, specifier];
      }
      const version = versions[name];
      if (version === undefined) {
        throw new Error(`create-soundor-app has no version for ${name}`);
      }
      return [name, version];
    }),
  );
}

/**
 * The scripts that run each runtime's `soundor dev`: `dev` for the first
 * runtime chosen, `dev:<runtime>` for the others.
 */
export function devScripts(
  runtimes: readonly Runtime[],
): Record<string, string> {
  return Object.fromEntries(
    runtimes.map((runtime, index) => [
      index === 0 ? 'dev' : `dev:${runtime}`,
      `soundor dev ${runtime}`,
    ]),
  );
}

export type Manifest = Record<string, unknown> & {
  dependencies?: Dependencies;
  devDependencies?: Dependencies;
  scripts?: Record<string, string>;
};

/**
 * The scripts that build: `build` all runtimes and, with several,
 * `build:<runtime>` each of them.
 */
export function buildScripts(
  runtimes: readonly Runtime[],
): Record<string, string> {
  return {
    build: 'soundor build',
    ...(runtimes.length > 1
      ? Object.fromEntries(
          runtimes.map((runtime) => [
            `build:${runtime}`,
            `soundor build ${runtime}`,
          ]),
        )
      : {}),
  };
}

/**
 * The template's package.json for a project: its name, the chosen runtimes'
 * packages only, their dev and build scripts, and real dependency versions.
 */
export function projectManifest(
  template: Manifest,
  name: string,
  runtimes: readonly Runtime[],
  versions?: Readonly<Record<string, string>>,
): Manifest {
  const unused = new Set(
    RUNTIMES.filter((runtime) => !runtimes.includes(runtime)).map(
      (runtime) => RUNTIME_INFO[runtime].package,
    ),
  );
  // The VST3 runtime's peer, what `soundor dev vst3` runs the plugin in, and
  // what the end-to-end tests run it in.
  if (!runtimes.includes('vst3')) {
    unused.add('@soundor/vst3-host');
    unused.add('@soundor/vitest-e2e');
  }
  const pkg: Manifest = { ...template, name };
  for (const field of ['dependencies', 'devDependencies'] as const) {
    const dependencies = template[field];
    if (dependencies !== undefined) {
      pkg[field] = resolveDependencies(
        Object.fromEntries(
          Object.entries(dependencies).filter(([dep]) => !unused.has(dep)),
        ),
        versions,
      );
    }
  }
  // The dev and build scripts take the place of the template's.
  const scripts: Record<string, string> = {};
  for (const [script, command] of Object.entries(template.scripts ?? {})) {
    if (script === 'build') {
      Object.assign(scripts, buildScripts(runtimes));
    } else if (script === 'dev') {
      Object.assign(scripts, devScripts(runtimes));
    } else if (script === 'test:vst3' && !runtimes.includes('vst3')) {
      continue;
    } else {
      scripts[script] = command;
    }
  }
  pkg.scripts = scripts;
  return pkg;
}

/** The template's files that test the VST3 plugin: its end-to-end tests. */
export const VST3_TEST_FILES = [
  'e2e',
  'vitest.vst3.config.ts',
  'tsconfig.e2e.json',
] as const;

/** The template's files that hold tokens, replaced by `tokenReplace`. */
const TOKEN_FILES = [
  'soundor.config.ts',
  'lib/Cargo.toml',
  'vitest.vst3.config.ts',
] as const;

/**
 * Makes a copy of the template the project: its package.json for the chosen
 * runtimes, its tokens replaced, and without the VST3 plugin's end-to-end
 * tests when the project has no VST3 runtime.
 */
export async function applyTokens(
  dir: string,
  name: string,
  runtimes: readonly Runtime[],
  versions?: Readonly<Record<string, string>>,
): Promise<void> {
  const pkgPath = join(dir, 'package.json');
  const template = JSON.parse(await readFile(pkgPath, 'utf-8')) as Manifest;
  const pkg = projectManifest(template, name, runtimes, versions);
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

  if (!runtimes.includes('vst3')) {
    await Promise.all(
      VST3_TEST_FILES.map((rel) =>
        rm(join(dir, rel), { recursive: true, force: true }),
      ),
    );
    const solutionPath = join(dir, 'tsconfig.json');
    const solution = JSON.parse(await readFile(solutionPath, 'utf-8')) as {
      references: { path: string }[];
    };
    solution.references = solution.references.filter(
      ({ path }) => path !== './tsconfig.e2e.json',
    );
    await writeFile(solutionPath, JSON.stringify(solution, null, 2) + '\n');
  }

  for (const rel of TOKEN_FILES) {
    if (!runtimes.includes('vst3') && rel === 'vitest.vst3.config.ts') continue;
    const p = join(dir, rel);
    await writeFile(
      p,
      tokenReplace(await readFile(p, 'utf-8'), name, runtimes),
    );
  }
}
