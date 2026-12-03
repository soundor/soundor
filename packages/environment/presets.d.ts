/** The plugin's presets: the config's factory presets, in every runtime. */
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
    /** Stable immutable snapshot; in React, `usePresetSelection(presets)` reads it. */
    getSnapshot(): PresetSelection;
    /** Subscribe to changes of the selection or the list; does not call immediately. */
    subscribe(listener: () => void): () => void;
  }
  export const presets: Presets;
}
