// The built plugin in Soundor's VST3 host, its editor open, as a DAW shows it:
// `pnpm test:vst3`. The tests run in Node and drive the real UI.

import { launchPlugin } from '@soundor/vitest-e2e';
import { expect, test } from 'vitest';

test('dragging the slider to its end sets the most gain', async () => {
  const plugin = await launchPlugin();
  const slider = plugin.getByRole('adjustable', { name: 'Gain' });

  // From the middle, further right than the slider is long.
  await slider.drag({ deltaX: 400 });

  await expect(slider).toHaveValueText('12.0 dB');
  await expect(plugin.parameter('Gain')).toHaveNormalizedValue(1);
});

test('the slider takes the keyboard, and Reset restores the default', async () => {
  const plugin = await launchPlugin();
  const slider = plugin.getByRole('adjustable', { name: 'Gain' });

  await slider.press('ArrowLeft');
  await expect(slider).toHaveFocus();
  await expect(slider).toHaveValueText('-1.0 dB');

  await plugin.getByRole('button', { name: 'Reset Gain' }).click();
  await expect(slider).toHaveValueText('0.0 dB');
});

test('automation from the host moves the slider', async () => {
  const plugin = await launchPlugin();

  await plugin.parameter('Gain').set({ plain: -24 });

  await expect(plugin.getByText('-24.0 dB')).toBeVisible();
});
