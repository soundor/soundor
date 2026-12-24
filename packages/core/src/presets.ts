import {
  historyLabel,
  type HistoryOptions,
  type StateHistory,
} from './history';
import {
  presetSchema,
  readSnapshot,
  record,
  restoreLog,
  restoreParameters,
  restoreState,
  savedPresetSelection,
  stateJson,
  stateValue,
  type PresetContents,
  type PresetSource,
  type PresetValue,
  type RestorableParameter,
  type SavedPresetSelection,
  type SoundorDocumentPlugin,
  type StateStore,
} from './state';

export { savedPresetSelection } from './state';
export type { PresetSource, PresetValue, SavedPresetSelection } from './state';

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

/** What an audition plays: what `presets.audition.get()` returns. */
export interface Audition {
  /** The preset that plays, or null for a plain value. */
  readonly ref: PresetRef | null;
  /** The preset's name, or the one a plain value was started with. */
  readonly name: string | null;
  readonly value: PresetValue;
}

/** What `presets.audition.start()` takes with a plain value. */
export interface AuditionOptions {
  /** What the plugin's UI calls it, such as `'B'`. */
  readonly name?: string;
}

/**
 * What the processing gets instead of the plugin's own values during an
 * audition: by parameter and by state field. What is not in it plays as it
 * is.
 */
export interface AuditionedValues {
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly state: Readonly<Record<string, unknown>>;
}

