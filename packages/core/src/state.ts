import { StateHistory, type HistoryOptions } from './history';
export * from './history';
/** Portable persistent values and the versioned Soundor snapshot wire format. */
import {
  describeNativeApi,
  holdsPreset,
  type NativeApiDeclaration,
  type NativeApiModel,
  type NativeType,
} from './native-api';
import { resolveSetter, type ValueOrUpdater } from './setter';

export { resolveSetter, type ValueOrUpdater } from './setter';

/**
 * What presets do with a parameter or a state field: `true` carries its
 * value (saved in presets, written by a load), `false` leaves it alone, and
 * `'reset'` is not carried either, but every preset load sets it back to its
 * declared default, once. Restoring a project does so too for instance and
 * editor state, which it has no value for.
 */
export type PresetBehavior = boolean | 'reset';

/**
 * How long a state field keeps its value: `'persistent'` is saved with the
 * host's project, `'instance'` lasts as long as the plugin instance, and
 * `'editor'` as long as an editor is open (from the first that opens to the
 * last that closes, which sets it back to its default).
 */
export type StateLifetime = 'persistent' | 'instance' | 'editor';

/** The lifetimes and preset behaviors that go together: presets carry persistent state only. */
export type StatePolicy =
  | {
      /** How long the field keeps its value. Defaults to `'persistent'`. */
      readonly lifetime?: 'persistent';
      /**
       * What presets do with the field. Defaults to `false`: state is the
       * plugin's own (view settings, A/B slots), and a preset load leaves it
       * alone. `true` is for sound-defining data that fixed parameters
       * cannot hold, such as a pattern, a curve or a table; `'reset'` sets
       * the field back to its default at each preset load.
       */
      readonly preset?: PresetBehavior;
    }
  | {
      /** How long the field keeps its value: never saved, with the project or in presets. */
      readonly lifetime: 'instance' | 'editor';
      /**
       * Whether a preset load, and a project restored into the instance, set
       * the field back to its default. Defaults to `false`.
       */
      readonly preset?: false | 'reset';
    };

export type StateDeclaration = StatePolicy & {
  readonly type: string;
  readonly default: unknown;
  /**
   * Whether the Rust audio processor reads this field (`ctx.state`). A field
   * the processor reads is a number, a boolean, an enum, or an array of them
   * with a `maxLength`. Defaults to `false`.
   */
  readonly audio?: boolean;
  /**
   * For an array: the most elements it holds, which every value is checked
   * against. Required for an array the processor reads (`audio: true`),
   * whose storage is allocated for it.
   */
  readonly maxLength?: number;
};
export type StateDeclarations = Readonly<Record<string, StateDeclaration>>;
export interface StateField {
  readonly name: string;
  readonly type: NativeType;
  readonly default: unknown;
  /** The audio processor reads it (`audio: true`). */
  readonly audio?: boolean;
  /** An array's capacity (`maxLength`). */
  readonly maxLength?: number;
  /** Presets carry it (`true`) or set it back to its default; absent, they leave it alone. */
  readonly preset?: true | 'reset';
  /** How long it keeps its value, when it is not persistent. */
  readonly lifetime?: 'instance' | 'editor';
}
/** Whether documents save the field: not when it is instance or editor state. */
export function persistentField(field: StateField): boolean {
  return field.lifetime === undefined;
}
export interface StateSchema {
  readonly fields: readonly StateField[];
  readonly types: NativeApiModel['types'];
  /**
   * What a `preset` value holds, which a running plugin's {@link StateStore}
   * is told ({@link StateStore.carry}). Without it, as in a config, there
   * are no such values: only null and empty arrays of them.
   */
  readonly contents?: PresetContents;
}
/** What presets carry besides the state fields declared `preset: true`. */
export interface PresetContents {
  /** The schema's version, which values are stamped with. */
  readonly schema: number;
  /** The parameters presets carry, in the config's order. */
  readonly parameters: readonly RestorableParameter[];
}
/** The schema of the state fields presets carry. */
export function presetSchema(schema: StateSchema): StateSchema {
  return { ...schema, fields: schema.fields.filter((f) => f.preset === true) };
}
export type StateValue<
  Ref extends string,
  Types extends NonNullable<NativeApiDeclaration['types']>,
> = Ref extends `${infer T}?`
  ? StateValue<T, Types> | null
  : Ref extends `${infer T}[]`
    ? StateValue<T, Types>[]
    : Ref extends 'boolean'
      ? boolean
      : Ref extends 'string'
        ? string
        : Ref extends 'preset'
          ? never // A config has no preset value to write: null, or [].
          : Ref extends 'int64' | 'uint64'
            ? bigint
            : Ref extends
                  | 'int8'
                  | 'uint8'
                  | 'int16'
                  | 'uint16'
                  | 'int32'
                  | 'uint32'
                  | 'float32'
                  | 'float64'
              ? number
              : Ref extends keyof Types
                ? Types[Ref] extends {
                    readonly struct: infer S extends Readonly<
                      Record<string, string>
                    >;
                  }
                  ? { -readonly [K in keyof S]: StateValue<S[K], Types> }
                  : Types[Ref] extends { readonly enum: readonly (infer E)[] }
                    ? E
                    : never
                : never;
export type CheckedState<
  S extends StateDeclarations,
  N extends NativeApiDeclaration,
> = {
  readonly [K in keyof S]: {
    readonly type: S[K]['type'];
    readonly default: StateValue<S[K]['type'], NonNullable<N['types']>>;
    readonly audio?: boolean;
    readonly maxLength?: number;
  } & StatePolicy;
};
export const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;
/** The most elements an array in state may hold. */
const MAX_COLLECTION_LENGTH = 100_000;
/** The most elements a state array's `maxLength` may declare. */
export const MAX_STATE_ARRAY_LENGTH = 1 << 20;
/**
 * What a document holds: a whole instance (`project`, what hosts save in
 * their projects and their own presets) or one of the plugin's presets
 * (`preset`, only what presets carry).
 */
export type SoundorDocumentKind = 'project' | 'preset';

/** The plugin that wrote a document, and its release. */
export interface SoundorDocumentPlugin {
  readonly id: string;
  readonly version: string;
}

/** Where a preset comes from: the config (`factory`) or the user's files (`user`). */
export type PresetSource = 'factory' | 'user';

/** The selection as a saved document holds it (`"preset"`). */
export interface SavedPresetSelection {
  readonly source: PresetSource;
  readonly id: string;
  readonly name: string;
}

/**
 * A saved document's `"preset"` member: the selection, null for none, or
 * undefined when it has none or one this version cannot read (an older
 * document, whose selection is inferred).
 */
export function savedPresetSelection(
  value: unknown,
): SavedPresetSelection | null | undefined {
  if (value === null) return null;
  if (
    !record(value) ||
    (value.source !== 'factory' && value.source !== 'user') ||
    typeof value.id !== 'string' ||
    value.id === '' ||
    typeof value.name !== 'string'
  )
    return undefined;
  return Object.freeze({
    source: value.source,
    id: value.id,
    name: value.name,
  });
}

/**
 * A value of the `preset` type: a copy of what presets carry, as the preset
 * document it is saved as. In a running plugin it is complete, and of the
 * plugin's own schema version.
 */
export interface PresetValue {
  readonly version: 1;
  readonly kind: 'preset';
  /** The schema version its ids are of. */
  readonly schema: number;
  /** The preset that was selected, null for none. */
  readonly preset: SavedPresetSelection | null;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly state: Readonly<Record<string, unknown>>;
}

