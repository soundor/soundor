// Exercise the real Rust exports in two separate WASM instances. The audio
// side runs through the same WasmProcessor class as the AudioWorklet.
import 'fake-indexeddb/auto';
import { resolve } from 'node:path';

import { WasmProcessor } from '@soundor/engine/web/processor';
import { parseConfig } from '@soundor/runtime-sdk';
import { readSnapshot, stateJson } from '@soundor/runtime-sdk/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { webManifest } from '../codegen';
import { renderParameterBehaviors } from '../parameter-codegen';
import { createHostContext, type WebHostContext } from './context';
import type { WebManifest } from './manifest';
import { loadMigration } from './migration';
import type { ParameterBehavior } from './parameters';
import {
  buildFixture,
  contract,
  streams,
  parameters,
} from './processor/fixture/build';
import { WasmController, type EditorView } from './wasm-controller';

let module: WebAssembly.Module;
let bytes: Uint8Array<ArrayBuffer>;
let manifest: WebManifest;
let behaviors: readonly ParameterBehavior[];
const instances: WasmController[] = [];
beforeAll(async () => {
  bytes = buildFixture();
  module = new WebAssembly.Module(bytes);
  const config = await parseConfig({
    path: resolve('../../packages/cli/rust/fixture/soundor.config.ts'),
  });
  // The ABI fixture also tests auxiliary native audio buses. They do not
  // affect the controller contract; this browser controller needs no audio.
  const { audio: _audio, ...webConfig } = config;
  manifest = webManifest(webConfig);
  behaviors = new Function(
    renderParameterBehaviors(config.parameters).replace(
      'export const behaviors =',
      'return',
    ),
  )() as ParameterBehavior[];
}, 300_000);
afterEach(() => {
  vi.unstubAllGlobals();
  for (const instance of instances.splice(0)) instance.dispose();
});
function instance(publishEvent?: (index: number, value: unknown) => boolean): {
  controller: WasmController;
  context: WebHostContext;
  call(name: string, ...args: unknown[]): unknown;
} {
  const context = createHostContext(manifest, {}, behaviors);
  const controller = new WasmController(module, context, publishEvent);
  instances.push(controller);
  return {
    context,
    controller,
    call: (name, ...args) =>
      controller.call(
        manifest.native.methods.find((m) => m.name === name)!,
        args,
      ),
  };
}

it('initializes isolated stores and keeps them across UI recreation', () => {
  const a = instance();
  const b = instance();
  expect(a.call('increment')).toBe(1);
  // UI consumers are disposable functions; the instance's stores persist.
  const remountedCall = a.call;
  expect(remountedCall('increment')).toBe(2);
  expect(b.call('increment')).toBe(1);
  a.controller.dispose();
  expect(() => a.call('increment')).toThrow('shut down');
});
it('settles async calls, schedules serial updates, and rejects Rust errors', async () => {
  const a = instance();
  const pending = a.call('incrementLater');
  expect(a.call('increment')).toBe(1); // schedule never executes inline
  await expect(pending).resolves.toBe(2);
  await expect(a.call('incrementLater')).resolves.toBe(3);
  await expect(a.call('fail', 'Rust failure')).rejects.toThrow('Rust failure');
});
it('uses the same parameter, state and History stores as the UI', () => {
  const a = instance();
  expect(
    a.context.parameters.history.transaction('Describe', () =>
      a.call('describe', 0.5, 18446744073709551615n, ['a', 'b']),
    ),
  ).toBe('18446744073709551615: 0.5 [a,b]');
  expect(a.context.parameters.list[0]!.get()).toBe(0.5);
  expect(a.context.state.store.fields['tags']!.get()).toEqual(['a', 'b']);
  a.context.parameters.history.undo();
  expect(a.context.state.store.fields['tags']!.get()).toEqual([]);
});
it("hands each restore's report to the controller's restored()", () => {
  const a = instance();
  const report = a.context.state.restore(
    readSnapshot(
      JSON.stringify({
        version: 1,
        parameters: { removed: 1 },
        state: {
          ...(JSON.parse(stateJson(a.context.state.store.saved())) as object),
          old: true,
        },
      }),
    ),
  );
  expect(report.ignored).toEqual(['parameters.removed', 'state.old']);
  // The fixture's restored() keeps what was ignored in `tags`.
  expect(a.context.state.store.fields['tags']!.get()).toEqual([
    'parameters.removed',
    'state.old',
  ]);
});
it("runs the plugin's migrate function from its own instance of the module", async () => {
  const migrate = await loadMigration(Buffer.from(bytes).toString('base64'));
  expect(migrate).toBeDefined();
  const older = '{"version":1,"state":{"legacyTags":["a"],"seed":"7"}}';
  const newer = {
    version: 1,
    state: { seed: '7', tags: ['a'] },
    parameters: {},
  };
  expect(JSON.parse(await migrate!(1, older))).toEqual(newer);
  await expect(migrate!(1, '[]')).rejects.toThrow(
    'a Soundor document is an object',
  );
  await expect(
    migrate!(1, '{"version":1,"state":{"panic":true}}'),
  ).rejects.toThrow('migrate panicked');
  // A panic aborts the instance: the next document has another.
  expect(JSON.parse(await migrate!(1, older))).toEqual(newer);
  expect(await loadMigration(undefined)).toBeUndefined();
});
it('encodes enums, nullable values, structs, arrays and binary buffers', () => {
  const a = instance();
  expect(a.call('pick', null)).toBe('ease-in');
  expect(a.call('pick', 'linear')).toBe('linear');
  expect(a.call('analyze', new Float32Array([-0.75, 0.5]))).toEqual({
    peak: 0.75,
    points: [],
    label: null,
  });
});
it('decodes event payloads produced by the Rust controller', () => {
  const publish = vi.fn<(index: number, value: unknown) => boolean>(() => true);
  const a = instance(publish);
  a.call('analyze', new Float32Array([0.5, -0.75]));
  expect(publish.mock.calls).toEqual([
    [
      0,
      {
        label: 'analysis',
        curve: 'ease-in',
        samples: new Float32Array([0.5, -0.75]),
      },
    ],
    [1, {}],
  ]);
});

