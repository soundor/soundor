import {
  describeNativeApi,
  describeState,
  environmentIssues,
} from '@soundor/core';
import type { NativeApiDeclaration } from '@soundor/core';
import { z } from 'zod';

import { audioSchema, checkAudio } from './audio';
import { checkEditor, editorSchema, resolveEditor } from './editor';
import { type ConfigIssue, ConfigError } from './errors';
import { licensesSchema, resolveLicenses } from './licenses';
import { resolveParameters } from './parameter-model';
import type { ResolvedParameter } from './parameters';
import { resolvePresets } from './presets';
import type { Runtime } from './runtime';
import { checkSigningIdentity } from './signing';
import type { ResolvedSoundorConfig, SchemaConfig } from './types';
import { CONFIG_VERSION } from './version';

/** The lifecycle methods every {@link Runtime} must expose. */
const RUNTIME_METHODS = ['gen', 'dev', 'build', 'doctor'] as const;

/**
 * Structural check that a value is a live {@link Runtime}: a `string` id plus
 * the five lifecycle methods. Runtimes are registered by passing the object a
 * runtime factory returns (e.g. `vst3Runtime({ ... })`) into `runtimes[]`.
 */
function isRuntime(value: unknown): value is Runtime {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record['id'] !== 'string') return false;
  return RUNTIME_METHODS.every(
    (method) => typeof record[method] === 'function',
  );
}

// Not strict: a runtime factory makes this object, and a newer one may carry
// more than this copy knows.
const runtimeSchema = z.object({
  id: z.string(),
  options: z.record(z.string(), z.unknown()).optional(),
  runtime: z.custom<Runtime>(isRuntime, {
    message:
      'missing runtime implementation; register it with a runtime factory, e.g. `runtimes: [vst3Runtime({ ... })]`, not a bare `{ id }`',
  }),
});

const text = z.string().trim().min(1);
const pluginSchema = z.strictObject({
  kind: z.enum(['effect', 'instrument', 'midiEffect']).optional(),
  categories: z
    .array(
      z.enum([
        'eq',
        'dynamics',
        'delay',
        'reverb',
        'modulation',
        'distortion',
        'filter',
        'utility',
        'analyzer',
        'synth',
        'sampler',
        'generator',
      ]),
    )
    .optional(),
  vendor: z
    .strictObject({
      name: text,
      website: z.url().optional(),
      supportEmail: z.email().optional(),
    })
    .optional(),
  copyright: text.optional(),
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$(?![\s\S])/, 'expected a version such as 1.2.0')
    .default('0.1.0'),
  id: z
    .string()
    .regex(
      /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/,
      'expected a reverse-DNS identifier such as com.acme.reverb (letters, digits, hyphens and dots)',
    ),
  name: z.string().trim().min(1, 'expected a non-empty display name'),
});

// The native API's structure is checked by describeNativeApi, which reports
// precise paths; zod only guarantees it is an object here.
const nativeSchema = z.strictObject({
  types: z.record(z.string(), z.unknown()).optional(),
  methods: z.record(z.string(), z.unknown()).optional(),
  events: z.record(z.string(), z.unknown()).optional(),
  streams: z.record(z.string(), z.unknown()).optional(),
  resources: z.record(z.string(), z.unknown()).optional(),
});

const schemaSchema = z.strictObject({
  version: z
    .number()
    .int('expected an integer')
    .min(1, 'expected an integer from 1')
    .default(1),
  // Checked with the native types: see checkTypes.
  types: z.record(z.string(), z.unknown()).optional(),
  parameterGroups: z
    .record(
      z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),
      z.strictObject({ label: text }),
    )
    .optional(),
  // Checked by resolveParameters, which reports each problem precisely.
  parameters: z.unknown().optional(),
  // Checked by describeState.
  state: z.unknown().optional(),
});

const signingIdentitySchema = z.string().superRefine((value, ctx) => {
  const problem = checkSigningIdentity(value);
  if (problem !== undefined) ctx.addIssue({ code: 'custom', message: problem });
});

const signingSchema = z.strictObject({
  macos: z
    .strictObject({ identity: signingIdentitySchema.optional() })
    .optional(),
});

