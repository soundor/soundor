import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { DefaultNotFound } from 'fumadocs-ui/layouts/home/not-found';

import { SiteFooter } from '@/components/site-footer';
import { baseOptions } from '@/lib/layout.shared';

export function NotFound() {
  return (
    <HomeLayout {...baseOptions()}>
      <div className="flex flex-1 flex-col py-12">
        <DefaultNotFound />
      </div>
      <SiteFooter />
    </HomeLayout>
  );
}