export interface SoundorSnapshot {
  readonly version: 1;
  /** `project` for a document without one, as every older one. */
  readonly kind?: SoundorDocumentKind;
  /**
   * The version of the plugin's schema the document was written with
   * (`schema.version`): 1 for a document without one, as every document
   * saved before versions were.
   */
  readonly schema: number;
  /** The plugin and the release that wrote it, when it says. */
  readonly plugin?: SoundorDocumentPlugin;
  /**
   * A project's selected preset (`{ source, id, name }`, null for none).
   * Absent from documents written before the selection was saved, and
   * from preset documents.
   */
  readonly preset?: unknown;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly state: Readonly<Record<string, unknown>>;
}

/**
 * A saved snapshot as a document holds it, before reading: a document
 * written before schema versions has no `schema` (version 1).
 */
export type SoundorDocument = Omit<SoundorSnapshot, 'schema'> & {
  readonly schema?: number;
};

export function describeState(
  declaration: StateDeclarations = {},
  native?: NativeApiDeclaration,
): StateSchema {
  if (!record(declaration)) throw new TypeError('state: expected an object');
  const refs: Record<string, string> = {};
  for (const [name, field] of Object.entries(declaration).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    if (
      [
        'onRestored',
        'lastRestore',
        'constructor',
        'store',
        'storage',
        'snapshot',
        'prepare',
        'apply',
      ].includes(name)
    )
      throw new TypeError(`state.${name}: reserved state field name`);
    if (
      !record(field) ||
      typeof field.type !== 'string' ||
      !Object.hasOwn(field, 'default')
    )
      throw new TypeError(`state.${name}: requires type and default`);
    const unknown = Object.keys(field).find(
      (k) =>
        ![
          'type',
          'default',
          'audio',
          'maxLength',
          'preset',
          'lifetime',
        ].includes(k),
    );
    if (unknown !== undefined)
      throw new TypeError(
        `state.${name}: unknown declaration property '${unknown}'${
          unknown === 'automatable' || unknown === 'access'
            ? ' (state is never automated: declare a parameter)'
            : ''
        }`,
      );
    if (field.audio !== undefined && typeof field.audio !== 'boolean')
      throw new TypeError(`state.${name}.audio: expected a boolean`);
    const { preset, lifetime } = field as Record<string, unknown>;
    if (
      preset !== undefined &&
      typeof preset !== 'boolean' &&
      preset !== 'reset'
    )
      throw new TypeError(
        `state.${name}.preset: expected true, false or 'reset'`,
      );
    if (
      lifetime !== undefined &&
      lifetime !== 'persistent' &&
      lifetime !== 'instance' &&
      lifetime !== 'editor'
    )
      throw new TypeError(
        `state.${name}.lifetime: expected 'persistent', 'instance' or 'editor'`,
      );
    if (preset === true && lifetime !== undefined && lifetime !== 'persistent')
      throw new TypeError(
        `state.${name}.preset: presets carry persistent state only, and this field's lifetime is '${lifetime}': use false or 'reset'`,
      );
    if (
      field.maxLength !== undefined &&
      (typeof field.maxLength !== 'number' ||
        !Number.isInteger(field.maxLength) ||
        field.maxLength < 1 ||
        field.maxLength > MAX_STATE_ARRAY_LENGTH)
    )
      throw new TypeError(
        `state.${name}.maxLength: expected an integer from 1 to ${MAX_STATE_ARRAY_LENGTH}`,
      );
    refs[name] = field.type;
  }
  // Resolve references through exactly the native registry and parser.
  const result = describeNativeApi(
    {
      types: native?.types,
      methods: { stateFields: { args: refs } },
    },
    'native',
    { presets: true },
  );
  if (!result.ok)
    throw new TypeError(
      result.issues
        .map(
          (i) =>
            `${i.path.replace('native.methods.stateFields.args', 'state')}: ${i.message}`,
        )
        .join('\n'),
    );
  const schema: StateSchema = {
    fields: result.model.methods[0]!.args.map((f) => {
      const { audio, maxLength, preset, lifetime } = declaration[f.name]!;
      return {
        ...f,
        default: declaration[f.name]!.default,
        ...(audio === true ? { audio } : {}),
        ...(maxLength !== undefined ? { maxLength } : {}),
        ...(preset === true || preset === 'reset' ? { preset } : {}),
        ...(lifetime === 'instance' || lifetime === 'editor'
          ? { lifetime }
          : {}),
      };
    }),
    types: result.model.types,
  };
  const used = new Set<string>();
  const visit = (type: NativeType): void => {
    if (type.kind === 'void' || type.kind === 'buffer')
      throw new TypeError('state: buffers and void are not persistent types');
    if (type.kind === 'nullable') visit(type.inner);
    if (type.kind === 'array') visit(type.element);
    if (type.kind === 'declared' && !used.has(type.name)) {
      used.add(type.name);
      const decl = schema.types.find((t) => t.name === type.name)!;
      if (decl.kind === 'struct') decl.fields.forEach((f) => visit(f.type));
    }
  };
  schema.fields.forEach((f) => visit(f.type));
  for (const f of schema.fields) {
    if (f.maxLength !== undefined && f.type.kind !== 'array')
      throw new TypeError(
        `state.${f.name}.maxLength: only an array has a maxLength`,
      );
    if (f.preset === true && holdsPreset(schema.types, f.type))
      throw new TypeError(
        `state.${f.name}.preset: the field holds presets, which presets cannot carry: use false or 'reset'`,
      );
    if (f.audio === true) checkAudioField(schema, f);
  }
  const resolved: StateSchema = {
    ...schema,
    types: schema.types.filter((t) => used.has(t.name)),
    fields: schema.fields.map((f) => ({
      ...f,
      default: stateFieldValue(schema, f, f.default, `state.${f.name}.default`),
    })),
  };
  const size = describeAudioState(resolved).size;
  if (size > MAX_SNAPSHOT_BYTES)
    throw new TypeError(
      `state: the fields the audio processor reads take ${size} bytes, more than ${MAX_SNAPSHOT_BYTES}`,
    );
  return resolved;
}

/**
 * The numbers and booleans a field the audio processor reads may hold. An
 * enum is held as its value's index, a `uint32`.
 */
export const AUDIO_STATE_ELEMENTS = [
  'boolean',
  'int8',
  'uint8',
  'int16',
  'uint16',
  'int32',
  'uint32',
  'int64',
  'uint64',
  'float32',
  'float64',
] as const;
export type AudioStateElement = (typeof AUDIO_STATE_ELEMENTS)[number];

/** An enum the audio processor reads: its snapshot holds a value's index. */
export interface AudioStateEnum {
  /** Its name in `types`. */
  readonly name: string;
  /** Its values, in the config's order. */
  readonly values: readonly string[];
}

interface AudioElement {
  readonly element: AudioStateElement;
  readonly enum?: AudioStateEnum;
}

function audioElement(
  schema: StateSchema,
  type: NativeType,
): AudioElement | undefined {
  if (type.kind === 'declared') {
    const declared = schema.types.find((t) => t.name === type.name);
    return declared?.kind === 'enum'
      ? {
          element: 'uint32',
          enum: { name: declared.name, values: declared.values },
        }
      : undefined;
  }
  return type.kind === 'primitive' &&
    (AUDIO_STATE_ELEMENTS as readonly string[]).includes(type.name)
    ? { element: type.name as AudioStateElement }
    : undefined;
}

