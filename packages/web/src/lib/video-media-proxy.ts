import { z } from "zod";
import { publicConfig } from "./config";
import { createClient } from "./supabase/server";

/** A file inside one video's folder, never a way out of it. */
export const videoMediaPath = z
  .array(z.string().regex(/^[a-zA-Z0-9_.-]+$/).refine((s) => s !== "." && s !== ".."))
  .min(1)
  .max(5);

/** Streams a private video file from the API as the signed-in user. */
export async function streamPrivateVideo(request: Request, endpoint: string, query: URLSearchParams) {
  const client = await createClient();
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session) return new Response(null, { status: 401 });
  try {
    const upstream = await fetch(
      publicConfig.apiUrl.replace(/\/rpc\/?$/, endpoint) + "?" + query,
      {
        headers: {
          "Accept-Encoding": "identity",
          Authorization: `Bearer ${session.access_token}`,
          ...(request.headers.has("range")
            ? { Range: request.headers.get("range")! }
            : {}),
        },
        signal: request.signal,
        cache: "no-store",
        redirect: "error",
      },
    );
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    });
    for (const h of [
      "content-type",
      "content-length",
      "content-range",
      "accept-ranges",
    ])
      if (upstream.headers.has(h)) headers.set(h, upstream.headers.get(h)!);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return new Response(null, { status: 502 });
  }
}
