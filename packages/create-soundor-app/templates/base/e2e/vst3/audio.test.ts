// The built plugin's audio, in Soundor's VST3 host without an editor: these
// tests need no display.

import { launchHost, rms, sine } from '@soundor/vitest-e2e';
import { expect, test } from 'vitest';

const tone = () => sine(440, { seconds: 0.5, amplitude: 0.5 });

test('at 0 dB, the audio passes through unchanged', async () => {
  const host = await launchHost();
  const input = tone();

  const { outputs } = await host.process({ inputs: [[input, input]] });

  expect(outputs[0]![0]).toBeCloseToAudio(input);
  expect(outputs[0]![1]).toBeCloseToAudio(input);
});

test('the gain parameter turns the audio down', async () => {
  const host = await launchHost();
  await host.parameter('Gain').set({ plain: -24 });
  // The processor ramps to a new gain over one block: let it get there.
  await host.process({ frames: 512 });
  const input = tone();

  const { outputs } = await host.process({ inputs: [[input, input]] });

  const decibels = 20 * Math.log10(rms(outputs[0]![0]!) / rms(input));
  expect(decibels).toBeCloseTo(-24, 1);
});

test('a saved session brings the gain back', async () => {
  const first = await launchHost();
  await first.parameter('Gain').set({ plain: -6 });
  const state = await first.getState();

  const second = await launchHost();
  await second.setState(state);

  expect((await second.parameter('Gain').get()).plain).toBeCloseTo(-6);
});
