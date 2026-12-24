import { expect, it } from 'vitest';

import { page, setup, until } from './helpers';

it('says what plays in place of the settings, from its start to its end', async () => {
  const { server, page: browser, native } = await setup();
  await browser.ready();
  expect(browser.get('audition').hasAttribute('hidden')).toBe(true);
  await native.setAudition({
    ref: { source: 'factory', id: 'warm' },
    name: 'Warm',
  });
  await until(() =>
    browser.text('audition').includes('“Warm” (factory preset warm)'),
  );
  await native.setAudition({ ref: null, name: 'B' });
  await until(() => browser.text('audition').includes('“B”:'));
  // A dashboard opened later asks for it.
  const later = await page(server);
  await later.ready();
  await until(() => later.text('audition').includes('“B”:'));
  await native.setAudition(null);
  await until(() => browser.get('audition').hasAttribute('hidden'));
  await until(() => later.get('audition').hasAttribute('hidden'));
});
