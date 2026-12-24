// The plugin in the web runtime: the engine's WebAssembly core lays it out
// and its DOM adapter shows it, with the browser's drawing, input and ARIA.
import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import {
  olderCompare,
  olderProject,
  olderReport,
} from '../support/older-project';
import { coverage, decodePng } from '../support/pixels';
import { byDebugId, collectErrors, openPlugin } from './plugin';

test('each way of drawing shows its color', async ({ page }) => {
  await openPlugin(page);
  await expect(byDebugId(page, 'webgl.status')).toHaveText('WebGL 2');

  for (const [id, color] of [
    ['swatch.view', '#ff0000'],
    ['swatch.canvas', '#00ff00'],
    ['swatch.webgl', '#0000ff'],
    ['swatch.image', '#ff00ff'],
  ] as const)
    await expect
      .poll(async () =>
        coverage(decodePng(await byDebugId(page, id).screenshot()), color),
      )
      .toBe(1);
});

test('the language and the Web globals pass their checks', async ({ page }) => {
  await openPlugin(page);

  await expect(byDebugId(page, 'checks')).toHaveText(
    /^JavaScript: (\d+) of \1 passed$/,
    { timeout: 10_000 },
  );
});

test('controls take the pointer and the keyboard, as ARIA says', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPlugin(page);
  const slider = page.getByRole('slider', { name: 'Gain', exact: true });
  const bypass = page.getByRole('button', { name: 'Bypass', exact: true });

  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '1.02x');
  await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute('aria-valuetext', '1.00x');

  await bypass.click();
  await expect(bypass).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('radio', { name: 'Invert', exact: true }).click();
  await expect(
    page.getByRole('radio', { name: 'Invert', exact: true }),
  ).toBeChecked();

  const note = page.getByRole('textbox', { name: 'Note', exact: true });
  await note.click();
  await page.keyboard.type('typed in the browser');
  await page.keyboard.press('Enter');
  await expect(byDebugId(page, 'note')).toHaveText(
    'Note: typed in the browser',
  );
  expect(errors).toEqual([]);
});

test('the Rust controller answers, and the processor streams what it plays', async ({
  page,
}) => {
  await openPlugin(page);
  await page.getByRole('button', { name: 'Count later', exact: true }).click();
  await expect(byDebugId(page, 'native.count')).toHaveText('Counted 1');
  await expect(byDebugId(page, 'native.event')).toHaveText('Event 1');

  await page.getByRole('button', { name: 'Play', exact: true }).click();

  // The test tone, at full scale, through Gain 1.
  await expect(byDebugId(page, 'native.peak')).toHaveText(
    /^Peak (0\.9|1\.0)\d\d$/,
  );
  await expect(byDebugId(page, 'native.scope')).toHaveText(
    /^Scope 64 samples, first -?[01]\.\d{3}$/,
  );
});

test("the processor knows of the page's editor", async ({ page }) => {
  await openPlugin(page);
  await page
    .getByRole('button', { name: 'Host settings', exact: true })
    .click();
  await page.getByLabel('Watch editors', { exact: true }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  // Open, and visible.
  await expect(byDebugId(page, 'native.peak')).toHaveText('Peak 0.750');
});

test('saveFile() downloads the file', async ({ page }) => {
  await openPlugin(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save file', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('soundor-e2e.txt');
  expect(await readFile(await download.path(), 'utf8')).toBe(
    'Saved by soundor-e2e ✓',
  );
  await expect(byDebugId(page, 'save.result')).toHaveText(
    'Saved: soundor-e2e.txt',
  );
});

test('openFiles() reads the files picked, of its types only', async ({
  page,
}) => {
  await openPlugin(page);
  const pick = async (...names: string[]) => {
    const choosing = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Open files', exact: true }).click();
    const chooser = await choosing;
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles(
      names.map((name) => ({
        name,
        mimeType: 'text/plain',
        buffer: Buffer.from('é'),
      })),
    );
  };
  const result = byDebugId(page, 'open.result');
  await pick('one.e2e.txt', 'TWO.E2E.TXT');
  await expect(result).toHaveText(
    'Opened: one.e2e.txt (2): é, TWO.E2E.TXT (2): é',
  );
  await pick('one.e2e.txt', 'other.txt');
  await expect(result).toHaveText('Opened: TypeError');
});

test('saves a user preset, which the next page lists and loads', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPlugin(page);
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  await expect(byDebugId(page, 'preset.current')).toHaveText('Mine');
  // The page saves its state 100 ms after the last change.
  await page.waitForTimeout(500);
  await page.reload();
  await page
    .getByRole('button', { name: 'Host settings', exact: true })
    .click();
  const preset = page.getByLabel('Preset', { exact: true });
  // Saved with the page's state, and listed from IndexedDB.
  await expect(preset).toHaveValue('user:Mine');
  await expect(preset.locator('option:checked')).toHaveText('Mine (user)');
  expect(errors).toEqual([]);
});

test('switches A and B as one undo step, kept with the page', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPlugin(page);
  const compare = byDebugId(page, 'compare');
  const preset = byDebugId(page, 'preset.current');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await button('Quiet invert').click();
  await button('A/B').click();
  await button('Unity').click();
  await button('Keep').click();
  await button('A/B').click();
  await expect(preset).toHaveText('Quiet invert');
  await expect(compare).toHaveText(
    'A, other 1.00, slots 1.00, versions V1 1.00',
  );
  await button('Undo').click();
  await expect(preset).toHaveText('Unity');
  await expect(compare).toHaveText(
    'B, other 0.50, slots 1.00, versions V1 1.00',
  );
  // The page saves its state 100 ms after the last change.
  await page.waitForTimeout(500);
  await page.reload();
  await expect(compare).toHaveText(
    'B, other 0.50, slots 1.00, versions V1 1.00',
  );
  await button('A/B').click();
  await expect(preset).toHaveText('Quiet invert');
  expect(errors).toEqual([]);
});

