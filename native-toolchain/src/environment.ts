/**
 * Environment variables as Windows reads them: names are case-insensitive
 * there (`Path` is `PATH`), but a plain object copied from process.env is
 * not, so lookups and replacements go through these.
 */

export function getVariable(
  env: NodeJS.ProcessEnv,
  name: string,
): string | undefined {
  const upper = name.toUpperCase();
  for (const [key, value] of Object.entries(env))
    if (key.toUpperCase() === upper) return value;
  return undefined;
}

/** <env> with <changes> applied, each replacing any spelling of its name. */
export function withVariables(
  env: NodeJS.ProcessEnv,
  changes: Readonly<Record<string, string>>,
): NodeJS.ProcessEnv {
  const changed = new Set(Object.keys(changes).map((key) => key.toUpperCase()));
  const result: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env))
    if (!changed.has(key.toUpperCase())) result[key] = value;
  return { ...result, ...changes };
}
