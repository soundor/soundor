import { parseArgs } from 'node:util';

import {
  RUNTIMES,
  TEST_INFO,
  TESTS,
  type Runtime,
  type TestSuite,
} from './scaffold';

/**
 * The runtimes `--runtime` names, in `RUNTIMES`' order, or undefined when the
 * flag is absent. The flag can be repeated (`--runtime vst3 --runtime web`)
 * and takes a comma-separated list (`--runtime vst3,web`). citty keeps only
 * the last value of a repeated flag, so this reads the raw arguments.
 */
export function parseRuntimes(
  rawArgs: readonly string[],
): Runtime[] | undefined {
  const { values } = parseArgs({
    args: [...rawArgs],
    options: { runtime: { type: 'string', multiple: true } },
    allowPositionals: true,
    strict: false,
  });
  const given = values['runtime'];
  if (given === undefined) return undefined;
  const names = given
    .flatMap((value) => (typeof value === 'string' ? value.split(',') : ['']))
    .map((name) => name.trim().toLowerCase());
  const unknown = names.filter(
    (name) => !(RUNTIMES as readonly string[]).includes(name),
  );
  if (unknown.length > 0 || names.length === 0) {
    const shown = unknown.map((name) => (name === '' ? '(empty)' : name));
    throw new Error(
      `Unknown runtime ${shown.join(', ')}: --runtime takes ${RUNTIMES.join(', ')}`,
    );
  }
  return RUNTIMES.filter((runtime) => names.includes(runtime));
}

/**
 * Whether questions can be asked: stdin is a terminal and `CI` is not set.
 * Otherwise every answer has to come from a flag (or `--yes`'s defaults).
 */
export function isInteractive(
  stdinIsTTY: boolean | undefined,
  env: NodeJS.ProcessEnv,
): boolean {
  const ci = env['CI'];
  return (
    stdinIsTTY === true &&
    (ci === undefined || ci === '' || ci === 'false' || ci === '0')
  );
}

/**
 * The test choices the question and the flags offer. The end-to-end tests are
 * one choice: the project gets those of every runtime it has.
 */
export const TEST_CHOICES = ['ui', 'rust', 'e2e'] as const;
export type TestChoice = (typeof TEST_CHOICES)[number];

/** How the question shows each choice, and whether it starts ticked. */
export const TEST_CHOICE_INFO: Readonly<
  Record<
    TestChoice,
    {
      label: string;
      /** Its description, given the project's runtimes. */
      hint: (runtimes: readonly Runtime[]) => string;
      /** Whether a project gets it unless asked otherwise. */
      default: boolean;
    }
  >
> = {
  ui: {
    label: 'UI tests',
    hint: () => 'React components in the simulated runtime',
    default: true,
  },
  rust: {
    label: 'Rust tests',
    hint: () => 'the processor and controller in plain Rust',
    default: true,
  },
  e2e: {
    label: 'End-to-end tests',
    hint: (runtimes) =>
      `the built plugin ${runtimes.map((runtime) => E2E_WHERE[runtime]).join(' and ')}`,
    // They build the plugin first, and need a display or a browser: asked
    // for, not given.
    default: false,
  },
};

const E2E_WHERE: Readonly<Record<Runtime, string>> = {
  vst3: 'in the VST3 host',
  web: 'in Chromium',
};

/**
 * The line under the tests question when it offers the end-to-end tests:
 * the question shows an unticked option's description only while it is
 * focused, and this says why they start unticked.
 */
export function testsDescription(runtimes: readonly Runtime[]): string {
  return `End-to-end tests build the plugin first, then test it ${runtimes.map((runtime) => E2E_WHERE[runtime]).join(' and ')}.`;
}

/**
 * What `--tests` / `--no-tests` (the UI tests), `--rust-tests` /
 * `--no-rust-tests` (the Rust library's) and `--e2e` / `--no-e2e` (the
 * end-to-end tests) say.
 */
export function testFlags(flags: {
  tests?: boolean | undefined;
  rustTests?: boolean | undefined;
  e2e?: boolean | undefined;
}): TestFlags {
  return { ui: flags.tests, rust: flags.rustTests, e2e: flags.e2e };
}

export type TestFlags = Partial<Record<TestChoice, boolean | undefined>>;

/** The choices a project gets unless asked otherwise. */
export function defaultTests(): TestChoice[] {
  return TEST_CHOICES.filter((choice) => TEST_CHOICE_INFO[choice].default);
}

/**
 * The choices made: what the flags say, and for the others the answer to the
 * question, or the defaults when nothing was asked.
 */
export function chosenTests(
  flags: TestFlags,
  selected: readonly TestChoice[] = defaultTests(),
): TestChoice[] {
  return TEST_CHOICES.filter(
    (choice) => flags[choice] ?? selected.includes(choice),
  );
}

/**
 * The tests a project with these runtimes gets for these choices: the
 * end-to-end tests are those of each of its runtimes.
 */
export function testSuites(
  choices: readonly TestChoice[],
  runtimes: readonly Runtime[],
): TestSuite[] {
  return TESTS.filter((suite) => {
    const runtime = TEST_INFO[suite].runtime;
    return runtime === undefined
      ? choices.includes(suite as TestChoice)
      : choices.includes('e2e') && runtimes.includes(runtime);
  });
}
