import { MaterialReadFailure } from '@/components/workspace/material-read-failure';
import { isMaterialUnavailable, settleMaterialRead } from '@/lib/material-read';
import { refuse } from '@/lib/route-read';
import { StaffWorkspace } from "./_components/staff-workspace";
import { ExerciseImageProvider } from '@/components/studio/lesson-image-providers';
import { routes } from '@/lib/routes';
import { requireAcademyRoute, resolveAcademyRoute } from '@/lib/academy-route';
import type { LearnExerciseBootstrap } from '@cove/shared';
import { redirect } from 'next/navigation';

import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { exerciseNamespaces } from '@/i18n/namespaces';
import { getLocale } from '@/i18n/server/get-locale';
import { createServerORPCClient, getAccount } from '@/lib/orpc-server';

import { safeReturnTo } from '@/app/(studio)/academy/[academySlug]/(framed)/learn/records/_lib/records-url';
import { Workspace } from './_components/workspace';
import { LearningClassChoice } from '@/app/(studio)/academy/[academySlug]/(framed)/learn/_components/learning-class-choice';
import type { Metadata } from 'next';
import { titleFrom } from '@/lib/page-title';
import { readLessonMedia } from '@/lib/lesson-media-server';
import { readExerciseBootstrap } from '@/lib/page-reads';
import { lessonMetadata } from '../../lesson-metadata';

/**
 * Fullscreen: this page deliberately does not render `StudioShell`. The studio
 * route group has no `layout.tsx`, so opting out of the shell is all it takes.
 */
export default async function ExerciseWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ academySlug: string; materialId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { academySlug, materialId } = await params;
  const { academyId } = await requireAcademyRoute(academySlug);
  const search = await searchParams;
  const submissionId = single(search.submission);
  const requestedClassId = single(search.classId);
  // Started before the Turtle check rather than after it: the two reads are
  // independent, and waiting for one before asking for the other doubled the
  // time to first paint. A Turtle exercise still redirects below; its unused
  // bootstrap answer (a refusal) is simply discarded.
  const bootstrapRequest = settleMaterialRead(readRequestedExercise(academyId, materialId, search));
  if (!submissionId) {
    let destination: string | undefined;
    try {
      const material = await createServerORPCClient().learn.getMaterialType({ academyId, materialId, preview: single(search.preview) === 'true' || undefined });
      if (material.type === 'TURTLE_EXERCISE') destination = routes.academyLearnMaterial(academySlug, materialId, material.type, {
        ...(isUuid(requestedClassId) ? { classId: requestedClassId } : {}),
        ...(single(search.preview) === 'true' ? { preview: true } : {}),
      });
    } catch (error) {
      if (isMaterialUnavailable(error)) return <MaterialReadFailure unavailable backHref={routes.academyLearnClasses(academySlug)} />;
      return refuse(error);
    }
    if (destination) redirect(destination);
  }
  // Reduced to this academy's own records path before it reaches the client,
  // so a crafted `returnTo` cannot turn Back into an open redirect.
  const returnTo = search.returnTo
    ? safeReturnTo(academySlug, single(search.returnTo))
    : null;

  // One authorized read for the exercise and the course it sits in: the
  // navigator opens with the curriculum already in hand rather than showing a
  // loading panel on every entry. A requested attempt is loaded alongside it.
  // Unpublished, missing, and out-of-academy are all just "not here" to a
  // student, and telling them apart would leak the existence of content they
  // cannot see.
  const result = await bootstrapRequest;
  if (!result.ok) {
    if (isMaterialUnavailable(result.error)) return <MaterialReadFailure unavailable backHref={routes.academyLearnClasses(academySlug)} />;
    return refuse(result.error);
  }
  const bootstrap: LearnExerciseBootstrap = result.data;

  const staffPractice = bootstrap.access?.mode === "staff-practice";
  if (!staffPractice && !bootstrap.classContext.classId) {
    const choiceQuery = new URLSearchParams();
    if (isUuid(submissionId)) choiceQuery.set('submission', submissionId);
    if (returnTo) choiceQuery.set('returnTo', returnTo);
    const choicePath = routes.academyLearnExercise(
      academySlug,
      materialId,
      Object.fromEntries(choiceQuery),
    );
    return (
      <main className="grid min-h-screen place-items-center bg-canvas p-5">
        <LearningClassChoice
          context={bootstrap.classContext}
          path={choicePath}
        />
      </main>
    );
  }

  // Start the authorized reference read alongside translations. Only the PDF
  // pane waits for it, so signing never delays the statement or code editor.
  const { exercise } = bootstrap.workspace;
  const reference = !staffPractice && !exercise.quiz && exercise.referencePdf
    ? readLessonMedia('documents', academyId, exercise.referencePdf.materialId, { exerciseMaterialId: materialId })
    : undefined;

  // The monitoring indicator and the terminal's error explanations: neither is
  // on screen when the page loads, and both have to render without a fetch the
  // moment a teacher joins or a run raises.
  const locale = await getLocale();
  const { resources } = await initTranslations(locale, exerciseNamespaces);
  // Local drafts belong to a learner, not to a browser profile. Resolved on
  // the server so the client never has to guess whose buffer it is holding.
  const { user } = await getAccount();

  return (
    <PageTranslationsProvider
      locale={locale}
      namespaces={exerciseNamespaces}
      resources={resources}
    >
      <ExerciseImageProvider academyId={academyId} materialId={materialId} preview={staffPractice && (bootstrap.access?.preview ?? false)}>
        {staffPractice ? <StaffWorkspace key={materialId} academyId={academyId} bootstrap={bootstrap} userId={user.id} /> : <Workspace
          academyId={academyId}
          bootstrap={bootstrap}
          initialReference={reference}
          classId={bootstrap.classContext.classId!}
          returnTo={returnTo}
          submissionRequested={Boolean(submissionId)}
          userId={user.id}
        />}
      </ExerciseImageProvider>
    </PageTranslationsProvider>
  );
}

/** The page and its tab title ask the same question, so they share the answer. */
function readRequestedExercise(
  academyId: string,
  materialId: string,
  search: Record<string, string | string[] | undefined>,
) {
  const classId = single(search.classId);
  const submissionId = single(search.submission);
  return readExerciseBootstrap(
    academyId,
    materialId,
    single(search.preview) === 'true',
    single(search.mode) === 'student',
    isUuid(classId) ? classId : undefined,
    isUuid(submissionId) ? submissionId : undefined,
  );
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * A malformed id is dropped rather than sent: the contract would reject it and
 * cost the student the whole workspace over a bad link.
 */
function isUuid(value: string | undefined): value is string {
  return (
    value !== undefined &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export async function generateMetadata({ params, searchParams }: {
  params: Promise<{ academySlug: string; materialId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const [lesson, title] = await Promise.all([
    lessonMetadata({ params, searchParams }),
    titleFrom(async () => {
      const [{ academySlug, materialId }, search] = await Promise.all([params, searchParams]);
      const identity = await resolveAcademyRoute(academySlug);
      return identity && (await readRequestedExercise(identity.academyId, materialId, search)).workspace.exercise.title;
    }),
  ]);
  return { ...lesson, ...title };
}