function checkAudioField(schema: StateSchema, field: StateField): void {
  const path = `state.${field.name}`;
  const supported = `the audio processor reads a number or boolean (${AUDIO_STATE_ELEMENTS.join(', ')}), an enum, or an array of them with a maxLength`;
  if (field.type.kind === 'array') {
    if (audioElement(schema, field.type.element) === undefined)
      throw new TypeError(
        `${path}: '${typeName(field.type)}' cannot be audio state; ${supported}`,
      );
    if (field.maxLength === undefined)
      throw new TypeError(
        `${path}: an array the audio processor reads needs maxLength, the most elements it holds: its storage is allocated for it`,
      );
    return;
  }
  if (audioElement(schema, field.type) === undefined)
    throw new TypeError(
      `${path}: '${typeName(field.type)}' cannot be audio state; ${supported}`,
    );
}

function typeName(type: NativeType): string {
  switch (type.kind) {
    case 'primitive':
      return type.name;
    case 'declared':
      return type.name;
    case 'array':
      return `${typeName(type.element)}[]`;
    case 'preset':
      return 'preset';
    case 'nullable':
      return `${typeName(type.inner)}?`;
    default:
      return type.kind;
  }
}

/** One field of the audio processor's state, where its binary snapshot holds it. */
export type AudioStateField =
  | {
      readonly name: string;
      readonly kind: 'value';
      readonly element: AudioStateElement;
      /** Set for an enum, whose element is its value's index. */
      readonly enum?: AudioStateEnum;
      /** Where the value is. */
      readonly offset: number;
      readonly default: number | bigint | boolean;
    }
  | {
      readonly name: string;
      readonly kind: 'array';
      readonly element: AudioStateElement;
      /** Set for an array of an enum, whose elements are its values' indices. */
      readonly enum?: AudioStateEnum;
      readonly maxLength: number;
      /** Where the array is: its length, a uint32, then its elements. */
      readonly offset: number;
      /** Where its elements start. */
      readonly dataOffset: number;
      readonly default: readonly (number | bigint | boolean)[];
    };

/**
 * The state the audio processor reads, as one binary snapshot: the
 * `audio: true` fields in name order, laid out as a C struct (Rust's
 * `#[repr(C)]`), each array a struct of its length (uint32) and `maxLength`
 * elements. Every runtime writes it, and the Rust SDK reads it, with this
 * layout.
 */
export interface AudioStateLayout {
  readonly fields: readonly AudioStateField[];
  /** The snapshot's size in bytes, a multiple of `align`; 0 without fields. */
  readonly size: number;
  readonly align: number;
}

/** Bytes per element, which is also its alignment. */
export const AUDIO_STATE_ELEMENT_SIZE: Readonly<
  Record<AudioStateElement, number>
> = {
  boolean: 1,
  int8: 1,
  uint8: 1,
  int16: 2,
  uint16: 2,
  int32: 4,
  uint32: 4,
  int64: 8,
  uint64: 8,
  float32: 4,
  float64: 8,
};

const roundUp = (value: number, align: number) =>
  Math.ceil(value / align) * align;

export function describeAudioState(schema: StateSchema): AudioStateLayout {
  const fields: AudioStateField[] = [];
  let offset = 0;
  let align = 1;
  for (const field of schema.fields) {
    if (field.audio !== true) continue;
    if (field.type.kind === 'array') {
      const held = audioElement(schema, field.type.element)!;
      const { element } = held;
      const size = AUDIO_STATE_ELEMENT_SIZE[element];
      const arrayAlign = Math.max(4, size);
      const maxLength = field.maxLength!;
      offset = roundUp(offset, arrayAlign);
      const dataOffset = offset + roundUp(4, size);
      fields.push({
        name: field.name,
        kind: 'array',
        ...held,
        maxLength,
        offset,
        dataOffset,
        default: (field.default as readonly unknown[]).map((value) =>
          heldValue(held.enum, value),
        ),
      });
      offset = roundUp(dataOffset + size * maxLength, arrayAlign);
      align = Math.max(align, arrayAlign);
    } else {
      const held = audioElement(schema, field.type)!;
      const { element } = held;
      const size = AUDIO_STATE_ELEMENT_SIZE[element];
      offset = roundUp(offset, size);
      fields.push({
        name: field.name,
        kind: 'value',
        ...held,
        offset,
        default: heldValue(held.enum, field.default),
      });
      offset += size;
      align = Math.max(align, size);
    }
  }
  return { fields, size: roundUp(offset, align), align };
}

/** A state value as the snapshot holds it: an enum's as its index. */
function heldValue(
  type: AudioStateEnum | undefined,
  value: unknown,
): number | bigint | boolean {
  if (type === undefined) return value as number | bigint | boolean;
  const index = type.values.indexOf(value as string);
  // The processor would read any other index as no value of its enum.
  if (index < 0)
    throw new TypeError(`${String(value)} is not a value of ${type.name}`);
  return index;
}

/**
 * Writes `values` (a field name to its value, as the store holds them) into
 * `bytes`, the snapshot `layout` describes. An array's elements past its
 * length are left as they are.
 */
export function writeAudioState(
  layout: AudioStateLayout,
  values: Readonly<Record<string, unknown>>,
  bytes: DataView,
): void {
  for (const field of layout.fields) {
    const value = values[field.name];
    if (field.kind === 'value') {
      writeElement(
        bytes,
        field.offset,
        field.element,
        heldValue(field.enum, value),
      );
      continue;
    }
    const items = value as readonly unknown[];
    const length = Math.min(items.length, field.maxLength);
    bytes.setUint32(field.offset, length, true);
    const size = AUDIO_STATE_ELEMENT_SIZE[field.element];
    for (let index = 0; index < length; index++)
      writeElement(
        bytes,
        field.dataOffset + index * size,
        field.element,
        heldValue(field.enum, items[index]),
      );
  }
}

function writeElement(
  bytes: DataView,
  offset: number,
  element: AudioStateElement,
  value: unknown,
): void {
  switch (element) {
    case 'boolean':
      return bytes.setUint8(offset, value === true ? 1 : 0);
    case 'int8':
      return bytes.setInt8(offset, value as number);
    case 'uint8':
      return bytes.setUint8(offset, value as number);
    case 'int16':
      return bytes.setInt16(offset, value as number, true);
    case 'uint16':
      return bytes.setUint16(offset, value as number, true);
    case 'int32':
      return bytes.setInt32(offset, value as number, true);
    case 'uint32':
      return bytes.setUint32(offset, value as number, true);
    case 'int64':
      return bytes.setBigInt64(offset, value as bigint, true);
    case 'uint64':
      return bytes.setBigUint64(offset, value as bigint, true);
    case 'float32':
      return bytes.setFloat32(offset, value as number, true);
    case 'float64':
      return bytes.setFloat64(offset, value as number, true);
  }
}

/**
 * A field's value, validated and detached as {@link stateValue} does, and
 * checked against the field's `maxLength`.
 */
