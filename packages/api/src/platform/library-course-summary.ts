import type { Prisma } from "../generated/prisma/client.js";
import type { CourseLanguage, LibraryCourse } from "@cove/shared";
import {
  courseTreeCountSelect,
  courseTreeCounts,
} from "./course-tree-counts.js";

export const librarySelect = {
  id: true,
  title: true,
  description: true,
  isVisible: true,
  retiredAt: true,
  language: true,
  contentRevision: true,
  updatedAt: true,
  ...courseTreeCountSelect,
} as const;

type CopyCounts = {
  copyCount: number;
  behindCount: number;
  unconnectedCount: number;
};
export async function readCopyCounts(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  ids: string[],
) {
  if (!ids.length) return new Map<string, CopyCounts>();
  const rows = await db.$queryRaw<(CopyCounts & { id: string })[]>`
    SELECT cp.source_course_id AS id, count(*)::int AS "copyCount",
      count(*) FILTER (WHERE s.course_id IS NULL)::int AS "unconnectedCount",
      count(*) FILTER (WHERE s.applied_release_number < r.number)::int AS "behindCount"
    FROM courses cp JOIN courses m ON m.id=cp.source_course_id JOIN academies lib ON lib.id=m.academy_id
    JOIN academies a ON a.id=cp.academy_id AND a.kind='ACADEMY' AND a.organization_id=lib.organization_id
    LEFT JOIN course_sync_states s ON s.course_id=cp.id AND s.library_course_id=m.id
    LEFT JOIN LATERAL (SELECT number FROM library_releases WHERE library_course_id=m.id ORDER BY number DESC LIMIT 1) r ON true
    WHERE cp.source_course_id=ANY(${ids}::uuid[]) GROUP BY cp.source_course_id`;
  return new Map(rows.map((row) => [row.id, row]));
}

export function toLibraryCourse(
  record: {
    id: string;
    title: string;
    description: string;
    isVisible: boolean;
    retiredAt: Date | null;
    language: CourseLanguage;
    contentRevision: number;
    updatedAt: Date;
    modules: {
      _count: { lectures: number };
      lectures: {
        _count: { materials: number };
        materials: { id: string }[];
      }[];
    }[];
  },
  counts?: CopyCounts,
): LibraryCourse {
  return {
    id: record.id,
    title: record.title,
    description: record.description,
    isVisible: record.isVisible,
    retiredAt: record.retiredAt?.toISOString() ?? null,
    language: record.language,
    contentRevision: record.contentRevision,
    ...courseTreeCounts(record),
    copyCount: counts?.copyCount ?? 0,
    behindCount: counts?.behindCount ?? 0,
    unconnectedCount: counts?.unconnectedCount ?? 0,
    updatedAt: record.updatedAt.toISOString(),
  };
}
