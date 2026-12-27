import { z } from "zod";

/** Where a private picture is shown, which decides who may read it. */
export const lessonImageQuerySchema = z.object({
  kind: z.enum(["exercise", "manual", "explanation"]),
  academyId: z.uuid(),
  materialId: z.uuid(),
  classId: z.uuid().optional(),
  submissionId: z.uuid().optional(),
  preview: z.literal("true").optional(),
  /** History and monitoring: the learner rule first, then a reviewer's preview. */
  staff: z.literal("true").optional(),
});
export type LessonImageQuery = z.infer<typeof lessonImageQuerySchema>;

export const lessonImageRoute = "/api/learn/lesson-images/";

/** The web address of a private picture. The browser may cache what it returns. */
export function lessonImageUrl(assetId: string, query: LessonImageQuery): string {
  const values = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return `${lessonImageRoute}${assetId}?${new URLSearchParams(values)}`;
}
