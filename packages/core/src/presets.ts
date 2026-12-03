import {
  historyLabel,
  type HistoryOptions,
  type StateHistory,
} from './history';
import { record, stateJson, type StateStore } from './state';

/** Where a preset comes from: the config (`factory`) or the user's files (`user`). */
export type PresetSource = 'factory' | 'user';

/** A preset's identity: its source and its id there, never its name. */
export interface PresetRef {
  readonly source: PresetSource;
  readonly id: string;
}

/** The plugin's own information about a preset: a JSON object. */
export type PresetMetadata = Readonly<Record<string, unknown>>;

/** One preset of `presets.list()`. */
export interface Preset {
  readonly ref: PresetRef;
  readonly name: string;
  readonly metadata: PresetMetadata;
}

/**
 * A config-resolved factory preset: only what presets carry. State values
 * use the snapshot wire representation.
 */
export interface FactoryPreset {
  readonly id: string;
  readonly name: string;
  readonly parameters: Readonly<Record<string, number | boolean | string>>;
  readonly state: Readonly<Record<string, unknown>>;
  readonly metadata?: PresetMetadata;
}

/** What `presets.getSnapshot()` returns. */
export interface PresetSelection {
  /** The selected preset, or null for none (custom). */
  readonly selected: PresetRef | null;
  /** The selected preset's name; for a missing one, the name it was saved with. */
  readonly name: string | null;
  /** Whether what presets carry differs from the selected preset's values. */
  readonly modified: boolean;
  /**
   * The selected preset is not in the list any more: a user preset deleted
   * or renamed elsewhere, a factory preset a later release removed. The
   * values are still the instance's own; `modified` is false.
   */
  readonly missing: boolean;
}

/** The selection as a saved document holds it (`"preset"`). */
export interface SavedPresetSelection {
  readonly source: PresetSource;
  readonly id: string;
  readonly name: string;
}

export interface PresetParameter {
  readonly id: string;
  get(): unknown;
  set(value: never): void;
  subscribe(listener: () => void): () => void;
}

/** The most bytes a preset's metadata takes as JSON. */
export const MAX_PRESET_METADATA_BYTES = 16 * 1024;

/**
 * Why `value` is not preset metadata (a JSON object of at most
 * {@link MAX_PRESET_METADATA_BYTES}), or undefined when it is.
 */
export function presetMetadataIssue(value: unknown): string | undefined {
  if (!record(value)) return 'expected a JSON object';
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    json = undefined;
  }
  if (json === undefined || !sameJson(value, JSON.parse(json)))
    return 'expected JSON data: objects, arrays, strings, finite numbers, booleans and null';
  if (new TextEncoder().encode(json).length > MAX_PRESET_METADATA_BYTES)
    return `exceeds ${MAX_PRESET_METADATA_BYTES / 1024} KiB as JSON`;
  return undefined;
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === null || typeof a !== 'object')
    return Object.is(a, b) || (a === 0 && b === 0);
  if (Array.isArray(a))
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameJson(item, b[index]))
    );
  const prototype: unknown = Object.getPrototypeOf(a);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const entries = Object.entries(a);
  return (
    record(b) &&
    entries.length === Object.keys(b).length &&
    entries.every(([key, item]) => sameJson(item, b[key]))
  );
}

/** Deep-frozen JSON data. */
function frozen<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) frozen(item);
    Object.freeze(value);
  }
  return value;
}

