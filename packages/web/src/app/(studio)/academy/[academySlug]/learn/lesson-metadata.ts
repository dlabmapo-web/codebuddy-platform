import type { Metadata } from 'next';

import { resolveAcademyRoute } from '@/lib/academy-route';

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
