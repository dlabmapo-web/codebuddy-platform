import { lessonVideoScopeSchema } from "@cove/shared";
import { z } from "zod";
import { streamPrivateVideo, videoMediaPath } from "@/lib/video-media-proxy";

const fileSchema = z.object({ assetId: z.uuid(), path: videoMediaPath });

/** A video inside a material's text. "-" stands for a scope part that does not apply. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ academyId: string; kind: string; id: string; classId: string; extra: string; assetId: string; path: string[] }> },
) {
  const values = Object.fromEntries(Object.entries(await params).filter(([, value]) => value !== "-"));
  const scope = lessonVideoScopeSchema.safeParse(values);
  const file = fileSchema.safeParse(values);
  if (!scope.success || !file.success) return new Response(null, { status: 404 });
  return streamPrivateVideo(request, "/lesson-videos/media",
    new URLSearchParams({ ...scope.data, assetId: file.data.assetId, path: file.data.path.join("/") }));
}
