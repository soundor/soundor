import { expect, type Page, test } from '@playwright/test';

/** Fails the test on a page error, a console error or a failed request. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      problems.push(`${response.status()} ${response.url()}`);
    }
  });
  return problems;
}

test('the home page leads into the docs', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Audio plugins with a React UI',
  );
  await page.getByRole('link', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/\/docs\/getting-started\/$/);
  // A placeholder, filled in from the repository.
  await expect(
    page.getByText(/create soundor-app@\d+\.\d+\.\d+/).first(),
  ).toBeVisible();
  await page
    .getByRole('link', { name: 'Parameters and host automation' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Parameters and host automation',
  );
  expect(problems).toEqual([]);
});

test('search finds a page', async ({ page }) => {
  await page.goto('/docs');
  // Fumadocs' search button does nothing until the page has hydrated (the
  // site's own buttons are disabled until then, which Playwright waits for):
  // pressed again until the dialog opens.
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    await page
      .getByRole('button', { name: /search/i })
      .first()
      .click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  // Typed into its input, not at the page: keys typed before the input has
  // focus are lost.
  await dialog.getByRole('combobox', { name: 'Search' }).fill('Web Audio');
  await expect(
    page.getByRole('dialog').getByText('Web runtime').first(),
  ).toBeVisible();
});

test('an example runs inside its page', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/examples/basic');
  const plugin = page.frameLocator('iframe');
  await expect(plugin.getByText('Reset gain')).toBeVisible();
  await expect(plugin.getByRole('button', { name: 'Play' })).toBeVisible();
  expect(problems).toEqual([]);
});

test("an example's code can be edited, and runs when applied", async ({
  page,
}) => {
  const problems = watch(page);
  await page.goto('/docs/examples/basic');
  await page.getByRole('button', { name: 'Edit code' }).click();
  const status = page.getByRole('status');
  await expect(status).toHaveText(/^Running your code/);
  await expect(
    page.getByRole('button', { name: 'src/App.tsx' }),
  ).toHaveAttribute('aria-pressed', 'true');
  const plugin = page.frameLocator('iframe');

  // Change the button's label, found with the editor's search (it renders
  // only the lines in view), which selects it.
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('Reset gain');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.type('Edited gain');
  await expect(status).toHaveText(/^Edited: apply/);
  await expect(plugin.getByText('Reset gain')).toBeVisible();
  await page.getByRole('button', { name: /^Apply/ }).click();
  await expect(plugin.getByText('Edited gain')).toBeVisible();
  await expect(status).toHaveText(/^Running your code/);
  await expect(page.getByRole('button', { name: /^Apply/ })).toBeDisabled();

  // Break it, still typing in the editor, and apply with the keyboard: the
  // error is located, and the plugin says so too.
  await page.keyboard.type(' {{');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(status).toHaveText(/^src\/App\.tsx:\d+:\d+: /);
  await expect(plugin.getByText('Your code did not run.')).toBeVisible();

  // Reset brings the example's own code back.
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(plugin.getByText('Reset gain')).toBeVisible();
  await expect(status).toHaveText(/^Running your code/);
  expect(problems).toEqual([]);
});

test("the editor knows the example's types", async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/examples/basic');
  await page.getByRole('button', { name: 'Edit code' }).click();
  await expect(page.getByRole('status')).toHaveText(/^Running your code/);

  // Completions from the `soundor:parameters` the example's config declares.
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\nparameters.');
  await expect(page.getByRole('option', { name: 'gain' })).toBeVisible();
  // The list takes Enter only once it has been open a moment (75 ms), so
  // that an Enter typed as it opens stays a new line.
  await page.waitForTimeout(100);
  await page.keyboard.press('Enter');
  await page.keyboard.type(';');
  await expect(page.locator('.cm-activeLine')).toHaveText('parameters.gain;');

  // The errors tsc would report, in place.
  await page.keyboard.type('\nconst label: string = 1;');
  await expect(page.locator('.cm-lintRange-error')).toHaveCount(1);

  // And the types under the pointer (in view: the editor renders no more).
  await page
    .locator('.cm-activeLine')
    .getByText('label', { exact: true })
    .hover();
  await expect(page.locator('.cm-ts-info')).toHaveText('const label: string');
  expect(problems).toEqual([]);
});

test('an example opens full screen, its editor beside it', async ({ page }) => {
  await page.goto('/docs/examples/basic');
  await page.getByRole('button', { name: 'Full screen' }).click();
  const figure = page.locator('figure', { has: page.locator('iframe') });
  await expect(page.locator('.cm-content')).toBeVisible();
  const viewport = page.viewportSize();
  await expect
    .poll(async () => (await figure.boundingBox())?.height)
    .toBe(viewport?.height);
  const plugin = page.frameLocator('iframe');
  await expect(plugin.getByText('Reset gain')).toBeVisible();

  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(page.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await expect(page.locator('.cm-content')).toBeVisible();
});

test('a snippet runs in its page, with its code under it', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/react');
  const snippet = page.locator('figure', {
    has: page.locator('iframe[title*="gain snippet"]'),
  });
  const plugin = snippet.frameLocator('iframe');
  await expect(plugin.getByText('Gain 0.50')).toBeVisible();
  // The embed: the plugin view alone, no host controls.
  await expect(plugin.getByRole('toolbar', { name: 'Host' })).toHaveCount(0);
  await expect(snippet.locator('pre')).toContainText(
    'export default function Gain()',
  );
  // The code scrolls in one box, not in a box in a box.
  const scrolling = await snippet.evaluate(
    (figure) =>
      [...figure.querySelectorAll('*')].filter(
        (element) =>
          /auto|scroll/.test(getComputedStyle(element).overflowY) &&
          element.scrollHeight > element.clientHeight,
      ).length,
  );
  expect(scrolling).toBe(1);

  await plugin.getByRole('button', { name: '+' }).click();
  await expect(plugin.getByText('Gain 0.60')).toBeVisible();

  // Edited, it shows only the snippet, and runs the change.
  await snippet.getByRole('button', { name: 'Edit code' }).click();
  await expect(snippet.getByRole('button', { name: /^src\// })).toHaveText([
    'src/snippets/gain.tsx',
  ]);
  await snippet.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('Gain {');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.type('Level {');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(plugin.getByText('Level 0.60')).toBeVisible();

  await snippet.getByRole('button', { name: 'Replay' }).click();
  await expect(plugin.getByText('Level 0.60')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the history snippet supports undo and redo after editing', async ({
  page,
}) => {
  const problems = watch(page);
  await page.goto('/docs/api/history');
  const snippet = page.locator('figure', {
    has: page.locator('iframe[title*="history snippet"]'),
  });
  await snippet.getByRole('button', { name: 'Edit code' }).click();
  await expect(snippet.getByRole('status')).toHaveText(/^Running your code/);
  const plugin = snippet.frameLocator('iframe');
  await expect(plugin.getByText('Undo: none', { exact: true })).toBeVisible();
  await expect(
    plugin.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeDisabled();
  const undo = plugin.getByRole('button', { name: 'Undo', exact: true });
  const redo = plugin.getByRole('button', { name: 'Redo', exact: true });
  await plugin.getByRole('button', { name: 'More', exact: true }).click();
  await plugin.getByRole('button', { name: 'Bypass Off' }).click();
  await plugin.getByRole('button', { name: 'Bright', exact: true }).click();

  // Undo a transaction restores every parameter to its previous value.
  await plugin.getByRole('button', { name: 'Load Warm Preset' }).click();
  await expect(plugin.getByText('Gain 0.75 · Voices 6')).toBeVisible();
  await expect(plugin.getByText('Undo: Load Warm Preset')).toBeVisible();
  await undo.click();
  await expect(plugin.getByText('Gain 0.50 · Voices 5')).toBeVisible();
  await expect(plugin.getByRole('button', { name: 'Bypass On' })).toBeVisible();
  await expect(
    plugin.getByRole('button', { name: 'Bright', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await redo.click();
  await expect(plugin.getByText('Gain 0.75 · Voices 6')).toBeVisible();
  await expect(
    plugin.getByRole('button', { name: 'Bypass Off' }),
  ).toBeVisible();
  await expect(
    plugin.getByRole('button', { name: 'Warm', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');

  // Several pointer moves make exactly one history entry.
  const slider = plugin.getByRole('slider', { name: 'Gain', exact: true });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 68, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(plugin.getByText('Gain 0.55 · Voices 6')).toBeVisible();
  await expect(plugin.getByText('Undo: Adjust Gain')).toBeVisible();
  await undo.click();
  await expect(plugin.getByText('Gain 0.75 · Voices 6')).toBeVisible();
  await expect(plugin.getByText('Undo: Load Warm Preset')).toBeVisible();
  await redo.click();
  await expect(plugin.getByText('Gain 0.55 · Voices 6')).toBeVisible();
  await undo.click();
  await plugin.getByRole('button', { name: 'Clear history' }).click();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  expect(problems).toEqual([]);
});

test("a page's Markdown has its snippets' code", async ({ request }) => {
  const markdown = await (await request.get('/docs/react.md')).text();
  expect(markdown).toContain('export default function Gain()');
  expect(markdown).not.toContain('<Snippet');
});

test("a component's page runs it, and lists its props from its types", async ({
  page,
}) => {
  const problems = watch(page);
  await page.goto('/docs/primitives/pressable');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pressable');
  const plugin = page.frameLocator('iframe[title*="pressable snippet"]');
  await expect(plugin.getByRole('button', { name: /Press me/ })).toBeVisible();
  // Its own props, with their doc comments; inherited ones are elsewhere.
  const props = page.locator('#props ~ div').first();
  await expect(props).toContainText('delayLongPress');
  await expect(props).not.toContainText('onPointerDown');
  await page.getByRole('button', { name: /delayLongPress/ }).click();
  await expect(
    page.getByText('Milliseconds before a press is a long press'),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test('the tabs lead to Docs and API', async ({ page }) => {
  await page.goto('/docs');
  await page.getByRole('button', { name: /^Docs/ }).first().click();
  await page.getByRole('link', { name: /^API/ }).click();
  await expect(page).toHaveURL(/\/docs\/api\/$/);
  await page.getByRole('link', { name: 'soundor:fs' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'soundor:fs',
  );
});

test("a component's Markdown has its props table", async ({ request }) => {
  const markdown = await (
    await request.get('/docs/primitives/pressable.md')
  ).text();
  // Fumadocs emits the full type in Markdown, including undefined.
  expect(markdown).toMatch(
    /\| `delayLongPress\?` +\| `number \\\| undefined` +\| Milliseconds/,
  );
  expect(markdown).not.toContain('<auto-type-table');
});

test("a snippet's image loads, from the example's build", async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/primitives/image');
  const plugin = page.frameLocator('iframe[title*="image snippet"]');
  const image = plugin.getByRole('img', { name: 'A waveform, cover' });
  await expect(image).toBeVisible();
  await expect
    .poll(() =>
      image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
    )
    .toBe(480);
  expect(problems).toEqual([]);
});

test('a Mermaid block is drawn as a diagram', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/docs/contribute/packages');
  const diagram = page.locator('figure svg').first();
  await expect(diagram).toBeVisible();
  await expect(diagram).toContainText('@soundor/engine');
  expect(problems).toEqual([]);
});

test('each tab has its own pages: hooks, testing, the CLI', async ({
  page,
}) => {
  for (const [path, heading] of [
    ['/docs/hooks/use-parameter', 'useParameter'],
    ['/docs/testing', 'Testing'],
    ['/docs/testing/by-role', 'ByRole'],
    ['/docs/testing/advance-time', 'advanceTime'],
    ['/docs/cli', 'CLI'],
    ['/docs/cli/dev', 'soundor dev'],
    ['/docs/cli/config', 'Configuration'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
  }
});

test('the plugins page lists the official plugins', async ({ page }) => {
  await page.goto('/plugins');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Made with Soundor',
  );
  await expect(page.getByRole('link', { name: 'Visit Orbit' })).toHaveAttribute(
    'href',
    'https://orbit.soundor.dev/',
  );
  await expect(page.getByRole('link', { name: 'Get started' })).toBeVisible();
});

test('missing pages keep the site footer and link to the notices', async ({
  page,
}) => {
  for (const [path, width] of [
    ['/missing-page', 1280],
    ['/docs/missing-guide/', 390],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: '404' })).toBeVisible();
    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('link', { name: 'Privacy' })).toHaveAttribute(
      'href',
      '/privacy/',
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await footer.getByRole('link', { name: 'Third-party notices' }).click();
    await expect(page.locator('body')).toContainText(
      'Third-party notices: soundor.dev',
    );
  }
});
