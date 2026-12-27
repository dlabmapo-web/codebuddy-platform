import { lessonImageQuerySchema } from "@cove/shared";
import { publicConfig } from "@/lib/config";
import { getSessionAccessToken } from "@/lib/orpc-server";

const shownSchema = lessonImageQuerySchema.pick({ kind: true, academyId: true, materialId: true, classId: true });

/** Which private pictures a material shows this reader, so the next lesson's can be fetched early. */
export async function GET(request: Request) {
  const query = shownSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return answer(null, 404);
  try {
    const token = await getSessionAccessToken();
    if (!token) return answer(null, 401);
    const base = (process.env.INTERNAL_API_RPC_URL?.trim() || publicConfig.apiUrl).replace(/\/rpc\/?$/, "/lesson-images/shown");
    const upstream = await fetch(`${base}?${new URLSearchParams(query.data)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: request.signal, cache: "no-store", redirect: "error",
    });
    if (upstream.ok) return answer(await upstream.text(), 200);
    await upstream.body?.cancel();
    return answer(null, upstream.status);
  } catch {
    return answer(null, 502);
  }
}

function answer(body: string | null, status: number) {
  return new Response(body, { status, headers: { "Cache-Control": "private, no-store", ...(body ? { "Content-Type": "application/json" } : {}) } });
}
