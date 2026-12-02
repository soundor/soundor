import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { renderRestoreCorpus } from '../tests/restore-corpus';

const golden = fileURLToPath(
  new URL('../native/tests/generated/restore-corpus.json', import.meta.url),
);

it('is what @soundor/core restores of each document (UPDATE_GOLDEN=1 writes it)', () => {
  const expected = renderRestoreCorpus();
  if (process.env['UPDATE_GOLDEN'] === '1') {
    mkdirSync(dirname(golden), { recursive: true });
    writeFileSync(golden, expected);
  }
  expect(existsSync(golden) ? readFileSync(golden, 'utf8') : '').toBe(expected);
});
