import {
  cp,
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  applyTokens,
  buildScripts,
  clearDirectory,
  devScripts,
  projectIdSegment,
  projectManifest,
  resolveProjectTarget,
  tokenReplace,
  vst3BundleName,
  TESTS,
  type Choices,
  type Runtime,
  type TestSuite,
} from './scaffold';

/** The runtimes, with every kind of tests. */
const all = (...runtimes: Runtime[]): Choices => ({ runtimes, tests: TESTS });

describe('tokenReplace', () => {
  it('replaces __PROJECT_ID__ with a reverse-DNS segment', () => {
    expect(
      tokenReplace('com.example.__PROJECT_ID__', 'My Synth', ['vst3']),
    ).toBe('com.example.my-synth');
  });

  it('replaces __PROJECT_NAME__ with the project name', () => {
    expect(tokenReplace('name: __PROJECT_NAME__', 'my-app', ['vst3'])).toBe(
      'name: my-app',
    );
  });

  it('imports and configures a single runtime', () => {
    const input = '__RUNTIME_IMPORTS__;\n  runtimes: __RUNTIMES__,';
    expect(tokenReplace(input, 'my-app', ['vst3'])).toBe(
      "import { vst3Runtime } from '@soundor/vst3-runtime';\n" +
        '  runtimes: [vst3Runtime()],',
    );
    expect(tokenReplace(input, 'my-app', ['web'])).toBe(
      "import { webRuntime } from '@soundor/web-runtime';\n" +
        '  runtimes: [webRuntime()],',
    );
  });

  it('imports and configures several runtimes', () => {
    const input = '__RUNTIME_IMPORTS__;\n  runtimes: __RUNTIMES__,';
    expect(tokenReplace(input, 'my-app', ['vst3', 'web'])).toBe(
      "import { vst3Runtime } from '@soundor/vst3-runtime';\n" +
        "import { webRuntime } from '@soundor/web-runtime';\n" +
        '  runtimes: [vst3Runtime(), webRuntime()],',
    );
  });

  it('replaces __VST3_BUNDLE__ with the name of the VST3 bundle', () => {
    expect(
      tokenReplace('vst3/__VST3_BUNDLE__.vst3', '@acme/My Synth', ['vst3']),
    ).toBe('vst3/@acme_My Synth.vst3');
  });

  it('replaces all occurrences', () => {
    const input = '<title>__PROJECT_NAME__</title><h1>__PROJECT_NAME__</h1>';
    expect(tokenReplace(input, 'my-app', ['vst3'])).toBe(
      '<title>my-app</title><h1>my-app</h1>',
    );
  });

  it('returns content unchanged when no tokens present', () => {
    const input = 'no tokens here';
    expect(tokenReplace(input, 'my-app', ['vst3'])).toBe('no tokens here');
  });
});

describe('resolveProjectTarget', () => {
  it('uses the current directory for dot projects', () => {
    expect(resolveProjectTarget('.', '/tmp/my-plugin')).toEqual({
      isCurrentDirectory: true,
      packageName: 'my-plugin',
      targetDir: '/tmp/my-plugin',
    });
  });

  it('uses a child directory for named projects', () => {
    expect(resolveProjectTarget('my-app', '/tmp/workspace')).toEqual({
      isCurrentDirectory: false,
      packageName: 'my-app',
      targetDir: '/tmp/workspace/my-app',
    });
  });
});

