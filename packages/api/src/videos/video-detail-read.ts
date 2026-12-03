import type { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";

type VideoDetail = {
  lectureTitle: string;
  courseId: string;
  courseTitle: string;
  assetId: string | null;
  youtubeVideoId: string | null;
  revision: number;
  description: string;
  placement: string;
  includeInScore: boolean;
  maximumHundredths: number;
  thresholdBasisPoints: number;
  captions: Prisma.JsonValue;
  assets: Prisma.JsonValue;
  asset: {
    id: string;
    academyId: string;
    state: string;
    filename: string;
    byteSize: string;
    durationMs: number;
    failureCode: string | null;
    renditions: Prisma.JsonValue;
    outputs: Prisma.JsonValue;
  } | null;
};

/** Project the sources and their context together after the scoped material gate. */
export async function readVideoDetail(db: Pick<PrismaService, "$queryRaw">, material: { id: string; lectureId: string }, academyId: string, preview: boolean) {
  const [detail] = await db.$queryRaw<VideoDetail[]>`
    SELECT l.title AS "lectureTitle", c.id AS "courseId", c.title AS "courseTitle",
      v.asset_id AS "assetId", v.youtube_video_id AS "youtubeVideoId", v.revision, v.description, v.placement,
      v.include_in_score AS "includeInScore", v.maximum_hundredths AS "maximumHundredths",
      v.threshold_basis_points AS "thresholdBasisPoints", v.captions, v.assets,
      CASE WHEN a.id IS NOT NULL THEN json_build_object('id', a.id, 'academyId', a.academy_id, 'state', a.state,
        'filename', a.filename, 'byteSize', a.byte_size::text, 'durationMs', a.duration_ms,
        'failureCode', a.failure_code, 'renditions', a.renditions, 'outputs', a.outputs) END AS asset
    FROM materials mt JOIN video_lessons v ON v.material_id = mt.id
    JOIN lectures l ON l.id = mt.lecture_id JOIN course_modules m ON m.id = l.course_module_id
    JOIN courses c ON c.id = m.course_id LEFT JOIN video_assets a ON a.id = v.asset_id
    WHERE mt.id = ${material.id}::uuid AND l.id = ${material.lectureId}::uuid AND c.academy_id = ${academyId}::uuid
      AND (${preview} OR (mt.is_visible AND l.is_visible AND m.is_visible AND c.is_visible))
  `;
  if (!detail) return null;
  const { lectureTitle, courseId, courseTitle, asset, ...lesson } = detail;
  return {
    lecture: { title: lectureTitle, courseModule: { course: { id: courseId, title: courseTitle } } },
    lesson: { ...lesson, asset: asset && { ...asset, byteSize: BigInt(asset.byteSize) } },
  };
}
