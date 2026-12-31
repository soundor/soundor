import { expect, test } from '@playwright/test';

test('the homepage links to the docs and the other sites', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(
    page.locator('header').getByRole('link', { name: 'Docs', exact: true }),
  ).toBeVisible();
  for (const [name, href] of [
    ['Components', 'https://components.soundor.dev/'],
    ['Icons', 'https://icons.soundor.dev/'],
  ] as const) {
    await expect(
      page.locator('header').getByRole('link', { name, exact: true }),
    ).toHaveAttribute('href', href);
  }
  expect(errors).toEqual([]);
});

test('the homepage fits a phone and its menu reaches the docs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'in your DAW and the browser',
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.locator('header').getByRole('button', { name: /menu/i }).click();
  await page
    .locator('header')
    .getByRole('link', { name: 'Docs', exact: true })
    .click();
  await expect(page).toHaveURL(/\/docs\/$/);
});

test('the homepage links to the plugins page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Explore plugins' }).click();
  await expect(page).toHaveURL(/\/plugins\/$/);
});

test('the footer opens the site’s third-party notices as plain text', async ({
  page,
}) => {
  await page.goto('/');
  const [response] = await Promise.all([
    page.waitForResponse('**/licenses/THIRD-PARTY-NOTICES.txt'),
    page.getByRole('link', { name: 'Third-party notices' }).click(),
  ]);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/plain');
  await expect(page.locator('body')).toContainText(
    'Third-party notices: soundor.dev',
  );
  await expect(page.locator('body')).toContainText('javascript/react@');
});

test('the dev server also serves notices before the page router', async ({
  request,
}) => {
  const { createServer } = await import('vite');
  const server = await createServer({
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  try {
    await server.listen();
    const base = server.resolvedUrls!.local[0]!;
    for (const suffix of ['', '/']) {
      const response = await request.get(
        new URL('licenses/THIRD-PARTY-NOTICES.txt' + suffix, base).href,
        { maxRedirects: 0 },
      );
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toContain('text/plain');
      expect(await response.text()).toContain('javascript/react@');
    }
  } finally {
    await server.close();
  }
});