describe('clearDirectory', () => {
  it('removes project files while preserving package-manager configuration', async () => {
    const root = await mkdtemp(join(tmpdir(), 'soundor-scaffold-'));
    try {
      await mkdir(join(root, 'src'));
      await writeFile(join(root, 'src', 'App.tsx'), 'export default null;\n');
      await writeFile(join(root, '.gitignore'), 'dist\n');
      await writeFile(join(root, 'package.json'), '{}\n');
      await writeFile(join(root, '.npmrc'), 'registry=https://example.test\n');
      await writeFile(
        join(root, 'pnpm-workspace.yaml'),
        'minimumReleaseAge: 2880\n',
      );

      await clearDirectory(root);

      expect((await readdir(root)).sort()).toEqual([
        '.npmrc',
        'pnpm-workspace.yaml',
      ]);
      expect(await readFile(join(root, '.npmrc'), 'utf-8')).toBe(
        'registry=https://example.test\n',
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});

describe('projectIdSegment', () => {
  it('lowercases and collapses everything but letters and digits', () => {
    expect(projectIdSegment('@acme/My Synth')).toBe('acme-my-synth');
    expect(projectIdSegment('soundor-demo')).toBe('soundor-demo');
    expect(projectIdSegment('---')).toBe('plugin');
  });
});

describe('vst3BundleName', () => {
  it('is the name without path separators, as the VST3 runtime names it', () => {
    expect(vst3BundleName('My Synth')).toBe('My Synth');
    expect(vst3BundleName('a/b\\c')).toBe('a_b_c');
    expect(vst3BundleName('  ')).toBe('Plugin');
  });
});

describe('devScripts', () => {
  it('gives the first runtime `dev` and the others `dev:<runtime>`', () => {
    expect(devScripts(['vst3'])).toEqual({ dev: 'soundor dev vst3' });
    expect(devScripts(['web'])).toEqual({ dev: 'soundor dev web' });
    expect(devScripts(['vst3', 'web'])).toEqual({
      dev: 'soundor dev vst3',
      'dev:web': 'soundor dev web',
    });
  });
});

describe('buildScripts', () => {
  it('builds every runtime, and each one alone when there are several', () => {
    expect(buildScripts(['vst3'])).toEqual({ build: 'soundor build' });
    expect(buildScripts(['vst3', 'web'])).toEqual({
      build: 'soundor build',
      'build:vst3': 'soundor build vst3',
      'build:web': 'soundor build web',
    });
  });
});

describe('projectManifest', () => {
  const template = {
    name: '__PROJECT_NAME__',
    scripts: {
      build: 'soundor build',
      dev: 'soundor dev vst3',
      gen: 'soundor gen',
      typecheck: 'soundor gen && tsc -b',
    },
    dependencies: {
      '@soundor/vst3-runtime': 'workspace:*',
      '@soundor/web-runtime': 'workspace:*',
      react: 'catalog:',
    },
  };
  const versions = {
    '@soundor/vst3-runtime': '1.0.0',
    '@soundor/web-runtime': '1.0.0',
    react: '^19.0.0',
  };

  it('keeps only the chosen runtime packages', () => {
    expect(
      projectManifest(template, 'my-app', all('vst3'), versions).dependencies,
    ).toEqual({ '@soundor/vst3-runtime': '1.0.0', react: '^19.0.0' });
    expect(
      projectManifest(template, 'my-app', all('web'), versions).dependencies,
    ).toEqual({ '@soundor/web-runtime': '1.0.0', react: '^19.0.0' });
  });

  it('adds the VST3 host only to a project with the VST3 runtime', () => {
    const manifest = {
      ...template,
      devDependencies: { '@soundor/vst3-host': 'workspace:*' },
    };
    const pinned = { ...versions, '@soundor/vst3-host': '1.0.0' };
    expect(
      projectManifest(manifest, 'my-app', all('vst3'), pinned).devDependencies,
    ).toEqual({ '@soundor/vst3-host': '1.0.0' });
    expect(
      projectManifest(manifest, 'my-app', all('web'), pinned).devDependencies,
    ).toEqual({});
  });

  it('runs dev with the first runtime and typechecks the Web host', () => {
    const pkg = projectManifest(
      template,
      'my-app',
      all('vst3', 'web'),
      versions,
    );
    expect(pkg.name).toBe('my-app');
    expect(pkg.scripts).toEqual({
      build: 'soundor build',
      'build:vst3': 'soundor build vst3',
      'build:web': 'soundor build web',
      dev: 'soundor dev vst3',
      'dev:web': 'soundor dev web',
      gen: 'soundor gen',
      typecheck: 'soundor gen && tsc -b',
    });
  });

  describe('tests', () => {
    const manifest = {
      ...template,
      scripts: {
        ...template.scripts,
        test: 'vitest run',
        'test:rust': 'cargo test',
        'test:watch': 'vitest watch',
        'test:vst3': 'vitest run --config vitest.vst3.config.ts',
        'test:web': 'playwright test',
      },
      devDependencies: {
        '@playwright/test': 'catalog:',
        '@soundor/testing-library': 'workspace:*',
        '@soundor/vitest': 'workspace:*',
        '@soundor/vitest-e2e': 'workspace:*',
        vitest: 'catalog:',
        'vitest-environment-soundor': 'workspace:*',
      },
    };
    const pinned = {
      ...versions,
      '@playwright/test': '1.0.0',
      '@soundor/testing-library': '1.0.0',
      '@soundor/vitest': '1.0.0',
      '@soundor/vitest-e2e': '1.0.0',
      vitest: '^5.0.0',
      'vitest-environment-soundor': '1.0.0',
    };
    const project = (runtimes: Runtime[], tests: TestSuite[]) => {
      const pkg = projectManifest(
        manifest,
        'my-app',
        { runtimes, tests },
        pinned,
      );
      return {
        scripts: Object.keys(pkg.scripts ?? {}).filter((script) =>
          script.startsWith('test'),
        ),
        devDependencies: Object.keys(pkg.devDependencies ?? {}),
      };
    };

    it('keeps the scripts and packages of the chosen tests', () => {
      expect(project(['vst3', 'web'], ['ui', 'rust', 'vst3', 'web'])).toEqual({
        scripts: ['test', 'test:rust', 'test:watch', 'test:vst3', 'test:web'],
        devDependencies: Object.keys(manifest.devDependencies),
      });
      expect(project(['vst3'], ['rust'])).toEqual({
        scripts: ['test:rust'],
        devDependencies: [],
      });
      expect(project(['vst3'], ['vst3'])).toEqual({
        scripts: ['test:vst3'],
        devDependencies: ['@soundor/vitest-e2e', 'vitest'],
      });
      expect(project(['web'], ['web'])).toEqual({
        scripts: ['test:web'],
        devDependencies: ['@playwright/test'],
      });
      expect(project(['vst3'], ['ui'])).toEqual({
        scripts: ['test', 'test:watch'],
        devDependencies: [
          '@soundor/testing-library',
          '@soundor/vitest',
          'vitest',
          'vitest-environment-soundor',
        ],
      });
    });

    it('leaves Vitest out of a project without tests that use it', () => {
      expect(project(['vst3', 'web'], [])).toEqual({
        scripts: [],
        devDependencies: [],
      });
    });

    it("tests a runtime's build end to end only with that runtime", () => {
      expect(project(['web'], ['ui', 'vst3'])).toEqual(
        project(['web'], ['ui']),
      );
      expect(project(['vst3'], ['ui', 'web'])).toEqual(
        project(['vst3'], ['ui']),
      );
    });
  });

  it('leaves the typecheck alone without the web runtime', () => {
    expect(
      projectManifest(template, 'my-app', all('vst3'), versions).scripts?.[
        'typecheck'
      ],
    ).toBe('soundor gen && tsc -b');
  });
});

describe.each<{ runtimes: Runtime[]; tests: TestSuite[] }>([
  { runtimes: ['web'], tests: ['ui', 'rust', 'vst3', 'web'] },
  { runtimes: ['vst3', 'web'], tests: ['ui', 'rust', 'vst3', 'web'] },
  { runtimes: ['vst3'], tests: ['ui', 'rust', 'vst3', 'web'] },
  { runtimes: ['vst3', 'web'], tests: ['rust'] },
  { runtimes: ['vst3', 'web'], tests: ['ui'] },
  { runtimes: ['vst3', 'web'], tests: ['vst3'] },
  { runtimes: ['vst3', 'web'], tests: ['web'] },
  { runtimes: ['vst3', 'web'], tests: [] },
])('a project with $runtimes and tests $tests', (choices) => {
  const ui = choices.tests.includes('ui');
  const rust = choices.tests.includes('rust');
  const vst3 =
    choices.tests.includes('vst3') && choices.runtimes.includes('vst3');
  const web = choices.tests.includes('web') && choices.runtimes.includes('web');

  it('has the files of its tests only, and valid solution references', async () => {
    const root = await mkdtemp(join(tmpdir(), 'soundor-template-'));
    try {
      await cp(new URL('../templates/base/', import.meta.url), root, {
        recursive: true,
      });
      await applyTokens(root, 'Test Plugin', choices);
      const solution = JSON.parse(
        await readFile(join(root, 'tsconfig.json'), 'utf8'),
      ) as { references: { path: string }[] };
      expect(solution.references.map(({ path }) => path)).toEqual([
        './tsconfig.app.json',
        './tsconfig.node.json',
        ...(ui ? ['./tsconfig.tests.json'] : []),
        ...(vst3 || web ? ['./tsconfig.e2e.json'] : []),
      ]);
      for (const { path } of solution.references)
        expect(await readFile(join(root, path), 'utf8')).toBeTruthy();
      const files = await readdir(root, { recursive: true });
      expect(files.includes('runtimes')).toBe(false);
      expect(files.includes('tsconfig.web.json')).toBe(false);
      const expected = {
        'vitest.config.ts': ui,
        'tsconfig.tests.json': ui,
        'lib/tests': rust,
        'lib/src': true,
        'e2e/vst3': vst3,
        'vitest.vst3.config.ts': vst3,
        'e2e/web': web,
        'playwright.config.ts': web,
        'scripts/serve.ts': web,
        scripts: web,
        e2e: vst3 || web,
        'tsconfig.e2e.json': vst3 || web,
      };
      for (const [file, present] of Object.entries(expected))
        expect(files.includes(file), file).toBe(present);
      const tests = files.filter(
        (path) => path.startsWith('src') && path.includes('__tests__'),
      );
      expect(tests.length > 0).toBe(ui);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

it("points the end-to-end tests at the project's Debug VST3", async () => {
  const root = await mkdtemp(join(tmpdir(), 'soundor-template-'));
  try {
    await cp(new URL('../templates/base/', import.meta.url), root, {
      recursive: true,
    });
    await applyTokens(root, 'Test Plugin', all('vst3'));
    expect(
      await readFile(join(root, 'vitest.vst3.config.ts'), 'utf8'),
    ).toContain("vst3: '.soundor/debug/vst3/Test Plugin.vst3'");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
