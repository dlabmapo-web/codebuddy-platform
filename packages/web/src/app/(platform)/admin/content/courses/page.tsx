import { renderContentPage } from '../_lib/render-content-page';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('platform-content', 'lens.courses');

export default async function PlatformCoursesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return renderContentPage({ lens: 'courses', searchParams });
}
