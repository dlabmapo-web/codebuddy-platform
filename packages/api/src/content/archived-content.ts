import { HttpStatus } from "@nestjs/common";

import { AppException } from "../common/app-exception.js";
import type { Prisma } from "../generated/prisma/client.js";

/**
 * Course Trash and archived library content on an academy's own paths.
 *
 * When head office removes something a copy's students have worked on, sync
 * archives it: the row is hidden and kept for that work, and its link says
 * `ARCHIVED`. Visibility alone would not keep it that way — the next "show",
 * a "show all content" or a move out of an archived lecture would publish it
 * again by accident. These guards make archival stick: nothing archived, and
 * nothing under an archived module or lecture, is shown again or moved by
 * hand. Hiding is always allowed, and staff keep reading and editing it, so
 * the students' history stays inspectable and restoration can keep edits.
 *
 * Trash restoration and a later library release can restore an individual
 * material. Structural library archives still belong to the sync worker.
 */

type Db = Pick<Prisma.TransactionClient, "$queryRaw">;

export type ArchiveTarget = {
  materialIds?: readonly string[];
  lectureIds?: readonly string[];
  moduleIds?: readonly string[];
};

/** Logged with the refusal; the person sees the code's text, and the builder says why before they try. */
export const ARCHIVED_CONTENT_MESSAGE =
  "This content was removed. Restore it before showing or moving it.";

/** Whether a target, or a module or lecture above it, is archived. One statement, on the copy's link index. */
export async function hasArchivedAncestry(db: Db, courseId: string, target: ArchiveTarget): Promise<boolean> {
  const materials = [...(target.materialIds ?? [])];
  const lectures = [...(target.lectureIds ?? [])];
  const modules = [...(target.moduleIds ?? [])];
  if (!materials.length && !lectures.length && !modules.length) return false;
  const rows = await db.$queryRaw<Array<{ found: number }>>`
    SELECT 1 AS found FROM material_trash t
    WHERE t.course_id = ${courseId}::uuid AND t.material_id = ANY(${materials}::uuid[])
    UNION ALL
    SELECT 1 AS found FROM library_sync_links k
    WHERE k.copy_course_id = ${courseId}::uuid AND k.state = 'ARCHIVED' AND k.local_id IN (
      SELECT unnest(${materials}::uuid[])
      UNION ALL SELECT m.lecture_id FROM materials m WHERE m.id = ANY(${materials}::uuid[])
      UNION ALL SELECT l.course_module_id FROM materials m JOIN lectures l ON l.id = m.lecture_id WHERE m.id = ANY(${materials}::uuid[])
      UNION ALL SELECT unnest(${lectures}::uuid[])
      UNION ALL SELECT l.course_module_id FROM lectures l WHERE l.id = ANY(${lectures}::uuid[])
      UNION ALL SELECT unnest(${modules}::uuid[])
    )
    LIMIT 1`;
  return rows.length > 0;
}

/** Refuse showing or moving archived content, or content under an archived module or lecture. */
export async function assertNotArchived(db: Db, courseId: string, target: ArchiveTarget): Promise<void> {
  if (await hasArchivedAncestry(db, courseId, target))
    throw new AppException("CONTENT_VALIDATION_FAILED", HttpStatus.CONFLICT, ARCHIVED_CONTENT_MESSAGE);
}

/** Stale authors may not change a material in Trash. Structural archives keep
 * their existing staff editing rules until the parent is restored. */
export async function assertMaterialNotInTrash(db: Db, courseId: string, materialId: string): Promise<void> {
  const rows = await db.$queryRaw<Array<{ found: number }>>`
    SELECT 1 AS found FROM material_trash t
    WHERE t.course_id = ${courseId}::uuid AND t.material_id = ${materialId}::uuid
    UNION ALL
    SELECT 1 FROM library_sync_links k
    JOIN materials m ON m.id = k.local_id
    JOIN lectures l ON l.id = m.lecture_id
    WHERE k.copy_course_id = ${courseId}::uuid AND k.local_id = ${materialId}::uuid
      AND k.kind = 'MATERIAL' AND k.state = 'ARCHIVED'
      AND NOT EXISTS (SELECT 1 FROM library_sync_links parent
        WHERE parent.copy_course_id = k.copy_course_id AND parent.state = 'ARCHIVED'
          AND parent.local_id IN (l.id, l.course_module_id)
          AND COALESCE(parent.archived_at, parent.updated_at) <= COALESCE(k.archived_at, k.updated_at))
    LIMIT 1`;
  if (rows.length) throw new AppException("CONTENT_VALIDATION_FAILED", HttpStatus.CONFLICT, ARCHIVED_CONTENT_MESSAGE);
}

/**
 * Every row of a course that is archived or sits under an archived module or
 * lecture, for an operation over the whole course. One statement.
 */
export async function archivedRows(db: Db, courseId: string): Promise<{ modules: string[]; lectures: string[]; materials: string[] }> {
  const rows = await db.$queryRaw<Array<{ kind: "MODULE" | "LECTURE" | "MATERIAL"; id: string }>>`
    WITH archived AS (
      SELECT local_id FROM library_sync_links
      WHERE copy_course_id = ${courseId}::uuid AND state = 'ARCHIVED' AND local_id IS NOT NULL
      UNION ALL
      SELECT material_id FROM material_trash WHERE course_id = ${courseId}::uuid
    )
    SELECT 'MODULE' AS kind, cm.id FROM course_modules cm
      WHERE cm.course_id = ${courseId}::uuid AND cm.id IN (SELECT local_id FROM archived)
    UNION ALL
    SELECT 'LECTURE', l.id FROM lectures l JOIN course_modules cm ON cm.id = l.course_module_id
      WHERE cm.course_id = ${courseId}::uuid AND (l.id IN (SELECT local_id FROM archived) OR cm.id IN (SELECT local_id FROM archived))
    UNION ALL
    SELECT 'MATERIAL', m.id FROM materials m JOIN lectures l ON l.id = m.lecture_id JOIN course_modules cm ON cm.id = l.course_module_id
      WHERE cm.course_id = ${courseId}::uuid
        AND (m.id IN (SELECT local_id FROM archived) OR l.id IN (SELECT local_id FROM archived) OR cm.id IN (SELECT local_id FROM archived))`;
  return {
    modules: rows.filter((row) => row.kind === "MODULE").map((row) => row.id),
    lectures: rows.filter((row) => row.kind === "LECTURE").map((row) => row.id),
    materials: rows.filter((row) => row.kind === "MATERIAL").map((row) => row.id),
  };
}
