import { getContentMarkdownUrl } from './content-urls';
import { siteValues } from './site-values';

export const appName = 'Soundor';
export const docsRoute = '/docs';
export const blogUrl = 'https://blog.soundor.dev/';

/** The docs' sources, for "Edit on GitHub" links. */
export const repository = {
  url: 'https://github.com/soundor/soundor',
  branch: 'main',
  contentDir: 'apps/website/content/docs',
};

/** The current Soundor release: the `soundor` CLI's version. */
export const soundorVersion = siteValues.versions['soundor']!;

export function getPageMarkdownUrl(page: { slugs: string[]; locale?: string }) {
  return getContentMarkdownUrl(page.slugs);
}
