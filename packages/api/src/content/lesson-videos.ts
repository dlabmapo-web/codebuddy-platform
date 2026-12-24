import { HttpStatus } from "@nestjs/common";
import { lessonVideoIds, lessonVideoLimit, lessonVideos } from "@cove/shared";

import { AppException } from "../common/app-exception.js";
import type { Prisma } from "../generated/prisma/client.js";

type Tx = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">;
type Html = string | null | undefined;

const enabled = (name: string) => process.env[name] === "true";
const invalid = (message: string) => new AppException("CONTENT_VALIDATION_FAILED", HttpStatus.BAD_REQUEST, message);

/**
 * Whether a text may show the videos it shows. A reference the text already had
 * is kept, because a copied course keeps the library's video. A new upload must
 * come from this course: uploaded to it, or already shown somewhere in it.
 * One statement when the text gains an uploaded video, none otherwise.
 */
export async function assertLessonVideos(
  tx: Tx,
  input: { academyId: string; courseId: string; html: Html[]; previousHtml?: Html[] },
): Promise<void> {
  if (input.html.some((html) => lessonVideos(html).length > lessonVideoLimit))
    throw invalid(`A text can show at most ${lessonVideoLimit} videos.`);
  const previous = lessonVideos(...(input.previousHtml ?? []));
  const key = (video: (typeof previous)[number]) => (video.kind === "upload" ? video.assetId : `youtube:${video.videoId}`);
  const known = new Set(previous.map(key));
  const added = lessonVideos(...input.html).filter((video) => !known.has(key(video)));
  if (!added.length) return;
  if (!enabled("EMBEDDED_VIDEOS_ENABLED")) throw invalid("Videos in text are currently unavailable.");
  if (added.some((video) => video.kind === "youtube") && !enabled("YOUTUBE_VIDEO_LESSONS_ENABLED"))
    throw invalid("YouTube videos are currently unavailable.");
  const ids = [...new Set(added.flatMap((video) => (video.kind === "upload" ? [video.assetId] : [])))].sort();
  if (!ids.length) return;
  // Locked, so cleanup cannot take a file between this check and its row.
  const usable = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT a.id FROM video_assets a
    WHERE a.id = ANY(${ids}::uuid[]) AND a.state IN ('VERIFYING', 'PROCESSING', 'READY')
      AND ((a.academy_id = ${input.academyId}::uuid AND a.course_id = ${input.courseId}::uuid)
        OR EXISTS (SELECT 1 FROM material_videos v JOIN materials m ON m.id = v.material_id
          JOIN lectures l ON l.id = m.lecture_id JOIN course_modules cm ON cm.id = l.course_module_id
          WHERE v.asset_id = a.id AND cm.course_id = ${input.courseId}::uuid))
    ORDER BY a.id FOR UPDATE OF a`;
  if (usable.length !== ids.length) throw invalid("A video in this text is not available to this course.");
}

/** The texts of a manual material by who may read them. */
export function manualVideoTexts(row: { description: string; multipleChoice?: unknown; shortAnswer?: unknown }) {
  const choice = row.multipleChoice as { problemDescription?: string; explanation?: string } | null | undefined;
  const short = row.shortAnswer as { explanation?: string } | null | undefined;
  return {
    public: [row.description, choice?.problemDescription],
    private: [choice?.explanation, short?.explanation],
  };
}

/**
 * Rebuilds the video rows of these materials from their stored texts, after
 * the texts were written. Saving, copying and syncing all use this, so a row
 * can never disagree with what the material shows. The statement count does not
 * depend on how many materials or videos there are.
 *
 * `created` materials have no earlier rows to remove.
 */
export async function syncLessonVideos(tx: Tx, materialIds: readonly string[], { created = false } = {}): Promise<void> {
  if (!materialIds.length) return;
  const ids = [...materialIds];
  const texts = await tx.$queryRaw<Array<{ materialId: string; audience: "PUBLIC" | "PRIVATE"; html: string }>>`
    SELECT t.id AS "materialId", t.audience, t.html FROM (
      SELECT material_id AS id, 'PUBLIC' AS audience, description AS html FROM programming_exercises WHERE material_id = ANY(${ids}::uuid[])
      UNION ALL SELECT material_id, 'PUBLIC', body FROM explanation_materials WHERE material_id = ANY(${ids}::uuid[])
      UNION ALL SELECT material_id, 'PUBLIC', side_body FROM explanation_materials WHERE material_id = ANY(${ids}::uuid[])
      UNION ALL SELECT material_id, 'PUBLIC', description FROM manual_materials WHERE material_id = ANY(${ids}::uuid[])
      UNION ALL SELECT material_id, 'PUBLIC', multiple_choice->>'problemDescription' FROM manual_materials WHERE material_id = ANY(${ids}::uuid[])
      UNION ALL SELECT material_id, 'PRIVATE', multiple_choice->>'explanation' FROM manual_materials WHERE material_id = ANY(${ids}::uuid[])
      UNION ALL SELECT material_id, 'PRIVATE', short_answer->>'explanation' FROM manual_materials WHERE material_id = ANY(${ids}::uuid[])
    ) t WHERE t.html LIKE '%data-lesson-video=%'`;
  const wanted = new Map<string, { material_id: string; asset_id: string; audience: string }>();
  for (const { materialId, audience, html } of texts)
    for (const assetId of lessonVideoIds(html))
      wanted.set(`${materialId}:${assetId}:${audience}`, { material_id: materialId, asset_id: assetId, audience });
  const rows = JSON.stringify([...wanted.values()]);
  if (!created) {
    // A past submission still shows a video that has since left the text.
    await tx.$executeRaw`
      UPDATE material_videos v SET is_current = false
      WHERE v.material_id = ANY(${ids}::uuid[]) AND v.is_current AND NOT EXISTS (
        SELECT 1 FROM jsonb_to_recordset(${rows}::jsonb) AS w(material_id uuid, asset_id uuid, audience text)
        WHERE w.material_id = v.material_id AND w.asset_id = v.asset_id AND w.audience = v.audience)`;
    await tx.$executeRaw`
      DELETE FROM material_videos v WHERE v.material_id = ANY(${ids}::uuid[]) AND NOT v.is_current
        AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.material_id = v.material_id)
        AND NOT EXISTS (SELECT 1 FROM manual_submissions s WHERE s.material_id = v.material_id)`;
  }
  if (wanted.size)
    await tx.$executeRaw`
      INSERT INTO material_videos (material_id, asset_id, audience)
      SELECT w.material_id, w.asset_id, w.audience
      FROM jsonb_to_recordset(${rows}::jsonb) AS w(material_id uuid, asset_id uuid, audience text)
      JOIN video_assets a ON a.id = w.asset_id
      ON CONFLICT (material_id, asset_id, audience) DO UPDATE SET is_current = true`;
}
