import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';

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
 * The kinds of tests a project can come with: its UI's, its Rust library's,
 * and the end-to-end tests of each runtime's build.
 */
export const TESTS = ['ui', 'rust', 'vst3', 'web'] as const;
export type TestSuite = (typeof TESTS)[number];

/** What each kind of tests adds to the project, and how the prompt shows it. */
export const TEST_INFO: Readonly<
  Record<
    TestSuite,
    {
      label: string;
      hint: string;
      /** Whether a project gets it unless asked otherwise. */
      default: boolean;
      /** The runtime whose build it tests, if it tests one. */
      runtime?: Runtime;
      /** Its files and folders, from the project root; some are shared. */
      files: readonly string[];
      /** Its TypeScript project, which the root solution references. */
      tsconfig?: string;
      scripts: readonly string[];
      packages: readonly string[];
    }
  >
> = {
  ui: {
    label: 'UI tests',
    default: true,
    hint: 'React components in the simulated runtime: pnpm test',
    // And every `__tests__` folder in src/.
    files: ['vitest.config.ts', 'tsconfig.tests.json'],
    tsconfig: 'tsconfig.tests.json',
    scripts: ['test', 'test:watch'],
    packages: [
      '@soundor/testing-library',
      '@soundor/vitest',
      'vitest',
      'vitest-environment-soundor',
    ],
  },
  rust: {
    label: 'Rust tests',
    default: true,
    hint: 'the processor and controller in plain Rust: pnpm test:rust',
    files: ['lib/tests'],
    scripts: ['test:rust'],
    packages: [],
  },
  vst3: {
    label: 'VST3 end-to-end tests',
    // They build the plugin first, and need a display: asked for, not given.
    default: false,
    hint: 'the built plugin in the VST3 host: pnpm test:vst3',
    runtime: 'vst3',
    files: ['e2e/vst3', 'vitest.vst3.config.ts', 'tsconfig.e2e.json'],
    tsconfig: 'tsconfig.e2e.json',
    scripts: ['test:vst3'],
    packages: ['@soundor/vitest-e2e', 'vitest'],
  },
  web: {
    label: 'Web end-to-end tests',
    // They build the plugin first, and need Chromium installed.
    default: false,
    hint: 'the web build in Chromium, with Playwright: pnpm test:web',
    runtime: 'web',
    files: [
      'e2e/web',
      'playwright.config.ts',
      'scripts/serve.ts',
      'tsconfig.e2e.json',
    ],
    tsconfig: 'tsconfig.e2e.json',
    scripts: ['test:web'],
    packages: ['@playwright/test'],
  },
};

/** What the project is made with: its runtimes and its tests. */
export interface Choices {
  readonly runtimes: readonly Runtime[];
  readonly tests: readonly TestSuite[];
}

/**
 * The tests the project gets: the chosen ones that it can run. End-to-end
 * tests test a runtime's build, so a project without that runtime has none.
 */
export function projectTests({ runtimes, tests }: Choices): TestSuite[] {
  return TESTS.filter((suite) => {
    const runtime = TEST_INFO[suite].runtime;
    return (
      tests.includes(suite) &&
      (runtime === undefined || runtimes.includes(runtime))
    );
  });
}

/**
 * What the tests a project does not get take with them: of their files,
 * scripts, packages and TypeScript projects, those no test it gets shares.
 */
function leftOut(tests: readonly TestSuite[]) {
  const kept = tests.map((suite) => TEST_INFO[suite]);
  const removed = TESTS.filter((suite) => !tests.includes(suite)).map(
    (suite) => TEST_INFO[suite],
  );
  const unshared = <T>(pick: (info: (typeof kept)[number]) => readonly T[]) => {
    const keep = new Set(kept.flatMap(pick));
    return [...new Set(removed.flatMap(pick))].filter(
      (item) => !keep.has(item),
    );
  };
  return {
    files: unshared((info) => info.files),
    scripts: unshared((info) => info.scripts),
    packages: unshared((info) => info.packages),
    tsconfigs: unshared((info) => (info.tsconfig ? [info.tsconfig] : [])),
  };
}

/**
 * The template's package.json for a project: its name, the chosen runtimes'
 * packages and the chosen tests' only, their scripts, and real dependency
 * versions.
 */
export function projectManifest(
  template: Manifest,
  name: string,
  choices: Choices,
  versions?: Readonly<Record<string, string>>,
): Manifest {
  const { runtimes } = choices;
  const tests = projectTests(choices);
  const unused = new Set(
    RUNTIMES.filter((runtime) => !runtimes.includes(runtime)).map(
      (runtime) => RUNTIME_INFO[runtime].package,
    ),
  );
  // The VST3 runtime's peer: what `soundor dev vst3` runs the plugin in.
  if (!runtimes.includes('vst3')) unused.add('@soundor/vst3-host');
  const removed = leftOut(tests);
  for (const dep of removed.packages) unused.add(dep);
  const unusedScripts = new Set(removed.scripts);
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
    } else if (!unusedScripts.has(script)) {
      scripts[script] = command;
    }
  }
  pkg.scripts = scripts;
  return pkg;
}

/** The template's files that hold tokens, replaced by `tokenReplace`. */
const TOKEN_FILES = [
  'soundor.config.ts',
  'lib/Cargo.toml',
  'vitest.vst3.config.ts',
] as const;

/**
 * Makes a copy of the template the project: its package.json for the chosen
 * runtimes and tests, its tokens replaced, and without the files of the tests
 * it does not get.
 */
export async function applyTokens(
  dir: string,
  name: string,
  choices: Choices,
  versions?: Readonly<Record<string, string>>,
): Promise<void> {
  const pkgPath = join(dir, 'package.json');
  const template = JSON.parse(await readFile(pkgPath, 'utf-8')) as Manifest;
  const pkg = projectManifest(template, name, choices, versions);
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

  const tests = projectTests(choices);
  const removed = leftOut(tests);
  const files = [...removed.files];
  if (!tests.includes('ui')) {
    const entries = await readdir(join(dir, 'src'), {
      recursive: true,
      withFileTypes: true,
    });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name === '__tests__') {
        files.push(relative(dir, join(entry.parentPath, entry.name)));
      }
    }
  }
  await Promise.all(
    files.map((rel) => rm(join(dir, rel), { recursive: true, force: true })),
  );
  // The folders the end-to-end tests share, when nothing is left in them.
  for (const folder of ['e2e', 'scripts']) {
    const path = join(dir, folder);
    if (existsSync(path) && (await readdir(path)).length === 0) {
      await rm(path, { recursive: true });
    }
  }
  if (removed.tsconfigs.length > 0) {
    const solutionPath = join(dir, 'tsconfig.json');
    const solution = JSON.parse(await readFile(solutionPath, 'utf-8')) as {
      references: { path: string }[];
    };
    const references = new Set(removed.tsconfigs.map((path) => `./${path}`));
    solution.references = solution.references.filter(
      ({ path }) => !references.has(path),
    );
    await writeFile(solutionPath, JSON.stringify(solution, null, 2) + '\n');
  }

  for (const rel of TOKEN_FILES) {
    const p = join(dir, rel);
    if (!existsSync(p)) continue;
    await writeFile(
      p,
      tokenReplace(await readFile(p, 'utf-8'), name, choices.runtimes),
    );
  }
}