export function stateFieldValue(
  schema: StateSchema,
  field: StateField,
  value: unknown,
  path: string,
  wire = false,
): unknown {
  const checked = stateValue(schema, field.type, value, path, wire);
  if (
    field.maxLength !== undefined &&
    Array.isArray(checked) &&
    checked.length > field.maxLength
  )
    throw new RangeError(
      `${path}: ${checked.length} elements, more than its maxLength of ${field.maxLength}`,
    );
  return checked;
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate and detach a value. int64/uint64 use decimal strings on the wire. */
export function stateValue(
  schema: StateSchema,
  type: NativeType,
  value: unknown,
  path: string,
  wire = false,
  depth = 0,
  // Every value takes a byte or more of the snapshot it is saved in.
  budget = { left: MAX_SNAPSHOT_BYTES },
): unknown {
  if (depth > 64 || --budget.left < 0)
    throw new RangeError(`${path}: state value exceeds resource limits`);
  const fail = (): never => {
    throw new TypeError(
      `${path}: invalid ${type.kind === 'primitive' ? type.name : type.kind} value`,
    );
  };
  const child = (t: NativeType, v: unknown, p: string) =>
    stateValue(schema, t, v, p, wire, depth + 1, budget);
  switch (type.kind) {
    case 'preset':
      return presetValue(schema, value, path, wire);
    case 'nullable':
      return value === null ? null : child(type.inner, value, path);
    case 'array':
      if (!Array.isArray(value) || value.length > MAX_COLLECTION_LENGTH)
        return fail();
      return Object.freeze(
        Array.from(value, (v, i) => child(type.element, v, `${path}[${i}]`)),
      );
    case 'declared': {
      const decl = schema.types.find((t) => t.name === type.name)!;
      if (decl.kind === 'enum')
        return typeof value === 'string' && decl.values.includes(value)
          ? value
          : fail();
      if (!record(value)) return fail();
      const object = value;
      if (
        Object.keys(object).length !== decl.fields.length ||
        decl.fields.some((f) => !Object.hasOwn(object, f.name))
      )
        return fail();
      return Object.freeze(
        Object.fromEntries(
          decl.fields.map((f) => [
            f.name,
            child(f.type, object[f.name], `${path}.${f.name}`),
          ]),
        ),
      );
    }
    case 'primitive': {
      const name = type.name;
      if (name === 'boolean')
        return typeof value === 'boolean' ? value : fail();
      if (name === 'string')
        return typeof value === 'string' &&
          !value.includes('\0') &&
          !Array.from(value).some((c) => {
            const n = c.codePointAt(0)!;
            return n >= 0xd800 && n <= 0xdfff;
          }) &&
          value.length <= MAX_SNAPSHOT_BYTES
          ? value
          : fail();
      if (name === 'int64' || name === 'uint64') {
        if (
          wire &&
          typeof value === 'string' &&
          /^-?(0|[1-9][0-9]*)$/.test(value) &&
          value.length <= 21
        )
          value = BigInt(value);
        if (
          typeof value !== 'bigint' ||
          (name === 'int64'
            ? value < -(1n << 63n) || value >= 1n << 63n
            : value < 0n || value >= 1n << 64n)
        )
          return fail();
        return value;
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail();
      if (name === 'float64') return Object.is(value, -0) ? 0 : value;
      if (name === 'float32')
        return Number.isFinite(Math.fround(value))
          ? Math.fround(value) || 0
          : fail();
      const unsigned = name.startsWith('u');
      const bits = Number(name.replace(/\D/g, ''));
      const min = unsigned ? 0 : -(2 ** (bits - 1));
      const max = unsigned ? 2 ** bits - 1 : 2 ** (bits - 1) - 1;
      return Number.isInteger(value) && value >= min && value <= max
        ? value || 0
        : fail();
    }
    default:
      throw new TypeError(
        `${path}: buffers and void are not persistent state types`,
      );
  }
}

/**
 * A `preset` value, validated and detached. What it lacks takes its default,
 * as a load gives it, and numbers go to the parameter's nearest legal value,
 * as setting it does; what presets do not carry is refused.
 */
function presetValue(
  schema: StateSchema,
  value: unknown,
  path: string,
  wire: boolean,
): PresetValue {
  const { contents } = schema;
  if (contents === undefined)
    throw new TypeError(
      `${path}: a preset value comes from soundor:presets, never from the config: use 'preset?' with null, or an empty array`,
    );
  const fail = (at: string, message: string): never => {
    throw new TypeError(`${path}${at}: ${message}`);
  };
  if (!record(value)) return fail('', 'expected a preset value');
  for (const key of Object.keys(value))
    if (
      !['version', 'kind', 'schema', 'preset', 'parameters', 'state'].includes(
        key,
      )
    )
      fail(`.${key}`, 'not part of a preset value');
  if ((value.version ?? 1) !== 1 || (value.kind ?? 'preset') !== 'preset')
    fail('', 'expected a preset value');
  if ((value.schema ?? contents.schema) !== contents.schema)
    fail(
      '.schema',
      `a value of schema ${String(value.schema)}, and the plugin's is ${contents.schema}`,
    );
  const preset = savedPresetSelection(value.preset ?? null);
  if (preset === undefined)
    return fail('.preset', 'expected { source, id, name } or null');
  const section = (name: 'parameters' | 'state') => {
    const values = value[name] ?? {};
    return record(values) ? values : fail(`.${name}`, 'expected an object');
  };
  const parameters = section('parameters');
  for (const id of Object.keys(parameters))
    if (!contents.parameters.some((p) => p.id === id))
      fail(`.parameters.${id}`, 'not a parameter presets carry');
  const carried = presetSchema(schema);
  const state = section('state');
  for (const name of Object.keys(state))
    if (!carried.fields.some((f) => f.name === name))
      fail(`.state.${name}`, 'not a state field presets carry');
  return Object.freeze({
    version: 1,
    kind: 'preset',
    schema: contents.schema,
    preset,
    parameters: Object.freeze(
      Object.fromEntries(
        contents.parameters.map((p) => {
          if (!Object.hasOwn(parameters, p.id)) return [p.id, p.default];
          const given = parameters[p.id];
          if (
            p.type === 'boolean'
              ? typeof given === 'boolean'
              : p.type === 'choice' &&
                p.options?.some((option) => option.value === given)
          )
            return [p.id, given];
          if (
            p.type === 'boolean' ||
            p.type === 'choice' ||
            typeof given !== 'number' ||
            !Number.isFinite(given)
          )
            return fail(`.parameters.${p.id}`, `invalid ${p.type} value`);
          return [p.id, p.constrain(given)];
        }),
      ),
    ),
    state: Object.freeze(
      Object.fromEntries(
        carried.fields.map((f) => {
          const given = Object.hasOwn(state, f.name);
          return [
            f.name,
            stateFieldValue(
              carried,
              f,
              given ? state[f.name] : f.default,
              `${path}.state.${f.name}`,
              // A manifest's defaults hold 64-bit integers as strings.
              wire || !given,
            ),
          ];
        }),
      ),
    ),
  });
}

/**
 * A `preset` value as a document holds it, read as a preset file is: what is
 * missing or unusable takes its default, the rest is repaired. Its own
 * version is not read: {@link stalePresets} are migrated before.
 */
function restorePresetValue(
  schema: StateSchema,
  value: unknown,
  path: string,
  log: RestoreLog,
): PresetValue | Rejected {
  const document = presetDocument(value);
  if (document === undefined) return new Rejected('wrong type');
  const { contents } = schema;
  if (contents === undefined)
    throw new TypeError(`${path}: this state has no preset values`);
  const values = restoreParameters(
    document.parameters,
    contents.parameters,
    log,
    `${path}.`,
  );
  return Object.freeze({
    version: 1,
    kind: 'preset',
    schema: contents.schema,
    preset: savedPresetSelection(document.preset) ?? null,
    parameters: Object.freeze(
      Object.fromEntries(
        contents.parameters.map((p, index) => [p.id, values[index]]),
      ),
    ),
    state: Object.freeze(
      restoreState(presetSchema(schema), document.state, log, `${path}.`),
    ),
  });
}

/** A saved `preset` value's envelope, or undefined when `value` is not one. */
function presetDocument(value: unknown):
  | {
      readonly schema: number;
      readonly preset: unknown;
      readonly parameters: Readonly<Record<string, unknown>>;
      readonly state: Readonly<Record<string, unknown>>;
    }
  | undefined {
  if (!record(value) || value.version !== 1 || value.kind !== 'preset')
    return undefined;
  const { schema = 1, preset, parameters = {}, state = {} } = value;
  if (
    typeof schema !== 'number' ||
    !Number.isSafeInteger(schema) ||
    schema < 1 ||
    !record(parameters) ||
    !record(state)
  )
    return undefined;
  return { schema, preset, parameters, state };
}

/** A `preset` value a document holds, written with an older schema. */
export interface StalePreset {
  /** Where it is: `state.slots[1]`. */
  readonly path: string;
  /** The schema version it was written with. */
  readonly from: number;
  /** It, as a document of its own: what `migrate` takes. */
  readonly text: string;
  /**
   * Puts what `migrate` made of it in its place in the document; throws when
   * that is not a preset document.
   */
  replace(migrated: string): void;
}

/**
 * The `preset` values in `snapshot`'s state (in a field, a list or a struct)
 * older than schema version `current`, which the plugin's `migrate` is to
 * rewrite one by one, each from its own version, after it rewrote the
 * document. `snapshot` is one {@link readSnapshot} returned: it is changed.
 */
export function stalePresets(
  snapshot: SoundorSnapshot,
  schema: StateSchema,
  current: number,
): StalePreset[] {
  const found: StalePreset[] = [];
  const visit = (
    type: NativeType,
    owner: Record<string | number, unknown>,
    key: string | number,
    path: string,
  ): void => {
    const value = owner[key];
    switch (type.kind) {
      case 'nullable':
        return visit(type.inner, owner, key, path);
      case 'array':
        if (Array.isArray(value))
          value.forEach((_, index) =>
            visit(
              type.element,
              value as unknown as Record<number, unknown>,
              index,
              `${path}[${index}]`,
            ),
          );
        return;
      case 'declared': {
        const declared = schema.types.find((t) => t.name === type.name);
        if (declared?.kind === 'struct' && record(value))
          for (const field of declared.fields)
            if (Object.hasOwn(value, field.name))
              visit(field.type, value, field.name, `${path}.${field.name}`);
        return;
      }
      case 'preset': {
        const document = presetDocument(value);
        if (document === undefined || document.schema >= current) return;
        found.push({
          path,
          from: document.schema,
          text: stateJson(value),
          replace: (migrated) => {
            readSnapshot(migrated);
            const next: unknown = JSON.parse(migrated);
            if (presetDocument(next) === undefined)
              throw new TypeError('migrate returned no preset document');
            owner[key] = next;
          },
        });
      }
    }
  };
  const state = snapshot.state as Record<string, unknown>;
  for (const field of schema.fields)
    if (persistentField(field) && Object.hasOwn(state, field.name))
      visit(field.type, state, field.name, `state.${field.name}`);
  return found;
}

export function stateJson(value: unknown): string {
  const json = JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
  if (
    json === undefined ||
    new TextEncoder().encode(json).length > MAX_SNAPSHOT_BYTES
  )
    throw new RangeError('Soundor snapshot exceeds 8 MiB');
  return json;
}
export function readSnapshot(text: string): SoundorSnapshot {
  if (new TextEncoder().encode(text).length > MAX_SNAPSHOT_BYTES)
    throw new RangeError('Soundor snapshot exceeds 8 MiB');
  let depth = 0,
    quoted = false,
    escaped = false;
  for (const c of text) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === '{' || c === '[') {
      if (++depth > 64) throw new RangeError('Soundor snapshot nesting limit');
    } else if (c === '}' || c === ']') depth--;
  }
  const v: unknown = JSON.parse(text);
  // Keys this version does not know are ignored, so later versions can add
  // to the envelope; a document that is not a Soundor snapshot is refused.
  if (
    !record(v) ||
    v.version !== 1 ||
    (v.schema !== undefined &&
      (typeof v.schema !== 'number' ||
        !Number.isSafeInteger(v.schema) ||
        v.schema < 1)) ||
    (v.kind !== undefined && v.kind !== 'project' && v.kind !== 'preset') ||
    (v.parameters !== undefined && !record(v.parameters)) ||
    (v.state !== undefined && !record(v.state))
  )
    throw new TypeError('Invalid or unsupported Soundor snapshot');
  const plugin =
    record(v.plugin) &&
    typeof v.plugin.id === 'string' &&
    typeof v.plugin.version === 'string'
      ? { id: v.plugin.id, version: v.plugin.version }
      : undefined;
  return {
    version: 1,
    kind: (v.kind as SoundorDocumentKind | undefined) ?? 'project',
    schema: (v.schema as number | undefined) ?? 1,
    ...(plugin === undefined ? {} : { plugin }),
    ...(Object.hasOwn(v, 'preset') ? { preset: v.preset } : {}),
    parameters: (v.parameters as Record<string, unknown> | undefined) ?? {},
    state: (v.state as Record<string, unknown> | undefined) ?? {},
  };
}

