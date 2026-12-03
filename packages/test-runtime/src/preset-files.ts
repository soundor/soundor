import type { PresetFiles } from '@soundor/core/presets';

/**
 * The user's preset files in a test: their text by id, in memory. A test
 * reads and writes `files` to see what the plugin saved, or to give it files
 * an earlier release wrote.
 */
export class TestPresetFiles implements PresetFiles {
  readonly files = new Map<string, string>();
  /** How many times the plugin asked to show them. */
  revealed = 0;
  constructor(initial: Readonly<Record<string, string>> = {}) {
    for (const [id, text] of Object.entries(initial)) this.files.set(id, text);
  }
  list(): Promise<readonly { readonly id: string; readonly text: string }[]> {
    return Promise.resolve([...this.files].map(([id, text]) => ({ id, text })));
  }
  write(id: string, text: string): Promise<void> {
    this.files.set(id, text);
    return Promise.resolve();
  }
  remove(id: string): Promise<void> {
    this.files.delete(id);
    return Promise.resolve();
  }
  reveal(): Promise<void> {
    this.revealed++;
    return Promise.resolve();
  }
}
