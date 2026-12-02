import {
  CLEAN_RESTORE,
  StateStore,
  FactoryPresets,
  readSnapshot,
  restoreSnapshot,
  stateJson,
  type RestoreReport,
  type SoundorSnapshot,
} from '@soundor/runtime-sdk/client';

import type { WebManifest } from './manifest';
import { publishParameter, type ParameterStore } from './parameters';
import { pluginDatabase, transaction, result, STORES } from './persistence';
import { report } from './report';

/** One standalone application: hydrate before evaluating user modules. */
export class ApplicationState {
  readonly store: StateStore;
  readonly ready: Promise<void>;
  readonly presets: FactoryPresets;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saving = Promise.resolve();
  #hydrated = false;
  constructor(
    readonly manifest: WebManifest,
    readonly parameters: ParameterStore,
  ) {
    this.store = new StateStore(
      manifest.state ?? { fields: [], types: [] },
      parameters.history,
    );
    this.presets = new FactoryPresets(
      manifest.presets ?? [],
      parameters.list,
      this.store,
    );
    this.ready = this.load();
    const changed = () => {
      if (this.#hydrated) this.schedule();
    };
    for (const field of Object.values(this.store.fields))
      field.subscribe(changed);
    for (const parameter of parameters.list) parameter.subscribe(changed);
  }
  snapshot(): SoundorSnapshot {
    return {
      version: 1,
      parameters: Object.fromEntries(
        this.parameters.list.map((p) => [p.id, p.get()]),
      ),
      state: this.store.snapshot(),
    };
  }
  /**
   * Restores a saved document as far as it fits the plugin's declarations,
   * computing every value before applying any, and returns the report
   * `onRestored` listeners receive.
   */
  restore(snapshot: SoundorSnapshot): RestoreReport {
    const restored = restoreSnapshot(
      snapshot,
      this.parameters.restorable,
      this.store.schema,
    );
    this.#apply(restored.parameters, restored.state, restored.report);
    return restored.report;
  }
  /** Every parameter and field back to its default: no document, nothing to report. */
  reset(): void {
    this.#apply(
      this.parameters.list.map((p) => p.info.default),
      this.store.prepare({}),
      CLEAN_RESTORE,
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
        this.restore(readSnapshot(text));
      }
    } catch (error) {
      report(error);
    } finally {
      this.#hydrated = true;
    }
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
      text = stateJson(this.snapshot());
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