it('publishes actual controller resources into a separate processor instance', async () => {
  const a = instance();
  const processor = new WasmProcessor(module, contract, [1], [1], streams);
  processor.parameters.set(parameters(0.5));
  expect(processor.prepare(48000, 128)).toBe(0);
  const off = a.controller.subscribeResources((index, bytes) =>
    processor.publishResource(index, bytes),
  );
  await expect(a.call('loadTable', 23)).resolves.toEqual(
    Float32Array.from({ length: 23 }, (_, i) => i),
  );
  processor.process([new Float32Array(4)], [new Float32Array(4)], 4);
  expect(processor.streamChanges().find(([index]) => index === 0)?.[1]).toEqual(
    new Float32Array([0.5, 0, 1, 3, 23, 0]),
  );
  await a.call('loadTable', 7);
  processor.process([new Float32Array(4)], [new Float32Array(4)], 4);
  const changed = processor.streamChanges().find(([index]) => index === 0);
  expect(changed).toBeDefined();
  expect((changed![1] as Float32Array)[4]).toBe(7);
  off();
  processor.destroy();
});
it('cancels queued schedules and pending futures when the UI or plugin closes', async () => {
  const a = instance();
  const pending = a.call('incrementLater');
  const rejected = Promise.resolve(pending).catch((error: unknown) => error);
  a.controller.cancelCalls();
  expect(await rejected).toMatchObject({
    message: 'The UI context was disposed',
  });
  expect(a.call('increment')).toBe(1);
  const waiting = a.call('loadTable', 0xffffffff);
  const closed = Promise.resolve(waiting).catch((error: unknown) => error);
  a.controller.dispose();
  expect(await closed).toMatchObject({
    message: 'The plugin instance shut down',
  });
});
it('refuses stale contracts before constructing stores', () => {
  const context = createHostContext(
    { ...manifest, controller: [0] },
    {},
    behaviors,
  );
  expect(() => new WasmController(module, context)).toThrow(
    'another generated contract',
  );
});

it('drops a schedule cancelled after polling but before its control turn', async () => {
  const turns: (() => void)[] = [];
  vi.stubGlobal(
    'MessageChannel',
    class {
      port1 = { onmessage: null as (() => void) | null, close() {} };
      port2 = {
        postMessage: () => turns.push(() => this.port1.onmessage?.()),
        close() {},
      };
    },
  );
  const a = instance();
  const promise = Promise.resolve(a.call('incrementLater')).catch(
    (error: unknown) => error,
  );
  turns.shift()!(); // polls the Rust future, lazily queues its schedule
  a.controller.cancelCalls();
  while (turns.length > 0) turns.shift()!();
  expect(await promise).toMatchObject({
    message: 'The UI context was disposed',
  });
  expect(a.call('increment')).toBe(1); // the cancelled callback never ran
});

