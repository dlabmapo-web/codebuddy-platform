import type { MaterialType, NavigatorPath } from "@cove/shared";
import type { PrismaService } from "../database/prisma.service.js";
import type { SourceSignal } from "./student-source.js";

export type StudentLocation = {
  classId: string;
  courseId: string | null;
  materialId: string | null;
  type: MaterialType | null;
  path: NavigatorPath | null;
};

/**
 * One round trip for all current enrollments and the selected lesson's path.
 * Only the requested class can join the lesson. Match effectivelyVisibleActivityWhere,
 * including the material subtype and every ancestor. No lesson bodies or drafts.
 */
export async function readStudentLocations(
  prisma: PrismaService,
  signal: SourceSignal,
  authUserId: string,
): Promise<StudentLocation[]> {
  const { academyId, studentMembershipId, materialId, courseId, classId } = signal;
  return prisma.$queryRaw<StudentLocation[]>`
    WITH lesson AS (
      SELECT m.id, m.type, c.id AS course_id,
        jsonb_build_object(
          'course', jsonb_build_object('id', c.id, 'title', c.title),
          'module', jsonb_build_object('id', cm.id, 'title', cm.title),
          'lecture', jsonb_build_object('id', l.id, 'title', l.title),
          'exercise', jsonb_build_object('materialId', m.id, 'title', m.title)
        ) AS path
      FROM materials m
      JOIN lectures l ON l.id = m.lecture_id AND l.is_visible
      JOIN course_modules cm ON cm.id = l.course_module_id AND cm.is_visible
      JOIN courses c ON c.id = cm.course_id AND c.is_visible AND c.academy_id = ${academyId}::uuid
      WHERE m.id = ${materialId}::uuid AND m.is_visible AND (
        EXISTS (SELECT 1 FROM programming_exercises WHERE material_id = m.id)
        OR EXISTS (SELECT 1 FROM manual_materials WHERE material_id = m.id)
        OR EXISTS (SELECT 1 FROM explanation_materials WHERE material_id = m.id)
        OR EXISTS (SELECT 1 FROM pdf_documents WHERE material_id = m.id)
        OR EXISTS (SELECT 1 FROM video_lessons WHERE material_id = m.id)
      )
    )
    SELECT cl.id AS "classId", cc.course_id AS "courseId", lesson.id AS "materialId",
           lesson.type::text AS type, lesson.path
    FROM class_enrollments e
    JOIN classes cl ON cl.id = e.class_id AND cl.status = 'ACTIVE' AND cl.academy_id = ${academyId}::uuid
    JOIN academy_memberships a ON a.id = e.membership_id AND a.academy_id = cl.academy_id
      AND a.status = 'ACTIVE' AND a.role = 'STUDENT'
    JOIN users u ON u.id = a.user_id AND u.auth_user_id = ${authUserId}::uuid AND u.status = 'ACTIVE'
    LEFT JOIN class_courses cc ON cl.id = ${classId}::uuid AND cc.class_id = cl.id
      AND cc.course_id = CASE WHEN ${materialId}::uuid IS NULL THEN ${courseId}::uuid ELSE (SELECT course_id FROM lesson) END
    LEFT JOIN lesson ON lesson.course_id = cc.course_id
    WHERE e.membership_id = ${studentMembershipId}::uuid
  `;
}
