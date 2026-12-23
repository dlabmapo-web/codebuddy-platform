import { MaterialReadFailure } from '@/components/workspace/material-read-failure';
import { isMaterialUnavailable } from '@/lib/material-read';
import { refuse } from '@/lib/route-read';
import { rolesHavePermission } from '@cove/shared';
import { StaffCoursePage } from '../../../content/courses/[courseId]/_components/staff-course-page';
import { canManageExercises } from '@/lib/academy-access-state';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { getLocale } from '@/i18n/server/get-locale';
import { routes } from '@/lib/routes';
import { backTo } from '@/lib/back-to';
import { requireAcademyRoute, resolveAcademyRoute } from '@/lib/academy-route';
import type { LearnCourseOutlineResult } from '@cove/shared';
import { notFound } from 'next/navigation';

import { createServerORPCClient } from '@/lib/orpc-server';

import { BackLink } from '@/components/studio/back-link';
import { StudioPage } from '@/app/(studio)/academy/[academySlug]/(framed)/_components/studio-page';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { CourseOutline } from './_components/course-outline';
import { LearningClassChoice } from '../../_components/learning-class-choice';
import { titleFrom } from '@/lib/page-title';
import { readCourseOutline, readStaffCourse } from '@/lib/page-reads';

export function generateMetadata({ params, searchParams }: {
  params: Promise<{ academySlug: string; courseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
 }) {
  return titleFrom(async () => {
    const [{ academySlug, courseId }, search] = await Promise.all([params, searchParams]);
    const identity = await resolveAcademyRoute(academySlug);
    if (!identity) return null;
    const studentMode = single(search.mode) === 'student';
    // The same choice the page makes between its two views.
    if (rolesHavePermission(identity.roles, 'practice.own.create') && !studentMode) {
      return (await readStaffCourse(identity.academyId, courseId)).course.title;
    }
    const classId = single(search.classId);
    return (await readCourseOutline(identity.academyId, courseId, studentMode, isUuid(classId) ? classId : undefined)).course.title;
  });
}

export default async function LearnCoursePage({
  params,
  searchParams,
}: {
  params: Promise<{ academySlug: string; courseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { academySlug, courseId } = await params;
  const { academyId, roles } = await requireAcademyRoute(academySlug);
  const search = await searchParams;
  if (rolesHavePermission(roles, 'practice.own.create') && single(search.mode) !== 'student') {
    return <StaffCoursePage params={Promise.resolve({ academySlug, courseId })} />;
  }
  const requestedClassId = single(search.classId);
  if (search.classId !== undefined && (Array.isArray(search.classId) || !isUuid(requestedClassId))) notFound();
  const { t } = await getServerTranslation(['learn']);
  let outline: LearnCourseOutlineResult | null = null;
  try {
    outline = await readCourseOutline(academyId, courseId, single(search.mode) === 'student', isUuid(requestedClassId) ? requestedClassId : undefined);
  } catch (error) {
    if (isMaterialUnavailable(error)) return <MaterialReadFailure unavailable backHref={routes.academyLearnClasses(academySlug)} />;
    return refuse(error);
  }
  if (!outline) notFound();

  const locale = await getLocale();
  const namespaces = ["practice", "pdf-practice"] as const;
  const { resources } = await initTranslations(locale, namespaces);
  return (
    <PageTranslationsProvider locale={locale} namespaces={namespaces} resources={resources}>
    <StudioPage
      back={
        <BackLink
          href={backTo.academyLearnCourse(academySlug, outline.classContext.classId)}
          label={outline.classContext.classes.find(item => item.classId === outline.classContext.classId)?.name ?? t('classes.back')}
        />
      }
      bleed
      description={outline.course.description || undefined}
      title={outline.course.title}
    >
      {outline.classContext.classes.length > 0 &&
      !outline.classContext.classId ? (
        // A student in more than one class delivering this course picks which
        // one the work counts for before any of it is shown.
        <LearningClassChoice
          context={outline.classContext}
          path={`${routes.academy(academySlug)}/learn/courses/${courseId}`}
        />
      ) : (
        // One class, or none at all: staff preview arrives here with an empty
        // context and the outline renders without progress or presence.
        <CourseOutline
          academyId={academyId}
          canManage={canManageExercises(roles)}
          classContext={outline.classContext}
          courseId={courseId}
          initialOutline={outline}
        />
      )}
    </StudioPage>
    </PageTranslationsProvider>
  );
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isUuid(value: string | undefined): value is string {
  return Boolean(value?.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i));
}
