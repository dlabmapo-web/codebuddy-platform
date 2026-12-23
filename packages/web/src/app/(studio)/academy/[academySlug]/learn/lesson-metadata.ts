import type { Metadata } from 'next';

import { resolveAcademyRoute } from '@/lib/academy-route';
import { titleFrom } from '@/lib/page-title';

/**
 * Chrome's document-wide opt-out overrides individual translate="yes" regions.
 * An empty value list clears that inherited metadata key in the App Router.
 * Use the same request-cached identity as the reader. No extra account read.
 */
export async function lessonMetadata({ params, searchParams }: {
  params: Promise<{ academySlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const [{ academySlug }, search] = await Promise.all([params, searchParams]);
  if (search.preview === 'true' || search.submission) return {};
  const identity = await resolveAcademyRoute(academySlug);
  return identity?.roles.includes('STUDENT') ? { other: { google: [] } } : {};
}

/** The same, with the lesson's name on the tab. `readTitle` shares the page's cached read. */
export function titledLessonMetadata(
  readTitle: (academyId: string, materialId: string, search: { classId?: string; preview: boolean }) => Promise<string | null | undefined>,
) {
  return async ({ params, searchParams }: {
    params: Promise<{ academySlug: string; materialId: string }>;
    searchParams: Promise<{ classId?: string; preview?: string }>;
  }): Promise<Metadata> => {
    const [lesson, title] = await Promise.all([
      lessonMetadata({ params, searchParams }),
      titleFrom(async () => {
        const [{ academySlug, materialId }, search] = await Promise.all([params, searchParams]);
        const identity = await resolveAcademyRoute(academySlug);
        return identity && readTitle(identity.academyId, materialId, { classId: search.classId, preview: search.preview === 'true' });
      }),
    ]);
    return { ...lesson, ...title };
  };
}
