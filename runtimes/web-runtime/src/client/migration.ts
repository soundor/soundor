/**
 * The plugin's Rust `migrate` function, from its WebAssembly: an instance of
 * its own, created only when a saved document is older than the schema,
 * before the controller's exists. Nothing of the module but its migration
 * exports runs in it.
 */
import type { Migrate } from './state';

interface MigrationExports {
  readonly memory: WebAssembly.Memory;
  soundor_web_migrate_present(): number;
  soundor_web_migrate_input(length: number): number;
  soundor_web_migrate(from: number): number;
  soundor_web_migrate_output(): number;
  soundor_web_migrate_output_size(): number;
}

/** `wasm` is the module's base64; undefined when it has no `migrate`. */
export async function loadMigration(
  wasm: string | undefined,
): Promise<Migrate | undefined> {
  if (wasm === undefined) return undefined;
  const module = await WebAssembly.compile(
    Uint8Array.from(atob(wasm), (char) => char.charCodeAt(0)),
  );
  // Its imports are the controller's and the processor's services, which a
  // migration never calls.
  const imports: Record<string, Record<string, () => number>> = {};
  for (const { module: name, name: field, kind } of WebAssembly.Module.imports(
    module,
  ))
    if (kind === 'function') (imports[name] ??= {})[field] = () => 0;
  const instantiate = async (): Promise<Partial<MigrationExports>> =>
    (await WebAssembly.instantiate(module, imports))
      .exports as unknown as Partial<MigrationExports>;
  const exports = await instantiate();
  if (
    typeof exports.soundor_web_migrate !== 'function' ||
    exports.soundor_web_migrate_present?.() !== 1
  )
    return undefined;
  let live: MigrationExports | undefined = exports as MigrationExports;
  return async (from, document) => {
    const wasm = (live ??= (await instantiate()) as MigrationExports);
    const bytes = new TextEncoder().encode(document);
    let status: number;
    try {
      const pointer = wasm.soundor_web_migrate_input(bytes.length);
      new Uint8Array(wasm.memory.buffer, pointer, bytes.length).set(bytes);
      status = wasm.soundor_web_migrate(from);
    } catch (error) {
      // A Rust panic aborts in WebAssembly: the instance is done, and the
      // next document gets another.
      live = undefined;
      throw new Error(
        `migrate panicked (${error instanceof Error ? error.message : String(error)})`,
      );
    }
    const output = new TextDecoder().decode(
      new Uint8Array(
        wasm.memory.buffer,
        wasm.soundor_web_migrate_output(),
        wasm.soundor_web_migrate_output_size(),
      ),
    );
    if (status !== 0) throw new Error(output);
    return output;
  };
}
