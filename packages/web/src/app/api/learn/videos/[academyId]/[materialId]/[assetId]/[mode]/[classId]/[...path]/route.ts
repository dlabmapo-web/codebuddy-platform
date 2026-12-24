import { streamPrivateVideo, videoMediaPath } from "@/lib/video-media-proxy";
import { z } from "zod";
const schema = z.object({
  academyId: z.uuid(),
  materialId: z.uuid(),
  assetId: z.uuid(),
  mode: z.enum(["main", "preview", "resource"]),
  classId: z.union([z.uuid(), z.literal("-")]),
  path: videoMediaPath,
});
export async function GET(
  request: Request,
  {
    params,
  }: {
    params: Promise<{
      academyId: string;
      materialId: string;
      assetId: string;
      mode: string;
      classId: string;
      path: string[];
    }>;
  },
) {
  const parsed = schema.safeParse(await params);
  if (!parsed.success) return new Response(null, { status: 404 });
  const { mode, path, classId, ...scope } = parsed.data;
  const query = new URLSearchParams({
    ...scope,
    path: path.join("/"),
    preview: String(mode === "preview"),
    resource: String(mode === "resource"),
    ...(classId !== "-" ? { classId } : {}),
  });
  return streamPrivateVideo(request, "/videos/media", query);
}