const soundorConfigSchema = z.strictObject({
  plugin: pluginSchema,
  audio: audioSchema.optional(),
  midi: z
    .strictObject({
      input: z.boolean().default(false),
      output: z.boolean().default(false),
    })
    .default({ input: false, output: false }),
  // The old places of the schema's parts: errors that say where they went.
  parameterGroups: z.unknown().optional(),
  parameters: z.unknown().optional(),
  state: z.unknown().optional(),
  schema: schemaSchema.default({ version: 1 }),
  env: z
    .record(z.string(), z.union([z.string(), z.boolean(), z.number()]))
    .optional(),
  editor: editorSchema.optional(),
  runtimes: z.array(runtimeSchema),
  native: nativeSchema.optional(),
  presets: z.unknown().optional(),
  userPresets: z
    .object({
      extension: z
        .string()
        .max(32)
        .regex(
          /^(\.[A-Za-z0-9_-]+)+$/,
          "expected a file extension such as '.preset.json': dot-separated letters, digits, '_' and '-'",
        )
        .optional(),
    })
    .strict()
    .optional(),
  signing: signingSchema.optional(),
  licenses: licensesSchema.optional(),
});

/**
 * A property this schema does not have is an error, never dropped: it may be
 * a typo, or a setting of a newer config schema that this host, and so its
 * runtimes, would otherwise silently ignore.
 */
function unknownPropertyMessage(key: string): string {
  return `unknown property '${key}' in @soundor/config ${CONFIG_VERSION}; check its spelling, or upgrade soundor and @soundor/config together if it is from a newer release`;
}

/** Renders a zod path array into a `parameters[0].max`-style string. */
function formatPath(path: readonly PropertyKey[]): string {
  let out = '';
  for (const segment of path) {
    if (typeof segment === 'number') out += `[${segment}]`;
    else out += out === '' ? String(segment) : `.${String(segment)}`;
  }
  return out;
}

export interface ValidateConfigOptions {
  /**
   * The config's directory, which paths in it are relative to (default: the
   * working directory).
   */
  readonly root?: string;
}

/**
 * Validates and normalizes a raw, evaluated config value into a deterministic
 * {@link ResolvedSoundorConfig}. Throws {@link ConfigError} of kind `validation` with
 * structured issues on any failure.
 */
export function validateConfig(
  raw: unknown,
  options: ValidateConfigOptions = {},
): ResolvedSoundorConfig {
  const result = soundorConfigSchema.safeParse(raw);
  if (!result.success) {
    const issues: ConfigIssue[] = result.error.issues.flatMap((issue) =>
      issue.code === 'unrecognized_keys'
        ? issue.keys.map((key) => ({
            path: formatPath([...issue.path, key]),
            message: unknownPropertyMessage(key),
          }))
        : [{ path: formatPath(issue.path), message: issue.message }],
    );
    // Parameters are checked apart from the shape: report theirs too.
    const schema =
      typeof raw === 'object' && raw !== null
        ? (raw as { schema?: unknown }).schema
        : undefined;
    if (typeof schema === 'object' && schema !== null)
      resolveParameters(
        (schema as { parameters?: unknown }).parameters,
        'schema.parameters',
        issues,
        unknownPropertyMessage,
      );
    throw new ConfigError('validation', 'Invalid Soundor config.', issues);
  }

  const data = result.data;
  const issues: ConfigIssue[] = [];

  if (data.env) issues.push(...environmentIssues(data.env));
  const licenses = resolveLicenses(
    data.licenses,
    options.root ?? process.cwd(),
    issues,
  );

  checkUniqueIds(data.runtimes, (r) => r.id, 'runtimes', 'runtime', issues);
  checkOldPlaces(data, issues);
  const schema = data.schema;
  const parameters = resolveParameters(
    schema.parameters,
    'schema.parameters',
    issues,
    unknownPropertyMessage,
  );
  if (data.editor !== undefined) checkEditor(data.editor, 'editor', issues);
  if (data.audio)
    checkAudio(data.audio, issues, data.plugin.kind === 'midiEffect');
  let bypass: string | undefined;
  for (const parameter of parameters) {
    const path = `schema.parameters.${parameter.id}`;
    if (
      parameter.group !== undefined &&
      !Object.hasOwn(schema.parameterGroups ?? {}, parameter.group)
    )
      issues.push({
        path: `${path}.group`,
        message: 'must name a declared parameter group',
      });
    if (parameter.role === 'bypass') {
      if (bypass !== undefined)
        issues.push({
          path: `${path}.role`,
          message: `bypass is already assigned to '${bypass}'`,
        });
      bypass = parameter.id;
      if (parameter.type !== 'boolean' || parameter.access === 'readOnly')
        issues.push({
          path: `${path}.role`,
          message: 'bypass must be a writable boolean parameter',
        });
    }
  }
  const native = checkTypes(data, issues);
  const state = schema.state as SoundorSchemaState;

  let presets: ReturnType<typeof resolvePresets> = [];
  if (issues.length === 0)
    presets = resolvePresets(data.presets, parameters, state, native, issues);
  if (issues.length > 0) {
    throw new ConfigError('validation', 'Invalid Soundor config.', issues);
  }

  return {
    ...normalize(data, parameters, native),
    licenses,
    ...(data.presets === undefined ? {} : { presets }),
  };
}

