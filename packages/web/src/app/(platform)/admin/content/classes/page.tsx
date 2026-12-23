import { renderContentPage } from '../_lib/render-content-page';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('platform-content', 'lens.classes');

export default async function PlatformClassesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return renderContentPage({ lens: 'classes', searchParams });
}
