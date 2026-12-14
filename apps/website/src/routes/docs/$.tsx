import { createFileRoute, redirect } from '@tanstack/react-router';

import {
  DocumentationPage,
  documentationHead,
  loadDocumentation,
} from '@/components/documentation-page';

export const Route = createFileRoute('/docs/$')({
  loader: ({ params }) => {
    const slugs = params._splat?.split('/').filter(Boolean) ?? [];
    if (slugs[0] === 'changelog')
      throw redirect({
        to: '/changelog/$/',
        params: { _splat: slugs.slice(1).join('/') },
      });
    return loadDocumentation(slugs);
  },
  head: documentationHead,
  component: () => <DocumentationPage data={Route.useLoaderData()} />,
});
