
import type { ExerciseSolutionEntry } from "@cove/shared";
import { contentNamespaces } from '@/i18n/namespaces';
import type { CourseOutline, ExerciseAuthoringContext } from '@cove/shared';
import { notFound } from 'next/navigation';

import { PlatformShell } from '@/app/(platform)/admin/_components/platform-shell';
import { ExerciseWorkspace } from '@/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/lectures/[lectureId]/exercises/_components/exercise-workspace';
import { consoleBackTarget } from '@/app/(platform)/admin/_lib/back-target';
import { BackLink } from '@/components/studio/back-link';
import { createContentPaths } from '@/components/studio/content-paths';
import { redirectIfExerciseMoved } from '@/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/_lib/moved-exercise';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { requirePlatformAcademyRoute } from '@/lib/academy-route';
import { createPlatformServerORPCClient } from '@/lib/orpc-server';
import { readOrAbsent } from '@/lib/route-read';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('courses', 'title');

export default async function PlatformExercisePage({
  params,
  searchParams,
}: {
  params: Promise<{
    academySlug: string;
    courseId: string;
    lectureId: string;
    materialId: string;
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { academySlug, courseId, lectureId, materialId } = await params;
  const { from } = await searchParams;
  const { academyId } = await requirePlatformAcademyRoute(academySlug);
  const client = createPlatformServerORPCClient();
  const academy = await readOrAbsent(client.platformAcademies.get({ academyId }));
  if (!academy) notFound();

  let context: ExerciseAuthoringContext;
  let initialOutline: CourseOutline | undefined;
  let solutions: ExerciseSolutionEntry[] = [];
  if (materialId === 'new') {
    const tree = await readOrAbsent(
      client.academyCourses.getOutline({ academyId, courseId }),
    );
    const courseModule = tree?.modules.find((item) =>
      item.lectures.some((lecture) => lecture.id === lectureId),
    );
    const lecture = courseModule?.lectures.find(
      (item) => item.id === lectureId,
    );
    if (!tree || !courseModule || !lecture) notFound();
    initialOutline = tree;
    context = {
      course: { id: tree.course.id, title: tree.course.title, language: tree.course.language, aiTeacherEnabled: tree.course.aiTeacherEnabled },
      module: { id: courseModule.id, title: courseModule.title },
      lecture: { id: lecture.id, title: lecture.title, kind: lecture.kind },
      material: null,
    };
  } else {
    // Only an answer that the exercise is not there looks for where it moved;
    // a failed read goes to the error page.
    const found = await readOrAbsent(
      client.academyCourses.getExercise({ academyId, courseId, lectureId, materialId }),
    );
    if (!found) {
      await redirectIfExerciseMoved({
        exercisePath: (currentLectureId) =>
          createContentPaths(academySlug, 'console').exercise(courseId, currentLectureId, materialId),
        lectureId,
        loadTree: () => client.academyCourses.getOutline({ academyId, courseId }),
        materialId,
      });
      notFound();
    }
    context = found;
    solutions = await client.academyCourses
      .getExerciseSolution({ academyId, courseId, lectureId, materialId })
      .then((solution) => solution.solutions);
  }

  const contentPaths = createContentPaths(academySlug, 'console');
  const { t } = await getServerTranslation(['platform-content']);
  const back = consoleBackTarget(
    from,
    {
      courses: t('platform-content:lens.courses'),
      classes: t('platform-content:lens.classes'),
    },
    {
    href: contentPaths.course(courseId),
    label: academy.name,
    },
  );

  return (
    <PlatformShell
      back={<BackLink href={back.href} label={back.label} />}
      bleed
      namespaces={contentNamespaces}
      title={context.course.title}
    >
      <ExerciseWorkspace
        academyId={academyId}
        canEdit
        canManageReferences
        initialOutline={initialOutline}
        courseId={courseId}
        initialContext={context}
        initialSolutions={solutions}
        lectureId={lectureId}
      />
    </PlatformShell>
  );
}
