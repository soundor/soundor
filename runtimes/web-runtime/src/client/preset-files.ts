import type { PresetFiles } from '@soundor/runtime-sdk/client';

import { pluginDatabase, result, STORES, transaction } from './persistence';

/**
 * The user's preset files in the browser: their text by id in the plugin's
 * IndexedDB database, which every tab of the site shares. A tab that
 * changes them tells the others, which read them again.
 */
export function browserPresetFiles(pluginId: string): PresetFiles {
  const database = () => pluginDatabase(pluginId);
  const channel =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel(`soundor:presets:${pluginId}`)
      : undefined;
  const changed = () => channel?.postMessage('changed');
  return {
    async list() {
      return transaction(database(), STORES.presets, 'readonly', async (s) => {
        const [keys, values] = await Promise.all([
          result(s.getAllKeys()),
          result(s.getAll()),
        ]);
        return keys.flatMap((key, index) =>
          typeof key === 'string' && typeof values[index] === 'string'
            ? [{ id: key, text: values[index] as string }]
            : [],
        );
      });
    },
    async write(id, text) {
      await transaction(database(), STORES.presets, 'readwrite', (s) =>
        result(s.put(text, id)),
      );
      changed();
    },
    async remove(id) {
      await transaction(database(), STORES.presets, 'readwrite', (s) =>
        result(s.delete(id)),
      );
      changed();
    },
    watch(listener) {
      if (!channel) return () => {};
      const receive = () => listener();
      channel.addEventListener('message', receive);
      return () => channel.removeEventListener('message', receive);
    },
  };
}
