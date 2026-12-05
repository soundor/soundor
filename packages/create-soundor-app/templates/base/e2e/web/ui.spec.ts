// The web build in Chromium, as a browser plays it: `pnpm test:web`. The
// same gestures as e2e/vst3/ui.test.ts, with the browser's layout and input.

import { expect, test } from '@playwright/test';

import { gainSlider, openPlugin, savedParameters } from './plugin';

test.beforeEach(async ({ page }) => {
  await openPlugin(page);
});

test('dragging the slider to its end sets the most gain', async ({ page }) => {
  const slider = gainSlider(page);
  const box = await slider.boundingBox();
  if (!box) throw new Error('The slider is not laid out');
  const y = box.y + box.height / 2;

  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 100, y, { steps: 5 });
  await page.mouse.up();

  await expect(slider).toHaveAttribute('aria-valuetext', '12.0 dB');
});

test('the slider takes the keyboard, and Reset restores the default', async ({
  page,
}) => {
  const slider = gainSlider(page);

  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveAttribute('aria-valuetext', '-1.0 dB');

  await page.getByRole('button', { name: 'Reset Gain' }).click();
  await expect(slider).toHaveAttribute('aria-valuetext', '0.0 dB');
});

test("the host's control moves the slider", async ({ page }) => {
  await page
    .getByRole('button', { name: 'Host settings', exact: true })
    .click();
  const settings = page.getByRole('complementary', { name: 'Host settings' });

  await settings.getByRole('slider', { name: 'Gain' }).focus();
  await page.keyboard.press('Home');

  await expect(gainSlider(page)).toHaveAttribute('aria-valuetext', '-60.0 dB');
});

test('the gain comes back after a reload', async ({ page }) => {
  const slider = gainSlider(page);
  await slider.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(slider).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await expect.poll(() => savedParameters(page)).toMatchObject({ gain: -6 });

  await page.reload();

  await expect(gainSlider(page)).toHaveAttribute('aria-valuetext', '-6.0 dB');
});

test('nothing is logged as an error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.reload();
  await expect(gainSlider(page)).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  expect(errors).toEqual([]);
});
