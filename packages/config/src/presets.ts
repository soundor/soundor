import {
  describeState,
  record,
  stateFieldValue,
  stateJson,
  presetMetadataIssue,
  type StateDeclarations,
  type NativeApiDeclaration,
} from '@soundor/core';
import { compileJsFunction } from '@soundor/expression/compiler/js';

import type { ConfigIssue } from './errors';
import {
  inPreset,
  semanticsInputs,
  type ResolvedParameter,
} from './parameters';

/**
 * A factory preset: values for what presets carry, the parameters (except
 * those with `preset: false` or `'reset'`, the bypass parameter and read-only
 * ones) and the state fields with `preset: true`. Omitted ones use their
 * config defaults; a load resets what is declared `preset: 'reset'` and leaves
 * everything else as it is.
 */
export interface FactoryPresetDeclaration {
  /** Stable identity, independent of the display name and program index. */
  id: string;
  /** Name shown by host program selectors and the plugin UI. */
  name: string;
  /** Plain-unit values of parameters presets carry. */
  parameters?: Readonly<Record<string, number | boolean | string>>;
  /** Values of state fields declared with `preset: true`. */
  state?: Readonly<Record<string, unknown>>;
  /**
   * The plugin's own information about the preset, as a JSON object: an
   * author, a category, tags, a description. Soundor stores and returns it
   * and gives it no meaning.
   */
  metadata?: Readonly<Record<string, unknown>>;
}

/**
 * A validated factory preset, complete over what presets carry and holding
 * nothing else.
 */
export interface ResolvedFactoryPreset {
  readonly id: string;
  readonly name: string;
  readonly parameters: Readonly<Record<string, number | boolean | string>>;
  readonly state: Readonly<Record<string, unknown>>;
  /** The declaration's metadata: `{}` without one. */
  readonly metadata: Readonly<Record<string, unknown>>;
}

export function resolvePresets(
  raw: unknown,
  parameters: readonly ResolvedParameter[],
  state: StateDeclarations | undefined,
  native: NativeApiDeclaration | undefined,
  issues: ConfigIssue[],
): ResolvedFactoryPreset[] {
  if (raw === undefined) return [];
  const fail = (path: string, message: string) =>
    issues.push({ path, message });
  if (!Array.isArray(raw)) {
    fail('presets', 'expected an array of factory presets');
    return [];
  }
  const schema = describeState(state, native);
  const ids = new Set<string>();
  return raw.flatMap((value: unknown, index) => {
    const path = `presets[${index}]`;
    if (!record(value)) {
      fail(path, 'expected a factory preset object');
      return [];
    }
    for (const key of Object.keys(value))
      if (!['id', 'name', 'parameters', 'state', 'metadata'].includes(key))
        fail(`${path}.${key}`, 'unknown preset property');
    if (
      typeof value.id !== 'string' ||
      !/^[A-Za-z][A-Za-z0-9_-]*$/.test(value.id)
    ) {
      fail(`${path}.id`, 'expected a stable preset identifier');
      return [];
    }
    if (ids.has(value.id)) fail(`${path}.id`, 'duplicate factory preset id');
    ids.add(value.id);
    if (typeof value.name !== 'string' || !value.name.trim()) {
      fail(`${path}.name`, 'expected a nonempty preset name');
      return [];
    }
    if (
      (value.parameters !== undefined && !record(value.parameters)) ||
      (value.state !== undefined && !record(value.state))
    ) {
      fail(path, 'parameters and state must be objects');
      return [];
    }
    let metadata: Record<string, unknown> = {};
    if (value.metadata !== undefined) {
      const issue = presetMetadataIssue(value.metadata);
      if (issue) fail(`${path}.metadata`, issue);
      else
        metadata = JSON.parse(JSON.stringify(value.metadata)) as Record<
          string,
          unknown
        >;
    }
    const supplied = value.parameters as Record<string, unknown> | undefined;
    const fields = value.state as Record<string, unknown> | undefined;
    const values: Record<string, number | boolean | string> = {};
    for (const key of Object.keys(supplied ?? {})) {
      const parameter = parameters.find((p) => p.id === key);
      const at = `${path}.parameters.${key}`;
      if (!parameter) fail(at, 'expected a declared parameter');
      else if (parameter.access === 'readOnly')
        fail(at, 'a read-only parameter is never in presets');
      else if (parameter.role === 'bypass')
        fail(at, 'the bypass parameter is never in presets');
      else if (parameter.preset !== undefined)
        fail(
          at,
          `'${key}' declares preset: ${parameter.preset === 'reset' ? "'reset'" : 'false'}, so presets do not carry it`,
        );
    }
    for (const p of parameters.filter(inPreset)) {
      const v =
        supplied && Object.hasOwn(supplied, p.id) ? supplied[p.id] : p.default;
      const valid =
        p.type === 'boolean'
          ? typeof v === 'boolean'
          : p.type === 'choice'
            ? p.options.some((o) => o.value === v)
            : typeof v === 'number' &&
              Number.isFinite(v) &&
              v >= p.min &&
              v <= p.max &&
              (p.type === 'float32' || Number.isInteger(v));
      if (!valid) {
        fail(`${path}.parameters.${p.id}`, 'invalid preset parameter value');
        continue;
      }
      if (typeof v === 'number') {
        const constrained = compileJsFunction(
          p.semantics.constrain,
          semanticsInputs(p.semantics.valueType).constrain,
        )(v) as number;
        const canonical = p.type === 'float32' ? Math.fround(v) : v;
        if (constrained !== canonical) {
          fail(
            `${path}.parameters.${p.id}`,
            'preset parameter value must lie on its declared step grid',
          );
          continue;
        }
        values[p.id] = canonical;
      } else values[p.id] = v as boolean | string;
    }
    for (const key of Object.keys(fields ?? {})) {
      const field = schema.fields.find((f) => f.name === key);
      if (!field)
        fail(`${path}.state.${key}`, 'unknown persistent state field');
      else if (field.preset !== true)
        fail(
          `${path}.state.${key}`,
          `presets carry only state declared with preset: true, which '${key}' is not`,
        );
    }
    const persistent: Record<string, unknown> = {};
    for (const field of schema.fields.filter((f) => f.preset === true)) {
      try {
        persistent[field.name] = stateFieldValue(
          schema,
          field,
          fields && Object.hasOwn(fields, field.name)
            ? fields[field.name]
            : field.default,
          `${path}.state.${field.name}`,
        );
      } catch (error) {
        fail(`${path}.state.${field.name}`, String(error));
      }
    }
    try {
      stateJson({ version: 1, parameters: values, state: persistent });
    } catch (error) {
      fail(path, String(error));
    }
    return [
      {
        id: value.id,
        name: value.name.trim(),
        parameters: values,
        state: persistent,
        metadata,
      },
    ];
  });
}
