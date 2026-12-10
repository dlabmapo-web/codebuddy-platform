import { maxExerciseTestCases, type CourseTrashCursor, type CourseTrashDetail, type CourseTrashItem, type MaterialType } from "@cove/shared";
import { HttpStatus } from "@nestjs/common";
import type { AuditService } from "../academies/audit.service.js";
import { AppException } from "../common/app-exception.js";
import { Prisma } from "../generated/prisma/client.js";
import { bumpContentRevision } from "./content-positions.js";

type Scope = { academyId: string; courseId: string };
type Actor = Scope & { actorUserId: string; requestId?: string };
type Db = Pick<Prisma.TransactionClient, "$queryRaw">;
type TrashRow = Omit<CourseTrashItem, "blockedReason"> & {
  lectureId: string;
  previousVisibility: boolean;
  previousPosition: number;
  previousMaterialId: string | null;
  nextMaterialId: string | null;
  parentArchived: boolean;
  parentVisible: boolean;
  referenceId: string | null;
  referenceValid: boolean;
  referenceActive: boolean;
  referenceVisible: boolean;
  referenceParentVisible: boolean;
};

async function lockCourse(tx: Prisma.TransactionClient, { academyId, courseId }: Scope) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM courses WHERE academy_id = ${academyId}::uuid AND id = ${courseId}::uuid FOR UPDATE`;
  if (!rows.length) throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
}

/** An archive at the lesson/module level is not individually restorable. */
function archiveAncestry(courseId: string, material = Prisma.sql`m.id`, lecture = Prisma.sql`m.lecture_id`, module = Prisma.sql`l.course_module_id`) {
  return Prisma.sql`EXISTS (SELECT 1 FROM library_sync_links a WHERE a.copy_course_id = ${courseId}::uuid
    AND a.state = 'ARCHIVED' AND a.local_id IN (${material}, ${lecture}, ${module}))`;
}

/** A row archived on its own before its parent was removed still belongs in Trash. */
function independentlyArchived(archivedAt: Prisma.Sql) {
  return Prisma.sql`NOT EXISTS (SELECT 1 FROM library_sync_links a
    WHERE a.copy_course_id=c.id AND a.state='ARCHIVED' AND a.local_id IN (l.id,cm.id)
      AND COALESCE(a.archived_at,a.updated_at) <= ${archivedAt})`;
}

async function invalidateMaterialEditors(tx: Prisma.TransactionClient, items: ReadonlyArray<{ materialId: string; type: MaterialType }>) {
  const idsOf = (...types: MaterialType[]) => items.filter((r) => types.includes(r.type)).map((r) => r.materialId);
  const programming = idsOf("PROGRAMMING_EXERCISE");
  const explanation = idsOf("EXPLANATION");
  const manual = idsOf("TURTLE_EXERCISE", "WRITTEN_RESPONSE", "MULTIPLE_CHOICE");
  const pdf = idsOf("PDF_DOCUMENT");
  const video = idsOf("VIDEO_LESSON");
  // A stale editor must not write a pre-trash authoring revision. Grading
  // revisions are intentionally untouched: this is an availability change.
  if (programming.length) await tx.$executeRaw`UPDATE programming_exercises SET updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 millisecond') WHERE material_id = ANY(${programming}::uuid[])`;
  if (explanation.length) await tx.$executeRaw`UPDATE explanation_materials SET revision = revision + 1, updated_at = clock_timestamp() WHERE material_id = ANY(${explanation}::uuid[])`;
  if (manual.length) await tx.$executeRaw`UPDATE manual_materials SET revision = revision + 1 WHERE material_id = ANY(${manual}::uuid[])`;
  if (pdf.length) await tx.$executeRaw`UPDATE pdf_documents SET revision = revision + 1 WHERE material_id = ANY(${pdf}::uuid[])`;
  if (video.length) await tx.$executeRaw`UPDATE video_lessons SET revision = revision + 1 WHERE material_id = ANY(${video}::uuid[])`;
}