it('adapts typed History and factory preset services to the shared web stores', () => {
  const a = instance();
  a.context.parameters.list[0]!.set(0.25, { history: true });
  expect(a.context.parameters.history.canUndo()).toBe(true);
  a.call('reset');
  expect(a.context.state.presets.list().map((p) => p.ref.id)).toEqual(['warm']);
  expect(a.context.state.presets.getSnapshot().selected).toEqual({
    source: 'factory',
    id: 'warm',
  });
  expect(a.context.parameters.list[0]!.get()).toBe(0.5);
  expect(a.context.state.store.fields['selectedPreset']!.get()).toBe('Default');
  expect(a.context.parameters.history.canUndo()).toBe(true);
});

it('rejects a changed resource schema before creating the controller', () => {
  const context = createHostContext(
    { ...manifest, resources: [{ name: 'wavetable', element: 'float64' }] },
    {},
    behaviors,
  );
  expect(() => new WasmController(module, context)).toThrow(
    'instance contract differs',
  );
});
it('refuses reentrant calls from a service notification and remains usable', () => {
  const a = instance();
  const off = a.context.parameters.list[0]!.subscribe(() => {
    expect(() => a.call('increment')).toThrow('Reentrant');
  });
  a.call('describe', 0.25, 1n, []);
  off();
  expect(a.call('increment')).toBe(1);
});
it('rejects a settled result if its UI is disposed before promise delivery', async () => {
  const turns: (() => void)[] = [];
  vi.stubGlobal(
    'MessageChannel',
    class {
      port1 = { onmessage: null as (() => void) | null, close() {} };
      port2 = {
        postMessage: () => turns.push(() => this.port1.onmessage?.()),
        close() {},
      };
    },
  );
  const a = instance();
  const result = Promise.resolve(a.call('incrementLater')).catch(
    (error: unknown) => error,
  );
  while (turns.length > 0) turns.shift()!();
  a.controller.cancelCalls();
  expect(await result).toMatchObject({
    message: 'The UI context was disposed',
  });
  expect(a.call('increment')).toBe(2); // a started callback completed normally
});

it('rejects stale parameter identities even when their counts match', () => {
  const parameters = manifest.parameters.map((p, i) =>
    i === 0 ? { ...p, id: 'renamedGain' } : p,
  );
  const context = createHostContext({ ...manifest, parameters }, {}, behaviors);
  expect(() => new WasmController(module, context)).toThrow(
    'instance contract differs',
  );
});

/** An editor whose page a test changes. */
function editorView(width = 800): EditorView & {
  asked: number[][];
  answer: object | null;
  set(change: {
    width?: number;
    view?: number;
    visible?: boolean;
    focused?: boolean;
  }): void;
  readonly listeners: number;
} {
  const now = { width, view: width / 2, visible: true, focused: false };
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    const entry = () => listener();
    listeners.add(entry);
    return () => {
      listeners.delete(entry);
    };
  };
  const view = {
    asked: [] as number[][],
    answer: {} as object | null,
    get listeners() {
      return listeners.size;
    },
    set(change: Partial<typeof now>) {
      // One word at a time, as the page's view says them.
      for (const [key, value] of Object.entries(change)) {
        Object.assign(now, { [key]: value });
        for (const listener of [...listeners]) listener();
      }
    },
    editorSize: () => ({ width: now.width, height: 600, resizable: true }),
    size: () => ({
      width: now.view,
      height: 300,
      scale: 2,
      safeArea: { x: 0, y: 0, width: now.view, height: 300 },
    }),
    isVisible: () => now.visible,
    isFocused: () => now.focused,
    requestEditorSize(w: number, h: number) {
      view.asked.push([w, h]);
      return view.answer;
    },
    subscribeEditorSize: subscribe,
    subscribeSize: subscribe,
    subscribeVisibility: subscribe,
    subscribeFocus: subscribe,
  };
  return view;
}
/** The hooks the fixture's controller heard since the last look. */
const hooks = (a: ReturnType<typeof instance>) =>
  (a.call('describe', 0.5, 0n, []) as string).split('; ');

