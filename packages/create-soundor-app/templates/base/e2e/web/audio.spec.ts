// What the plugin plays in the browser: the Rust processor in lib/, compiled
// to WebAssembly, in an AudioWorklet. The web host plays its default input,
// a triangle wave, and the tests measure what comes out.

import { expect, test } from '@playwright/test';

import {
  gainSlider,
  openPlugin,
  outputLevel,
  play,
  settledLevel,
} from './plugin';

test.beforeEach(async ({ page }) => {
  await openPlugin(page);
});

test('Play sends the input through the processor', async ({ page }) => {
  await play(page);

  await expect.poll(() => outputLevel(page)).toBeGreaterThan(-40);
});

test('the gain turns the sound down by as many decibels', async ({ page }) => {
  await play(page);
  await expect.poll(() => outputLevel(page)).toBeGreaterThan(-40);
  const before = await settledLevel(page);

  // Four big steps of 6 dB each: -24 dB.
  const slider = gainSlider(page);
  await slider.focus();
  for (let step = 0; step < 4; step++)
    await page.keyboard.press('Shift+ArrowLeft');
  await expect(slider).toHaveAttribute('aria-valuetext', '-24.0 dB');

  // The change takes a moment to reach the processor, and the sound after it.
  await expect
    .poll(async () => (await outputLevel(page)) - before)
    .toBeCloseTo(-24, 0);
});
