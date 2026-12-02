// The web runtime's audio inputs, switched in the host's settings while it
// plays: the plugin's own (web/inputs.ts), microphone and audio files.
import { expect, test } from '@playwright/test';
import { writeWav } from '@soundor/vitest-e2e';

import { openPlugin } from './plugin';

test.use({
  launchOptions: {
    args: [
      '--enable-unsafe-swiftshader',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
});

test('the host switches between a custom input and a real microphone stream', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['microphone']);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const state = window as unknown as {
      captures: MediaStream[];
      captureRequests: number;
    };
    state.captures = [];
    state.captureRequests = 0;
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      state.captureRequests++;
      const stream = await getUserMedia(constraints);
      state.captures.push(stream);
      return stream;
    };
  });
  await openPlugin(page);
  // Source controls stay in settings; the plugin has no extra toolbar.
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Host settings', exact: true })
    .click();
  const input = page.getByLabel('Input', { exact: true });
  await expect(input).toHaveValue('e2e-tone');
  await expect(
    page.getByRole('option', { name: 'Test tone · 440 Hz' }),
  ).toHaveCount(1);
  await input.selectOption('microphone');
  await expect(
    page.getByText('Press Play to use the microphone', { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { captureRequests: number }).captureRequests,
    ),
  ).toBe(0);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(
    page.getByText('Microphone active', { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { captures: MediaStream[] }
        ).captures[0]!.getAudioTracks()[0]!.readyState,
    ),
  ).toBe('live');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { captures: MediaStream[] }
        ).captures[0]!.getAudioTracks()[0]!.readyState,
    ),
  ).toBe('ended');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(
    page.getByText('Microphone active', { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { captures: MediaStream[] }).captures.length,
    ),
  ).toBe(2);
  await input.selectOption('e2e-tone');
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { captures: MediaStream[] }
        ).captures[1]!.getAudioTracks()[0]!.readyState,
    ),
  ).toBe('ended');
  await expect(
    page.getByText('Microphone active', { exact: true }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('microphone permission denial is actionable and leaves other inputs usable', async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await openPlugin(page);
  await page
    .getByRole('button', { name: 'Host settings', exact: true })
    .click();
  await page.getByLabel('Input', { exact: true }).selectOption('microphone');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('permission was denied');
  await expect(page.getByRole('button', { name: 'Retry input' })).toBeVisible();
  await page.getByLabel('Input', { exact: true }).selectOption('e2e-tone');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
});

test('the host can replace an audio file without switching inputs', async ({
  page,
}, testInfo) => {
  const first = testInfo.outputPath('first.wav');
  const second = testInfo.outputPath('second.wav');
  for (const path of [first, second]) {
    writeWav(path, { sampleRate: 48000, channels: [new Float32Array(4800)] });
  }

  await openPlugin(page);
  await page
    .getByRole('button', { name: 'Host settings', exact: true })
    .click();
  const input = page.getByLabel('Input', { exact: true });
  const changeFile = page.getByRole('button', { name: 'Change file…' });
  await expect(changeFile).toHaveCount(0);
  const [initialPicker] = await Promise.all([
    page.waitForEvent('filechooser'),
    input.selectOption('file'),
  ]);
  await initialPicker.setFiles(first);
  const firstStatus = page.getByText('Audio on · first.wav', { exact: true });
  await expect(firstStatus).toBeVisible();
  await expect(page.getByText('Loading input…', { exact: true })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Play', exact: true }).click();

  const [cancelledPicker] = await Promise.all([
    page.waitForEvent('filechooser'),
    changeFile.click(),
  ]);
  // An empty input lets the browser report a change if the same file is chosen.
  expect(
    await cancelledPicker.element().evaluate((element) => element.value),
  ).toBe('');
  await cancelledPicker.element().dispatchEvent('cancel', { bubbles: true });
  await expect(firstStatus).toBeVisible();
  await expect(input).toHaveValue('file');

  const [replacementPicker] = await Promise.all([
    page.waitForEvent('filechooser'),
    changeFile.click(),
  ]);
  await replacementPicker.setFiles(second);
  await expect(
    page.getByText('Audio on · second.wav', { exact: true }),
  ).toBeVisible();
  await expect(input).toHaveValue('file');
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
});
