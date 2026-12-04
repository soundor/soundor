import { parseArgs } from 'node:util';

import { RUNTIMES, type Runtime } from './scaffold';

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
