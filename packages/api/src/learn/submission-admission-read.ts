import { Prisma } from '../generated/prisma/client.js';
import type { referencePdfMetadata } from '../documents/pdf-reference.js';

/** Nested JSON selected by the workspace query, including the mapper's title. */
type ReferenceProjection = Record<string, unknown> & {
  material: NonNullable<Parameters<typeof referencePdfMetadata>[0]>['material'];
  asset: Record<string, unknown>;
};

type AdmissionMaterial = Prisma.MaterialGetPayload<{include: {
  programmingExercise: {include: {testCases: true}},
  lecture: {include: {courseModule: {include: {course: true}}}}
}}> & {
  /** Workspace reads only: the academy's AI switch. */
  ai?: { featureOn: boolean; courseOn?: boolean };
};
function columns<T>(value: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(value).map(([key, value]) => {
    const name = key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    return [name, /At$/.test(name) && typeof value === 'string' ? new Date(value) : value];
  })) as T;
}
/** Admission metadata and automatic-only cases in one statement, without a deep include. */
export async function readSubmissionAdmission(db: Prisma.TransactionClient, materialId: string, academyId: string, options: {workspace?: boolean; preview?: boolean; ai?: boolean; examBuild?: {attemptId: string; userId: string; classId: string}} = {}): Promise<AdmissionMaterial | null> {
  // Part of this statement rather than another one: opening a problem costs no more.
  const ai = options.workspace && options.ai
    ? Prisma.sql`jsonb_build_object('featureOn',
        EXISTS (SELECT 1 FROM academy_feature_flags f WHERE f.academy_id = c.academy_id AND f.feature = 'AI_ASSISTANT' AND f.is_enabled),
        'courseOn', c.ai_teacher_enabled)`
    : Prisma.sql`NULL::jsonb`;
  const exam = options.examBuild;
  const allowed = exam ? Prisma.sql`AND l.kind = 'TEST' AND pe.submission_policy = 'MANUAL_REVIEW'
      AND EXISTS (SELECT 1 FROM test_attempts a WHERE a.id = ${exam.attemptId}::uuid
        AND a.lecture_id = l.id AND a.class_id = ${exam.classId}::uuid AND a.user_id = ${exam.userId}::uuid
        AND a.ended_at IS NULL AND (a.deadline_at IS NULL OR a.deadline_at > now())
        AND a.items_snapshot @> jsonb_build_array(jsonb_build_object('materialId', m.id)))
      AND EXISTS (SELECT 1 FROM academy_feature_flags f WHERE f.academy_id = c.academy_id
        AND f.feature = 'EXAMS' AND f.is_enabled)` : Prisma.empty;
  const [row] = await db.$queryRaw<Array<{ material: Record<string, unknown>; exercise: Record<string, unknown> | null;
    tests: Record<string, unknown>[]; hints: Record<string, unknown>[]; reference: ReferenceProjection | null; ai: AdmissionMaterial['ai'] | null; lecture: Record<string, unknown>; module: Record<string, unknown>; course: Record<string, unknown> }>>(Prisma.sql`
    SELECT to_jsonb(m) AS material, ${ai} AS ai, CASE WHEN pe.material_id IS NULL THEN NULL WHEN ${Boolean(options.workspace)}::boolean THEN to_jsonb(pe) - 'solution_code' ELSE jsonb_build_object(
        'materialId',pe.material_id,'quiz',pe.quiz,'language',pe.language,
        'gradingRevision',pe.grading_revision,'submissionPolicy',pe.submission_policy,
        'timeLimitMs',pe.time_limit_ms,'memoryLimitMb',pe.memory_limit_mb,
        'inputPromptPolicy',pe.input_prompt_policy,'gradingMode',pe.grading_mode,
        'gradingSemanticVersion',pe.grading_semantic_version,'totalTimeLimitMs',pe.total_time_limit_ms,
        'comparatorTimeLimitMs',pe.comparator_time_limit_ms,'continuationPolicy',pe.continuation_policy,
        'exitStatusPolicy',pe.exit_status_policy,'materialMaximumHundredths',pe.material_maximum_hundredths,
        'materialScorePolicy',pe.material_score_policy,'feedbackPolicy',pe.feedback_policy,
        'manualMaximumHundredths',pe.manual_maximum_hundredths,'manualIncludeInScore',pe.manual_include_in_score,
        'sourceProject',pe.source_project
      ) END AS exercise,
      CASE WHEN pe.submission_policy = 'AUTOMATIC' THEN COALESCE((
        SELECT jsonb_agg(to_jsonb(tc) ORDER BY tc.position, tc.id)
        FROM exercise_test_cases tc WHERE tc.exercise_material_id = m.id
      ), '[]'::jsonb) ELSE '[]'::jsonb END AS tests,
      CASE WHEN ${Boolean(options.workspace)}::boolean THEN COALESCE((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.position,h.id)
        FROM exercise_hints h WHERE h.exercise_material_id=m.id), '[]'::jsonb) ELSE '[]'::jsonb END AS hints,
      CASE WHEN ${Boolean(options.workspace)}::boolean THEN (SELECT to_jsonb(pd) || jsonb_build_object('asset',to_jsonb(pa),
        'material',jsonb_build_object('id',pm.id,'title',pm.title,'isVisible',pm.is_visible,'lecture',jsonb_build_object('isVisible',pl.is_visible,
          'courseModule',jsonb_build_object('isVisible',pcm.is_visible,'courseId',pcm.course_id))))
        FROM pdf_documents pd JOIN pdf_assets pa ON pa.id=pd.asset_id JOIN materials pm ON pm.id=pd.material_id
        JOIN lectures pl ON pl.id=pm.lecture_id JOIN course_modules pcm ON pcm.id=pl.course_module_id
        WHERE pd.material_id=pe.reference_pdf_material_id) ELSE NULL END AS reference,
      jsonb_build_object('id',l.id,'title',l.title,'position',l.position,'course_module_id',l.course_module_id,'kind',l.kind) AS lecture,
      jsonb_build_object('id',cm.id,'title',cm.title,'position',cm.position,'course_id',cm.course_id) AS module,
      jsonb_build_object('id',c.id,'title',c.title,'academy_id',c.academy_id,'language',c.language,'description',CASE WHEN ${Boolean(options.workspace)}::boolean THEN c.description ELSE '' END) AS course
    FROM materials m JOIN lectures l ON l.id=m.lecture_id
    JOIN course_modules cm ON cm.id=l.course_module_id JOIN courses c ON c.id=cm.course_id
    LEFT JOIN programming_exercises pe ON pe.material_id=m.id
    WHERE m.id=${materialId}::uuid ${allowed} AND c.academy_id=${academyId}::uuid
      AND NOT EXISTS (SELECT 1 FROM material_trash t WHERE t.material_id = m.id)
      AND NOT EXISTS (SELECT 1 FROM library_sync_links k
        WHERE k.copy_course_id = c.id AND k.state = 'ARCHIVED' AND k.kind = 'MATERIAL' AND k.local_id = m.id
          AND NOT EXISTS (SELECT 1 FROM library_sync_links parent
            WHERE parent.copy_course_id = c.id AND parent.state = 'ARCHIVED' AND parent.local_id IN (l.id, cm.id)
              AND COALESCE(parent.archived_at, parent.updated_at) <= COALESCE(k.archived_at, k.updated_at)))
      AND (${Boolean(options.preview)}::boolean OR (m.is_visible AND l.is_visible AND cm.is_visible AND c.is_visible))
  `);
  if (!row) return null;
  return { ...columns<AdmissionMaterial>(row.material), ...(row.ai ? { ai: row.ai } : {}),
    programmingExercise: row.exercise ? { ...columns<NonNullable<AdmissionMaterial['programmingExercise']>>(row.exercise),
      ...(options.workspace ? {hints: row.hints.map(h => columns(h)), referencePdf: row.reference ? {
        ...columns<Record<string,unknown>>(row.reference), asset: columns<Record<string,unknown>>(row.reference.asset), material: row.reference.material,
      } : null} : {}),
      testCases: row.tests.map(test => columns<NonNullable<AdmissionMaterial['programmingExercise']>['testCases'][number]>(test)) } : null,
    lecture: { ...columns<AdmissionMaterial['lecture']>(row.lecture), courseModule: {
      ...columns<AdmissionMaterial['lecture']['courseModule']>(row.module),
      course: columns<AdmissionMaterial['lecture']['courseModule']['course']>(row.course),
    } },
  };
}
