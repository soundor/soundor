// The UI's JavaScript runtime: the language and the Web globals, checked
// inside it (src/web-apis/checks.ts), then fetch() through the system's HTTP
// client, soundor:storage, which outlives an instance, and the files the user
// saves and opens.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launchPlugin } from '@soundor/vitest-e2e';
import { afterEach, expect, test } from 'vitest';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function body(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** An HTTP server on localhost answering POSTs with what they sent. */
async function echoServer(): Promise<string> {
  const server = createServer((request, response) => {
    void body(request).then((text) => {
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          echo: {
            method: request.method,
            type: request.headers['content-type'],
            body: JSON.parse(text) as unknown,
          },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/echo`;
}

test('the language and the Web globals work as the checks expect', async () => {
  const plugin = await launchPlugin();

  await expect(plugin.getByDebugId('checks')).toHaveText(
    /^JavaScript: (\d+) of \1 passed$/,
    { timeout: 10_000 },
  );
});

test('fetch() sends a request and reads the JSON answer', async () => {
  const url = await echoServer();
  const plugin = await launchPlugin();

  await plugin.getByRole('textinput', { name: 'URL' }).type(url);
  await plugin.getByRole('button', { name: 'Fetch' }).click();

  await expect(plugin.getByDebugId('fetch.result')).toHaveText(
    'Fetched 201: {"method":"POST","type":"application/json","body":{"from":"soundor-e2e"}}',
    { timeout: 10_000 },
  );
});

test('a value stored by one instance is there for the next', async () => {
  const value = `run ${crypto.randomUUID()}`;
  const first = await launchPlugin();
  await expect(first.getByDebugId('storage.value')).toHaveText(/^Stored: /);

  await first.getByRole('textinput', { name: 'Value to store' }).type(value);
  await first.getByRole('button', { name: 'Store' }).click();
  await expect(first.getByDebugId('storage.value')).toHaveText(
    `Stored: ${value}`,
  );
  await first.close();

  const second = await launchPlugin();
  await expect(second.getByDebugId('storage.value')).toHaveText(
    `Stored: ${value}`,
  );
});

test('saveFile() writes where the user says, or tells they cancelled or it failed', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'soundor-e2e-'));
  closers.push(() => rm(folder, { recursive: true }));
  const plugin = await launchPlugin();
  const save = plugin.getByRole('button', { name: 'Save file' });
  const result = plugin.getByDebugId('save.result');

  await plugin.answerFileWindow(join(folder, 'mine ✓.txt'));
  await save.click();
  await expect(result).toHaveText('Saved: mine ✓.txt');
  expect(await readFile(join(folder, 'mine ✓.txt'), 'utf8')).toBe(
    'Saved by soundor-e2e ✓',
  );

  await plugin.answerFileWindow(null);
  await save.click();
  await expect(result).toHaveText('Saved: cancelled');

  await plugin.answerFileWindow({ error: 'no window today' });
  await save.click();
  await expect(result).toHaveText('Saved: OperationError');

  await plugin.answerFileWindow(join(folder, 'missing', 'x.txt'));
  await save.click();
  await expect(result).toHaveText('Saved: NotFoundError');
});

test('openFiles() reads the files the user picks, of its types and as picked', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'soundor-e2e-'));
  closers.push(() => rm(folder, { recursive: true }));
  const [one, two, other] = ['one.e2e.txt', 'TWO.E2E.TXT', 'other.txt'].map(
    (name) => join(folder, name),
  ) as [string, string, string];
  await writeFile(one, 'first ✓');
  await writeFile(two, 'second');
  await writeFile(other, 'other');
  const plugin = await launchPlugin();
  const open = plugin.getByRole('button', { name: 'Open files' });
  const result = plugin.getByDebugId('open.result');

  await plugin.answerFileWindow([one, two]);
  await open.click();
  await expect(result).toHaveText(
    'Opened: one.e2e.txt (9): first ✓, TWO.E2E.TXT (6): second',
  );

  await plugin.answerFileWindow([one, other]);
  await open.click();
  await expect(result).toHaveText('Opened: TypeError');

  await plugin.answerFileWindow(null);
  await open.click();
  await expect(result).toHaveText('Opened: cancelled');

  await writeFile(one, 'longer than it was');
  await plugin.getByRole('button', { name: 'Read again' }).click();
  await expect(result).toHaveText('Opened: NotReadableError');
});