test('auditions a preset without loading it, until an edit or a load', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPlugin(page);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const listen = byDebugId(page, 'listen');
  const preset = byDebugId(page, 'preset.current');
  await button('Listen').click();
  await expect(listen).toHaveText('Plays Quiet invert, gain 0.5');
  await expect(preset).toHaveText('Unity');
  await expect(byDebugId(page, 'history')).toHaveText(
    'Undo nothing, redo nothing',
  );
  await button('Stop listening').click();
  await expect(listen).toHaveText('Plays its own');
  await button('Hooks').click();
  await expect(byDebugId(page, 'lifecycle')).toHaveText(
    'initialized; opened 1 of 1; plays Quiet invert; plays its own',
  );

  await button('Listen').click();
  await page
    .getByRole('slider', { name: 'Gain', exact: true })
    .first()
    .press('ArrowLeft');
  await expect(listen).toHaveText('Plays its own');
  await expect(preset).toHaveText('Unity (modified)');
  await button('Listen').click();
  await button('Quiet invert').click();
  await expect(listen).toHaveText('Plays its own');
  await expect(preset).toHaveText('Quiet invert');
  expect(errors).toEqual([]);
});

test('migrates an older saved page, with each preset value in it', async ({
  page,
}) => {
  await openPlugin(page);
  // The page saves its state 100 ms after the last change.
  await page.getByRole('button', { name: 'Quiet invert', exact: true }).click();
  await page.waitForTimeout(500);
  await page.evaluate(async (older) => {
    const databases = await indexedDB.databases();
    for (const { name } of databases) {
      if (!name?.includes('dev.soundor.e2e')) continue;
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error!);
      });
      const key = 'soundor:snapshot:v1';
      for (const store of database.objectStoreNames) {
        const objects = database
          .transaction(store, 'readwrite')
          .objectStore(store);
        await new Promise<void>((resolve, reject) => {
          const read = objects.get(key);
          read.onerror = () => reject(read.error!);
          read.onsuccess = () => {
            if (typeof read.result !== 'string') return resolve();
            const saved = JSON.parse(read.result) as object;
            const write = objects.put(
              JSON.stringify({ ...saved, ...older }),
              key,
            );
            write.onsuccess = () => resolve();
            write.onerror = () => reject(write.error!);
          };
        });
      }
      database.close();
    }
  }, olderProject);
  await page.reload();
  await expect(byDebugId(page, 'compare')).toHaveText(olderCompare);
  await expect(byDebugId(page, 'restore')).toHaveText(olderReport);
});

test("the host's preset selector loads a factory preset and follows the plugin's", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPlugin(page);
  await page
    .getByRole('button', { name: 'Host settings', exact: true })
    .click();
  const preset = page.getByLabel('Preset', { exact: true });
  await expect(preset).toHaveValue('factory:unity');

  await preset.selectOption('factory:quiet-invert');
  await expect(byDebugId(page, 'preset.current')).toHaveText('Quiet invert');
  await expect(byDebugId(page, 'note')).toHaveText('Note: Quiet invert');

  // Loaded by the plugin, the host shows it. Bypass is not in presets, so
  // it leaves the preset as it is; a parameter presets carry modifies it.
  await page.getByRole('button', { name: 'Unity', exact: true }).click();
  await expect(preset).toHaveValue('factory:unity');
  await page.getByRole('button', { name: 'Bypass', exact: true }).click();
  await expect(byDebugId(page, 'preset.current')).toHaveText('Unity');
  await page.getByRole('radio', { name: 'Invert', exact: true }).click();
  await expect(byDebugId(page, 'preset.current')).toHaveText(
    'Unity (modified)',
  );
  await expect(preset.locator('option:checked')).toHaveText('Unity (modified)');
  expect(errors).toEqual([]);
});

test("the Rust controller hears of the page's editor, its size and preset loads", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPlugin(page);
  const hooks = async () => {
    await page.getByRole('button', { name: 'Hooks', exact: true }).click();
    return byDebugId(page, 'lifecycle').textContent();
  };
  await expect.poll(hooks).toBe('initialized; opened 1 of 1');

  await page.getByRole('button', { name: 'Ask size', exact: true }).click();
  await expect(byDebugId(page, 'lifecycle')).toHaveText('asked');
  await expect(byDebugId(page, 'view.size')).toHaveText('900×600');
  await page.getByRole('button', { name: 'Quiet invert', exact: true }).click();

  await expect
    .poll(hooks)
    .toBe(
      'initialized; opened 1 of 1; size 900x600 view 900x600; loaded quiet-invert',
    );
  expect(errors).toEqual([]);
});

test('editor and instance state start again with the page, and presets reset', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openPlugin(page);
  const audition = byDebugId(page, 'audition');
  const press = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await press('Audition');
  await expect(audition).toHaveText('Takes 1, delta on');
  await press('Quiet invert');
  await expect(audition).toHaveText('Takes 1, delta off');
  await press('Audition');
  await expect(audition).toHaveText('Takes 2, delta on');
  // The page saves what is persistent.
  await page.waitForTimeout(300);
  await openPlugin(page);
  await expect(byDebugId(page, 'note')).toHaveText('Note: Quiet invert');
  await expect(audition).toHaveText('Takes 0, delta off');
  expect(errors).toEqual([]);
});
