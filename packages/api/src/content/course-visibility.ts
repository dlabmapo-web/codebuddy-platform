import { createHash } from "node:crypto";
import type { ChangeLibraryVisibility, VisibilitySettings } from "@cove/shared";
import type { AuditService } from "../academies/audit.service.js";
import { AppException } from "../common/app-exception.js";
import { Prisma } from "../generated/prisma/client.js";
import { latestOrInitialRelease } from "../library-sync/release-access.js";
import { adoptionDefault } from "../library-sync/visibility.js";
import { assertPublishedPdfReferences } from "../documents/pdf-reference.js";

type Tx = Prisma.TransactionClient;
type Scope = { academyId: string; courseId: string };
type Row = {
  id: string; kind: "MODULE" | "LECTURE" | "MATERIAL"; parent: string | null;
  visible: boolean; type: string | null; short: boolean; draft: boolean | null;
  linked: boolean; archived: boolean; mode: string | null; stamp: string | null; archivedAt: string | null;
};
type Snapshot = {
  revision: number; listed: boolean; release: number; paused: boolean; blocked: string | null;
  activeTests: string[]; rows: Row[];
};

// One bounded read for authoring only. Never send manual content, answer keys or
// release values to the client. A single token covers bulk and single-row edits.
export async function readVisibility(db: Pick<Tx, "$queryRaw">, scope: Scope, master: boolean) {
  const [state] = await db.$queryRaw<Snapshot[]>`
    WITH course AS (
      SELECT c.id, c.content_revision, c.is_visible, s.applied_release_number, s.paused_at, s.last_error_code
      FROM courses c JOIN academies a ON a.id = c.academy_id
      LEFT JOIN course_sync_states s ON s.course_id=c.id
      WHERE c.id=${scope.courseId}::uuid AND a.id=${scope.academyId}::uuid
        AND ((a.kind='LIBRARY')=${master}) AND (${master} OR s.course_id IS NOT NULL)
    ), mods AS (
      SELECT id, is_visible, library_default_visible FROM course_modules WHERE course_id IN (SELECT id FROM course)
    ), lessons AS (
      SELECT id, course_module_id, is_visible, library_default_visible FROM lectures WHERE course_module_id IN (SELECT id FROM mods)
    ), items AS (
      SELECT id, 'MODULE' AS kind, NULL::uuid AS parent, is_visible AS visible, library_default_visible AS draft,
        NULL::text AS type, false AS short FROM mods
      UNION ALL SELECT id, 'LECTURE', course_module_id, is_visible, library_default_visible, NULL, false FROM lessons
      UNION ALL SELECT m.id, 'MATERIAL', m.lecture_id, m.is_visible, m.library_default_visible, m.type::text,
        mm.short_answer IS NOT NULL AND mm.short_answer <> 'null'::jsonb
      FROM materials m LEFT JOIN manual_materials mm ON mm.material_id=m.id
      WHERE m.lecture_id IN (SELECT id FROM lessons) AND NOT EXISTS (SELECT 1 FROM material_trash t WHERE t.material_id=m.id)
    )
    SELECT c.content_revision AS revision, c.is_visible AS listed,
      coalesce(c.applied_release_number, 0) AS release, c.paused_at IS NOT NULL AS paused, c.last_error_code AS blocked,
      ARRAY(SELECT DISTINCT lecture_id FROM test_attempts WHERE lecture_id IN (SELECT id FROM lessons)
        AND ended_at IS NULL AND (deadline_at IS NULL OR deadline_at > now()) ORDER BY lecture_id) AS "activeTests",
      coalesce((SELECT json_agg(json_build_object('id', i.id, 'kind', i.kind, 'parent', i.parent,
        'visible', i.visible, 'draft', i.draft, 'type', i.type, 'short', i.short,
        'linked', coalesce(k.state='LINKED',false), 'archived', coalesce(k.state='ARCHIVED',false),
        'mode', k.visibility_mode, 'stamp', k.updated_at::text, 'archivedAt', k.archived_at) ORDER BY i.id)
        FROM items i LEFT JOIN library_sync_links k ON k.copy_course_id=c.id AND k.local_id=i.id AND k.kind::text=i.kind), '[]'::json) AS rows
    FROM course c`;
  if (!state) throw new AppException("CONTENT_EDIT_CONFLICT", 409);
  const all = new Map(state.rows.map(r => [r.id, r]));
  const rows: VisibilitySettings["rows"] = {};
  for (const row of state.rows) {
    const parent = row.parent && all.get(row.parent);
    if (row.archived || (parent && (parent.archived || (parent.parent && all.get(parent.parent)?.archived)))) continue;
    if (!master && !row.linked) continue;
    if (master) row.visible = row.draft ?? adoptionDefault(row.type, row.short);
    rows[row.id] = { localOverride: !master && row.mode !== "FOLLOW_LIBRARY" };
  }
  const settings: VisibilitySettings = {
    version: createHash("sha256").update(JSON.stringify([scope.courseId, state])).digest("hex"),
    master, release: state.release, paused: state.paused, blocked: state.blocked, activeTests: state.activeTests, rows,
  };
  const archives = state.rows.filter(row => row.archived).map(row => ({
    localId: row.id, archivedAt: row.archivedAt ? new Date(row.archivedAt) : null, updatedAt: new Date(row.stamp!),
  }));
  return { settings, all, listed: state.listed, archives };
}

