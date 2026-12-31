import { createBuilder, type Plugin } from 'vite';

// Vite dev never calls generateBundle. Run the same client build on the
// first request for a notice, keeping only the license assets in memory.
// Skip prerendering and leave dist/ and public/ alone.
async function clientNotices() {
  const builder = await createBuilder({
    logLevel: 'error',
    build: { write: false, minify: false, reportCompressedSize: false },
  });
  const result = await builder.build(builder.environments.client!);
  const notices = new Map<string, string | Uint8Array>();
  for (const bundle of Array.isArray(result) ? result : [result]) {
    if (!('output' in bundle)) continue;
    for (const asset of bundle.output) {
      if (asset.type === 'asset' && asset.fileName.startsWith('licenses/'))
        notices.set('/' + asset.fileName, asset.source);
    }
  }
  return notices;
}

export function devNotices(): Plugin {
  return {
    name: 'soundor:dev-notices',
    apply: 'serve',
    configureServer(server) {
      let pending: ReturnType<typeof clientNotices> | undefined;
      server.middlewares.use(async (request, response, next) => {
        if (!request.url?.startsWith('/licenses/')) return next();
        // Also accept the slash the page router used to append to these URLs.
        const path = new URL(request.url, 'http://localhost').pathname.replace(
          /\/$/,
          '',
        );
        try {
          pending ??= clientNotices();
          const source = (await pending).get(decodeURIComponent(path));
          if (source === undefined) return next();
          response.setHeader(
            'Content-Type',
            path.endsWith('.json')
              ? 'application/json'
              : 'text/plain; charset=utf-8',
          );
          response.end(source);
        } catch (error) {
          pending = undefined;
          next(error);
        }
      });
    },
  };
}
