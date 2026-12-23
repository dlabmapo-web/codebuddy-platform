import { ReadingProgressWorkspace } from "./_components/reading-progress-workspace";
import { HistoryWorkspace } from "@/components/student-history/history-workspace";
import { requireAcademyRoute } from "@/lib/academy-route";
import type {
  ReadingProgressResult,
  TeacherStudentsResult,
} from "@cove/shared";
import { notFound } from "next/navigation";
import { resumeIfSessionEnded } from '@/lib/route-read';

import { getServerTranslation } from "@/i18n/server/get-server-translation";
import { isExplicitAccessDeniedError } from "@/lib/api-errors";
import { createServerORPCClient } from "@/lib/orpc-server";

import { BackLink } from "@/components/studio/back-link";
import { StudioPage } from "@/app/(studio)/academy/[academySlug]/(framed)/_components/studio-page";
import { backTo } from "@/lib/back-to";
import { ProgressWorkspace } from "./_components/progress-workspace";
import {
  parseProgressQuery,
  serializeProgressQuery,
} from "./_lib/progress-url";
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('teach', 'history.title');

/**
 * Solution status for one assigned class.
 *
 * The first By-student page is rendered on the server for whatever state the
 * URL asks for, so a shared link opens on its own rows rather than on a
 * loading table that then jumps.
 *
 * Denial and absence are the same answer: a teacher who is not assigned to
 * this class must not be able to tell it apart from a class that does not
 * exist, so both land on the not-found page. A By-problem deep link renders
 * the shell and lets the client fetch its own lens — the roster call is still
 * what proves access.
 */
export default async function ClassProgressPage({
  params,
  searchParams,
}: {
  params: Promise<{ academySlug: string; classId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { academySlug, classId } = await params;
  const { academyId } = await requireAcademyRoute(academySlug);
  const query = parseProgressQuery(await searchParams);
  const { t } = await getServerTranslation(["teach"]);
  const { t: readingT } = await getServerTranslation(["reading-progress"]);

  let students: TeacherStudentsResult | null = null;
  let reading: ReadingProgressResult | null = null;
  try {
    const result = await createServerORPCClient().teacherProgress.page({
      lens: query.view === "students" ? "students" : "curriculum",
      academyId,
      classId,
      ...(query.q ? { q: query.q } : {}),
      ...(query.courseIds.length ? { courseIds: query.courseIds } : {}),
      ...(query.statuses.length ? { statuses: query.statuses } : {}),
      ...(query.attention.length ? { attention: query.attention } : {}),
      ...(query.sort ? { sort: query.sort, direction: query.direction } : {}),
      page: query.page,
    });
    students = result.coding;
    reading = result.reading;
  } catch (error) {
    await resumeIfSessionEnded(error);
    // Only an expected access/scope answer is a 404. Transport, validation,
    // and server faults belong to the route error boundary and observability.
    if (isExplicitAccessDeniedError(error)) notFound();
    students = null;
  }

  const className =
    reading?.className ?? students?.summary.className ?? t("progress.title");

  return (
    <StudioPage
      // Up one level, to the class — not out to the class list. A teacher
      // reading progress came from this class, and the label is its name
      // because that is the heading they will land on.
      back={
        <BackLink
          href={backTo.academyTeachProgress(academySlug, classId)}
          label={className}
        />
      }
      bleed
      description={
        reading
          ? readingT("reading.description")
          : query.view === "students"
            ? t("history.dashboard_description")
            : t("progress.description")
      }
      title={
        reading
          ? `${className} · ${readingT("reading.title")}`
          : students
            ? `${className} · ${t(query.view === "students" ? "history.title" : "progress.title")}`
            : className
      }
    >
      {reading ? (
        <ReadingProgressWorkspace
          key={reading.courseId}
          academyId={academyId}
          classId={classId}
          initial={reading}
          initialLens={query.view === "students" ? "students" : "curriculum"}
        />
      ) : query.view === "students" ? (
        <div className="h-[calc(100dvh-180px)] min-h-[560px] overflow-hidden rounded-xl border border-border">
          <HistoryWorkspace
            academyId={academyId}
            classId={classId}
            standalone
          />
        </div>
      ) : (
        <ProgressWorkspace
          academyId={academyId}
          classId={classId}
          className={className}
          initialData={students}
          // The exact state the server rendered for. Anything else refetches
          // rather than showing one query's rows under another query's filters.
          initialKey={serializeProgressQuery({ ...query, membershipId: null })}
        />
      )}
    </StudioPage>
  );
}