/**
 * A project document's envelope, in the order every runtime writes it:
 * version, kind, schema, plugin, preset, then the values.
 */
export function projectDocument(values: {
  readonly schema: number;
  readonly plugin: SoundorDocumentPlugin;
  readonly preset: unknown;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly state: Readonly<Record<string, unknown>>;
}): SoundorSnapshot {
  return {
    version: 1,
    kind: 'project',
    schema: values.schema,
    plugin: { id: values.plugin.id, version: values.plugin.version },
    preset: values.preset,
    parameters: values.parameters,
    state: values.state,
  };
}

/**
 * Why restoring a document replaced one of its values. Every runtime
 * reports the same reasons for the same document.
 */
export type RestoreReason =
  /** The document has no value for it: the default (a struct member: its zero value). */
  | 'missing'
  /** A value of another type: the default. */
  | 'wrong type'
  /** A number outside the range: clamped. */
  | 'out of range'
  /** A parameter's number between its steps: snapped. */
  | 'off the step grid'
  /** A fraction for an integer type: rounded. */
  | 'not an integer'
  /** A choice, or an enum value, no longer declared: the default. */
  | 'unknown value'
  /** An array with more elements than its `maxLength`: truncated. */
  | 'too long'
  /** A string with a NUL character or invalid Unicode: the default. */
  | 'invalid string'
  /** A `preset` value of an older schema that `migrate` failed on: read as it was saved. */
  | 'not migrated';

export interface RestoreReplacement {
  /** Where: `parameters.gain`, `state.bands[2].gain`. */
  readonly path: string;
  readonly reason: RestoreReason;
}

/**
 * What restoring a saved document did. A document that does not fit the
 * plugin's declarations loads as far as it can: each value that cannot be
 * used as it is is replaced (`replaced`), and what the plugin no longer
 * declares is dropped (`ignored`). A current document's report has both
 * empty.
 */
export interface RestoreReport {
  /** The schema version the document was written with (1 when it has none). */
  readonly savedVersion: number;
  /** The plugin's schema version (`schema.version`). */
  readonly currentVersion: number;
  /**
   * The document was written with a newer schema than the plugin's: a
   * project saved by a later release, loaded as far as this one can.
   */
  readonly newer: boolean;
  /** The plugin's Rust `migrate` function rewrote the document before it was restored. */
  readonly migrated: boolean;
  /** Why `migrate` failed, when it did: the document was restored as it was. */
  readonly migrationError?: string;
  /**
   * Saving returns the document as it was loaded, until the first edit, so
   * that what a newer release wrote survives a save in this one.
   */
  readonly preserved: boolean;
  /** Values that were clamped, snapped, rounded, truncated or defaulted. */
  readonly replaced: readonly RestoreReplacement[];
  /** Parameters, state fields and struct members the plugin does not declare, by path. */
  readonly ignored: readonly string[];
}

/** What a restore knows of versions, besides the values it replaced and ignored. */
export interface RestoreVersions {
  readonly savedVersion: number;
  readonly currentVersion: number;
  readonly migrated?: boolean;
  readonly migrationError?: string;
  readonly preserved?: boolean;
  /** The paths of the {@link stalePresets} that `migrate` failed on. */
  readonly unmigrated?: readonly string[];
}