type SoundorSchemaState = NonNullable<SchemaConfig['state']>;
type ConfigData = z.infer<typeof soundorConfigSchema>;

/**
 * The schema's parts in their places before `schema` existed: each an error
 * naming where it goes, as is a type the old top-level `state` used from
 * `native.types`.
 */
function checkOldPlaces(data: ConfigData, issues: ConfigIssue[]): void {
  if (data.parameters !== undefined)
    issues.push({
      path: 'parameters',
      message: 'parameters are declared in schema.parameters',
    });
  if (data.parameterGroups !== undefined)
    issues.push({
      path: 'parameterGroups',
      message: 'parameter groups are declared in schema.parameterGroups',
    });
  if (data.state === undefined) return;
  issues.push({ path: 'state', message: 'state is declared in schema.state' });
  const nativeTypes = record(data.native?.types);
  for (const [name, through] of reachedTypes(
    stateRefs(data.state, 'state').map(({ ref }) => ref),
    nativeTypes,
  ))
    issues.push({
      path: `native.types.${name}`,
      message: `used by state${through === undefined ? '' : ` (through ${through})`}, so it is declared in schema.types`,
    });
}

/**
 * Checks the two sides of the type namespace: the schema (its types and
 * state) against `schema.types` only, the native API against both. Returns
 * the native API with every type, as runtimes receive it.
 */
function checkTypes(
  data: ConfigData,
  issues: ConfigIssue[],
): NativeApiDeclaration {
  const schemaTypes = record(data.schema.types);
  const nativeTypes = record(data.native?.types);
  for (const name of Object.keys(nativeTypes))
    if (Object.hasOwn(schemaTypes, name))
      issues.push({
        path: `native.types.${name}`,
        message: `'${name}' is already declared in schema.types; a type is declared once, in schema.types if saved data uses it`,
      });
  const nativeOnly = Object.fromEntries(
    Object.entries(nativeTypes).filter(
      ([name]) => !Object.hasOwn(schemaTypes, name),
    ),
  );
  // Saved data may only use schema types: each use of a native one, and
  // what it brings along, is reported where it is.
  const sites = [
    ...Object.entries(schemaTypes).flatMap(([name, declaration]) =>
      structRefs(declaration, `schema.types.${name}.struct`),
    ),
    ...stateRefs(data.schema.state, 'schema.state'),
  ];
  const direct = new Set<string>();
  for (const { path, ref } of sites) {
    const name = baseType(ref);
    if (!Object.hasOwn(nativeOnly, name)) continue;
    direct.add(name);
    issues.push({
      path,
      message: `uses '${name}', a native type; saved data may only use schema types: move '${name}' to schema.types`,
    });
  }
  for (const [name, through] of reachedTypes([...direct], nativeOnly))
    if (through !== undefined && !direct.has(name))
      issues.push({
        path: `native.types.${name}`,
        message: `used by state (through ${through}), so it is declared in schema.types`,
      });
  // The schema's side resolves against its own types; a native type it uses
  // is reported above, so it resolves too, to report nothing twice.
  try {
    describeState(data.schema.state as SoundorSchemaState, {
      types: { ...schemaTypes, ...nativeOnly } as NativeApiDeclaration['types'],
    });
  } catch (error) {
    issues.push(...stateIssues(error));
  }
  const native = {
    ...(data.native ?? {}),
    types: { ...schemaTypes, ...nativeOnly },
  } as NativeApiDeclaration;
  const described = describeNativeApi(native);
  if (!described.ok)
    issues.push(
      ...described.issues.map((issue) => {
        const name = /^native\.types\.([^.[]+)/.exec(issue.path)?.[1];
        const schemaSide =
          name !== undefined && Object.hasOwn(schemaTypes, name);
        return {
          path: schemaSide
            ? issue.path.replace('native.types.', 'schema.types.')
            : issue.path,
          message: issue.message.replace(
            DECLARED_IN_NATIVE,
            schemaSide ? DECLARED_IN_SCHEMA : DECLARED_IN_EITHER,
          ),
        };
      }),
    );
  return native;
}

const DECLARED_IN_NATIVE =
  "a type declared in native.types, 'T[]', 'buffer<T>' or 'T?'";
const DECLARED_IN_SCHEMA = "a type declared in schema.types, 'T[]' or 'T?'";
const DECLARED_IN_EITHER =
  "a type declared in schema.types or native.types, 'T[]', 'buffer<T>' or 'T?'";

/** describeState's error, one issue per line, at the config's paths. */
function stateIssues(error: unknown): ConfigIssue[] {
  const text = error instanceof Error ? error.message : String(error);
  // The types themselves are checked with the native API, once.
  const lines = text
    .split('\n')
    .filter((line) => !line.startsWith('native.types.'));
  return lines.map((line) => {
    const match = /^(state(?:\.[^:]*)?): (.*)$/s.exec(line);
    return match === null
      ? { path: 'schema.state', message: line }
      : {
          path: `schema.${match[1]!}`,
          message: match[2]!.replace(DECLARED_IN_NATIVE, DECLARED_IN_SCHEMA),
        };
  });
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** `Band` of `Band[]?`: the declared name a reference names. */
function baseType(ref: string): string {
  return ref.replace(/(\[\]|\?)+$/, '');
}

/** The type each state field names, by its path. */
function stateRefs(
  state: unknown,
  path: string,
): { path: string; ref: string }[] {
  return Object.entries(record(state)).flatMap(([name, field]) => {
    const type = record(field)['type'];
    return typeof type === 'string'
      ? [{ path: `${path}.${name}`, ref: type }]
      : [];
  });
}

/** The type each member of a struct declaration names, by its path. */
function structRefs(
  declaration: unknown,
  path: string,
): { path: string; ref: string }[] {
  return Object.entries(record(record(declaration)['struct'])).flatMap(
    ([name, type]) =>
      typeof type === 'string' ? [{ path: `${path}.${name}`, ref: type }] : [],
  );
}

/**
 * The types of `types` that `refs` reach, directly or through their
 * members, each with the type it was reached through (undefined: directly).
 */
function reachedTypes(
  refs: readonly string[],
  types: Record<string, unknown>,
): Map<string, string | undefined> {
  const reached = new Map<string, string | undefined>();
  const visit = (ref: string, through: string | undefined) => {
    const name = baseType(ref);
    if (!Object.hasOwn(types, name) || reached.has(name)) return;
    reached.set(name, through);
    for (const member of structRefs(types[name], '')) visit(member.ref, name);
  };
  for (const ref of refs) visit(ref, undefined);
  return reached;
}

function checkUniqueIds<T>(
  items: readonly T[],
  getId: (item: T) => string,
  arrayName: string,
  label: string,
  issues: ConfigIssue[],
): void {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    const id = getId(item);
    if (seen.has(id)) {
      issues.push({
        path: `${arrayName}[${i}].id`,
        message: `duplicate ${label} id '${id}'; every ${label} id must be unique`,
      });
    }
    seen.add(id);
  });
}

