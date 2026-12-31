/**
 * GitHub Pages serves the root 404.html for missing paths. TanStack's
 * prerenderer only writes successful responses, so render the router's
 * actual not-found response separately with the built server.
 */
import { writeFile } from 'node:fs/promises';

const { default: server } = await import(
  new URL('../dist/server/server.js', import.meta.url).href
);
const response: Response = await server.fetch(
  new Request('https://soundor.dev/404/', { headers: { accept: 'text/html' } }),
);
if (response.status !== 404)
  throw new Error(
    `Expected a 404 for the fallback page, got ${response.status}`,
  );
await writeFile(
  new URL('../dist/client/404.html', import.meta.url),
  await response.text(),
);