/** A report being built: a restore's steps add to it. */
export interface RestoreLog {
  readonly replaced: RestoreReplacement[];
  readonly ignored: string[];
}

export function restoreLog(): RestoreLog {
  return { replaced: [], ignored: [] };
}

/** The finished, frozen report. */
export function restoreReport(
  log: RestoreLog,
  versions: RestoreVersions = { savedVersion: 1, currentVersion: 1 },
): RestoreReport {
  return Object.freeze({
    savedVersion: versions.savedVersion,
    currentVersion: versions.currentVersion,
    newer: versions.savedVersion > versions.currentVersion,
    migrated: versions.migrated === true,
    ...(versions.migrationError === undefined
      ? {}
      : { migrationError: versions.migrationError }),
    preserved: versions.preserved === true,
    replaced: Object.freeze(
      log.replaced.map((entry) => Object.freeze({ ...entry })),
    ),
    ignored: Object.freeze([...log.ignored]),
  });
}

/** A parameter as restore reads it: its declaration and its constraint. */
export interface RestorableParameter {
  readonly id: string;
  readonly type: string;
  /** The default, as the parameter's JavaScript value. */
  readonly default: unknown;
  readonly min?: number;
  readonly max?: number;
  /** A choice's options. */
  readonly options?: readonly { readonly value: string }[];
  /** Any finite number → the nearest legal value (the generated behavior's). */
  constrain(value: number): number;
}

/**
 * The parameters' values from a document's `parameters`, in `parameters`'
 * order, each a legal value: a missing, mistyped or unknown one is the
 * default, a number out of range is clamped and one off the step grid
 * snapped. Each such replacement, and every key no parameter has, goes in
 * `log`, its path after `prefix` (a `preset` value's own path).
 */
export function restoreParameters(
  saved: Readonly<Record<string, unknown>>,
  parameters: readonly RestorableParameter[],
  log: RestoreLog,
  prefix = '',
): unknown[] {
  const known = new Set(parameters.map((p) => p.id));
  for (const key of Object.keys(saved))
    if (!known.has(key)) log.ignored.push(`${prefix}parameters.${key}`);
  return parameters.map((p) => {
    const path = `${prefix}parameters.${p.id}`;
    const replace = (reason: RestoreReason, value: unknown = p.default) => {
      log.replaced.push({ path, reason });
      return value;
    };
    if (!Object.hasOwn(saved, p.id)) return replace('missing');
    const value = saved[p.id];
    if (p.type === 'boolean')
      return typeof value === 'boolean' ? value : replace('wrong type');
    if (p.type === 'choice') {
      if (typeof value !== 'string') return replace('wrong type');
      return p.options?.some((o) => o.value === value)
        ? value
        : replace('unknown value');
    }
    if (typeof value !== 'number' || !Number.isFinite(value))
      return replace('wrong type');
    const constrained = p.constrain(value);
    if (value < (p.min ?? -Infinity) || value > (p.max ?? Infinity))
      return replace('out of range', constrained);
    // A float32 parameter's value as it is held: a document written with
    // more digits than a float32 has is on the grid.
    const held = p.type === 'float32' ? Math.fround(value) : value;
    return p.constrain(held) === held
      ? constrained
      : replace('off the step grid', constrained);
  });
}

/**
 * Persistent state from a document's `state`, every persistent field a valid
 * value. Instance and editor state
 * is not a document's: a value an older one has for it is ignored, as one
 * the schema does not declare. A missing or unusable field is
 * its default, and inside a value, a missing or unusable struct member or
 * array element is its type's zero value (false, 0, '', an enum's first
 * value, null, [], a struct of zero values). Numbers out of range are
 * clamped, fractions for integer types rounded, arrays longer than their
 * `maxLength` truncated. Each such replacement, and every field and struct
 * member the schema does not declare, goes in `log`, its path after `prefix`
 * (a `preset` value's own path). Only a value over the resource limits throws.
 */
export function restoreState(
  schema: StateSchema,
  saved: Readonly<Record<string, unknown>>,
  log: RestoreLog,
  prefix = '',
): Record<string, unknown> {
  const fields = schema.fields.filter(persistentField);
  const known = new Set(fields.map((f) => f.name));
  for (const key of Object.keys(saved))
    if (!known.has(key)) log.ignored.push(`${prefix}state.${key}`);
  const budget = { left: MAX_SNAPSHOT_BYTES };
  return Object.fromEntries(
    fields.map((field) => {
      const path = `${prefix}state.${field.name}`;
      const fallback = () =>
        stateFieldValue(schema, field, field.default, path, true);
      if (!Object.hasOwn(saved, field.name)) {
        log.replaced.push({ path, reason: 'missing' });
        return [field.name, fallback()];
      }
      const value = repairValue(
        schema,
        field.type,
        saved[field.name],
        path,
        log,
        0,
        budget,
      );
      if (value instanceof Rejected) {
        log.replaced.push({ path, reason: value.reason });
        return [field.name, fallback()];
      }
      if (
        field.maxLength !== undefined &&
        Array.isArray(value) &&
        value.length > field.maxLength
      ) {
        log.replaced.push({ path, reason: 'too long' });
        return [field.name, Object.freeze(value.slice(0, field.maxLength))];
      }
      return [field.name, value];
    }),
  );
}

/** A value that cannot be used at its place, and why. */
class Rejected {
  constructor(readonly reason: RestoreReason) {}
}

const FLOAT32_MAX = 3.4028234663852886e38;
const DECIMAL = /^-?(0|[1-9][0-9]*)$/;

