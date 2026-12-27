import { lessonImageQuerySchema } from "@cove/shared";
import { z } from "zod";
import { publicConfig } from "@/lib/config";
import { getSessionAccessToken } from "@/lib/orpc-server";

/**
 * A private lesson picture, read from the API as the signed-in user.
 *
 * The browser may keep its copy for ten minutes. `Vary: Cookie` ties that copy
 * to the session, so the next student on a shared computer asks for their own.
 */
export async function GET(request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const assetId = z.uuid().safeParse((await params).assetId);
  const query = lessonImageQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!assetId.success || !query.success) return refused(404);
  try {
    const token = await getSessionAccessToken();
    if (!token) return refused(401);
    const known = request.headers.get("if-none-match");
    const base = (process.env.INTERNAL_API_RPC_URL?.trim() || publicConfig.apiUrl).replace(/\/rpc\/?$/, "/lesson-images");
    const upstream = await fetch(`${base}?${new URLSearchParams({ ...query.data, assetId: assetId.data })}`, {
      headers: { Authorization: `Bearer ${token}`, ...(known ? { "If-None-Match": known } : {}) },
      signal: request.signal,
      cache: "no-store",
      redirect: "error",
    });
    if (upstream.status !== 200 && upstream.status !== 304) {
      await upstream.body?.cancel();
      return refused(upstream.status);
    }
    const headers = new Headers({
      "Cache-Control": "private, max-age=600",
      Vary: "Cookie",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      // An SVG opened by its address stays a picture.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
    for (const name of ["etag", "content-type", "content-length"])
      if (upstream.headers.has(name)) headers.set(name, upstream.headers.get(name)!);
    return new Response(upstream.status === 304 ? null : upstream.body, { status: upstream.status, headers });
  } catch {
    return refused(502);
  }
}

function refused(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });
}
