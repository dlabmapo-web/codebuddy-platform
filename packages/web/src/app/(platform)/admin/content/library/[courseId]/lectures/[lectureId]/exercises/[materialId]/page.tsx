
import type { ExerciseSolutionEntry } from "@cove/shared";
import type { CourseOutline, ExerciseAuthoringContext } from '@cove/shared';
import { notFound } from 'next/navigation';

import { PlatformShell } from '@/app/(platform)/admin/_components/platform-shell';
import { ExerciseWorkspace } from '@/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/lectures/[lectureId]/exercises/_components/exercise-workspace';
import { BackLink } from '@/components/studio/back-link';
import { contentNamespaces } from '@/i18n/namespaces';
import { createContentPaths } from '@/components/studio/content-paths';
import { redirectIfExerciseMoved } from '@/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/_lib/moved-exercise';
import { createPlatformServerORPCClient } from '@/lib/orpc-server';

import { requireLibraryAcademyId } from '../../../../../_lib/require-library';
import { readOrAbsent } from '@/lib/route-read';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('courses', 'title');

/**
 * One master problem: its statement, its solution, and its test cases.
 *
 * The same workspace a Team Lead authors in, over the library's academy. Back
 * goes to the master's own builder — there is no `from` to read here, because
 * a library problem is only ever reached by walking down its course, which is
 * the console's standing claim about where a problem lives.
 */
export default async function LibraryExercisePage({
  params,
}: {
  params: Promise<{ courseId: string; lectureId: string; materialId: string }>;
}) {
  const { courseId, lectureId, materialId } = await params;
  const academyId = await requireLibraryAcademyId();
  const client = createPlatformServerORPCClient();

  let context: ExerciseAuthoringContext;
  let initialOutline: CourseOutline | undefined;
  let solutions: ExerciseSolutionEntry[] = [];
  if (materialId === 'new') {
    // A failed load and a missing lecture are different answers and used to
    // share one: `.catch(() => null)` turned every fault — a refused
    // permission, an API that did not answer — into "this problem does not
    // exist", which sends the reader looking for a page rather than for the
    // cause.
    let tree;
    try {
      tree = await client.academyCourses.getOutline({ academyId, courseId });
    } catch (error) {
      console.error('[library-exercise] could not read the course tree', {
        academyId,
        courseId,
        lectureId,
        error,
      });
      throw error;
    }
    const courseModule = tree.modules.find((item) =>
      item.lectures.some((lecture) => lecture.id === lectureId),
    );
    const lecture = courseModule?.lectures.find(
      (item) => item.id === lectureId,
    );
    if (!courseModule || !lecture) {
      console.error('[library-exercise] lecture is not in this course', {
        courseId,
        lectureId,
        lectureIds: tree.modules.flatMap((m) => m.lectures.map((l) => l.id)),
      });
      notFound();
    }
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
          createContentPaths('', 'library').exercise(courseId, currentLectureId, materialId),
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

  const contentPaths = createContentPaths('', 'library');

  return (
    <PlatformShell
      back={
        <BackLink
          href={contentPaths.course(courseId)}
          label={context.course.title}
        />
      }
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