function repairValue(
  schema: StateSchema,
  type: NativeType,
  value: unknown,
  path: string,
  log: RestoreLog,
  depth: number,
  budget: { left: number },
): unknown {
  if (depth > 64 || --budget.left < 0)
    throw new RangeError(`${path}: state value exceeds resource limits`);
  const child = (t: NativeType, v: unknown, p: string) => {
    const repaired = repairValue(schema, t, v, p, log, depth + 1, budget);
    if (!(repaired instanceof Rejected)) return repaired;
    log.replaced.push({ path: p, reason: repaired.reason });
    return zeroValue(schema, t);
  };
  switch (type.kind) {
    case 'preset':
      return restorePresetValue(schema, value, path, log);
    case 'nullable':
      return value === null
        ? null
        : repairValue(schema, type.inner, value, path, log, depth, budget);
    case 'array':
      if (!Array.isArray(value)) return new Rejected('wrong type');
      if (value.length > MAX_COLLECTION_LENGTH)
        throw new RangeError(`${path}: state value exceeds resource limits`);
      return Object.freeze(
        Array.from(value, (v, i) => child(type.element, v, `${path}[${i}]`)),
      );
    case 'declared': {
      const decl = schema.types.find((t) => t.name === type.name)!;
      if (decl.kind === 'enum') {
        if (typeof value !== 'string') return new Rejected('wrong type');
        return decl.values.includes(value)
          ? value
          : new Rejected('unknown value');
      }
      if (!record(value)) return new Rejected('wrong type');
      const object = value;
      for (const key of Object.keys(object))
        if (!decl.fields.some((f) => f.name === key))
          log.ignored.push(`${path}.${key}`);
      return Object.freeze(
        Object.fromEntries(
          decl.fields.map((f) => {
            const at = `${path}.${f.name}`;
            if (Object.hasOwn(object, f.name))
              return [f.name, child(f.type, object[f.name], at)];
            log.replaced.push({ path: at, reason: 'missing' });
            return [f.name, zeroValue(schema, f.type)];
          }),
        ),
      );
    }
    case 'primitive': {
      const name = type.name;
      if (name === 'boolean')
        return typeof value === 'boolean' ? value : new Rejected('wrong type');
      if (name === 'string') {
        if (typeof value !== 'string') return new Rejected('wrong type');
        return value.includes('\0') ||
          Array.from(value).some((c) => {
            const n = c.codePointAt(0)!;
            return n >= 0xd800 && n <= 0xdfff;
          })
          ? new Rejected('invalid string')
          : value;
      }
      if (name === 'int64' || name === 'uint64') {
        if (typeof value === 'bigint') value = value.toString();
        if (typeof value !== 'string' || !DECIMAL.test(value) || value === '-0')
          return new Rejected('wrong type');
        const min = name === 'int64' ? -(1n << 63n) : 0n;
        const max = name === 'int64' ? (1n << 63n) - 1n : (1n << 64n) - 1n;
        // More digits than any 64-bit integer has: out of range, by its sign.
        const parsed =
          value.length > 21
            ? value.startsWith('-')
              ? min - 1n
              : max + 1n
            : BigInt(value);
        if (parsed >= min && parsed <= max) return parsed;
        log.replaced.push({ path, reason: 'out of range' });
        return parsed < min ? min : max;
      }
      if (typeof value !== 'number' || !Number.isFinite(value))
        return new Rejected('wrong type');
      if (name === 'float64') return value || 0;
      if (name === 'float32') {
        const narrowed = Math.fround(value);
        if (Number.isFinite(narrowed)) return narrowed || 0;
        log.replaced.push({ path, reason: 'out of range' });
        return value < 0 ? -FLOAT32_MAX : FLOAT32_MAX;
      }
      const unsigned = name.startsWith('u');
      const bits = Number(name.replace(/\D/g, ''));
      const min = unsigned ? 0 : -(2 ** (bits - 1));
      const max = unsigned ? 2 ** bits - 1 : 2 ** (bits - 1) - 1;
      // Half up, as every runtime rounds: floor(x + 0.5).
      const rounded = Number.isInteger(value) ? value : Math.floor(value + 0.5);
      const clamped = Math.min(max, Math.max(min, rounded));
      if (clamped !== rounded)
        log.replaced.push({ path, reason: 'out of range' });
      else if (rounded !== value)
        log.replaced.push({ path, reason: 'not an integer' });
      return clamped || 0;
    }
    default:
      throw new TypeError(
        `${path}: buffers and void are not persistent state types`,
      );
  }
}

/**
 * A type's zero value: false, 0, '', an enum's first value, null, [], a
 * preset of the defaults, or a struct of them.
 */
export function zeroValue(schema: StateSchema, type: NativeType): unknown {
  switch (type.kind) {
    case 'preset':
      return presetValue(schema, {}, 'preset', true);
    case 'nullable':
      return null;
    case 'array':
      return Object.freeze([]);
    case 'declared': {
      const decl = schema.types.find((t) => t.name === type.name)!;
      if (decl.kind === 'enum') return decl.values[0];
      return Object.freeze(
        Object.fromEntries(
          decl.fields.map((f) => [f.name, zeroValue(schema, f.type)]),
        ),
      );
    }
    case 'primitive':
      if (type.name === 'boolean') return false;
      if (type.name === 'string') return '';
      if (type.name === 'int64' || type.name === 'uint64') return 0n;
      return 0;
    default:
      throw new TypeError('buffers and void are not persistent state types');
  }
}

/** The defaults of the instance and editor state a restore resets: what declares `preset: 'reset'`. */
function restoreResets(schema: StateSchema): Record<string, unknown> {
  return Object.fromEntries(
    schema.fields
      .filter((field) => !persistentField(field) && field.preset === 'reset')
      .map((field) => [
        field.name,
        stateFieldValue(
          schema,
          field,
          field.default,
          `state.${field.name}`,
          true,
        ),
      ]),
  );
}

/**
 * Restores a document's values without applying them: the parameters' (in
 * `parameters`' order) and the state's, with the report of what was
 * replaced and ignored. The state is every persistent field, from the
 * document, and the instance and editor state declared `preset: 'reset'`, at
 * its default; the rest of it keeps its value, and is not in `state`. `versions` says what the runtime did before (a
 * migration) and does after (preserving a newer document); the document's
 * own version is `snapshot.schema`. Throws for a preset document, which
 * only a preset load reads, and for state over the resource limits.
 */
export function restoreSnapshot(
  snapshot: SoundorSnapshot,
  parameters: readonly RestorableParameter[],
  schema: StateSchema,
  versions: Omit<RestoreVersions, 'savedVersion'> = { currentVersion: 1 },
): {
  readonly parameters: unknown[];
  readonly state: Record<string, unknown>;
  readonly report: RestoreReport;
} {
  if (snapshot.kind === 'preset')
    throw new TypeError(
      'A preset document is not a saved instance: load it as a preset',
    );
  const log = restoreLog();
  for (const path of versions.unmigrated ?? [])
    log.replaced.push({ path, reason: 'not migrated' });
  const values = restoreParameters(snapshot.parameters, parameters, log);
  const state = restoreState(schema, snapshot.state, log);
  return {
    parameters: values,
    state: { ...state, ...restoreResets(schema) },
    report: restoreReport(log, { ...versions, savedVersion: snapshot.schema }),
  };
}

/** A report with nothing replaced or ignored, of a document of schema `version`. */
export function cleanRestore(version = 1): RestoreReport {
  return restoreReport(restoreLog(), {
    savedVersion: version,
    currentVersion: version,
  });
}

/** A report with nothing replaced or ignored, of schema 1. */
export const CLEAN_RESTORE: RestoreReport = cleanRestore();