it("runs the editors' hooks, each change once and a resize whole", async () => {
  const a = instance();
  const first = editorView();
  const second = editorView();
  const closeFirst = a.controller.openEditor(first);
  const closeSecond = a.controller.openEditor(second);
  expect(hooks(a)).toEqual(['initialized', 'opened 1 of 1', 'opened 2 of 2']);
  first.set({ view: 500, width: 1000 });
  second.set({ focused: true, visible: false });
  await Promise.resolve();
  expect(hooks(a).sort()).toEqual([
    'focused 2 true',
    'geometry 1 1000x600 view 500x300@2',
    'visible 2 false',
  ]);
  // The same again: nothing to tell.
  first.set({ view: 500, width: 1000 });
  await Promise.resolve();
  expect(hooks(a)).toEqual(['']);
  closeFirst();
  closeFirst();
  expect(first.listeners).toBe(0);
  expect(hooks(a)).toEqual(['closed 1 of 1 1000 Err(Closed)']);
  closeSecond();
  // Never numbered as one before it.
  a.controller.openEditor(editorView());
  expect(hooks(a)).toEqual(['closed 2 of 0 800 Err(Closed)', 'opened 3 of 1']);
});
it('tells the processing of its editors together, and only of changes', async () => {
  const a = instance();
  const told: number[] = [];
  const stop = a.controller.subscribeEditorFlags((flags) => told.push(flags));
  expect(a.controller.editorFlags).toBe(0);
  const first = editorView();
  const second = editorView();
  const closeFirst = a.controller.openEditor(first);
  expect(told).toEqual([3]);
  const closeSecond = a.controller.openEditor(second);
  first.set({ visible: false });
  await Promise.resolve();
  // One of them is still visible, and a focus is nothing to it.
  second.set({ focused: true });
  await Promise.resolve();
  expect(told).toEqual([3]);
  second.set({ visible: false });
  await Promise.resolve();
  expect(told).toEqual([3, 1]);
  closeSecond();
  first.set({ visible: true });
  await Promise.resolve();
  expect(told).toEqual([3, 1, 3]);
  // Without the controller too: the editors are the page's.
  a.controller.dispose();
  closeFirst();
  expect(told).toEqual([3, 1, 3, 0]);
  expect(a.controller.editorFlags).toBe(0);
  stop();
  a.controller.openEditor(editorView());
  expect(told).toHaveLength(4);
});
it('asks the page for a size, and tells the controller when it cannot', async () => {
  const a = instance();
  const view = editorView(300);
  // Resized at once, inside the controller's hook.
  const ask = view.requestEditorSize.bind(view);
  view.requestEditorSize = (width, height) => {
    view.set({ width: width - 100 });
    return ask(width, height);
  };
  a.controller.openEditor(view);
  expect(view.asked).toEqual([[900, 600]]);
  await vi.waitFor(() => expect(a.call('increment')).toBeGreaterThan(0));
  const fixed = editorView(300);
  fixed.answer = null;
  a.controller.openEditor(fixed);
  expect(hooks(a)).toEqual([
    'initialized',
    'opened 1 of 1 Ok(())',
    'geometry 1 800x600 view 150x300@2',
    'opened 2 of 2 Err(NotResizable)',
  ]);
});
it('gives the controller preset values, which switch A and B from Rust', () => {
  const a = instance();
  const { presets, store } = a.context.state;
  const gain = a.context.parameters.list.find((p) => p.id === 'gain')!;
  const compare = () => a.call('describe', 0, 1n, ['compare']);
  presets.load({ source: 'factory', id: 'warm' });
  store.fields['note']!.set('A');
  expect(compare()).toBe('Warm');
  expect(store.fields['compareOther']!.get()).toEqual(presets.capture());
  gain.set(0.25 as never);
  presets.apply({ ...presets.capture(), preset: null });
  expect(compare()).toBe('none');
  expect(gain.get()).toBe(1.5);
  expect(presets.getSnapshot().name).toBe('Warm');
  expect(compare()).toBe('Warm');
  expect(gain.get()).toBe(0.25);
  expect(store.fields['note']!.get()).toBe('A');
  expect(store.history.undoLabel()).not.toBeNull();
});
it('tells the controller of preset loads, after its own call when it made them', async () => {
  const a = instance();
  const { presets, store } = a.context.state;
  const warm = { source: 'factory', id: 'warm' } as const;
  hooks(a);
  presets.load(warm, { history: true });
  expect(hooks(a)).toEqual(['preset warm']);
  a.context.parameters.history.undo();
  a.context.parameters.list[0]!.set(0.75);
  store.fields['tags']!.set(['x']);
  expect(() => presets.load({ source: 'factory', id: 'none' })).toThrow(
    "Unknown factory preset 'none'",
  );
  expect(hooks(a)).toEqual(['']);
  store.history.transaction('Both', () => {
    presets.load(warm);
    presets.load(warm);
  });
  expect(hooks(a)).toEqual(['preset warm']);
  // Made by the controller: told once its call ended.
  a.call('reset');
  await vi.waitFor(() => expect(hooks(a)).toEqual(['preset warm']));
});
it('tells the controller of auditions, which its own writes leave playing', async () => {
  const a = instance();
  const { presets, store } = a.context.state;
  const close = a.controller.openEditor(editorView(300));
  hooks(a);
  presets.audition.start({ source: 'factory', id: 'warm' });
  expect(hooks(a)).toEqual(['audition Warm']);
  presets.audition.start(presets.capture(), { name: 'B' });
  expect(hooks(a)).toEqual(['audition B']);
  presets.controllerWrites(() => a.context.parameters.list[0]!.set(0.75));
  expect(presets.audition.get()?.name).toBe('B');
  // An edit of the UI's ends it.
  a.context.parameters.list[0]!.set(0.5);
  expect(presets.audition.get()).toBeNull();
  expect(hooks(a)).toEqual(['audition none']);
  // And the last editor's end, before the controller hears of it.
  presets.audition.start({ source: 'factory', id: 'warm' });
  hooks(a);
  close();
  expect(presets.audition.get()).toBeNull();
  expect(hooks(a)[0]).toBe('audition none');
  expect(store.editorSession).toBe(false);
});
it('shuts the controller down once, its open editors closed first', () => {
  const a = instance();
  const close = a.controller.openEditor(editorView());
  a.controller.dispose();
  expect(a.context.state.store.fields['tags']!.get()).toEqual([
    'shutdown',
    '0',
  ]);
  a.context.state.store.fields['tags']!.set([]);
  a.controller.dispose();
  close();
  a.context.state.presets.load({ source: 'factory', id: 'warm' });
  expect(a.context.state.store.fields['tags']!.get()).toEqual([]);
});