/** Builds a canonical config so identical input always yields identical output. */
function normalize(
  data: ConfigData,
  parameters: ResolvedParameter[],
  native: NativeApiDeclaration,
): ResolvedSoundorConfig {
  const groups = data.schema.parameterGroups;
  const { types = {}, ...api } = native;
  return {
    schemaVersion: data.schema.version,
    plugin: {
      ...structuredClone(data.plugin),
      id: data.plugin.id,
      name: data.plugin.name.trim(),
      version: data.plugin.version,
    },
    midi: { ...data.midi },
    ...(data.userPresets === undefined
      ? {}
      : {
          userPresets: {
            extension: data.userPresets.extension ?? '.preset.json',
          },
        }),
    ...(data.audio === undefined
      ? data.plugin.kind === 'midiEffect'
        ? { audio: { buses: {}, layouts: { midi: {} }, defaultLayout: 'midi' } }
        : {}
      : { audio: structuredClone(data.audio) }),
    ...(groups === undefined
      ? {}
      : { parameterGroups: structuredClone(groups) }),
    ...(data.env === undefined ? {} : { env: structuredClone(data.env) }),
    editor: { ...resolveEditor(data.editor) },
    runtimes: data.runtimes.map((runtime) => ({
      id: runtime.id,
      options: runtime.options ?? {},
      runtime: runtime.runtime,
    })),
    parameters,
    state: structuredClone(
      data.schema.state ?? {},
    ) as ResolvedSoundorConfig['state'],
    // Validated above; a structured clone detaches it from the user's
    // object. Its types are every declared type, the schema's included.
    native: structuredClone({
      ...api,
      ...(Object.keys(types).length > 0 ? { types } : {}),
    }) as ResolvedSoundorConfig['native'],
    signing:
      data.signing?.macos?.identity !== undefined
        ? { macos: { identity: data.signing.macos.identity.trim() } }
        : {},
  };
}
