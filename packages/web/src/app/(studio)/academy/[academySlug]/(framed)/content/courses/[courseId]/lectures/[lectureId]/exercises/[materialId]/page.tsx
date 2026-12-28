
import type { ExerciseSolutionEntry } from "@cove/shared";
import { requireAcademyRoute, resolveAcademyRoute } from '@/lib/academy-route';
import { notFound } from 'next/navigation';

import { StudioPage } from '@/app/(studio)/academy/[academySlug]/(framed)/_components/studio-page';
import {
  canManageContent,
  canManageExercises,
} from '@/lib/academy-access-state';
import { createServerORPCClient } from '@/lib/orpc-server';
import { routes } from '@/lib/routes';
import { redirectIfExerciseMoved } from '../../../../_lib/moved-exercise';
import { ExerciseWorkspace } from '../_components/exercise-workspace';
import { readOrAbsent } from '@/lib/route-read';
import { titleFrom } from '@/lib/page-title';
import { readAuthoredExercise } from '@/lib/page-reads';

export function generateMetadata({ params }: { params: Promise<{ academySlug: string; courseId: string; lectureId: string; materialId: string }> }) {
  return titleFrom(async () => {
    const { academySlug, courseId, lectureId, materialId } = await params;
    const identity = await resolveAcademyRoute(academySlug);
    return identity && (await readAuthoredExercise(identity.academyId, courseId, lectureId, materialId)).material?.title;
  });
}

export default async function ExercisePage({
  params,
}: {
  params: Promise<{
    academySlug: string;
    courseId: string;
    lectureId: string;
    materialId: string;
  }>;
}) {
  const { academySlug, courseId, lectureId, materialId } = await params;
  // The role comes from the guard, which resolves it from a membership or from
  // a platform operator's chosen view. Re-deriving it from `auth.me` hid every
  // write control from an operator the API would have allowed.
  const { academyId, roles } = await requireAcademyRoute(academySlug);
  const client = createServerORPCClient();
  const canEdit = canManageExercises(roles);
  // Requested beside the exercise rather than after it; the role decides
  // whether it is needed, and it is only consulted once the exercise exists.
  const solutionsRequest = canEdit
    ? client.academyCourses
      .getExerciseSolution({ academyId, courseId, lectureId, materialId })
      .then(
        (solution) => ({ solutions: solution.solutions }),
        (error: unknown) => ({ error }),
      )
    : null;
  let solutions: ExerciseSolutionEntry[] = [];
  // Only an answer that the exercise is not there looks for where it moved;
  // a failed read goes to the error page rather than to "not found".
  const context = await readOrAbsent(readAuthoredExercise(academyId, courseId, lectureId, materialId));
  if (!context) {
    await redirectIfExerciseMoved({
      exercisePath: (currentLectureId) =>
        `${routes.academyCourse(academySlug, courseId)}/lectures/${encodeURIComponent(currentLectureId)}/exercises/${encodeURIComponent(materialId)}`,
      lectureId,
      loadTree: () => client.academyCourses.getOutline({ academyId, courseId }),
      materialId,
    });
    notFound();
  }
  if (solutionsRequest) {
    // Fail closed: an unread collection must not be overwritten by an empty draft.
    const read = await solutionsRequest;
    if ('error' in read) throw read.error;
    solutions = read.solutions;
  }

  return (
    <StudioPage bleed title={context.course.title}>
      <ExerciseWorkspace
        academyId={academyId}
        canEdit={canEdit}
        canManageReferences={canManageContent(roles)}
        courseId={courseId}
        initialContext={context}
        initialSolutions={solutions}
        lectureId={lectureId}
      />
    </StudioPage>
  );
}
