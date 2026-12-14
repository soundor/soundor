import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
} from '@tanstack/react-router';
import { RootProvider } from 'fumadocs-ui/provider/tanstack';
import * as React from 'react';

import { Analytics } from '@/components/analytics';
import SearchDialog from '@/components/search';
import { pageUrl } from '@/lib/page-url';

import appCss from '@/styles/app.css?url';

export const Route = createRootRoute({
  head: ({ matches }) => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      { title: 'Soundor' },
      {
        name: 'description',
        content:
          'Audio plugins with a TypeScript/React UI, written once and run in a VST3 plugin and in the browser.',
      },
      {
        property: 'og:image',
        content: 'https://soundor.dev/social-preview.png',
      },
      { name: 'twitter:card', content: 'summary_large_image' },
    ],
    links: [
      ...matches
        .slice(1)
        .slice(-1)
        .flatMap((page) =>
          page.status === 'success'
            ? [{ rel: 'canonical', href: pageUrl(page.pathname) }]
            : [],
        ),
      { rel: 'sitemap', type: 'application/xml', href: '/sitemap.xml' },
      { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
      { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      { rel: 'stylesheet', href: appCss },
    ],
  }),
  component: RootComponent,
});

function RootComponent() {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <Analytics />
      </head>
      <body className="flex flex-col min-h-screen">
        <RootProvider search={{ SearchDialog }}>
          <Outlet />
        </RootProvider>
        <Scripts />
      </body>
    </html>
  );
}
