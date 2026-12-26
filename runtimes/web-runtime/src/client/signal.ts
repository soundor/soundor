import type { Signal } from '../input-options';
import type { WebHost } from './host';

// AudioWorkletGlobalScope. Keep the generator self-contained so a bundled
// host can register it from a Blob, like the engine's processor worklet.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: new (...args: never[]) => AudioWorkletProcessor,
): void;

function register(name: string) {
  // Mirror the native host's four-bar phrases and damped string partials.
  const keys = [
    45, 0, 64, 71, 60, 0, 69, 64, 41, 0, 60, 67, 57, 64, 0, 60, 48, 0, 67, 74,
    64, 0, 71, 67, 43, 0, 62, 69, 59, 67, 62, 0,
  ];
  const strings = [
    45, 52, 60, 64, 57, 67, 64, 60, 41, 48, 57, 60, 53, 64, 60, 57, 48, 55, 64,
    67, 60, 62, 67, 64, 43, 50, 59, 62, 55, 64, 62, 59,
  ];
  const harmony = [60, 64, 57, 60, 64, 67, 59, 62];
  const hammer = [1, 0.54, 0.27, 0.12, 0.08, 0.035, 0.02, 0.01, 0.28];
  class Voice {
    // Each partial stores its current and previous sample and two recurrence coefficients.
    partials = new Float64Array(hammer.length * 4);
    attack = 0;
    age = 8;
    trigger(note: number, guitar: boolean, level: number) {
      const pitch = 440 * 2 ** ((note - 69) / 12);
      this.age = note === 0 ? 8 : 0;
      this.attack = 0;
      for (let i = 0; i < hammer.length; i++) {
        const h = i + 1;
        const ratio = guitar
          ? h
          : i === 8
            ? 1.002
            : h * Math.sqrt(1 + 0.00032 * h * h);
        const weight = guitar ? Math.sin(0.61 * h) / (0.573 * h) : hammer[i]!;
        const angle = (2 * Math.PI * pitch * ratio) / sampleRate;
        const decay = Math.exp(
          -(guitar ? 2.8 + 0.32 * h * h : 1.25 + 0.42 * ratio) / sampleRate,
        );
        const amplitude = angle < 2 * Math.PI * 0.45 ? level * weight : 0;
        this.partials[i * 4] = 0;
        this.partials[i * 4 + 1] = (-amplitude * Math.sin(angle)) / decay;
        this.partials[i * 4 + 2] = 2 * decay * Math.cos(angle);
        this.partials[i * 4 + 3] = decay * decay;
      }
    }

    tick(step: number, rise: number) {
      if (this.age >= 8) return 0;
      let sum = 0;
      const p = this.partials;
      for (let i = 0; i < p.length; i += 4) {
        const next = p[i + 2]! * p[i]! - p[i + 3]! * p[i + 1]!;
        p[i + 1] = p[i]!;
        p[i] = next;
        sum += next;
      }
      this.attack = Math.min(1, this.attack + rise);
      this.age += step;
      return sum * this.attack * Math.max(0, Math.min(1, 8 - this.age));
    }
  }

  class Generator extends AudioWorkletProcessor {
    source: Signal;
    tempo: number;
    running = true;
    phase = 0;
    elapsed = 0;
    frame = 0;
    seed = 1;
    beat = 0;
    previousNoise = 0;

    constructor({
      processorOptions,
    }: {
      processorOptions: { source: Signal; tempo: number };
    }) {
      super();
      this.source = processorOptions.source;
      this.tempo = processorOptions.tempo;
      this.port.onmessage = ({ data }: MessageEvent<number | null>) => {
        if (data === null) this.running = false;
        else this.tempo = data;
      };
    }

    noise() {
      let x = this.seed;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      this.seed = x;
      return (x >>> 8) / 8388608 - 1;
    }

    sine(frequency: number) {
      const sample = Math.sin(2 * Math.PI * this.phase);
      this.phase += frequency / sampleRate;
      this.phase -= Math.floor(this.phase);
      return sample;
    }

    // Same pitch envelope, noise sequence and beat timing as the native host.
    drums() {
      const t = this.elapsed;
      const white = this.noise();
      const hat = (white - this.previousNoise) * 0.06;
      this.previousNoise = white;
      const body =
        this.beat < 1
          ? 0.42 *
            Math.sin(2 * Math.PI * (52 * t + 2.5 * (1 - Math.exp(-45 * t)))) *
            Math.exp(-14 * t)
          : (0.25 * white + 0.15 * Math.sin(2 * Math.PI * 180 * t)) *
            Math.exp(-20 * t);
      const offbeat = 30 / this.tempo;
      const sample =
        body +
        hat *
          (t < offbeat
            ? Math.exp(-100 * t)
            : 1.5 * Math.exp(-70 * (t - offbeat)));
      this.elapsed += 1 / sampleRate;
      const next = this.beat + this.tempo / (60 * sampleRate);
      if (Math.floor(next) !== Math.floor(this.beat)) this.elapsed = 0;
      this.beat = next >= 2 ? next - 2 : next;
      return sample;
    }

    voices = Array.from({ length: 10 }, () => new Voice());
    stepIndex = 0;
    stepPhase = 1;
    instrument(guitar: boolean) {
      if (this.stepPhase >= 1) {
        this.stepPhase -= 1;
        const i = this.stepIndex;
        const accent = i % 4 === 0 ? 1 : i % 2 === 0 ? 0.82 : 0.68;
        this.voices[i % 8]!.trigger(
          (guitar ? strings : keys)[i]!,
          guitar,
          accent * (guitar ? 0.145 : 0.115),
        );
        if (!guitar && i % 4 === 0)
          this.voices[8 + ((i / 4) % 2)]!.trigger(
            harmony[i / 4]!,
            false,
            0.071,
          );
        this.stepIndex = (i + 1) % 32;
      }
      const step = this.tempo / (30 * sampleRate);
      this.stepPhase += step;
      let sum = 0;
      for (let i = 0; i < this.voices.length; i++)
        sum += this.voices[i]!.tick(step, (guitar ? 1100 : 240) / sampleRate);
      return Math.max(-0.95, Math.min(0.95, sum));
    }

    next(): number {
      switch (this.source) {
        case 'piano':
        case 'guitar':
          return this.instrument(this.source === 'guitar');
        case 'sine':
          return 0.3 * this.sine(Math.min(1000, sampleRate * 0.45));
        case 'whiteNoise':
          return 0.2 * this.noise();
        case 'sweep': {
          const end = Math.min(20000, sampleRate * 0.45);
          const frequency = 20 * Math.pow(end / 20, this.elapsed / 5);
          const fade = Math.min(
            1,
            this.elapsed * 100,
            (5 - this.elapsed) * 100,
          );
          const sample = 0.25 * fade * this.sine(frequency);
          this.elapsed += 1 / sampleRate;
          if (this.elapsed >= 5) this.elapsed = this.phase = 0;
          return sample;
        }
        case 'impulse': {
          const sample = this.frame === 0 ? 0.5 : 0;
          if (++this.frame >= Math.round(sampleRate)) this.frame = 0;
          return sample;
        }
        case 'drums':
          return this.drums();
      }
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
      if (!this.running) return false;
      const channel = outputs[0]![0]!;
      for (let i = 0; i < channel.length; i++) channel[i] = this.next();
      return true;
    }
  }
  registerProcessor(name, Generator);
}

