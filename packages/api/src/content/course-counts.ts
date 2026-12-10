import type { CourseContentCounts } from "@cove/shared";
import { Prisma } from "../generated/prisma/client.js";
import type { PrismaService } from "../database/prisma.service.js";

export const emptyCourseCounts = (): CourseContentCounts => ({
  modules: 0, lectures: 0, exercises: 0, problems: 0, visibleExercises: 0,
  documents: 0, visibleDocuments: 0, explanations: 0, visibleExplanations: 0,
});

/** One row per course, never one row per material across the API boundary.
 * Course visibility is deliberately excluded: these counts describe what a
 * course would deliver if published. The list separately returns that flag.
 * Call only after authorization. Both tenant and displayed IDs bound the SQL.
 */
export async function courseCounts(
  prisma: Pick<PrismaService, "$queryRaw">,
  academyId: string,
  courseIds: readonly string[],
): Promise<Map<string, CourseContentCounts>> {
  if (courseIds.length === 0) return new Map();
  const ids = [...new Set(courseIds)].map((id) => Prisma.sql`${id}::uuid`);
  const rows = await prisma.$queryRaw<Array<CourseContentCounts & { id: string }>>(Prisma.sql`
    SELECT c.id,
      count(DISTINCT cm.id)::integer AS modules,
      count(DISTINCT l.id)::integer AS lectures,
      count(m.id) FILTER (WHERE m.type NOT IN ('PDF_DOCUMENT', 'EXPLANATION'))::integer AS exercises,
      count(m.id) FILTER (WHERE m.type = 'PROGRAMMING_EXERCISE')::integer AS problems,
      count(m.id) FILTER (WHERE m.type NOT IN ('PDF_DOCUMENT', 'EXPLANATION')
        AND cm.is_visible AND l.is_visible AND m.is_visible)::integer AS "visibleExercises",
      count(m.id) FILTER (WHERE m.type = 'EXPLANATION')::integer AS explanations,
      count(m.id) FILTER (WHERE m.type = 'EXPLANATION' AND cm.is_visible AND l.is_visible AND m.is_visible)::integer AS "visibleExplanations",
      count(m.id) FILTER (WHERE m.type = 'PDF_DOCUMENT')::integer AS documents,
      count(m.id) FILTER (WHERE m.type = 'PDF_DOCUMENT'
        AND cm.is_visible AND l.is_visible AND m.is_visible)::integer AS "visibleDocuments"
    FROM courses c
    LEFT JOIN course_modules cm ON cm.course_id = c.id
    LEFT JOIN lectures l ON l.course_module_id = cm.id
    LEFT JOIN materials m ON m.lecture_id = l.id
      AND NOT EXISTS (SELECT 1 FROM material_trash t WHERE t.material_id = m.id)
      AND NOT EXISTS (
        SELECT 1 FROM library_sync_links k
        WHERE k.copy_course_id = c.id AND k.state = 'ARCHIVED' AND k.local_id = m.id
          AND NOT EXISTS (SELECT 1 FROM library_sync_links parent
            WHERE parent.copy_course_id = c.id AND parent.state = 'ARCHIVED' AND parent.local_id IN (l.id, cm.id)
              AND COALESCE(parent.archived_at,parent.updated_at) <= COALESCE(k.archived_at,k.updated_at))
      )
    WHERE c.academy_id = ${academyId}::uuid AND c.id IN (${Prisma.join(ids)})
    GROUP BY c.id
  `);
  return new Map(rows.map(({ id, ...counts }) => [id, counts]));
}
