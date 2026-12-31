/**
 * Serves the built site (`dist/client`) as GitHub Pages does: a file, or a
 * folder's index.html, else 404. For the browser tests, and to look at a build
 * the way it will be deployed (`vite preview` serves it differently).
 *
 *   node scripts/serve.ts [port]
 */

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

import { serveFile } from './static.ts';

const ROOT = new URL('../dist/client/', import.meta.url).pathname;
const notFound = readFileSync(
  new URL('../dist/client/404.html', import.meta.url),
);
const port = Number(process.argv[2] ?? 4321);
createServer((request, response) => {
  if (!serveFile(ROOT, request, response)) {
    response
      .writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
      .end(notFound);
  }
}).listen(port, () =>
  console.log(`Serving dist/client on http://localhost:${port}/`),
);
