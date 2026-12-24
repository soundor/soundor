import {
  cleanRestore,
  persistentField,
  StateStore,
  Presets,
  projectDocument,
  readSnapshot,
  savedPresetSelection,
  restoreSnapshot,
  stalePresets,
  stateJson,
  type RestoreReport,
  type RestoreVersions,
  type SoundorSnapshot,
} from '@soundor/runtime-sdk/client';

import type { WebManifest } from './manifest';
import { publishParameter, type ParameterStore } from './parameters';
import { pluginDatabase, transaction, result, STORES } from './persistence';
import { browserPresetFiles } from './preset-files';
import { report } from './report';

/**
 * The plugin's Rust `migrate` function: a saved document written with schema
 * `from`, rewritten for the current one. Throws (or rejects with) why it
 * failed, and can be called again after.
 */
export type Migrate = (
  from: number,
  document: string,
) => string | Promise<string>;

/** One standalone application: hydrate before evaluating user modules. */
export class ApplicationState {
  readonly store: StateStore;
  readonly ready: Promise<void>;
  readonly presets: Presets;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saving = Promise.resolve();
  #hydrated = false;
  /** A newer schema's document, saved as it was loaded until the first edit. */
  #preserved: string | undefined;
  /**
   * `migration` loads the plugin's `migrate` (undefined: it has none), only
   * when a saved document is older than the schema.
   */
  constructor(
    readonly manifest: WebManifest,
    readonly parameters: ParameterStore,
    private readonly migration?: () => Promise<Migrate | undefined>,
  ) {
    this.store = new StateStore(
      manifest.state ?? { fields: [], types: [] },
      parameters.history,
    );
    this.presets = new Presets(
      manifest.presets ?? [],
      parameters.list,
      this.store,
      {
        ...(manifest.presetParameters === undefined
          ? {}
          : { presetParameters: manifest.presetParameters }),
        ...(manifest.resetParameters === undefined
          ? {}
          : { resetParameters: manifest.resetParameters }),
        restorable: parameters.restorable,
        files: browserPresetFiles(manifest.plugin.id),
        plugin: {
          id: manifest.plugin.id,
          version: manifest.plugin.version ?? '0.1.0',
        },
        schemaVersion: manifest.schemaVersion ?? 1,
        extension: manifest.userPresets?.extension ?? '.preset.json',
        migrate: async (from, document) =>
          (await this.migration?.())?.(from, document),
      },
    );
    this.ready = Promise.all([this.load(), this.presets.ready]).then(() => {});
    const changed = () => {
      if (!this.#hydrated) return;
      this.#preserved = undefined;
      this.schedule();
    };
    for (const field of this.store.schema.fields)
      if (persistentField(field))
        this.store.fields[field.name]!.subscribe(changed);
    for (const parameter of parameters.list) parameter.subscribe(changed);
    // Selecting a preset whose values the plugin already has changes no
    // value, but the saved selection.
    let selection = this.presets.saved();
    this.presets.subscribe(() => {
      const next = this.presets.saved();
      if (next === selection) return;
      selection = next;
      changed();
    });
  }
  /** The schema's version, which saved snapshots carry. */
  get schemaVersion(): number {
    return this.manifest.schemaVersion ?? 1;
  }
  snapshot(): SoundorSnapshot {
    return projectDocument({
      schema: this.schemaVersion,
      plugin: {
        id: this.manifest.plugin.id,
        version: this.manifest.plugin.version ?? '0.1.0',
      },
      preset: this.presets.saved(),
      parameters: Object.fromEntries(
        this.parameters.list.map((p) => [p.id, p.get()]),
      ),
      state: this.store.saved(),
    });
  }
  /**
   * Restores a saved document as far as it fits the plugin's declarations,
   * computing every value before applying any, and returns the report
   * `onRestored` listeners receive.
   */
  restore(
    snapshot: SoundorSnapshot,
    versions: Omit<RestoreVersions, 'savedVersion' | 'currentVersion'> = {},
  ): RestoreReport {
    const restored = restoreSnapshot(
      snapshot,
      this.parameters.restorable,
      this.store.schema,
      { ...versions, currentVersion: this.schemaVersion },
    );
    this.#preserved = undefined;
    this.presets.restoring(savedPresetSelection(snapshot.preset));
    this.#apply(restored.parameters, restored.state, restored.report);
    return restored.report;
  }
  /** Every parameter and field back to its default: no document, nothing to report. */
  reset(): void {
    this.#preserved = undefined;
    this.#apply(
      this.parameters.list.map((p) => p.info.default),
      this.store.prepare({}),
      cleanRestore(this.schemaVersion),
    );
    this.schedule();
  }
  #apply(
    parameters: readonly unknown[],
    state: Readonly<Record<string, unknown>>,
    report: RestoreReport,
  ): void {
    parameters.forEach((value, index) =>
      publishParameter(this.parameters.list[index]!, value as never),
    );
    this.store.restore(state, report);
  }
  private async load(): Promise<void> {
    try {
      const text: unknown = await transaction(
        pluginDatabase(this.manifest.plugin.id),
        STORES.storage,
        'readonly',
        (s) => result(s.get('soundor:snapshot:v1')),
      );
      if (text !== undefined) {
        if (typeof text !== 'string')
          throw new TypeError('Invalid Soundor snapshot');
        await this.#hydrate(text);
      }
    } catch (error) {
      report(error);
    } finally {
      this.#hydrated = true;
    }
  }
  /**
   * Restores the saved document: migrated first when it is older than the
   * schema and the plugin has `migrate`, and so are the `preset` values in
   * it, one by one; kept as it is for saving when it is newer.
   */
  async #hydrate(text: string): Promise<void> {
    const saved = readSnapshot(text);
    let snapshot = saved;
    const versions: {
      migrated?: boolean;
      migrationError?: string;
      unmigrated: string[];
    } = { unmigrated: [] };
    if (saved.schema < this.schemaVersion) {
      const migrate = await this.migration?.();
      if (migrate !== undefined)
        try {
          snapshot = {
            ...readSnapshot(await migrate(saved.schema, text)),
            schema: saved.schema,
          };
          versions.migrated = true;
        } catch (error) {
          versions.migrationError =
            error instanceof Error ? error.message : String(error);
        }
    }
    const stale = stalePresets(snapshot, this.store.schema, this.schemaVersion);
    const migrate = stale.length > 0 ? await this.migration?.() : undefined;
    if (migrate !== undefined)
      for (const { path, from, text: preset, replace } of stale)
        try {
          replace(await migrate(from, preset));
        } catch (error) {
          versions.unmigrated.push(path);
          console.warn(
            `[Soundor] ${path} was read without its migration: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
    const newer = saved.schema > this.schemaVersion;
    this.restore(snapshot, { ...versions, preserved: newer });
    if (newer) this.#preserved = text;
  }
  private schedule(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      void this.flush();
    }, 100);
  }
  /** Flush pending changes. Storage failure leaves live application values intact. */
  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    let text: string;
    try {
      text = this.#preserved ?? stateJson(this.snapshot());
    } catch (error) {
      report(error);
      return;
    }
    this.#saving = this.#saving.then(async () => {
      try {
        await transaction(
          pluginDatabase(this.manifest.plugin.id),
          STORES.storage,
          'readwrite',
          (s) => result(s.put(text, 'soundor:snapshot:v1')),
        );
      } catch (error) {
        report(error);
      }
    });
    await this.#saving;
  }
}