it('keeps editor state from the first editor to the last, with or without the controller', () => {
  const a = instance();
  const { store } = a.context.state;
  const solo = store.fields['soloBand']!;
  const heard: unknown[] = [];
  solo.subscribe((value) => heard.push(value));
  expect(() => solo.set(1)).toThrow('no editor is open');
  const first = a.controller.openEditor(editorView());
  solo.set(1);
  store.fields['scratch']!.set(5);
  const second = a.controller.openEditor(editorView());
  first();
  first();
  expect(solo.get()).toBe(1);
  second();
  expect(solo.get()).toBe(null);
  expect(store.fields['scratch']!.get()).toBe(5);
  const last = a.controller.openEditor(editorView());
  expect(solo.get()).toBe(null);
  solo.set(2);
  // Gone (a trap does the same): the editor closes all the same.
  a.controller.dispose();
  expect(solo.get()).toBe(2);
  last();
  expect(heard).toEqual([1, null, 2, null]);
});
it('resets what is declared so before the controller hears of the preset', () => {
  const a = instance();
  const { presets, store } = a.context.state;
  const steps = a.context.parameters.list.find((p) => p.id === 'steps')!;
  a.controller.openEditor(editorView());
  steps.set(3 as never);
  store.fields['delta']!.set(true);
  store.fields['soloBand']!.set(4);
  store.fields['scratch']!.set(5);
  presets.load({ source: 'factory', id: 'warm' }, { history: true });
  expect(steps.get()).toBe(0);
  expect(store.snapshot()).toMatchObject({
    delta: false,
    soloBand: null,
    scratch: 5,
  });
  a.context.parameters.history.undo();
  expect(steps.get()).toBe(3);
  expect(store.snapshot()).toMatchObject({ delta: true, soloBand: null });
});