/** `presets.audition`. */
export interface PresetAudition {
  start(ref: PresetRef): void;
  start(value: PresetValue, options?: AuditionOptions): void;
  stop(): void;
  get(): Audition | null;
  subscribe(listener: () => void): () => void;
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

function report(error: unknown): void {
  console.error(error);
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

/** Whether two refs name the same preset. */
export function samePreset(a: PresetRef | null, b: PresetRef | null): boolean {
  return a === b || (a?.source === b?.source && a?.id === b?.id);
}

interface Entry {
  readonly info: Preset;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly state: Readonly<Record<string, unknown>>;
  /** A user preset's file text. */
  readonly text?: string;
}

const NO_EDITOR_TO_AUDITION = 'An audition needs an open editor';

function auditionName(options: unknown): string | null {
  if (options === undefined) return null;
  if (
    !record(options) ||
    Object.keys(options).some((key) => key !== 'name') ||
    (options.name !== undefined && typeof options.name !== 'string')
  )
    throw new TypeError('expected audition options: { name?: string }');
  return options.name ?? null;
}

const NONE: PresetSelection = Object.freeze({
  selected: null,
  name: null,
  modified: false,
  missing: false,
});

/**
 * Where a runtime keeps the user's preset files: their text by id, the
 * file's name without its extension. The Web runtime keeps them in
 * IndexedDB, the native runtimes in a folder.
 */
export interface PresetFiles {
  /** Every file: its id and its text. */
  list(): Promise<readonly { readonly id: string; readonly text: string }[]>;
  /** Writes file `id`, replacing it whole or not at all. */
  write(id: string, text: string): Promise<void>;
  /** Removes file `id`; nothing there is no error. */
  remove(id: string): Promise<void>;
  /** Shows the files where the user can manage them (a folder), where the platform allows. */
  reveal?(): Promise<void>;
  /** Calls `listener` when the files change elsewhere (another instance). */
  watch?(listener: () => void): () => void;
}

/** What a runtime tells {@link Presets} beyond the stores. */
export interface PresetsOptions {
  readonly history?: StateHistory;
  /** The ids of the parameters presets carry, in the config's order. Without it, the factory presets' (all writable ones without any). */
  readonly presetParameters?: readonly string[];
  /** The ids of the parameters a load sets back to their defaults (`preset: 'reset'`), which `restorable` has. */
  readonly resetParameters?: readonly string[];
  /** The parameters' restore rules (`RestorableParameter`), for reading preset files. */
  readonly restorable?: readonly RestorableParameter[];
  /** The user's preset files; without them, there are no user presets. */
  readonly files?: PresetFiles;
  /** The plugin, which preset files are stamped with and checked against. */
  readonly plugin?: SoundorDocumentPlugin;
  /** The user's preset files' extension: `.preset.json` unless the config says otherwise. */
  readonly extension?: string;
  /** `schema.version`, which preset files are stamped with. */
  readonly schemaVersion?: number;
  /** The plugin's Rust `migrate`, for preset files of an older schema; undefined without one. */
  readonly migrate?: (
    from: number,
    document: string,
  ) => string | undefined | Promise<string | undefined>;
}

/** What `presets.export()` returns. */
export interface PresetExport {
  /** The preset's name, made a file name, with the plugin's extension. */
  readonly fileName: string;
  /** The file's text: UTF-8 JSON. */
  readonly text: string;
}

/** What `presets.save()` and `presets.overwrite()` take. */
export interface PresetDetails {
  readonly name?: string;
  readonly metadata?: PresetMetadata;
}

/** The longest preset name. */
export const MAX_PRESET_NAME_LENGTH = 128;

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * The file id of a preset named `name`: its name, without the characters
 * file systems refuse.
 */
export function presetFileId(name: string): string {
  let id = [...name]
    .map((c) => (/[<>:"/\\|?*]/.test(c) || c.charCodeAt(0) < 32 ? '-' : c))
    .join('')
    .trim()
    .replace(/[. ]+$/, '');
  if (id.length > 100) id = id.slice(0, 100).trim();
  if (id === '' || id.startsWith('.')) id = `Preset${id}`;
  return RESERVED.test(id) ? `${id}-` : id;
}

function presetName(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '')
    throw new TypeError('A preset name is a nonempty string');
  const name = value.trim();
  if (name.length > MAX_PRESET_NAME_LENGTH)
    throw new TypeError(
      `A preset name has at most ${MAX_PRESET_NAME_LENGTH} characters`,
    );
  return name;
}

function notSupported(message: string): Error {
  return typeof DOMException === 'function'
    ? new DOMException(message, 'NotSupportedError')
    : Object.assign(new Error(message), { name: 'NotSupportedError' });
}

/**
 * The plugin's presets (`soundor:presets`): their list, loads through the
 * existing field stores and History, and the selection, saved with the
 * instance.
 */
export class Presets {
  readonly #listeners = new Set<() => void>();
  readonly #loadListeners = new Set<(ref: PresetRef) => void>();
  /** The last preset loaded, until its transaction commits. */
  #loaded: PresetRef | undefined;
  readonly #off: (() => void)[] = [];
  #audition: Audition | null = null;
  #auditioned: AuditionedValues | null = null;
  readonly #auditionListeners = new Set<() => void>();
  /** Writes of the Rust controller in progress: they end no audition. */
  #controllerWrites = 0;
  readonly #factory: readonly Entry[];
  #list: readonly Preset[];
  #pending: { saved: SavedPresetSelection | null | undefined } | undefined;
  #snapshot: PresetSelection = NONE;
  #delivered: PresetSelection = NONE;
  #deliveredList: readonly Preset[];
  #selection: SavedPresetSelection | null = null;
  #user: readonly Entry[] = [];
  #refreshing: Promise<void> | undefined;
  #again = false;
  /** Changes this instance made to the user presets: a read started before one is stale. */
  #changes = 0;
  readonly #writes = new Set<Promise<void>>();
  readonly history: StateHistory;
  readonly #options: PresetsOptions;
  readonly #scope: readonly string[];
  /** The parameters presets carry, and the schema's version. */
  readonly #contents: PresetContents;
  /** The parameters a load resets, and their defaults. */
  readonly #resets: readonly (readonly [PresetParameter, unknown])[];
  /** The first read of the user's preset files (at once without any). */
  readonly ready: Promise<void>;
  constructor(
    catalog: readonly FactoryPreset[],
    readonly parameters: readonly PresetParameter[],
    readonly state: StateStore,
    options: PresetsOptions = {},
  ) {
    const history = options.history ?? state.history;
    this.history = history;
    this.#options = options;
    this.#scope =
      options.presetParameters ??
      (catalog[0] === undefined
        ? parameters.map((p) => p.id)
        : Object.keys(catalog[0].parameters));
    this.#contents = {
      schema: options.schemaVersion ?? 1,
      parameters: (options.restorable ?? []).filter((p) =>
        this.#scope.includes(p.id),
      ),
    };
    state.carry(this.#contents);
    this.#resets = (options.resetParameters ?? []).map((id) => {
      const parameter = parameters.find((p) => p.id === id);
      const declared = options.restorable?.find((p) => p.id === id);
      if (!parameter || !declared)
        throw new TypeError(`Unknown preset parameter '${id}'`);
      return [parameter, declared.default] as const;
    });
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
    this.#off.push(
      state.onRestored(() => this.restored()),
      state.onEditorSessionEnded(() => this.audition.stop()),
      history.onCommit((ids, replayed) => {
        if (this.#controllerWrites > 0 && !replayed) return;
        if (this.#replaces(ids)) this.audition.stop();
      }),
    );
    this.restored();
    const off = options.files?.watch?.(() => {
      void this.refresh().catch(report);
    });
    if (off) this.#off.push(off);
    this.ready = options.files
      ? this.refresh().catch(report)
      : Promise.resolve();
  }
  /** Every preset: the factory ones in the config's order, then the user's. Frozen; the same array until the list changes. */
  list = (): readonly Preset[] => this.#list;
  /**
   * Writes the preset's values (only what presets carry), sets what is
   * declared `preset: 'reset'` back to its default, and selects the preset, as
   * one History entry when `options` record it. Throws a TypeError for a
   * preset that is not in the list.
   */
  load = (ref: PresetRef, options?: HistoryOptions): void => {
    this.history.editGuard(() => {
      const wanted = presetRef(ref);
      const entry = this.#entry(wanted);
      const name = entry.info.name;
      this.#write(entry, { ...wanted, name }, options, `Load ${name}`);
      this.history.afterCommit(this.audition.stop);
      this.#loaded = wanted;
      this.history.afterCommit(() => {
        const loaded = this.#loaded;
        this.#loaded = undefined;
        if (loaded) for (const told of [...this.#loadListeners]) told(loaded);
      });
    });
  };
  /**
   * What presets carry as it is now, and the selection, as a `preset` value:
   * complete and deeply frozen. In a transaction, the staged values.
   */
  capture = (): PresetValue => this.#value(this.#current(), this.saved());
  /**
   * A preset's values, as a `preset` value whose selected preset it is,
   * without loading it. Throws a TypeError for one not in the list.
   */
  read = (ref: PresetRef): PresetValue => {
    const entry = this.#entry(ref);
    return this.#value(entry, { ...entry.info.ref, name: entry.info.name });
  };
  /**
   * Sets a `preset` value as {@link load} sets a preset's: what it lacks to
   * its default, what is declared `preset: 'reset'` too, and the selection to
   * the value's, as one History entry when `options` record it. No preset is
   * loaded: {@link onLoaded} is not told.
   */
  apply = (value: PresetValue, options?: HistoryOptions): void => {
    this.history.editGuard(() => {
      const checked = this.#value(value);
      this.#write(checked, checked.preset, options, 'Apply preset');
      this.history.afterCommit(this.audition.stop);
    });
  };
  /**
   * Plays a preset, or a `preset` value, in place of the plugin's settings,
   * which stay as they are. It lasts until {@link PresetAudition.stop}, or
   * until something ends it: a load, an edit (an undo or a redo too) of a
   * value it replaces, a restore, its preset deleted, the last editor closed.
   */
  readonly audition: PresetAudition = Object.freeze({
    start: (what: PresetRef | PresetValue, options?: AuditionOptions) => {
      const isRef = record(what) && Object.hasOwn(what, 'source');
      if (isRef && options !== undefined)
        throw new TypeError('A preset is auditioned under its own name');
      const next = isRef
        ? this.#auditionOf(this.#entry(what as PresetRef))
        : {
            ref: null,
            name: auditionName(options),
            value: this.#value(what as PresetValue),
          };
      if (!this.state.editorSession) throw new TypeError(NO_EDITOR_TO_AUDITION);
      this.#setAudition(next);
    },
    stop: () => this.#setAudition(null),
    get: () => this.#audition,
    subscribe: (listener: () => void) => {
      if (typeof listener !== 'function')
        throw new TypeError('subscribe expects a function');
      const entry = () => listener();
      this.#auditionListeners.add(entry);
      return () => {
        this.#auditionListeners.delete(entry);
      };
    },
  });
  /**
   * What the processing gets instead of the plugin's own values: null
   * without an audition. For runtimes, which hear of changes through
   * `audition.subscribe()`.
   */
  auditioned = (): AuditionedValues | null => this.#auditioned;
  /**
   * Runs the Rust controller's own write of a parameter or a state field,
   * which leaves an audition playing. For runtimes.
   */
  controllerWrites<T>(write: () => T): T {
    this.#controllerWrites++;
    try {
      return write();
    } finally {
      this.#controllerWrites--;
    }
  }
  #auditionOf(entry: Entry): Audition {
    const { ref, name } = entry.info;
    return { ref, name, value: this.#value(entry, { ...ref, name }) };
  }
  #setAudition(next: Audition | null): void {
    const current = this.#audition;
    if (stateJson(next) === stateJson(current)) return;
    this.#audition = next === null ? null : Object.freeze(next);
    this.#auditioned =
      next === null
        ? null
        : Object.freeze({
            parameters: Object.freeze({
              ...next.value.parameters,
              ...Object.fromEntries(
                this.#resets.map(([parameter, value]) => [parameter.id, value]),
              ),
            }),
            state: Object.freeze({
              ...next.value.state,
              ...this.state.presetResets(),
            }),
          });
    for (const listener of [...this.#auditionListeners]) {
      try {
        listener();
      } catch (error) {
        console.error(error);
      }
    }
  }
  /** Whether the audition replaces one of these History fields' values. */
  #replaces(ids: ReadonlySet<string>): boolean {
    const auditioned = this.#auditioned;
    return (
      auditioned !== null &&
      (Object.keys(auditioned.parameters).some((id) =>
        ids.has(`parameter:${id}`),
      ) ||
        Object.keys(auditioned.state).some((name) => ids.has(`state:${name}`)))
    );
  }
  /**
   * After the user presets changed: the one that plays goes on with its new
   * values, name and ref (`renamed` to), or ends when it is gone.
   */
  #followAudition(previous?: PresetRef, renamed?: PresetRef): void {
    const ref = this.#audition?.ref;
    if (ref?.source !== 'user') return;
    const now = renamed && samePreset(ref, previous ?? null) ? renamed : ref;
    const entry = this.#user.find((e) => samePreset(e.info.ref, now));
    this.#setAudition(entry ? this.#auditionOf(entry) : null);
  }
  /** A `preset` value from its JSON, as a Rust controller sends it. */
  parseValue(value: unknown): PresetValue {
    return this.#check(value, true);
  }
  #check(value: unknown, wire: boolean): PresetValue {
    return stateValue(
      this.state.schema,
      { kind: 'preset' },
      value,
      'preset',
      wire,
    ) as PresetValue;
  }
  /** A checked value; of `values` and `preset` when they are given apart. */
  #value(
    values: Pick<Entry, 'parameters' | 'state'>,
    preset?: SavedPresetSelection | null,
  ): PresetValue {
    return this.#check(
      preset === undefined
        ? values
        : { parameters: values.parameters, state: values.state, preset },
      false,
    );
  }
  /** What presets carry, as it is now. */
  #current(): Pick<Entry, 'parameters' | 'state'> {
    return {
      parameters: Object.fromEntries(
        this.#scope.map((key) => [
          key,
          this.parameters.find((p) => p.id === key)!.get(),
        ]),
      ),
      state: Object.fromEntries(
        presetSchema(this.state.schema).fields.map((f) => [
          f.name,
          this.state.fields[f.name]!.get(),
        ]),
      ),
    };
  }
  /** Writes what presets carry, resets what a load resets, and selects. */
  #write(
    values: Pick<Entry, 'parameters' | 'state'>,
    selection: SavedPresetSelection | null,
    options: HistoryOptions | undefined,
    fallback: string,
  ): void {
    const label = historyLabel(options, fallback);
    this.history.transaction(
      label ?? fallback,
      () => {
        for (const [key, value] of Object.entries(values.parameters)) {
          const parameter = this.parameters.find((p) => p.id === key);
          if (!parameter)
            throw new TypeError(`Unknown preset parameter '${key}'`);
          parameter.set(value as never);
        }
        for (const [key, value] of Object.entries(values.state))
          this.state.fields[key]!.set(value);
        for (const [parameter, value] of this.#resets)
          parameter.set(value as never);
        this.state.resetForPreset();
        this.history.edit('presets:selection', () =>
          selection === null ? null : Object.freeze({ ...selection }),
        );
      },
      label !== null,
    );
  }
  /**
   * Calls `listener` after each successful {@link load}, once its values are
   * in place: in a transaction, when that commits, with the last preset it
   * loaded. Never for a restore, an undo or a save. For runtimes, which tell
   * the Rust controller.
   */
  onLoaded = (listener: (ref: PresetRef) => void): (() => void) => {
    this.#loadListeners.add(listener);
    return () => {
      this.#loadListeners.delete(listener);
    };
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
    this.audition.stop();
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
    this.#loadListeners.clear();
    this.#auditionListeners.clear();
  }
  #entries(): readonly Entry[] {
    return [...this.#factory, ...this.#user];
  }
  #entry(ref: PresetRef): Entry {
    const wanted = presetRef(ref);
    const entry = this.#entries().find((e) => samePreset(e.info.ref, wanted));
    if (!entry)
      throw new TypeError(`Unknown ${wanted.source} preset '${wanted.id}'`);
    return entry;
  }
  /** Whether this runtime keeps user presets. */
  get userPresets(): boolean {
    return this.#options.files !== undefined;
  }
  /**
   * Reads the user's preset files again: what another instance saved,
   * renamed or deleted. Files of another plugin, and what is not a preset
   * document, are left out.
   */
  refresh = (): Promise<void> => {
    if (this.#refreshing) {
      this.#again = true;
      return this.#refreshing;
    }
    const files = this.#options.files;
    if (!files) return Promise.resolve();
    this.#refreshing = (async () => {
      do {
        this.#again = false;
        await Promise.allSettled([...this.#writes]);
        const changes = this.#changes;
        const read = await files.list();
        const entries: Entry[] = [];
        for (const { id, text } of read) {
          const entry = await this.#read(id, text).catch((error: unknown) => {
            console.warn(
              `Soundor: the user preset '${id}' cannot be read:`,
              error,
            );
            return undefined;
          });
          if (entry) entries.push(entry);
        }
        if (changes !== this.#changes) this.#again = true;
        else if (!this.#again) this.#setUser(entries);
      } while (this.#again);
    })().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  };
  /**
   * Saves what presets carry, with `name` and `metadata`, as a new user
   * preset, and selects it. Resolves with its ref once the file is written.
   */
  save = (details: PresetDetails): Promise<PresetRef> => {
    try {
      const { ref, written } = this.saveNow(details);
      return written.then(() => ref);
    } catch (error) {
      return Promise.reject(error as Error);
    }
  };
  /**
   * Replaces a user preset's values with the current ones (and its name or
   * metadata, when given), and selects it.
   */
  overwrite = (
    ref: PresetRef,
    details: PresetDetails = {},
  ): Promise<PresetRef> => {
    try {
      const { ref: next, written } = this.overwriteNow(ref, details);
      return written.then(() => next);
    } catch (error) {
      return Promise.reject(error as Error);
    }
  };
  /** Renames a user preset (its file too); resolves with its new ref. */
  rename = (ref: PresetRef, name: string): Promise<PresetRef> => {
    try {
      const { ref: next, written } = this.renameNow(ref, name);
      return written.then(() => next);
    } catch (error) {
      return Promise.reject(error as Error);
    }
  };
  /** Deletes a user preset. Selected, it stays selected, missing. */
  delete = (ref: PresetRef): Promise<void> => {
    try {
      return this.deleteNow(ref);
    } catch (error) {
      return Promise.reject(error as Error);
    }
  };
  /**
   * Adds a preset file's text (one `export` wrote, in any instance or
   * runtime) as a user preset; refuses another plugin's.
   */
  import = (text: string): Promise<PresetRef> =>
    this.#readForeign(text).then((entry) => {
      const { ref, written } = this.#store(undefined, {
        name: entry.info.name,
        metadata: entry.info.metadata,
        text,
        select: false,
        values: entry,
      });
      return written.then(() => ref);
    });
  /**
   * A preset as a file: its text, as user preset files hold it, and a file
   * name with the plugin's extension, to save or share it with.
   */
  export = (ref: PresetRef): PresetExport => {
    const entry = this.#entry(ref);
    return Object.freeze({
      fileName: `${presetFileId(entry.info.name)}${this.#options.extension ?? '.preset.json'}`,
      text:
        entry.text ??
        this.#document(entry.info.name, entry.info.metadata, entry),
    });
  };
  /** Shows the user's preset files where the platform allows: their folder. */
  reveal = (): Promise<void> => {
    const reveal = this.#options.files?.reveal;
    return reveal
      ? reveal.call(this.#options.files)
      : Promise.reject(notSupported('This runtime cannot show preset files'));
  };
  /** {@link save}, changing the list at once: what a Rust controller's synchronous call needs. */
  saveNow(details: PresetDetails): { ref: PresetRef; written: Promise<void> } {
    return this.#store(undefined, {
      name: presetName(details.name),
      metadata: this.#metadata(details.metadata),
      text: undefined,
      select: true,
    });
  }
  /** {@link overwrite}, changing the list at once. */
  overwriteNow(
    ref: PresetRef,
    details: PresetDetails = {},
  ): { ref: PresetRef; written: Promise<void> } {
    const entry = this.#userEntry(ref);
    return this.#store(entry, {
      name:
        details.name === undefined ? entry.info.name : presetName(details.name),
      metadata:
        details.metadata === undefined
          ? entry.info.metadata
          : this.#metadata(details.metadata),
      text: undefined,
      select: true,
    });
  }
  /** {@link rename}, changing the list at once. */
  renameNow(
    ref: PresetRef,
    name: string,
  ): { ref: PresetRef; written: Promise<void> } {
    const entry = this.#userEntry(ref);
    return this.#store(entry, {
      name: presetName(name),
      metadata: entry.info.metadata,
      text: undefined,
      select: false,
    });
  }
  /** {@link delete}, changing the list at once. */
  deleteNow(ref: PresetRef): Promise<void> {
    const entry = this.#userEntry(ref);
    this.#setUser(this.#user.filter((e) => e !== entry));
    return this.#options
      .files!.remove(entry.info.ref.id)
      .catch((error: unknown) => {
        void this.refresh().catch(report);
        throw error;
      });
  }
  #metadata(value: unknown): PresetMetadata {
    if (value === undefined) return Object.freeze({});
    const issue = presetMetadataIssue(value);
    if (issue) throw new TypeError(`metadata: ${issue}`);
    return frozen(JSON.parse(JSON.stringify(value)) as Record<string, unknown>);
  }
  #userEntry(ref: PresetRef): Entry {
    const wanted = presetRef(ref);
    if (wanted.source === 'factory')
      throw new TypeError(`The factory preset '${wanted.id}' is read-only`);
    if (!this.#options.files)
      throw notSupported('This runtime keeps no user presets');
    const entry = this.#user.find((e) => samePreset(e.info.ref, wanted));
    if (!entry) throw new TypeError(`Unknown user preset '${wanted.id}'`);
    return entry;
  }
  /**
   * Writes a user preset: `previous` replaced (renamed when its name
   * changed), or a new one; with the current values unless `values` (an
   * import's) are given. The list changes at once; a failed write puts the
   * files' state back.
   */
  #store(
    previous: Entry | undefined,
    change: {
      readonly name: string;
      readonly metadata: PresetMetadata;
      readonly text: string | undefined;
      readonly select: boolean;
      readonly values?: Entry;
    },
  ): { ref: PresetRef; written: Promise<void> } {
    const files = this.#options.files;
    if (!files) throw notSupported('This runtime keeps no user presets');
    const others = this.#user.filter((e) => e !== previous);
    const taken = new Set(others.map((e) => e.info.ref.id.toLowerCase()));
    const stem = presetFileId(change.name);
    let id = stem;
    for (let n = 2; taken.has(id.toLowerCase()); n++) id = `${stem} ${n}`;
    // A name another user preset has gets a number, as its file does.
    const name = id === stem ? change.name : id;
    const values = change.values ?? this.#current();
    let text = change.text;
    if (text !== undefined) {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      parsed['name'] = name;
      text = JSON.stringify(parsed);
    } else text = this.#document(name, change.metadata, values);
    const ref = Object.freeze({ source: 'user' as const, id });
    const entry: Entry = {
      info: frozen({ ref: { ...ref }, name, metadata: change.metadata }),
      parameters: values.parameters,
      state: values.state,
      text,
    };
    this.#setUser([...others, entry], previous?.info.ref, ref);
    const selected = this.saved();
    if (
      change.select ||
      (previous && selected && samePreset(selected, previous.info.ref))
    )
      this.history.edit('presets:selection', () =>
        Object.freeze({ ...ref, name }),
      );
    const written = this.#track(
      (async () => {
        await files.write(id, text);
        if (previous && previous.info.ref.id !== id)
          await files.remove(previous.info.ref.id);
      })(),
    );
    return { ref, written };
  }
  /** A write of this instance's: reads wait for it; a failed one reads the files again. */
  #track(write: Promise<void>): Promise<void> {
    this.#changes++;
    const tracked = write.catch((error: unknown) => {
      void this.refresh().catch(report);
      throw error;
    });
    const settled = tracked.then(
      () => {},
      () => {},
    );
    this.#writes.add(settled);
    void settled.then(() => this.#writes.delete(settled));
    return tracked;
  }
  #setUser(
    entries: readonly Entry[],
    previous?: PresetRef,
    renamed?: PresetRef,
  ): void {
    const sorted = [...entries].sort(
      (a, b) =>
        a.info.name.localeCompare(b.info.name, undefined, {
          sensitivity: 'base',
        }) || a.info.ref.id.localeCompare(b.info.ref.id),
    );
    this.#user = sorted;
    this.#list = Object.freeze(
      [...this.#factory, ...sorted].map((e) => e.info),
    );
    this.#followAudition(previous, renamed);
    this.#changed();
  }
  /** A preset document of what presets carry. */
  #document(
    name: string,
    metadata: PresetMetadata,
    values: Pick<Entry, 'parameters' | 'state'>,
  ): string {
    return stateJson({
      version: 1,
      kind: 'preset',
      schema: this.#options.schemaVersion ?? 1,
      plugin: this.#options.plugin ?? { id: '', version: '0.1.0' },
      name,
      metadata,
      parameters: values.parameters,
      state: values.state,
    });
  }
  /** A preset file's text, migrated and restored as far as it fits. */
  async #restorePreset(text: string): Promise<{
    name: string | undefined;
    metadata: PresetMetadata;
    parameters: Record<string, unknown>;
    state: Record<string, unknown>;
  }> {
    let snapshot = readSnapshot(text);
    if (snapshot.kind !== 'preset')
      throw new TypeError('This is not a preset file');
    const plugin = this.#options.plugin;
    if (plugin && snapshot.plugin?.id !== plugin.id)
      throw new TypeError(
        `This preset belongs to another plugin${snapshot.plugin ? ` ('${snapshot.plugin.id}')` : ''}`,
      );
    const raw = JSON.parse(text) as Record<string, unknown>;
    const current = this.#options.schemaVersion ?? 1;
    if (snapshot.schema < current && this.#options.migrate) {
      try {
        const migrated = await this.#options.migrate(snapshot.schema, text);
        if (migrated !== undefined)
          snapshot = { ...readSnapshot(migrated), kind: 'preset' };
      } catch (error) {
        console.warn('Soundor: a preset file could not be migrated:', error);
      }
    }
    const log = restoreLog();
    const { parameters } = this.#contents;
    const values = restoreParameters(snapshot.parameters, parameters, log);
    return {
      name: typeof raw['name'] === 'string' ? raw['name'] : undefined,
      metadata:
        presetMetadataIssue(raw['metadata']) === undefined
          ? frozen(raw['metadata'] as Record<string, unknown>)
          : Object.freeze({}),
      parameters: Object.fromEntries(
        parameters.map((p, index) => [p.id, values[index]]),
      ),
      state: restoreState(presetSchema(this.state.schema), snapshot.state, log),
    };
  }
  async #read(id: string, text: string): Promise<Entry> {
    const restored = await this.#restorePreset(text);
    // The file's name is the preset's, unless the document says how it
    // was written before characters files refuse were replaced.
    const name =
      restored.name !== undefined && presetFileId(restored.name) === id
        ? restored.name
        : id;
    return {
      info: frozen({
        ref: { source: 'user', id },
        name,
        metadata: restored.metadata,
      }),
      parameters: restored.parameters,
      state: restored.state,
      text,
    };
  }
  async #readForeign(text: string): Promise<Entry> {
    if (!this.#options.files)
      throw notSupported('This runtime keeps no user presets');
    const restored = await this.#restorePreset(text);
    const name = presetName(restored.name ?? 'Imported');
    return {
      info: frozen({
        ref: { source: 'user', id: '' },
        name,
        metadata: restored.metadata,
      }),
      parameters: restored.parameters,
      state: restored.state,
    };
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
  /** `{ name, metadata? }` → the new user preset's ref. */
  save: 3,
  /** `{ source, id, name?, metadata? }` → its ref. */
  overwrite: 4,
  /** `{ source, id, name }` → its new ref. */
  rename: 5,
  /** `{ source, id }` → nothing. */
  delete: 6,
  /** `{ source, id }` → the preset's file text, as a JSON string. */
  export: 7,
  /** → what presets carry now, as a `preset` value. */
  capture: 8,
  /** `{ source, id }` → the preset's values, as a `preset` value. */
  read: 9,
  /** `{ value, history? }` → nothing. */
  apply: 10,
  /** `{ source, id }` or `{ value, name? }` → nothing. */
  auditionStart: 11,
  /** → nothing. */
  auditionStop: 12,
  /** → `{ ref, name, value }`, or `null` without an audition. */
  audition: 13,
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
    case PRESET_OPERATIONS.save:
    case PRESET_OPERATIONS.overwrite:
    case PRESET_OPERATIONS.rename:
    case PRESET_OPERATIONS.delete: {
      const request: unknown = JSON.parse(input);
      if (!record(request)) throw new TypeError('expected a request object');
      const details = {
        ...(request.name === undefined ? {} : { name: request.name as string }),
        ...(request.metadata === undefined
          ? {}
          : { metadata: request.metadata as PresetMetadata }),
      };
      // The list changes now; the file is written after the call returns.
      const written = (result: { ref: PresetRef; written: Promise<void> }) => {
        result.written.catch(report);
        return JSON.stringify(result.ref);
      };
      if (operation === PRESET_OPERATIONS.save)
        return written(presets.saveNow(details));
      if (operation === PRESET_OPERATIONS.overwrite)
        return written(presets.overwriteNow(presetRef(request), details));
      if (operation === PRESET_OPERATIONS.rename)
        return written(
          presets.renameNow(presetRef(request), request.name as string),
        );
      presets.deleteNow(presetRef(request)).catch(report);
      return '';
    }
    case PRESET_OPERATIONS.export:
      return JSON.stringify(presets.export(presetRef(JSON.parse(input))).text);
    case PRESET_OPERATIONS.capture:
      return stateJson(presets.capture());
    case PRESET_OPERATIONS.read:
      return stateJson(presets.read(presetRef(JSON.parse(input))));
    case PRESET_OPERATIONS.apply: {
      const request: unknown = JSON.parse(input);
      if (!record(request)) throw new TypeError('expected a request object');
      presets.apply(
        presets.parseValue(request.value),
        request.history === undefined
          ? undefined
          : { history: request.history as HistoryOptions['history'] },
      );
      return '';
    }
    case PRESET_OPERATIONS.auditionStart: {
      const request: unknown = JSON.parse(input);
      if (record(request) && Object.hasOwn(request, 'value'))
        presets.audition.start(
          presets.parseValue(request.value),
          request.name === undefined
            ? undefined
            : { name: request.name as string },
        );
      else presets.audition.start(presetRef(request));
      return '';
    }
    case PRESET_OPERATIONS.auditionStop:
      presets.audition.stop();
      return '';
    case PRESET_OPERATIONS.audition:
      return stateJson(presets.audition.get());
    default:
      throw new Error(`Unknown presets operation ${operation}`);
  }
}
