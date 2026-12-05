import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { styleText } from 'node:util';

import {
  cancel,
  confirm,
  intro,
  isCancel,
  multiselect,
  outro,
  select,
  spinner,
  text,
} from '@clack/prompts';
import { defineCommand, runMain } from 'citty';

import {
  chosenTests,
  defaultTests,
  isInteractive,
  parseRuntimes,
  TEST_CHOICE_INFO,
  TEST_CHOICES,
  type TestChoice,
  testFlags,
  testSuites,
} from './options';
import {
  type PackageManager,
  PACKAGE_MANAGERS,
  PM_EXEC,
  detectPackageManager,
  runScript,
} from './pm';
import {
  installArguments,
  lockfileName,
  resolveProjectDependencies,
} from './resolve';
import {
  type Runtime,
  RUNTIME_INFO,
  RUNTIMES,
  applyTokens,
  clearDirectory,
  devScripts,
  projectManifest,
  type Manifest,
  resolveProjectTarget,
} from './scaffold';
import { TEMPLATE_VERSIONS } from './versions';

/** Reports a failure and exits non-zero. */
/**
 * An option's label with its description, dimmed, as clack shows a hint. The
 * description is in the label because clack shows a hint only on the focused
 * or ticked option, so an unticked one would have none in view.
 */
function described(label: string, description: string): string {
  return `${label} ${styleText('dim', `(${description})`)}`;
}

function fail(message: string): never {
  cancel(message);
  process.exit(1);
}

