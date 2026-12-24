/**
 * The plugin's Rust processor in a Web Audio graph: an AudioWorkletNode
 * running the worklet of `worklet.ts` on the module's bytes, with the
 * parameters' and the transport's values posted to it as they change.
 */

import type { WasmStream, WasmContract } from './wasm-processor.ts';
import {
  PROCESSOR_NAME,
  workletSource,
  type WorkletCommand,
  type WorkletMessage,
  type WorkletOptions,
} from './worklet.ts';

export interface ProcessorNodeOptions {
  /** The processor's WebAssembly module, as built from lib/. */
  readonly wasm: ArrayBuffer | Uint8Array;
  readonly contract: WasmContract;
  /** Each input bus's channels, and each output bus's. */
  readonly inputs: readonly number[];
  readonly outputs: readonly number[];
  readonly streams: readonly WasmStream[];
  /** The parameters' plain values to start with, in the config's order. */
  readonly parameters: readonly number[];
  /** The state snapshot to start with (contract.state bytes), if any. */
  readonly state?: Uint8Array;
  /** The editors to start with (EDITORS_OPEN, EDITORS_VISIBLE); none by default. */
  readonly editors?: number;
  /** The most frames a block holds; 1024 by default. */
  readonly maxFrames?: number;
  /** Read-only parameters' values the processing published, by slot. */
  readonly onPublished?: (values: Float64Array) => void;
  /** Streams that changed: `[index, value]`. */
  readonly onStreams?: (
    changes: readonly (readonly [number, unknown])[],
  ) => void;
  readonly onError?: (message: string) => void;
  /** One bounded MIDI batch; timestamps use this audio context's clock. */
  readonly onMidi?: (batch: Extract<WorkletMessage, { type: 'midi' }>) => void;
}

export interface ProcessorNode {
  readonly node: AudioWorkletNode;
  /** Resolves once the processor is prepared; rejects if it could not be. */
  readonly ready: Promise<void>;
  /**
   * The parameters' plain values, from the processing's next block. With a
   * `state` snapshot (setState()'s), a block gets both or neither.
   */
  setParameters(values: readonly number[], state?: Uint8Array): void;
  /** tempo, seconds, beats (NaN unknown), playing (0 or 1), signature (0 unknown). */
  setTransport(values: readonly number[]): void;
  /**
   * The state the processing reads from its next block: a snapshot of
   * contract.state bytes, laid out as describeAudioState() says.
   */
  setState(snapshot: Uint8Array): void;
  /**
   * The plugin instance's editors, all of them together, as the processing
   * sees them from its next block: EDITORS_OPEN and EDITORS_VISIBLE.
   */
  setEditors(flags: number): void;
  /** Posts a generated, owned resource payload for installation between blocks. */
  publishResource(index: number, bytes: Uint8Array): void;
  /** Bounded next-block or host-timed input. Source 1 host, 2 UI, 3 controller. */
  sendMidi(
    bytes: number,
    source?: number,
    sampleOffset?: number,
  ): 'sent' | 'full' | 'inactive';
  observeMidi(enabled: boolean, output: boolean): void;
  reset(): void;
  dispose(): void;
}

const modules = new WeakMap<BaseAudioContext, Promise<void>>();

/** Adds the worklet's module to `context`, once. */
function addModule(context: BaseAudioContext): Promise<void> {
  let added = modules.get(context);
  if (added === undefined) {
    const url = URL.createObjectURL(
      new Blob([workletSource()], { type: 'text/javascript' }),
    );
    added = context.audioWorklet
      .addModule(url)
      .finally(() => URL.revokeObjectURL(url));
    modules.set(context, added);
  }
  return added;
}

