// Live audio and the transport, headless: SDL's dummy output device plays in
// real time without a sound card.
import {
  copyFileSync,
  mkdtempSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, test } from 'vitest';

import { GAIN, PEAK, closeAll, constant, launch } from './fixtures.ts';

afterEach(closeAll);

const dummyAudio = { env: { SDL_AUDIO_DRIVER: 'dummy' } };

async function until(check: () => Promise<boolean>, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A mono 16-bit WAV file of a constant level. */
function writeWav(
  path: string,
  frames: number,
  level: number,
  rate = 48_000,
): void {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + frames * 2, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(frames * 2, 40);
  if (level === 0) {
    writeFileSync(path, header);
    truncateSync(path, header.length + frames * 2);
    return;
  }
  const data = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++)
    data.writeInt16LE(Math.round(level * 32767), i * 2);
  writeFileSync(path, Buffer.concat([header, data]));
}

test('sets and reads the transport without processing', async () => {
  const host = await launch('Fixture Gain');
  expect(await host.getTransport()).toMatchObject({
    playing: false,
    tempo: 120,
    samplePosition: 0,
  });
  expect(
    await host.setTransport({ tempo: 90, musicalPosition: 4 }),
  ).toMatchObject({ tempo: 90, samplePosition: 128_000, musicalPosition: 4 });
  // Processing starts from it.
  const { transport } = await host.process({ frames: 16 });
  expect(transport).toMatchObject({ tempo: 90, samplePosition: 128_000 });
  await expect(host.setTransport({ tempo: 0 })).rejects.toMatchObject({
    code: 'invalid-request',
  });
});

test('plays live: the plugin processes the input while the transport plays', async () => {
  const host = await launch('Fixture Gain', dummyAudio);
  expect(await host.getAudio()).toMatchObject({
    running: false,
    input: 'piano',
  });
  const status = await host.startAudio({ volume: 0.5 });
  expect(status).toMatchObject({ running: true, volume: 0.5, error: null });
  expect(status.device).toEqual(expect.any(String));

  // Stopped: the transport stays.
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect((await host.getTransport()).samplePosition).toBe(0);

  await host.setParameter(GAIN, 1);
  await host.setTransport({ playing: true });
  await until(async () => (await host.getTransport()).samplePosition > 4800);
  // The processor's output peak (an output parameter) reaches the controller.
  await until(async () => (await host.getParameter(PEAK)).normalized > 0.1);

  // Offline processing waits for live audio to stop.
  await expect(host.process({ frames: 16 })).rejects.toMatchObject({
    code: 'invalid-state',
  });
  // Requests that change the plugin still work while it plays.
  await host.reset();
  await host.getState();

  expect(await host.stopAudio()).toMatchObject({ running: false });
  const { outputs } = await host.process({
    inputs: [[constant(16, 0.5), constant(16, 0.5)]],
  });
  expect(outputs[0]![0]![15]).toBeCloseTo(0.5 * 2, 5);
});

test('switches generated inputs during playback', async () => {
  const host = await launch('Fixture Gain', dummyAudio);
  await host.startAudio({ input: 'none' });
  await host.setParameter(GAIN, 1);
  await host.setTransport({ playing: true });
  for (const input of [
    'piano',
    'guitar',
    'oscillator',
    'sine',
    'whiteNoise',
    'sweep',
    'drums',
    'impulse',
  ] as const) {
    expect((await host.setAudio({ input })).input).toBe(input);
    expect((await host.getAudio()).input).toBe(input);
    // A one-sample impulse can fall between meter polls.
    if (input !== 'impulse')
      await until(async () => (await host.getParameter(PEAK)).normalized > 0.1);
    await host.setAudio({ input: 'none' });
    await until(async () => (await host.getParameter(PEAK)).normalized === 0);
  }
});

test.for(['wav', 'mp3', 'flac'])(
  'loops a %s file through the plugin',
  async (format, { onTestFinished }) => {
    const host = await launch('Fixture Gain', dummyAudio);
    const dir = mkdtempSync(join(tmpdir(), 'vst3-host-audio-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, `töne.${format}`);
    if (format === 'wav') {
      writeWav(file, 4400, 0.25, 44_100);
    } else {
      // Synthetic mono 440 Hz tone at 44.1 kHz, about 100 ms long.
      copyFileSync(new URL(`./tone.${format}`, import.meta.url), file);
    }
    expect(await host.setAudio({ file })).toMatchObject({
      input: 'file',
      file,
    });
    await host.setParameter(GAIN, 1);
    await host.startAudio();
    await host.setTransport({ playing: true });
    // Measure plugin output well past the end of one play-through.
    await until(
      async () => (await host.getTransport()).samplePosition > 15_000,
    );
    await until(async () => {
      const { normalized } = await host.getParameter(PEAK);
      return normalized > 0.4 && normalized < 0.6;
    });
  },
);

test('keeps playing after a failed file replacement and reloads an edited file', async ({
  onTestFinished,
}) => {
  const host = await launch('Fixture Gain', dummyAudio);
  const dir = mkdtempSync(join(tmpdir(), 'vst3-host-wav-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'input.wav');
  writeWav(file, 4800, 0.25);
  expect(await host.setAudio({ file })).toMatchObject({ input: 'file', file });
  await host.setParameter(GAIN, 1);
  await host.startAudio();
  await host.setTransport({ playing: true });
  await until(async () => (await host.getParameter(PEAK)).normalized > 0.1);

  const invalid = join(dir, 'invalid.mp3');
  writeFileSync(invalid, 'not an audio file');
  await expect(host.setAudio({ file: invalid })).rejects.toMatchObject({
    code: 'invalid-request',
  });
  const oversized = join(dir, 'oversized.wav');
  writeWav(oversized, 16_777_217, 0);
  await expect(host.setAudio({ file: oversized })).rejects.toMatchObject({
    code: 'invalid-request',
    message: expect.stringContaining('decoded audio file exceeds 64 MiB'),
  });
  writeWav(oversized, 1_400_000, 0, 8_000);
  await expect(host.setAudio({ file: oversized })).rejects.toMatchObject({
    code: 'invalid-request',
    message: expect.stringContaining('converted audio file exceeds 64 MiB'),
  });
  expect(await host.getAudio()).toMatchObject({
    running: true,
    input: 'file',
    file,
  });
  const { samplePosition } = await host.getTransport();
  await until(
    async () =>
      (await host.getTransport()).samplePosition > samplePosition + 4800,
  );
  expect((await host.getParameter(PEAK)).normalized).toBeCloseTo(0.5, 2);

  writeWav(file, 4800, 0.4);
  await host.setAudio({ file });
  await until(async () => (await host.getParameter(PEAK)).normalized > 0.6);
  await expect(
    host.setAudio({ input: 'tape' as 'none' }),
  ).rejects.toMatchObject({ code: 'invalid-request' });
  expect(await host.setAudio({ input: 'none', muted: true })).toMatchObject({
    input: 'none',
    muted: true,
  });
});

test('fails to start without an audio device', async () => {
  const host = await launch('Fixture Gain', {
    env: { SDL_AUDIO_DRIVER: 'no-such-driver' },
  });
  await expect(host.startAudio()).rejects.toMatchObject({
    code: 'audio-unavailable',
  });
  expect(await host.getAudio()).toMatchObject({ running: false });
});
