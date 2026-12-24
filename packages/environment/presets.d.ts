/** The plugin's presets: the config's factory presets and the user's, in every runtime. */
declare module 'soundor:presets' {
  /** Where a preset comes from: the config (`factory`) or the user's files (`user`). */
  export type PresetSource = 'factory' | 'user';
  /** A preset's identity: its source and its id there, never its name. */
  export interface PresetRef {
    readonly source: PresetSource;
    readonly id: string;
  }
  export interface Preset {
    readonly ref: PresetRef;
    readonly name: string;
    /** The plugin's own information about the preset (a JSON object); Soundor gives it no meaning. */
    readonly metadata: Readonly<Record<string, unknown>>;
  }
  export interface PresetSelection {
    /** The selected preset, or null for none (custom). */
    readonly selected: PresetRef | null;
    /** The selected preset's name; for a missing one, the name it was saved with. */
    readonly name: string | null;
    /** Whether what presets carry differs from the selected preset's values. */
    readonly modified: boolean;
    /** The selected preset is not in the list any more; the values are still the instance's own. */
    readonly missing: boolean;
  }
  /** What `save()` and `overwrite()` take. */
  export interface PresetDetails {
    readonly name?: string;
    /** The plugin's own information about the preset: a JSON object of at most 16 KiB. */
    readonly metadata?: Readonly<Record<string, unknown>>;
  }
  /** A preset as a file. */
  export interface PresetExport {
    /** The preset's name, made a file name, with the plugin's extension (`userPresets.extension`). */
    readonly fileName: string;
    /** The file's text: UTF-8 JSON, the same in every runtime. */
    readonly text: string;
  }
  /** The parameters presets carry, by id; `soundor gen` declares the plugin's. */
  // eslint-disable-next-line typescript/no-empty-interface
  export interface PresetParameters {}
  /** The state fields presets carry, by name; `soundor gen` declares the plugin's. */
  // eslint-disable-next-line typescript/no-empty-interface
  export interface PresetState {}
  /**
   * What presets carry, as a value: what `capture()` and `read()` return,
   * `apply()` takes and a state field of type `preset` holds. Complete,
   * detached and deeply frozen.
   */
  export interface PresetValue {
    readonly version: 1;
    readonly kind: 'preset';
    /** The plugin's schema version (`schema.version`). */
    readonly schema: number;
    /** The preset that was selected, with its name; null for none. */
    readonly preset: (PresetRef & { readonly name: string }) | null;
    readonly parameters: Readonly<PresetParameters>;
    readonly state: Readonly<PresetState>;
  }
  /** What an audition plays. Frozen, the same object until it changes. */
  export interface Audition {
    /** The preset that plays, or null for a plain value. */
    readonly ref: PresetRef | null;
    /** The preset's name, or the one a plain value was started with. */
    readonly name: string | null;
    readonly value: PresetValue;
  }
  /** What `audition.start()` takes with a plain value. */
  export interface AuditionOptions {
    /** What your UI calls it, such as `'B'`. */
    readonly name?: string;
  }
  /** Listening to a preset without changing the plugin's settings. */
  export interface PresetAudition {
    /**
     * Plays a preset of the list in place of the plugin's settings, which
     * stay as they are; another audition is replaced. Throws for a preset
     * that is not in the list.
     */
    start(ref: PresetRef): void;
    /** Plays a value, such as the other side of an A/B comparison. */
    start(value: PresetValue, options?: AuditionOptions): void;
    /** Plays the plugin's own settings again, as they are by now. */
    stop(): void;
    /** What plays, or null; in React, `useAudition(presets)` reads it. */
    get(): Audition | null;
    /** Subscribe to what plays, also when it ends by itself; does not call immediately. */
    subscribe(listener: () => void): () => void;
  }
  export interface Presets {
    /** Every preset, factory ones first; frozen, the same array until the list changes. */
    list(): readonly Preset[];
    /**
     * Synchronously writes what presets carry from the preset, and selects
     * it; recording is opt-in. Throws for a preset that is not in the list.
     */
    load(
      ref: PresetRef,
      options?: import('soundor:history').HistoryOptions,
    ): void;
    /**
     * What presets carry as it is now, and which preset is selected, as a
     * value: to keep in a state field of type `preset`, or to `apply()` later.
     */
    capture(): PresetValue;
    /**
     * A preset's values, without loading it; `apply()` then selects it.
     * Throws for a preset that is not in the list.
     */
    read(ref: PresetRef): PresetValue;
    /**
     * Sets a value as `load()` sets a preset: what it lacks goes to its
     * default, and what is declared `preset: 'reset'` too. The preset that
     * was selected when it was captured is selected again. Recording is
     * opt-in.
     */
    apply(
      value: PresetValue,
      options?: import('soundor:history').HistoryOptions,
    ): void;
    /**
     * Plays a preset without loading it: only the processing hears it. It
     * ends with `stop()`, a load, an edit of a value it replaces, a restored
     * project, or the editor that started it.
     */
    readonly audition: PresetAudition;
    /** Stable immutable snapshot; in React, `usePresetSelection(presets)` reads it. */
    getSnapshot(): PresetSelection;
    /** Subscribe to changes of the selection or the list; does not call immediately. */
    subscribe(listener: () => void): () => void;
    /**
     * Saves what presets carry, with a name and metadata, as a new user
     * preset, and selects it. A name another user preset has gets a number
     * ("Warm 2"). Resolves with its ref once it is written.
     */
    save(
      details: PresetDetails & { readonly name: string },
    ): Promise<PresetRef>;
    /**
     * Replaces a user preset's values with the current ones, and its name
     * or metadata when given, and selects it. Resolves with its ref (a new
     * one when the name changed).
     */
    overwrite(ref: PresetRef, details?: PresetDetails): Promise<PresetRef>;
    /** Renames a user preset; resolves with its new ref. */
    rename(ref: PresetRef, name: string): Promise<PresetRef>;
    /** Deletes a user preset. Selected, it stays selected, `missing`. */
    delete(ref: PresetRef): Promise<void>;
    /**
     * Adds a preset file's text (`export()`'s, from any instance or runtime)
     * as a user preset; rejects another plugin's, and what is not a preset.
     */
    import(text: string): Promise<PresetRef>;
    /** A preset (factory or user) as a file, to save or share. */
    export(ref: PresetRef): PresetExport;
    /**
     * Shows the user's preset folder in the system's file manager. Rejects
     * with a NotSupportedError where there is none (the browser).
     */
    reveal(): Promise<void>;
    /** Reads the user's preset files again, for changes made outside the plugin. */
    refresh(): Promise<void>;
  }
  export const presets: Presets;
}