/** `value` as a preset ref; throws a TypeError when it is not one. */
export function presetRef(value: unknown): PresetRef {
  if (
    !record(value) ||
    (value.source !== 'factory' && value.source !== 'user') ||
    typeof value.id !== 'string' ||
    value.id === ''
  )
    throw new TypeError(
      "expected a preset ref: { source: 'factory' | 'user', id }",
    );
  return Object.freeze({ source: value.source, id: value.id });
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

/** Whether two refs name the same preset. */
export function samePreset(a: PresetRef | null, b: PresetRef | null): boolean {
  return a === b || (a?.source === b?.source && a?.id === b?.id);
}

interface Entry {
  readonly info: Preset;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly state: Readonly<Record<string, unknown>>;
}

const NONE: PresetSelection = Object.freeze({
  selected: null,
  name: null,
  modified: false,
  missing: false,
});

/**
 * The plugin's presets (`soundor:presets`): their list, loads through the
 * existing field stores and History, and the selection, saved with the
 * instance.
 */
export class Presets {
  readonly #listeners = new Set<() => void>();
  readonly #off: (() => void)[] = [];
  readonly #factory: readonly Entry[];
  #list: readonly Preset[];
  #pending: { saved: SavedPresetSelection | null | undefined } | undefined;
  #snapshot: PresetSelection = NONE;
  #delivered: PresetSelection = NONE;
  #deliveredList: readonly Preset[];
  #selection: SavedPresetSelection | null = null;
  constructor(
    catalog: readonly FactoryPreset[],
    readonly parameters: readonly PresetParameter[],
    readonly state: StateStore,
    readonly history: StateHistory = state.history,
  ) {
    // Only the fields a preset holds: a load writes those and leaves the
    // rest of the state alone.
    this.#factory = catalog.map((preset) => ({
      info: frozen({
        ref: { source: 'factory' as const, id: preset.id },
        name: preset.name,
        metadata: structuredClone(preset.metadata ?? {}),
      }),
      parameters: { ...preset.parameters },
      state: state.prepareFields(preset.state),
    }));
    this.#list = Object.freeze(this.#factory.map((entry) => entry.info));
    this.#deliveredList = this.#list;
    history.register({
      id: 'presets:selection',
      label: 'Preset',
      read: () => this.#selection,
      equal: (a, b) => stateJson(a) === stateJson(b),
      prepare: (value) => {
        const next = value === null ? null : savedPresetSelection(value);
        if (next === undefined) throw new TypeError('Invalid preset selection');
        return {
          install: () => {
            this.#selection = next;
          },
          notify: () => this.#changed(),
        };
      },
    });
    for (const parameter of parameters)
      this.#off.push(parameter.subscribe(() => this.#changed()));
    for (const field of Object.values(state.fields))
      this.#off.push(field.subscribe(() => this.#changed()));
    this.#off.push(state.onRestored(() => this.restored()));
    this.restored();
  }
  /** Every preset: the factory ones in the config's order, then the user's. Frozen; the same array until the list changes. */
  list = (): readonly Preset[] => this.#list;
  /**
   * Writes the preset's values (only what presets carry) and selects it, as
   * one History entry when `options` record it. Throws a TypeError for a
   * preset that is not in the list.
   */
  load = (ref: PresetRef, options?: HistoryOptions): void => {
    this.history.editGuard(() => {
      const wanted = presetRef(ref);
      const entry = this.#entries().find((e) => samePreset(e.info.ref, wanted));
      if (!entry)
        throw new TypeError(`Unknown ${wanted.source} preset '${wanted.id}'`);
      const name = entry.info.name;
      const label = historyLabel(options, `Load ${name}`);
      this.history.transaction(
        label ?? `Load ${name}`,
        () => {
          for (const [key, value] of Object.entries(entry.parameters)) {
            const parameter = this.parameters.find((p) => p.id === key);
            if (!parameter)
              throw new TypeError(`Unknown preset parameter '${key}'`);
            parameter.set(value as never);
          }
          for (const [key, value] of Object.entries(entry.state))
            this.state.fields[key]!.set(value);
          this.history.edit('presets:selection', () =>
            Object.freeze({ ...wanted, name }),
          );
        },
        label !== null,
      );
    });
  };
  /** The selection as documents save it: null for none. */
  saved = (): SavedPresetSelection | null =>
    this.history.read('presets:selection') as SavedPresetSelection | null;
  /**
   * The selection the document being restored saved (its `"preset"`
   * member, read by {@link savedPresetSelection}), which the restore that
   * follows selects. Without one (undefined), the selection is inferred
   * from the restored values.
   */
  restoring(saved: SavedPresetSelection | null | undefined): void {
    this.#pending = { saved };
  }
  /** After a restore: the saved selection, else the first factory preset the values match. */
  restored(): void {
    const saved = this.#pending?.saved;
    this.#pending = undefined;
    this.history.edit('presets:selection', () => {
      if (saved !== undefined) return saved;
      const match = this.#factory.find((entry) => this.#matches(entry));
      return match
        ? Object.freeze({ ...match.info.ref, name: match.info.name })
        : null;
    });
    this.#changed();
  }
  getSnapshot = (): PresetSelection => {
    const saved = this.saved();
    let next = NONE;
    if (saved !== null) {
      const entry = this.#entries().find((e) => samePreset(e.info.ref, saved));
      next = {
        selected:
          entry?.info.ref ??
          Object.freeze({ source: saved.source, id: saved.id }),
        name: entry?.info.name ?? saved.name,
        modified: entry !== undefined && !this.#matches(entry),
        missing: entry === undefined,
      };
    }
    const current = this.#snapshot;
    if (
      !samePreset(next.selected, current.selected) ||
      next.name !== current.name ||
      next.modified !== current.modified ||
      next.missing !== current.missing
    )
      this.#snapshot = next === NONE ? NONE : Object.freeze(next);
    return this.#snapshot;
  };
  /** Calls `listener` when the selection or the list changes; not immediately. */
  subscribe = (listener: () => void): (() => void) => {
    if (typeof listener !== 'function')
      throw new TypeError('subscribe expects a function');
    const entry = () => listener();
    this.#listeners.add(entry);
    return () => {
      this.#listeners.delete(entry);
    };
  };
  dispose(): void {
    for (const off of this.#off) off();
    this.#listeners.clear();
  }
  #entries(): readonly Entry[] {
    return this.#factory;
  }
  #matches(entry: Entry): boolean {
    return (
      Object.entries(entry.parameters).every(
        ([id, value]) =>
          this.parameters.find((p) => p.id === id)?.get() === value,
      ) &&
      Object.entries(entry.state).every(
        ([id, value]) =>
          stateJson(this.state.fields[id]!.get()) === stateJson(value),
      )
    );
  }
  #changed(): void {
    const next = this.getSnapshot();
    if (next === this.#delivered && this.#list === this.#deliveredList) return;
    this.#delivered = next;
    this.#deliveredList = this.#list;
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        console.error(error);
      }
    }
  }
}

/**
 * The presets operations a Rust controller asks its runtime for, through
 * the host's `presets` callback: their numbers, which every runtime shares.
 */
export const PRESET_OPERATIONS = Object.freeze({
  /** → `[{ ref, name, metadata }]`. */
  list: 0,
  /** `{ source, id, history? }` → nothing. */
  load: 1,
  /** → `{ selected, name, modified, missing }`. */
  selection: 2,
});

/**
 * Runs one of a Rust controller's presets operations: its result as JSON
 * (empty for none). Throws why it failed.
 */
export function presetOperation(
  presets: Presets,
  operation: number,
  input: string,
): string {
  switch (operation) {
    case PRESET_OPERATIONS.list:
      return JSON.stringify(presets.list());
    case PRESET_OPERATIONS.load: {
      const request: unknown = JSON.parse(input);
      const history = record(request) ? request.history : undefined;
      presets.load(
        presetRef(request),
        history === undefined
          ? undefined
          : { history: history as HistoryOptions['history'] },
      );
      return '';
    }
    case PRESET_OPERATIONS.selection:
      return JSON.stringify(presets.getSnapshot());
    default:
      throw new Error(`Unknown presets operation ${operation}`);
  }
}
