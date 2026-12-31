import { readFileSync, realpathSync } from 'node:fs';
import { glob } from 'node:fs/promises';
import { join } from 'node:path';

import { thirdPartyNotices } from '@soundor/tsdown-config';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { remarkMdxMermaid } from 'fumadocs-core/mdx-plugins/remark-mdx-mermaid';
import { getSlugs } from 'fumadocs-core/source';
import { fumadocsMdx } from 'fumadocs-mdx/vite';
import { remarkAutoTypeTable } from 'fumadocs-typescript';
import { defineConfig } from 'vite';

import { analytics } from './plugins/analytics.ts';
import { devNotices } from './plugins/dev-notices.ts';
import { packageManagers } from './plugins/package-managers.ts';
import { remarkPlaceholders } from './plugins/remark-placeholders.ts';
import { remarkSnippets } from './plugins/remark-snippets.ts';
import { typeTableGenerator, typeTableOptions } from './plugins/type-tables.ts';
import { siteValues } from './plugins/values.ts';
import { generateChangelog } from './scripts/changelog.ts';
import { snippetFiles } from './scripts/examples.ts';
import { serveFile } from './scripts/static.ts';
import {
  getContentUrl,
  getContentMarkdownUrl,
} from './src/lib/content-urls.ts';

generateChangelog();

const values = siteValues();
const typeTables = await typeTableGenerator();

// The snippets `<Snippet>` shows, read as each page compiles: an edit shows
// on the next reload.
const snippetsDir = realpathSync(
  new URL('./node_modules/snippets', import.meta.url),
);
const readSnippet = (name: string): string | undefined => {
  const file = snippetFiles(snippetsDir)[name];
  return file === undefined
    ? undefined
    : readFileSync(join(snippetsDir, file), 'utf-8');
};

// Every page, and its Markdown twin, is prerendered: crawling links alone
// misses pages nothing links to (the Contribute tab's).
const pages = [
  { path: '/api/search' },
  { path: '/llms.txt' },
  { path: '/llms-full.txt' },
  { path: '/sitemap.xml' },
];
for await (const file of glob('**/*.{md,mdx}', { cwd: 'content/docs' })) {
  const slugs = getSlugs(file);
  const url = getContentUrl(slugs);
  pages.push({ path: url }, { path: getContentMarkdownUrl(slugs).url });
}

export default defineConfig({
  define: {
    __SITE_VALUES__: JSON.stringify(values),
  },
  plugins: [
    analytics(),
    devNotices(),
    {
      // The folders the build scripts write into public/, served from disk
      // under `vite dev`: Vite's list of public files goes stale when they
      // are rewritten while it runs (an example rebuilt, say).
      name: 'soundor:synced-public',
      configureServer(server) {
        const publicDir = new URL('./public', import.meta.url).pathname;
        server.middlewares.use((request, response, next) => {
          const url = request.url ?? '';
          if (
            !(url.startsWith('/examples/') || url.startsWith('/playground/')) ||
            !serveFile(publicDir, request, response)
          ) {
            next();
          }
        });
      },
    },
    fumadocsMdx({
      globalOptions: {
        mdxOptions: {
          remarkPlugins: (defaults) => [
            remarkPlaceholders(values),
            remarkSnippets(readSnippet),
            remarkMdxMermaid,
            [
              remarkAutoTypeTable,
              {
                generator: typeTables.generator,
                options: typeTableOptions,
                remarkStringify: true,
              },
            ],
            ...defaults,
          ],
          remarkNpmOptions: { packageManagers, persist: { id: 'pm' } },
        },
      },
    }),
    tailwindcss(),
    tanstackStart({
      prerender: {
        enabled: true,
        crawlLinks: true,
        failOnError: true,
        // The examples are static builds, copied into public/ as they are.
        // So are the third-party notices, which the build emits.
        filter: (page) =>
          !page.path.startsWith('/examples/') &&
          !page.path.startsWith('/licenses/'),
      },
      pages,
    }),
    react(),
    // What the pages' scripts inline: /licenses/THIRD-PARTY-NOTICES.txt, which
    // the footer links to.
    {
      ...thirdPartyNotices({
        title: 'soundor.dev',
        // In the stylesheet, which its plugin writes.
        packages: [
          new URL('./node_modules/tailwindcss', import.meta.url).pathname,
        ],
        // Fumadocs' packages share one license; this one ships without it.
        licenses: {
          'fumadocs-ui': new URL(
            './node_modules/fumadocs-core/LICENSE',
            import.meta.url,
          ).pathname,
        },
      }),
      applyToEnvironment: (environment) => environment.name === 'client',
    },
  ],
  // The editor's worker: TypeScript (CommonJS), bundled once, not on load.
  optimizeDeps: { include: ['typescript-6'] },
  worker: {
    format: 'es',
    plugins: () => [
      thirdPartyNotices({
        title: "soundor.dev's code editor",
        directory: 'licenses/editor',
      }),
    ],
  },
  resolve: {
    tsconfigPaths: true,
    alias: {
      tslib: 'tslib/tslib.es6.js',
    },
  },
});
