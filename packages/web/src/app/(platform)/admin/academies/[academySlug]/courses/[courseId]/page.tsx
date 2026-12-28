import Link from 'next/link';
import { notFound } from 'next/navigation';

import { CourseBuilder } from '@/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/_components/course-builder';
import { BackLink } from '@/components/studio/back-link';
import { createContentPaths } from '@/components/studio/content-paths';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { requirePlatformAcademyRoute } from '@/lib/academy-route';
import { isAccessDeniedError } from '@/lib/api-errors';
import { createPlatformServerORPCClient } from '@/lib/orpc-server';

import { PlatformShell } from '../../../../_components/platform-shell';
import { consoleBackTarget } from '../../../../_lib/back-target';
import { courseBuilderNamespaces } from '@/i18n/namespaces';
import { readOrAbsent, resumeIfSessionEnded } from '@/lib/route-read';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('courses', 'title');

export default async function PlatformCourseBuilderPage({
  params,
  searchParams,
}: {
  params: Promise<{ academySlug: string; courseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { academySlug, courseId } = await params;
  const { from } = await searchParams;
  const { academyId } = await requirePlatformAcademyRoute(academySlug);
  const client = createPlatformServerORPCClient();
  // Requested beside the academy read rather than after it; consulted only
  // once the academy is known to exist.
  const treeRequest = client.academyCourses.getOutline({ academyId, courseId }).then(
    (tree) => ({ tree, loadFailed: false, failure: null }),
    (failure: unknown) => ({ tree: null, loadFailed: !isAccessDeniedError(failure), failure }),
  );
  const academy = await readOrAbsent(client.platformAcademies.get({ academyId }));
  if (!academy) notFound();

  const { t } = await getServerTranslation(['content', 'platform-content']);
  const contentPaths = createContentPaths(academySlug, 'console');
  const { tree: initialTree, loadFailed, failure } = await treeRequest;
  // Checked here, not in the handler, so the read never rejects unawaited.
  await resumeIfSessionEnded(failure);

  const back = consoleBackTarget(
    from,
    {
      courses: t('platform-content:lens.courses'),
      classes: t('platform-content:lens.classes'),
    },
    {
    href: contentPaths.courses(),
    label: academy.name,
    },
  );

  return (
    <PlatformShell
      back={<BackLink href={back.href} label={back.label} />}
      bleed
      // The course builder is the academy's own, rendered here against the
      // library. Its copy left the layout payload, so this surface mounts it.
      namespaces={[...courseBuilderNamespaces, 'library-sync']}
      description={initialTree ? t('builder.description') : undefined}
      title={initialTree?.course.title ?? t('builder.fallback_title')}
    >
      {initialTree ? (
        <CourseBuilder
          academyId={academyId}
          canEditCurriculum
          canEditExercises
          canImport={false}
          courseId={courseId}
          initialTree={initialTree}
        />
      ) : (
        <div className="rounded-card border border-danger/25 bg-danger/5 p-5">
          <h2 className="text-[15px] font-bold text-danger">
            {loadFailed
              ? t('builder.load_failed_title')
              : t('builder.unavailable_title')}
          </h2>
          <p className="mt-1.5 text-[14px] leading-6 text-sub">
            {loadFailed
              ? t('builder.load_failed_body')
              : t('builder.unavailable_body')}
          </p>
          <Link
            className="mt-4 inline-block text-[14px] font-bold text-brand underline underline-offset-4"
            href={contentPaths.courses()}
          >
            {t('builder.back_to_courses')}
          </Link>
        </div>
      )}
    </PlatformShell>
  );
}