const name = 'soundor-input';
const modules = new WeakMap<BaseAudioContext, Promise<void>>();

export async function startSignal(
  context: BaseAudioContext,
  destination: AudioNode,
  source: Signal,
  host: Pick<WebHost, 'snapshot' | 'subscribe'>,
  signal: AbortSignal,
) {
  let added = modules.get(context);
  if (!added) {
    const code = `(${register.toString()})(${JSON.stringify(name)});`;
    const url = URL.createObjectURL(
      new Blob([code], { type: 'text/javascript' }),
    );
    added = context.audioWorklet
      .addModule(url)
      .finally(() => URL.revokeObjectURL(url));
    modules.set(context, added);
  }
  await added;
  if (signal.aborted) return () => {};
  let tempo = host.snapshot().transport?.bpm ?? 120;
  const node = new AudioWorkletNode(context, name, {
    numberOfInputs: 0,
    outputChannelCount: [1],
    processorOptions: { source, tempo },
  });
  node.connect(destination);
  const unsubscribe =
    source === 'drums' || source === 'piano' || source === 'guitar'
      ? host.subscribe(({ transport }) => {
          if (transport && transport.bpm !== tempo) {
            tempo = transport.bpm;
            node.port.postMessage(tempo);
          }
        })
      : undefined;
  return () => {
    unsubscribe?.();
    node.disconnect();
    node.port.postMessage(null);
    node.port.close();
  };
}
