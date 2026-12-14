import { createFileRoute } from '@tanstack/react-router';

import { pageUrl } from '../lib/page-url';
import { source } from '../lib/source';

function sitemap(): string {
  const paths = [
    '/',
    '/brand',
    '/plugins',
    '/privacy',
    ...source.getPages().map((page) => page.url),
  ];
  const entries = paths.map((path) => {
    const url = pageUrl(path);
    return `  <url><loc>${url.replaceAll('&', '&amp;')}</loc></url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: () =>
        new Response(sitemap(), {
          headers: { 'content-type': 'application/xml; charset=utf-8' },
        }),
    },
  },
});