export async function createProcessorNode(
  context: BaseAudioContext,
  options: ProcessorNodeOptions,
): Promise<ProcessorNode> {
  await addModule(context);
  const bytes =
    options.wasm instanceof Uint8Array
      ? options.wasm.slice().buffer
      : options.wasm.slice(0);
  const processorOptions: WorkletOptions = {
    wasm: bytes,
    contract: options.contract,
    inputs: options.inputs,
    outputs: options.outputs,
    streams: options.streams,
    parameters: options.parameters,
    ...(options.state !== undefined ? { state: options.state.slice() } : {}),
    ...(options.editors !== undefined ? { editors: options.editors } : {}),
    maxFrames: options.maxFrames ?? 1024,
  };
  const node = new AudioWorkletNode(context, PROCESSOR_NAME, {
    numberOfInputs: options.inputs.length,
    // A MIDI-only processor needs a silent graph output to keep the worklet clocked.
    numberOfOutputs: Math.max(1, options.outputs.length),
    outputChannelCount: options.outputs.length ? [...options.outputs] : [1],
    // The main input's channels exactly, as the processor was prepared.
    ...(options.inputs.length > 0
      ? {
          channelCount: Math.max(1, options.inputs[0]!),
          channelCountMode: 'explicit' as const,
        }
      : {}),
    processorOptions,
  });
  let settle: { resolve(): void; reject(error: Error): void };
  const ready = new Promise<void>((resolve, reject) => {
    settle = { resolve, reject };
  });
  let midiPending = 0;
  let midiResetPending = false;
  const post = (command: WorkletCommand) => node.port.postMessage(command);
  node.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
    const message = event.data;
    if (message.type === 'ready') settle.resolve();
    else if (message.type === 'error') {
      settle.reject(new Error(message.message));
      options.onError?.(message.message);
    } else if (message.type === 'published')
      options.onPublished?.(message.values);
    else if (message.type === 'streams') options.onStreams?.(message.changes);
    else if (message.type === 'midiAck') {
      midiPending = Math.max(0, midiPending - message.count);
      midiResetPending = false;
    } else if (message.type === 'midi') {
      try {
        options.onMidi?.(message);
      } finally {
        post({ type: 'midiRead' });
      }
    }
  };
  // Awaited or not: a failure also reaches onError.
  ready.catch(() => {});
  let disposed = false;
  return {
    node,
    ready,
    setParameters: (values, state) =>
      post({
        type: 'parameters',
        values: [...values],
        ...(state !== undefined ? { state: state.slice() } : {}),
      }),
    setTransport: (values) => post({ type: 'transport', values: [...values] }),
    setState: (snapshot) => post({ type: 'state', snapshot: snapshot.slice() }),
    setEditors: (flags) => post({ type: 'editors', flags }),
    publishResource: (index, bytes) => {
      if (disposed) return;
      const payload = bytes.slice();
      node.port.postMessage(
        { type: 'resource', index, bytes: payload } satisfies WorkletCommand,
        [payload.buffer],
      );
    },
    sendMidi: (bytes, source = 1, sampleOffset = 0) => {
      if (disposed || context.state !== 'running') return 'inactive';
      if (
        !Number.isInteger(bytes) ||
        bytes < 0 ||
        bytes > 0xffffff ||
        !Number.isInteger(source) ||
        source < 1 ||
        source > 3 ||
        !Number.isInteger(sampleOffset) ||
        sampleOffset < 0 ||
        sampleOffset >= (options.maxFrames ?? 1024)
      )
        throw new RangeError('Invalid MIDI packet');
      if (midiPending >= 1024) {
        if (!midiResetPending) {
          post({ type: 'reset' });
          midiResetPending = true;
        }
        return 'full';
      }
      midiPending++;
      post({ type: 'midi', offset: sampleOffset, bytes, source });
      return 'sent';
    },
    observeMidi: (enabled, output) =>
      post({ type: 'midiObserve', enabled, output }),
    reset: () => {
      if (!midiResetPending) {
        midiResetPending = true;
        post({ type: 'reset' });
      }
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      settle.reject(new Error('The processor was disposed'));
      post({ type: 'dispose' });
      node.port.onmessage = null;
      node.port.close();
      node.disconnect();
    },
  };
}
