import { llms } from 'fumadocs-core/source';

import { getContentMarkdownUrl } from './content-urls';
import { fillPlaceholders } from './placeholders';
import { siteValues } from './site-values';
import { inlineSnippets } from './snippet-markdown';
import { source } from './source';

/** The snippets' code, for the Markdown pages (server only: route handlers). */
const snippets = import.meta.glob<string>(
  '../../../../examples/snippets/src/snippets/*.tsx',
  { query: '?raw', import: 'default', eager: true },
);
const snippetCode = (name: string): string | undefined =>
  snippets[`../../../../examples/snippets/src/snippets/${name}.tsx`];

// Keep the published Markdown URLs for the two section landing pages.
const markdownAliases = new Map([
  ['/docs.md', getContentMarkdownUrl([]).url],
  ['/changelog.md', getContentMarkdownUrl(['changelog']).url],
]);
const markdownPaths = new Map(
  [...markdownAliases].map(([path, alias]) => [alias, path]),
);

const docsLlms = llms(source, {
  // The static site publishes one full bundle and the individual pages.
  section: () => false,
  renderUrl: ({ url }) =>
    new URL(markdownAliases.get(url) ?? url, 'https://soundor.dev').href,
  // The processed Markdown is made without our remark plugins: fill in the
  // placeholders and the snippets' code here too, so agents read real
  // versions and real code.
  renderPage: async (page) =>
    inlineSnippets(
      fillPlaceholders(
        `# ${page.data.title} (${page.url})\n\n${await page.data.getText('processed')}`,
        siteValues,
        page.path,
      ),
      snippetCode,
    ),
});

export async function serveLlms({ request }: { request: Request }) {
  // TanStack Start requests prerendered routes with a trailing slash.
  const pathname = new URL(request.url).pathname.replace(/\/$/, '');
  return (
    (await docsLlms.serve(markdownPaths.get(pathname) ?? pathname)) ??
    new Response(null, { status: 404 })
  );
}
