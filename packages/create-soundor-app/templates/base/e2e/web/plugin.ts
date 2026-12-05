import { expect, type Page } from '@playwright/test';

/** Opens the web build, and waits for the plugin's UI. */
export async function openPlugin(page: Page): Promise<void> {
  await listenToOutput(page);
  await page.goto('/');
  await expect(page.getByText('Soundor + React + Rust')).toBeVisible();
}

/** The plugin's gain slider (the host's settings have a control too). */
export const gainSlider = (page: Page) =>
  page.getByRole('slider', { name: 'Gain', exact: true }).first();

/** Presses Play in the web host: the default input plays through the plugin. */
export async function play(page: Page): Promise<void> {
  await page
    .getByRole('toolbar', { name: 'Host' })
    .getByRole('button', { name: 'Play', exact: true })
    .click();
}

/**
 * Before the page loads, puts an analyser on what the web host sends to the
 * speakers, so that `outputLevel()` can measure it.
 */
async function listenToOutput(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (
      this: AudioNode,
      ...args: unknown[]
    ) => unknown;
    AudioNode.prototype.connect = function (
      this: AudioNode,
      ...args: unknown[]
    ) {
      if (args[0] instanceof AudioDestinationNode) {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 8192;
        connect.call(this, analyser);
        (window as { output?: AnalyserNode }).output = analyser;
      }
      return connect.apply(this, args);
    } as typeof AudioNode.prototype.connect;
  });
}

/** The level of what the plugin plays now, in dB (RMS, full scale 0 dB). */
export function outputLevel(page: Page): Promise<number> {
  return page.evaluate(() => {
    const analyser = (window as { output?: AnalyserNode }).output;
    if (!analyser) return -Infinity;
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    const power =
      samples.reduce((sum, sample) => sum + sample * sample, 0) /
      samples.length;
    return 10 * Math.log10(power);
  });
}

/**
 * The output level once it has settled, in dB: after Play, the host fades the
 * sound in. Settled means two readings a quarter of a second apart agree.
 */
export async function settledLevel(page: Page): Promise<number> {
  let previous = await outputLevel(page);
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.waitForTimeout(250);
    const level = await outputLevel(page);
    if (Math.abs(level - previous) < 0.05) return level;
    previous = level;
  }
  throw new Error(`The output level did not settle (last ${previous} dB)`);
}

/**
 * The parameters the web runtime last saved in IndexedDB. It saves shortly
 * after a change, so a test that reloads waits for this first.
 */
export function savedParameters(
  page: Page,
): Promise<Record<string, unknown> | undefined> {
  return page.evaluate(async () => {
    const info = (await indexedDB.databases()).find(({ name }) =>
      name?.startsWith('soundor/'),
    );
    if (!info?.name) return undefined;
    const name = info.name;
    const text = await new Promise<unknown>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const get = request.result
          .transaction('storage', 'readonly')
          .objectStore('storage')
          .get('soundor:snapshot:v1');
        get.onerror = () => reject(get.error);
        get.onsuccess = () => {
          request.result.close();
          resolve(get.result);
        };
      };
    });
    return typeof text === 'string'
      ? (JSON.parse(text) as { parameters: Record<string, unknown> }).parameters
      : undefined;
  });
}
