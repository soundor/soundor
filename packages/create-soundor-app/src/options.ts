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
 * What `--tests` / `--no-tests` (the UI tests), `--rust-tests` /
 * `--no-rust-tests` (the Rust library's) and `--e2e` / `--no-e2e` (the
 * end-to-end tests of every runtime chosen) say, for each kind of tests.
 */
export function testFlags(flags: {
  tests?: boolean | undefined;
  rustTests?: boolean | undefined;
  e2e?: boolean | undefined;
}): TestFlags {
  return {
    ui: flags.tests,
    rust: flags.rustTests,
    vst3: flags.e2e,
    web: flags.e2e,
  };
}

export type TestFlags = Partial<Record<TestSuite, boolean | undefined>>;

/**
 * The kinds of tests a project with these runtimes can have: its UI's, and
 * the end-to-end tests of each runtime.
 */
export function offeredTests(runtimes: readonly Runtime[]): TestSuite[] {
  return TESTS.filter((suite) => {
    const runtime = TEST_INFO[suite].runtime;
    return runtime === undefined || runtimes.includes(runtime);
  });
}

/** Of `offered`, the kinds a project gets unless asked otherwise. */
export function defaultTests(offered: readonly TestSuite[]): TestSuite[] {
  return offered.filter((suite) => TEST_INFO[suite].default);
}

/**
 * The tests the project gets: what the flags say, and for the others the
 * answer to the question, or the defaults when nothing was asked.
 */
export function chosenTests(
  offered: readonly TestSuite[],
  flags: TestFlags,
  selected: readonly TestSuite[] = defaultTests(offered),
): TestSuite[] {
  return offered.filter((suite) => flags[suite] ?? selected.includes(suite));
}