const main = defineCommand({
  meta: {
    name: 'create-soundor-app',
    description: 'Create a new Soundor app',
  },
  args: {
    name: {
      type: 'positional',
      description: 'Project name (`.` for the current directory)',
      required: false,
    },
    runtime: {
      type: 'string',
      description: `Runtime to target: ${RUNTIMES.join(', ')} (repeat it, or separate them with commas)`,
      valueHint: RUNTIMES.join('|'),
    },
    pm: {
      type: 'enum',
      description: 'Package manager to install with',
      options: [...PACKAGE_MANAGERS],
    },
    tests: {
      type: 'boolean',
      description:
        'Include the UI tests, in the simulated runtime (default; --no-tests leaves them out)',
    },
    'rust-tests': {
      type: 'boolean',
      description:
        "Include the Rust library's tests, in lib/tests (default; --no-rust-tests leaves them out)",
    },
    e2e: {
      type: 'boolean',
      description:
        'Include the end-to-end tests of every runtime chosen: VST3, web (left out by default)',
    },
    yes: {
      type: 'boolean',
      alias: 'y',
      description:
        'Use the defaults for what no flag gives (VST3, the package manager it was started with, else npm) and clear a non-empty current directory',
    },
  },
  async run({ args, rawArgs }) {
    intro('create-soundor-app');

    const interactive = isInteractive(process.stdin.isTTY, process.env);
    const yes = args.yes === true;

    // A prompt whose input ends (stdin closed or at EOF) never settles, and
    // Node would exit with 0 once nothing else is pending.
    const unanswered = () => {
      cancel('Input ended before every question was answered');
      process.exitCode = 1;
    };
    process.once('beforeExit', unanswered);

    /** Asks, or fails naming the flag when no question can be asked. */
    async function ask<T>(
      missing: string,
      prompt: () => Promise<T>,
    ): Promise<Exclude<T, symbol>> {
      if (!interactive) fail(missing);
      const answer = await prompt();
      if (isCancel(answer)) fail('Cancelled');
      return answer as Exclude<T, symbol>;
    }

    let runtimesFlag: Runtime[] | undefined;
    try {
      runtimesFlag = parseRuntimes(rawArgs);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }

    // --- Project name ---
    const projectName =
      args['name'] ||
      (await ask(
        'Project name not given: pass it as the first argument (`.` for the current directory)',
        () => text({ message: 'Project name' }),
      ));

    const target = resolveProjectTarget(projectName, process.cwd());

    if (target.isCurrentDirectory) {
      const entries = await readdir(target.targetDir);
      if (entries.length > 0 && !yes) {
        const answer = await ask(
          'Current directory is not empty: pass --yes to remove its files (keeping package-manager configuration)',
          () =>
            confirm({
              message:
                'Current directory is not empty. Remove files (keeping package-manager configuration) and continue?',
              initialValue: false,
            }),
        );
        if (!answer) fail('Cancelled');
      }
    } else if (existsSync(target.targetDir)) {
      fail(`Directory "${projectName}" already exists`);
    }

    // --- Runtimes ---
    let runtimes: Runtime[];
    if (runtimesFlag) runtimes = runtimesFlag;
    else if (yes) runtimes = ['vst3'];
    else {
      const selected = await ask(
        'Runtimes not given: pass --runtime vst3 and/or --runtime web',
        () =>
          multiselect<Runtime>({
            message: 'Runtimes',
            options: RUNTIMES.map((value) => ({
              value,
              label: described(
                RUNTIME_INFO[value].label,
                RUNTIME_INFO[value].hint,
              ),
            })),
            initialValues: ['vst3'],
            required: true,
          }),
      );
      // In the prompt's order, whatever order they were picked in.
      runtimes = RUNTIMES.filter((r) => selected.includes(r));
    }

    // --- Tests ---
    const flags = testFlags({
      tests: args.tests,
      rustTests: args['rust-tests'],
      e2e: args.e2e,
    });
    // Asked only of a terminal, for the choices no flag makes, the defaults
    // ticked: a script that gives no flag gets the defaults.
    const unasked = TEST_CHOICES.filter(
      (choice) => flags[choice] === undefined,
    );
    const chosen =
      unasked.length === 0 || yes || !interactive
        ? chosenTests(flags)
        : chosenTests(
            flags,
            await ask('', () =>
              multiselect<TestChoice>({
                message: 'Include tests',
                options: unasked.map((value) => ({
                  value,
                  label: described(
                    TEST_CHOICE_INFO[value].label,
                    TEST_CHOICE_INFO[value].hint(runtimes),
                  ),
                })),
                initialValues: defaultTests().filter((choice) =>
                  unasked.includes(choice),
                ),
                required: false,
              }),
            ),
          );
    const tests = testSuites(chosen, runtimes);

    // --- Package manager ---
    const pm: PackageManager =
      args.pm ??
      detectPackageManager() ??
      (yes
        ? 'npm'
        : await ask(
            'Package manager not detected: pass --pm pnpm or --pm npm',
            () =>
              select<PackageManager>({
                message: 'Package manager (Soundor supports pnpm and npm)',
                options: PACKAGE_MANAGERS.map((value) => ({
                  value,
                  label: value,
                })),
              }),
          ));

    // --- Resolve before changing any destination files ---
    const s = spinner();
    s.start('Finding installable dependency versions');
    const templateDir = fileURLToPath(
      new URL('../templates/base', import.meta.url),
    );
    const template = JSON.parse(
      await readFile(join(templateDir, 'package.json'), 'utf-8'),
    ) as Manifest;
    const manifest = projectManifest(template, target.packageName, {
      runtimes,
      tests,
    });
    const golden = Object.fromEntries(
      Object.entries({ ...template.dependencies, ...template.devDependencies })
        .filter(
          ([name, specifier]) =>
            specifier === 'workspace:*' &&
            (name in (manifest.dependencies ?? {}) ||
              name in (manifest.devDependencies ?? {})),
        )
        .map(([name]) => [name, TEMPLATE_VERSIONS[name]!]),
    );
    let resolution;
    try {
      resolution = await resolveProjectDependencies({
        pm,
        targetDir: target.targetDir,
        currentDirectory: target.isCurrentDirectory,
        manifest,
        golden,
      });
    } catch (error) {
      s.stop('Dependency resolution failed');
      fail(error instanceof Error ? error.message : String(error));
    }
    const changed = Object.entries(resolution.versions)
      .filter(([name, version]) => version !== golden[name])
      .map(([name, version]) => `${name}@${version} (tested: ${golden[name]})`);
    s.stop(
      changed.length > 0
        ? `Using older compatible packages: ${changed.join(', ')}`
        : 'Tested dependency versions are ready',
    );

    // --- Scaffold ---
    s.start('Scaffolding project');
    if (target.isCurrentDirectory) {
      await clearDirectory(target.targetDir);
    }

    await cp(templateDir, target.targetDir, {
      errorOnExist: true,
      force: false,
      recursive: true,
    });
    // npm never publishes a file named .gitignore: the template's are
    // _gitignore.
    for (const dir of ['', 'lib']) {
      await rename(
        join(target.targetDir, dir, '_gitignore'),
        join(target.targetDir, dir, '.gitignore'),
      );
    }
    await applyTokens(
      target.targetDir,
      target.packageName,
      { runtimes, tests },
      {
        ...TEMPLATE_VERSIONS,
        ...resolution.versions,
      },
    );
    await writeFile(
      join(target.targetDir, lockfileName(pm)),
      resolution.lockfile,
    );
    s.stop('Project scaffolded');

    // --- Install ---
    s.start('Installing dependencies');
    const installResult = spawnSync(
      pm,
      pm === 'npm' ? ['ci'] : [...installArguments(pm), '--frozen-lockfile'],
      {
        cwd: target.targetDir,
        stdio: 'inherit',
        shell: process.platform === 'win32',
      },
    );
    if (installResult.status !== 0) {
      fail('Dependency installation failed');
    }
    s.stop('Dependencies installed');

    // --- soundor gen ---
    s.start('Running soundor gen');
    const execArgs = [...PM_EXEC[pm], 'soundor', 'gen'];
    const genResult = spawnSync(execArgs[0]!, execArgs.slice(1), {
      cwd: target.targetDir,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (genResult.status !== 0) {
      fail('soundor gen failed');
    }
    s.stop('Project generated');

    // --- Done ---
    // devScripts has a script per runtime, in the same order.
    const steps = Object.keys(devScripts(runtimes)).map((script, index) =>
      runtimes.length === 1
        ? runScript(pm, script)
        : `${runScript(pm, script)}  # ${RUNTIME_INFO[runtimes[index]!].label}`,
    );
    if (!target.isCurrentDirectory) steps.unshift(`cd ${projectName}`);
    process.off('beforeExit', unanswered);
    outro(`Done! Next steps:\n\n  ${steps.join('\n  ')}`);
  },
});

runMain(main);
