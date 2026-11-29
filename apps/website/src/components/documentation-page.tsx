import { notFound } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { staticFunctionMiddleware } from '@tanstack/start-static-server-functions';
import { useFumadocsLoader } from 'fumadocs-core/source/client';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  PageFooter,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import { type ComponentProps, Suspense, use } from 'react';

import { BreakingChangeIcon } from '@/components/breaking-change-icon';
import { useMDXComponents } from '@/components/mdx';
import { PageLegal } from '@/components/site-footer';
import { baseOptions, siteLinks } from '@/lib/layout.shared';
import { getPageMarkdownUrl, repository } from '@/lib/shared';
import { docs, source } from '@/lib/source';

export async function loadDocumentation(slugs: string[]) {
  const data = await serverLoader({ data: slugs });
  await docs.getPage(data.path)?.preload();
  return data;
}

export function documentationHead({
  loaderData,
}: {
  loaderData?: { title: string; description: string; markdownUrl: string };
}) {
  return {
    meta: loaderData
      ? [
          { title: `${loaderData.title} | Soundor` },
          { name: 'description', content: loaderData.description },
        ]
      : [],
    links: loaderData
      ? [
          {
            rel: 'alternate',
            type: 'text/markdown',
            href: loaderData.markdownUrl,
          },
        ]
      : [],
  };
}

const serverLoader = createServerFn({
  method: 'GET',
})
  .middleware([staticFunctionMiddleware])
  .validator((slugs: string[]) => slugs)
  .handler(async ({ data: slugs }) => {
    const page = source.getPage(slugs);
    if (!page) throw notFound();

    return {
      path: page.path,
      markdownUrl: getPageMarkdownUrl(page).url,
      title: page.data.title,
      description: page.data.description ?? '',
      pageTree: await source.serializePageTree(source.getPageTree()),
    };
  });

/** The page's previous and next links, then the site's legal line. */
function PageFooterWithLegal(props: ComponentProps<typeof PageFooter>) {
  return (
    <>
      <PageFooter {...props} />
      <PageLegal />
    </>
  );
}

function Content({ path, markdownUrl }: { path: string; markdownUrl: string }) {
  const page = docs.getPage(path);
  if (!page) throw new Error(`unknown page: ${path}`);

  const { toc } = use(page.load());
  const MDX = page.body;

  return (
    <DocsPage toc={toc} slots={{ footer: PageFooterWithLegal }}>
      <DocsTitle>
        {page.title.endsWith(' ⚠') ? (
          <>
            {page.title.slice(0, -2)} <BreakingChangeIcon />
          </>
        ) : (
          page.title
        )}
      </DocsTitle>
      <DocsDescription>{page.description}</DocsDescription>
      <div className="flex flex-row gap-2 items-center border-b -mt-4 pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`${repository.url}/blob/${repository.branch}/${repository.contentDir}/${path}`}
        />
      </div>
      <DocsBody>
        <MDX components={useMDXComponents()} />
      </DocsBody>
    </DocsPage>
  );
}

export function DocumentationPage({
  data,
}: {
  data: Awaited<ReturnType<typeof loadDocumentation>>;
}) {
  const { path, pageTree, markdownUrl } = useFumadocsLoader(data);

  return (
    // The sidebar's tab switcher already has Docs and Changelog; only the links
    // to the other Soundor sites are added to it.
    <DocsLayout {...baseOptions()} links={[...siteLinks]} tree={pageTree}>
      <Suspense>
        <Content path={path} markdownUrl={markdownUrl} />
      </Suspense>
    </DocsLayout>
  );
}