export async function activeTestAffected(tx: Tx, courseId: string, ids: string[] | null) {
  const [row] = await tx.$queryRaw<{ active: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM test_attempts a JOIN lectures l ON l.id=a.lecture_id
      JOIN course_modules m ON m.id=l.course_module_id
      WHERE m.course_id=${courseId}::uuid AND a.ended_at IS NULL AND (a.deadline_at IS NULL OR a.deadline_at>now())
      AND (${ids === null} OR m.id=ANY(${ids ?? []}::uuid[]) OR l.id=ANY(${ids ?? []}::uuid[]) OR EXISTS(
        SELECT 1 FROM materials t WHERE t.lecture_id=l.id AND t.id=ANY(${ids ?? []}::uuid[])))) AS active`;
  return row?.active;
}

export async function writeVisibility(tx: Tx, audit: AuditService, actorUserId: string, master: boolean, input: ChangeLibraryVisibility) {
  const { settings, all, listed } = await readVisibility(tx, input, master);
  if (settings.version !== input.expectedVersion) throw new AppException("CONTENT_EDIT_CONFLICT", 409);
  // Managers only submit a show/hide decision. Retrying a value, saving text
  // or including an unchanged child in a bulk action must not stop its sync.
  const mode = input.isVisible ? "ALWAYS_VISIBLE" : "ALWAYS_HIDDEN";
  const changes = [...new Set(input.ids)].map(id => {
    const row = all.get(id);
    if (!row || !settings.rows[id]) throw new AppException("CONTENT_EDIT_CONFLICT", 409);
    return { id, kind: row.kind, mode: row.mode, before: row.visible, visible: input.isVisible };
  }).filter(r => r.before !== r.visible);
  if (!changes.length) return false;
  if (master && listed) await latestOrInitialRelease(tx, input.courseId, audit);
  if (!master && settings.activeTests.length && await activeTestAffected(tx, input.courseId, changes.map(c => c.id)))
    throw new AppException("CONTENT_VALIDATION_FAILED", 409, "A test is in progress.");
  // One write per table regardless of how many descendants were selected.
  const column = Prisma.raw(master ? "library_default_visible" : "is_visible");
  const update = async (table: string, kind: Row["kind"]) => {
    const rows = changes.filter(row => row.kind === kind);
    if (!rows.length) return;
    await tx.$executeRaw(Prisma.sql`UPDATE ${Prisma.raw(table)} AS t SET ${column}=r.visible
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(id uuid,visible boolean) WHERE t.id=r.id`);
  };
  await update("course_modules", "MODULE");
  await update("lectures", "LECTURE");
  await update("materials", "MATERIAL");
  if (master) {
    await tx.course.update({ where: { id: input.courseId }, data: { contentRevision: { increment: 1 } } });
  } else {
    const result = await tx.librarySyncLink.updateMany({ where: { copyCourseId: input.courseId,
      state: "LINKED", localId: { in: changes.map(c => c.id) } }, data: { visibilityMode: mode } });
    if (result.count !== changes.length) throw new AppException("CONTENT_EDIT_CONFLICT", 409);
    await assertPublishedPdfReferences(tx, input.courseId);
  }
  await audit.write(tx, { actorUserId, academyId: input.academyId, targetType: "Course", targetId: input.courseId,
    action: master ? "content.library.visibility_draft" : "content.library.visibility_override",
    after: { release: settings.release, isVisible: input.isVisible, changes } });
  return !master && !input.isVisible;
}

// Call under the course lock BEFORE writing the new boolean. Older editor
// and bulk routes also take ownership only of rows that actually change.
export async function recordLocalVisibility(
  tx: Tx, courseId: string, ids: string[] | null, visible: boolean, excluded: string[] = [],
) {
  if (await activeTestAffected(tx, courseId, ids))
    throw new AppException("CONTENT_VALIDATION_FAILED", 409, "A test is in progress.");
  await tx.$executeRaw`
    UPDATE library_sync_links k SET visibility_mode=${visible ? "ALWAYS_VISIBLE" : "ALWAYS_HIDDEN"}, updated_at=now()
    WHERE copy_course_id=${courseId}::uuid AND state='LINKED' AND kind<>'COURSE'
      AND (${ids === null} OR local_id=ANY(${ids ?? []}::uuid[])) AND local_id<>ALL(${excluded}::uuid[])
      AND (
        (k.kind='MODULE' AND EXISTS (SELECT 1 FROM course_modules m WHERE m.id=k.local_id AND m.is_visible<>${visible}))
        OR (k.kind='LECTURE' AND EXISTS (SELECT 1 FROM lectures l WHERE l.id=k.local_id AND l.is_visible<>${visible}))
        OR (k.kind='MATERIAL' AND EXISTS (SELECT 1 FROM materials a WHERE a.id=k.local_id AND a.is_visible<>${visible}))
      )`;
}