/** Call only after the corresponding material-type write permission was checked. */
export async function moveMaterialToTrash(tx: Prisma.TransactionClient, input: Actor & {
  materialId: string; lectureId?: string; type?: MaterialType;
}, audit: AuditService): Promise<boolean> {
  await lockCourse(tx, input);
  const [row] = await tx.$queryRaw<Array<{ materialId: string; lectureId: string; type: MaterialType; position: number; isVisible: boolean; trashed: boolean; archived: boolean }>>`
    SELECT m.id AS "materialId", m.lecture_id AS "lectureId", m.type::text AS type, m.position, m.is_visible AS "isVisible",
      EXISTS(SELECT 1 FROM material_trash t WHERE t.material_id=m.id) AS trashed,
      ${archiveAncestry(input.courseId)} AS archived
    FROM materials m JOIN lectures l ON l.id=m.lecture_id JOIN course_modules cm ON cm.id=l.course_module_id
    WHERE m.id=${input.materialId}::uuid AND cm.course_id=${input.courseId}::uuid
      ${input.lectureId ? Prisma.sql`AND m.lecture_id=${input.lectureId}::uuid` : Prisma.empty}
      ${input.type ? Prisma.sql`AND m.type::text=${input.type}` : Prisma.empty}
    FOR UPDATE OF m`;
  if (!row) throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
  if (row.trashed || row.archived) return false;

  if (row.type === "PDF_DOCUMENT") {
    const inUse = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM programming_exercises e JOIN materials m ON m.id=e.material_id JOIN lectures l ON l.id=m.lecture_id
      WHERE e.reference_pdf_material_id=${row.materialId}::uuid
        AND NOT EXISTS(SELECT 1 FROM material_trash t WHERE t.material_id=m.id)
        AND NOT ${archiveAncestry(input.courseId)} LIMIT 1`;
    if (inUse.length) throw new AppException("PDF_REFERENCE_IN_USE", HttpStatus.CONFLICT);
  }

  // Save adjacent active siblings without moving or discarding the actual row.
  const [neighbors] = await tx.$queryRaw<Array<{ previousMaterialId: string | null; nextMaterialId: string | null; previousPosition: number }>>`
    WITH active AS (
      SELECT m.id, m.position FROM materials m
      WHERE m.lecture_id=${row.lectureId}::uuid AND m.id<>${row.materialId}::uuid
        AND NOT EXISTS(SELECT 1 FROM material_trash t WHERE t.material_id=m.id)
        AND NOT EXISTS(SELECT 1 FROM library_sync_links k WHERE k.copy_course_id=${input.courseId}::uuid AND k.state='ARCHIVED' AND k.local_id=m.id)
    )
    SELECT (SELECT id FROM active WHERE position < ${row.position} ORDER BY position DESC LIMIT 1) AS "previousMaterialId",
      (SELECT id FROM active WHERE position > ${row.position} ORDER BY position LIMIT 1) AS "nextMaterialId",
      (1 + (SELECT count(*)::integer FROM active WHERE position < ${row.position})) AS "previousPosition"`;
  await tx.materialTrash.create({ data: {
    materialId: row.materialId, courseId: input.courseId,
    deletedByUserId: input.actorUserId, previousVisibility: row.isVisible,
    previousPosition: neighbors?.previousPosition ?? row.position,
    previousMaterialId: neighbors?.previousMaterialId, nextMaterialId: neighbors?.nextMaterialId,
  } });
  await tx.material.update({ where: { id: row.materialId }, data: { isVisible: false } });
  await invalidateMaterialEditors(tx, [row]);
  await bumpContentRevision(tx, input.courseId);
  await audit.write(tx, {
    actorUserId: input.actorUserId, academyId: input.academyId, requestId: input.requestId,
    targetId: row.materialId, targetType: "Material", action: "content.material.trashed",
    before: { isVisible: row.isVisible, lectureId: row.lectureId }, after: { courseId: input.courseId },
  });
  return true;
}

function readRows(db: Db, input: Scope & { materialId?: string; cursor?: CourseTrashCursor }, types: readonly MaterialType[], pageSize?: number) {
  const { courseId, academyId, materialId, cursor } = input;
  // For legacy subtree archives the parent is marked before its descendants.
  // Do not expose those descendants as independent rows to restore. A material
  // archived before its parent remains visible in Trash with a blocked reason.
  return db.$queryRaw<TrashRow[]>`
    WITH seeds AS (
      SELECT t.material_id, t.deleted_at, t.previous_visibility, t.previous_position,
        t.previous_material_id, t.next_material_id, 'DIRECT'::text AS origin
        FROM material_trash t WHERE t.course_id=${courseId}::uuid
      UNION ALL
      SELECT k.local_id, COALESCE(k.archived_at,k.updated_at), COALESCE(k.archived_visibility,true),
        (k.meta#>>'{trashPlacement,previousPosition}')::integer,
        (k.meta#>>'{trashPlacement,previousMaterialId}')::uuid,
        (k.meta#>>'{trashPlacement,nextMaterialId}')::uuid, 'ADMIN'
        FROM library_sync_links k WHERE k.copy_course_id=${courseId}::uuid AND k.kind='MATERIAL' AND k.state='ARCHIVED'
          AND NOT EXISTS(SELECT 1 FROM material_trash t WHERE t.material_id=k.local_id)
    ), chosen AS (
      SELECT s.*,m.title,m.type,l.id AS lecture_id,cm.title AS module_title,l.title AS lecture_title,
        l.is_visible AND cm.is_visible AS parent_visible, m.position,
        p.archived AS parent_archived
      FROM seeds s JOIN materials m ON m.id=s.material_id JOIN lectures l ON l.id=m.lecture_id
        JOIN course_modules cm ON cm.id=l.course_module_id JOIN courses c ON c.id=cm.course_id
        CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM library_sync_links a
          WHERE a.copy_course_id=c.id AND a.state='ARCHIVED' AND a.local_id IN (l.id,cm.id)) AS archived) p
      WHERE c.id=${courseId}::uuid AND c.academy_id=${academyId}::uuid AND m.type::text=ANY(${[...types]}::text[])
        AND (s.origin='DIRECT' OR NOT p.archived OR ${independentlyArchived(Prisma.sql`s.deleted_at`)})
        ${materialId ? Prisma.sql`AND s.material_id=${materialId}::uuid` : Prisma.empty}
        ${cursor ? Prisma.sql`AND (s.deleted_at,s.material_id)<(${cursor.deletedAt}::timestamptz,${cursor.materialId}::uuid)` : Prisma.empty}
      ORDER BY s.deleted_at DESC,s.material_id DESC
      ${pageSize ? Prisma.sql`LIMIT ${pageSize}` : Prisma.empty}
    )
    SELECT s.material_id AS "materialId",s.title,s.type::text AS type,s.module_title AS "moduleTitle",s.lecture_title AS "lectureTitle",
      to_char(s.deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "deletedAt",s.origin,
      s.lecture_id AS "lectureId", s.previous_visibility AS "previousVisibility",
      COALESCE(s.previous_position,s.position) AS "previousPosition",
      s.previous_material_id AS "previousMaterialId", s.next_material_id AS "nextMaterialId",
      s.parent_archived AS "parentArchived", s.parent_visible AS "parentVisible",
      e.reference_pdf_material_id AS "referenceId",
      COALESCE(pdf.placement IN ('BOTH','SUPPLEMENTARY') AND asset.state='READY' AND pcm.course_id=${courseId}::uuid, false) AS "referenceValid",
      (pm.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM material_trash t WHERE t.material_id=pm.id)
        AND NOT ${archiveAncestry(courseId, Prisma.sql`pm.id`, Prisma.sql`pl.id`, Prisma.sql`pcm.id`)}) AS "referenceActive",
      COALESCE(pm.is_visible, false) AS "referenceVisible",
      COALESCE(pl.is_visible AND pcm.is_visible, false) AS "referenceParentVisible"
    FROM chosen s LEFT JOIN programming_exercises e ON e.material_id=s.material_id
      LEFT JOIN pdf_documents pdf ON pdf.material_id=e.reference_pdf_material_id
      LEFT JOIN pdf_assets asset ON asset.id=pdf.asset_id
      LEFT JOIN materials pm ON pm.id=pdf.material_id LEFT JOIN lectures pl ON pl.id=pm.lecture_id
      LEFT JOIN course_modules pcm ON pcm.id=pl.course_module_id
    ORDER BY s.deleted_at DESC,s.material_id DESC`;
}

function blocked(row: TrashRow, batch: ReadonlyMap<string, TrashRow> = new Map()): CourseTrashItem["blockedReason"] {
  if (row.parentArchived) return "PARENT_ARCHIVED";
  if (!row.referenceId) return null;
  const restoredPdf = batch.get(row.referenceId);
  if (!row.referenceValid || (!row.referenceActive && !restoredPdf)) return "MISSING_REFERENCE";
  if (row.previousVisibility && row.parentVisible && (!row.referenceParentVisible || !(restoredPdf?.previousVisibility ?? row.referenceVisible)))
    return "MISSING_REFERENCE";
  return null;
}

export async function readCourseTrash(db: Db, input: Scope & { cursor?: CourseTrashCursor }, types: readonly MaterialType[]) {
  const scope = await db.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM courses WHERE academy_id=${input.academyId}::uuid AND id=${input.courseId}::uuid`;
  if (!scope.length) throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
  const pageSize = 25;
  const rows = await readRows(db, input, types, pageSize + 1);
  const items = rows.slice(0, pageSize).map((row) => ({
    materialId: row.materialId, title: row.title, type: row.type, moduleTitle: row.moduleTitle,
    lectureTitle: row.lectureTitle, deletedAt: row.deletedAt, origin: row.origin, blockedReason: blocked(row),
  }));
  const last = items.at(-1);
  return { items, nextCursor: rows.length > pageSize && last ? { deletedAt: last.deletedAt, materialId: last.materialId } : null };
}

// Question labels and native quiz options are stored as plain text. Only
// rich authored fields (e.g. a multiple-choice option) carry markup already.
function asHtmlText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** A separate, on-demand preview of one Trash row. List and outline reads
 * never select these bodies. This deliberately excludes answer definitions,
 * private cases, student work and accessible media URLs. */
export async function readTrashedMaterial(db: Db, { academyId, courseId, materialId }: Scope & { materialId: string }, types: readonly MaterialType[]): Promise<CourseTrashDetail> {
  type PreviewRow = Omit<CourseTrashDetail, "questionHtml"> & { questionText: string | null; nativeQuiz: boolean };
  const [row] = await db.$queryRaw<PreviewRow[]>`
    SELECT m.id AS "materialId",m.title,m.type::text AS type,
      NULLIF(CASE m.type
        WHEN 'PROGRAMMING_EXERCISE' THEN pe.description
        WHEN 'EXPLANATION' THEN ex.body
        WHEN 'VIDEO_LESSON' THEN v.description
        WHEN 'MULTIPLE_CHOICE' THEN COALESCE(NULLIF(mm.multiple_choice->>'problemDescription',''),mm.description)
        ELSE mm.description END,'') AS "bodyHtml",
      NULLIF(ex.side_body,'') AS "sideBodyHtml",
      NULLIF(CASE WHEN m.type='TURTLE_EXERCISE' AND jsonb_typeof(mm.files->mm.entry_point)='string' THEN mm.files->>mm.entry_point
        WHEN m.type='PROGRAMMING_EXERCISE' AND NOT variant.native_quiz THEN pe.starter_code END,'') AS "starterCode",
      CASE WHEN m.type='TURTLE_EXERCISE' THEN 'PYTHON'
        WHEN m.type='PROGRAMMING_EXERCISE' AND NOT variant.native_quiz THEN pe.language::text END AS language,
      NULLIF(CASE WHEN m.type='MULTIPLE_CHOICE' THEN mm.multiple_choice->>'question'
        WHEN m.type='WRITTEN_RESPONSE' THEN mm.short_answer->>'question' END,'') AS "questionText",
      variant.native_quiz AS "nativeQuiz",
      COALESCE(options.items,'[]'::jsonb) AS "choicesHtml",
      COALESCE(samples.items,'[]'::jsonb) AS samples,
      CASE WHEN pdf.original_filename IS NOT NULL THEN jsonb_build_object('name',pdf.original_filename,'pageCount',pdf.page_count)
        WHEN va.filename IS NOT NULL OR v.youtube_video_id IS NOT NULL THEN jsonb_build_object('name',COALESCE(va.filename,m.title),'pageCount',NULL::integer) END AS attachment
    FROM materials m JOIN lectures l ON l.id=m.lecture_id JOIN course_modules cm ON cm.id=l.course_module_id
      JOIN courses c ON c.id=cm.course_id
      LEFT JOIN programming_exercises pe ON pe.material_id=m.id AND m.type='PROGRAMMING_EXERCISE'
      LEFT JOIN manual_materials mm ON mm.material_id=m.id AND m.type IN ('MULTIPLE_CHOICE','WRITTEN_RESPONSE','TURTLE_EXERCISE')
      LEFT JOIN explanation_materials ex ON ex.material_id=m.id AND m.type='EXPLANATION'
      LEFT JOIN video_lessons v ON v.material_id=m.id AND m.type='VIDEO_LESSON'
      LEFT JOIN video_assets va ON va.id=v.asset_id
      CROSS JOIN LATERAL (SELECT COALESCE(jsonb_typeof(pe.quiz)='object',false) AS native_quiz) variant
      LEFT JOIN LATERAL (
        SELECT pa.original_filename,pa.page_count
        FROM pdf_documents pd JOIN pdf_assets pa ON pa.id=pd.asset_id
          JOIN materials pm ON pm.id=pd.material_id JOIN lectures pl ON pl.id=pm.lecture_id
          JOIN course_modules pc ON pc.id=pl.course_module_id AND pc.course_id=c.id
        WHERE pd.material_id=CASE WHEN m.type='PDF_DOCUMENT' THEN m.id ELSE pe.reference_pdf_material_id END
      ) pdf ON true
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(o.choice->>(CASE WHEN variant.native_quiz THEN 'text' ELSE 'content' END) ORDER BY o.ord) AS items
        FROM jsonb_array_elements(CASE
          WHEN variant.native_quiz AND jsonb_typeof(pe.quiz->'choices')='array' THEN pe.quiz->'choices'
          WHEN m.type='MULTIPLE_CHOICE' AND jsonb_typeof(mm.multiple_choice->'options')='array' THEN mm.multiple_choice->'options'
          ELSE '[]'::jsonb END) WITH ORDINALITY o(choice,ord)
        WHERE o.ord<=20 AND jsonb_typeof(o.choice->(CASE WHEN variant.native_quiz THEN 'text' ELSE 'content' END))='string'
      ) options ON true
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('input',t.input,'expectedOutput',t.expected_output) ORDER BY t.position) AS items
        FROM (SELECT tc.input,tc.expected_output,tc.position FROM exercise_test_cases tc
          WHERE tc.exercise_material_id=pe.material_id AND tc.visibility='SAMPLE' AND NOT variant.native_quiz
          ORDER BY tc.position LIMIT ${maxExerciseTestCases}) t
      ) samples ON true
    WHERE m.id=${materialId}::uuid AND c.id=${courseId}::uuid AND c.academy_id=${academyId}::uuid
      AND m.type::text=ANY(${[...types]}::text[])
      AND (EXISTS (SELECT 1 FROM material_trash t WHERE t.material_id=m.id AND t.course_id=c.id)
        OR EXISTS (SELECT 1 FROM library_sync_links k WHERE k.copy_course_id=c.id AND k.local_id=m.id
          AND k.kind='MATERIAL' AND k.state='ARCHIVED' AND ${independentlyArchived(Prisma.sql`COALESCE(k.archived_at,k.updated_at)`)})
      )`;
  if (!row) throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
  const { questionText, nativeQuiz, choicesHtml, ...detail } = row;
  return { ...detail, questionHtml: questionText === null ? null : asHtmlText(questionText), choicesHtml: nativeQuiz ? choicesHtml.map(asHtmlText) : choicesHtml };
}

/** Check structural deletions before the material FK could cascade the bin. */
export async function assertNoTrashedMaterials(tx: Prisma.TransactionClient, courseId: string, parent: { lectureId: string } | { moduleId: string }) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT m.id FROM materials m JOIN lectures l ON l.id=m.lecture_id JOIN course_modules cm ON cm.id=l.course_module_id
    WHERE cm.course_id=${courseId}::uuid
      ${"lectureId" in parent ? Prisma.sql`AND l.id=${parent.lectureId}::uuid` : Prisma.sql`AND cm.id=${parent.moduleId}::uuid`}
      AND (EXISTS(SELECT 1 FROM material_trash t WHERE t.material_id=m.id)
        OR EXISTS(SELECT 1 FROM library_sync_links k WHERE k.copy_course_id=cm.course_id AND k.state='ARCHIVED' AND k.local_id=m.id))
    LIMIT 1`;
  if (rows.length) throw new AppException("CONTENT_VALIDATION_FAILED", HttpStatus.CONFLICT, "This contains recoverable items in Trash.");
}

type Sibling = { id: string; lectureId: string; inactive: boolean };

function byLesson<T extends { lectureId: string }>(rows: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.lectureId);
    if (group) group.push(row);
    else groups.set(row.lectureId, [row]);
  }
  return groups;
}

function restoredOrder(siblings: readonly Sibling[], rows: readonly TrashRow[], restored: ReadonlySet<string>) {
  const active = siblings.filter((r) => !r.inactive && !restored.has(r.id)).map((r) => r.id);
  const kept = siblings.filter((r) => r.inactive && !restored.has(r.id)).map((r) => r.id);
  const insertAfter = new Map<string, string>();
  for (const row of [...rows].sort((a, b) => a.previousPosition - b.previousPosition || b.deletedAt.localeCompare(a.deletedAt) || a.materialId.localeCompare(b.materialId))) {
    const previous = row.previousMaterialId;
    const after = previous ? active.indexOf(insertAfter.get(previous) ?? previous) : -1;
    const before = row.nextMaterialId ? active.indexOf(row.nextMaterialId) : -1;
    const index = after >= 0 ? after + 1 : before >= 0 ? before : Math.min(row.previousPosition - 1, active.length);
    active.splice(index, 0, row.materialId);
    if (previous && after >= 0) insertAfter.set(previous, row.materialId);
  }
  return active.concat(kept);
}

export async function restoreCourseTrash(tx: Prisma.TransactionClient, input: Actor & { materialId?: string }, types: readonly MaterialType[], audit: AuditService) {
  await lockCourse(tx, input);
  const rows = await readRows(tx, input, types);
  if (input.materialId && !rows.length && !await tx.material.findFirst({
    where: { id: input.materialId, type: { in: [...types] }, lecture: { courseModule: { courseId: input.courseId } } },
    select: { id: true },
  })) throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
  const all = new Map(rows.filter((r) => !r.parentArchived).map((row) => [row.materialId,row]));
  const eligible = rows.filter((r) => !blocked(r, all));
  const ids = eligible.map((r) => r.materialId);
  const result = { restoredCount: ids.length, blockedCount: rows.length - ids.length };
  if (!ids.length) return result;

  const restored = new Set(ids);
  const groups = byLesson(eligible);
  const lectures = [...groups.keys()];
  const siblings = byLesson(await tx.$queryRaw<Sibling[]>`
    SELECT m.id,m.lecture_id AS "lectureId", (EXISTS(SELECT 1 FROM material_trash t WHERE t.material_id=m.id)
      OR EXISTS(SELECT 1 FROM library_sync_links k WHERE k.copy_course_id=${input.courseId}::uuid AND k.state='ARCHIVED' AND k.local_id=m.id)) AS inactive
    FROM materials m WHERE m.lecture_id=ANY(${lectures}::uuid[]) ORDER BY m.lecture_id,m.position,m.id`);
  await rewriteLessonMaterialOrders(tx, new Map([...groups].map(([lectureId, group]) =>
    [lectureId, restoredOrder(siblings.get(lectureId) ?? [], group, restored)])));

  await tx.materialTrash.deleteMany({ where: { courseId: input.courseId, materialId: { in: ids } } });
  await tx.$executeRaw`
    WITH latest AS (
      SELECT r.id FROM library_releases r JOIN course_sync_states s ON s.library_course_id=r.library_course_id
      WHERE s.course_id=${input.courseId}::uuid ORDER BY r.number DESC LIMIT 1
    )
    UPDATE library_sync_links k SET state='LINKED', archived_at=NULL, archived_visibility=NULL, updated_at=now(),
      meta=(CASE WHEN EXISTS(SELECT 1 FROM latest) AND NOT EXISTS(
        SELECT 1 FROM latest JOIN library_release_nodes n ON n.release_id=latest.id WHERE n.node_key=k.node_key
      ) THEN k.meta || '{"localRestoredWhileUpstreamAbsent":true}'::jsonb ELSE k.meta-'localRestoredWhileUpstreamAbsent' END)
      || CASE WHEN k.state='ARCHIVED' AND k.meta->>'trashBaseRetained' IS DISTINCT FROM 'true'
        THEN '{"trashBaseUnavailable":true}'::jsonb ELSE '{}'::jsonb END
    WHERE k.copy_course_id=${input.courseId}::uuid AND k.local_id=ANY(${ids}::uuid[]) AND k.state IN ('LINKED','ARCHIVED')`;
  await tx.$executeRaw`
    UPDATE materials m SET is_visible=r.visible, updated_at=clock_timestamp() FROM jsonb_to_recordset(
      ${JSON.stringify(eligible.map((r) => ({ id: r.materialId, visible: r.previousVisibility })))}::jsonb
    ) AS r(id uuid,visible boolean) WHERE r.id=m.id`;
  await invalidateMaterialEditors(tx, eligible);
  await bumpContentRevision(tx, input.courseId);
  await audit.write(tx, {
    actorUserId: input.actorUserId, academyId: input.academyId, requestId: input.requestId,
    targetId: input.materialId ?? input.courseId, targetType: input.materialId ? "Material" : "Course",
    action: "content.material.restored", after: { courseId: input.courseId, materialIds: ids, blockedCount: result.blockedCount },
  });
  return result;
}

/** Caller holds the course lock and supplies every physical row, including parked Trash rows. */
export async function rewriteLessonMaterialOrders(tx: Prisma.TransactionClient, orders: ReadonlyMap<string, readonly string[]>) {
  const lectures = [...orders.keys()];
  const positions = JSON.stringify([...orders.values()].flatMap((ids) => ids.map((id, index) => ({ id, position: index + 1 }))));
  if (!lectures.length) return;
  // Two set-based passes preserve the unique lecture/position constraint.
  await tx.$executeRaw`
    UPDATE materials m SET position=m.position+cap.high FROM (
      SELECT lecture_id, max(position)+count(*)::integer AS high FROM materials WHERE lecture_id=ANY(${lectures}::uuid[]) GROUP BY lecture_id
    ) cap WHERE cap.lecture_id=m.lecture_id`;
  await tx.$executeRaw`
    UPDATE materials m SET position=r.position FROM jsonb_to_recordset(${positions}::jsonb) AS r(id uuid,position integer) WHERE r.id=m.id`;
}
