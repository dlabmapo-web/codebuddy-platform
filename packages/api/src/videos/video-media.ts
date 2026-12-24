import { BadRequestException } from "@nestjs/common";
import type { Response } from "express";
import { Readable } from "node:stream";
import type { VideoStorage } from "./video-storage.js";

/** Streams one authorized private file, whole or as a single byte range. */
export async function sendVideoMedia(
  storage: Pick<VideoStorage, "get">,
  key: { key: string; bucket: string },
  range: string | undefined,
  res: Response,
) {
  if (range && !/^bytes=\d*-\d*$/.test(range))
    throw new BadRequestException("Only one valid byte range is supported");
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  let upstream: Awaited<ReturnType<VideoStorage["get"]>>;
  try {
    upstream = await storage.get(key.key, range, abort.signal, key.bucket);
  } catch (error) {
    // Leaving a lesson cancels its media request while Storage may still be
    // sending headers. The disconnected client needs no error response.
    if (abort.signal.aborted) return;
    throw error;
  }
  if (abort.signal.aborted) {
    await upstream.body?.cancel();
    return;
  }
  res.status(upstream.status);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  for (const h of [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
  ])
    if (upstream.headers.has(h)) res.setHeader(h, upstream.headers.get(h)!);
  if (!upstream.ok && upstream.status !== 416) {
    await upstream.body?.cancel();
    res.status(502).end();
    return;
  }
  if (upstream.body)
    Readable.fromWeb(upstream.body as never)
      .on("error", () => res.destroy())
      .pipe(res);
  else res.end();
}