export interface StateCell<T = unknown> {
  get(): T;
  set(value: ValueOrUpdater<T>, options?: HistoryOptions): void;
  beginGesture(options?: HistoryOptions): void;
  endGesture(): void;
  subscribe(listener: (value: T) => void): () => void;
}
export class StateStore {
  readonly fields: Readonly<Record<string, StateCell>>;
  readonly #gestures = new Map<string, number>();
  readonly #values = new Map<string, unknown>();
  readonly #listeners = new Map<string, Set<(value: unknown) => void>>();
  readonly #restored = new Set<(report: RestoreReport) => void>();
  #lastRestore: RestoreReport | null = null;
  #editorSession = false;
  readonly #sessionEnded = new Set<() => void>();
  // Notifications are serialized even when a listener writes another value.
  // Writes themselves still commit immediately; this queue stages no state.
  readonly #notifications: {
    listeners: readonly ((value: unknown) => void)[];
    value: unknown;
  }[] = [];
  #notifying = false;
  #schema: StateSchema;
  constructor(
    schema: StateSchema,
    readonly history = new StateHistory(),
  ) {
    this.#schema = schema;
    this.fields = Object.freeze(
      Object.fromEntries(
        schema.fields.map((f) => {
          this.#values.set(
            f.name,
            stateFieldValue(schema, f, f.default, `state.${f.name}`, true),
          );
          this.#listeners.set(f.name, new Set());
          const id = `state:${f.name}`;
          this.history.register({
            id,
            label: f.name,
            recording:
              f.lifetime === 'editor'
                ? 'never'
                : f.lifetime === 'instance'
                  ? 'explicit'
                  : 'always',
            read: () => this.#values.get(f.name),
            equal: (a, b) => stateJson(a) === stateJson(b),
            prepare: (raw) => {
              const value = stateFieldValue(
                this.schema,
                f,
                raw,
                `state.${f.name}`,
              );
              stateJson(value);
              const listeners = [...this.#listeners.get(f.name)!];
              return {
                install: () => {
                  this.#values.set(f.name, value);
                },
                notify: () => this.publish([{ listeners, value }]),
              };
            },
          });
          return [
            f.name,
            Object.freeze({
              get: () => this.history.read(id),
              set: (v: unknown, options?: HistoryOptions) =>
                this.write(f, v, options),
              beginGesture: (options?: HistoryOptions) => {
                this.history.beginGesture(id, options);
                this.#gestures.set(f.name, this.gestureDepth(f.name) + 1);
              },
              endGesture: () => {
                this.history.endGesture(id);
                const depth = this.gestureDepth(f.name);
                if (depth > 1) this.#gestures.set(f.name, depth - 1);
                else this.#gestures.delete(f.name);
              },
              subscribe: (fn: (v: unknown) => void) => {
                if (typeof fn !== 'function')
                  throw new TypeError('subscribe expects a function');
                const listeners = this.#listeners.get(f.name)!;
                const entry = (value: unknown) => fn(value);
                listeners.add(entry);
                return () => {
                  listeners.delete(entry);
                };
              },
            }),
          ];
        }),
      ),
    );
  }
  get schema(): StateSchema {
    return this.#schema;
  }
  /** What a `preset` value holds: {@link Presets} says, before any is made. */
  carry(contents: PresetContents): void {
    this.#schema = { ...this.#schema, contents };
  }
  /** Internal lifecycle inspection; gesture metadata is never part of a snapshot. */
  gestureDepth(field: string): number {
    return this.#gestures.get(field) ?? 0;
  }
  /** End unfinished interactions when the UI goes away, without changing values. */
  resetGestures(): void {
    for (const field of this.#gestures.keys())
      this.history.cancelGesture(`state:${field}`);
    this.#gestures.clear();
  }
  /**
   * Calls `fn` with its report after each restore of a saved document,
   * once every field's listeners have heard of its new value.
   */
  onRestored = (fn: (report: RestoreReport) => void): (() => void) => {
    if (typeof fn !== 'function')
      throw new TypeError('onRestored expects a function');
    const entry = (report: RestoreReport) => fn(report);
    this.#restored.add(entry);
    return () => {
      this.#restored.delete(entry);
    };
  };
  /** The last restore's report, or null before the first. */
  lastRestore = (): RestoreReport | null => this.#lastRestore;
  /** Every field's value: what the processor and the UI see. */
  snapshot(): Record<string, unknown> {
    return Object.fromEntries(this.#values);
  }
  /** The persistent fields' values: what a project document saves. */
  saved(): Record<string, unknown> {
    return Object.fromEntries(
      this.schema.fields
        .filter(persistentField)
        .map((f) => [f.name, this.#values.get(f.name)]),
    );
  }
  /**
   * The plugin instance's first editor opened: its editor state, at the
   * defaults, takes writes until {@link endEditorSession}. For runtimes.
   */
  beginEditorSession(): void {
    this.#resetEditorState();
    this.#editorSession = true;
  }
  /**
   * The last editor closed: editor state goes back to its defaults, outside
   * History and whatever transaction or gesture was in progress, and stays
   * there until the next session.
   */
  endEditorSession(): void {
    this.#editorSession = false;
    this.#resetEditorState();
    for (const listener of [...this.#sessionEnded]) listener();
  }
  /** Whether an editor is open. */
  get editorSession(): boolean {
    return this.#editorSession;
  }
  /** Calls `listener` after each {@link endEditorSession}. For runtimes. */
  onEditorSessionEnded(listener: () => void): () => void {
    this.#sessionEnded.add(listener);
    return () => {
      this.#sessionEnded.delete(listener);
    };
  }
  #resetEditorState(): void {
    const defaults: Record<string, unknown> = {};
    for (const field of this.schema.fields) {
      if (field.lifetime !== 'editor') continue;
      this.history.discard(`state:${field.name}`);
      this.#gestures.delete(field.name);
      defaults[field.name] = this.#default(field);
    }
    this.publish(this.#install(defaults));
  }
  #default(field: StateField): unknown {
    // Wire: a manifest's defaults hold 64-bit integers as strings.
    return stateFieldValue(
      this.schema,
      field,
      field.default,
      `state.${field.name}`,
      true,
    );
  }
  /** Installs the values that differ; what their listeners are to be told. */
  #install(values: Readonly<Record<string, unknown>>) {
    const changed = this.schema.fields.filter(
      (f) =>
        Object.hasOwn(values, f.name) &&
        stateJson(this.#values.get(f.name)) !== stateJson(values[f.name]),
    );
    for (const f of changed) this.#values.set(f.name, values[f.name]);
    return changed.map((f) => ({
      listeners: [...this.#listeners.get(f.name)!],
      value: values[f.name],
    }));
  }
  /**
   * Sets every field declared `preset: 'reset'` back to its default, as
   * edits of the preset load's transaction.
   */
  resetForPreset(): void {
    for (const [name, value] of Object.entries(this.presetResets()))
      this.fields[name]!.set(value);
  }
  /** What {@link resetForPreset} sets: those fields' defaults. */
  presetResets(): Record<string, unknown> {
    return Object.fromEntries(
      this.schema.fields
        .filter((field) => field.preset === 'reset')
        .map((field) => [field.name, this.#default(field)]),
    );
  }
  prepare(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
    return Object.fromEntries(
      this.schema.fields.map((f) => [
        f.name,
        stateFieldValue(
          this.schema,
          f,
          Object.hasOwn(values, f.name) ? values[f.name] : f.default,
          `state.${f.name}`,
          Object.hasOwn(values, f.name),
        ),
      ]),
    );
  }
  /**
   * Checks and decodes the wire values of some fields, as {@link prepare}
   * does, without completing the others: what a preset load writes.
   */
  prepareFields(
    values: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(values).map(([name, value]) => {
        const field = this.schema.fields.find((f) => f.name === name);
        if (!field)
          throw new TypeError(`state.${name}: unknown persistent state field`);
        return [
          name,
          stateFieldValue(this.schema, field, value, `state.${name}`, true),
        ];
      }),
    );
  }
  /**
   * Installs a restored document's values (as {@link prepare} or
   * {@link restoreSnapshot} returns them; a field without one keeps its value)
   * and tells `onRestored` listeners, with `report`.
   */
  restore(
    prepared: Readonly<Record<string, unknown>>,
    report: RestoreReport = CLEAN_RESTORE,
  ): void {
    this.resetGestures();
    const changed = this.#install(prepared);
    this.#lastRestore = report;
    this.history.clear();
    this.publish([
      ...changed,
      {
        listeners: [...this.#restored] as ((value: unknown) => void)[],
        value: report,
      },
    ]);
  }
  private write(
    field: StateField,
    raw: unknown,
    options?: HistoryOptions,
  ): void {
    const id = `state:${field.name}`;
    this.history.edit(
      id,
      () => {
        const value = stateFieldValue(
          this.schema,
          field,
          resolveSetter(raw, () => this.history.read(id)),
          `state.${field.name}`,
        );
        const json = stateJson(value);
        if (
          field.lifetime === 'editor' &&
          !this.#editorSession &&
          json !== stateJson(this.#default(field))
        )
          throw new TypeError(
            `state.${field.name}: editor state keeps its default while no editor is open`,
          );
        return value;
      },
      options,
    );
  }
  private publish(
    events: {
      listeners: readonly ((value: unknown) => void)[];
      value: unknown;
    }[],
  ): void {
    this.#notifications.push(...events);
    if (this.#notifying) return;
    this.#notifying = true;
    try {
      while (this.#notifications.length > 0) {
        const event = this.#notifications.shift()!;
        for (const fn of event.listeners) {
          try {
            fn(event.value);
          } catch (error) {
            console.error(error);
          }
        }
      }
    } finally {
      this.#notifying = false;
    }
  }
}
