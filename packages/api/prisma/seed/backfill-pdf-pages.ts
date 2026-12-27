/** Prepare existing PDFs off the request path. One batch per invocation. */
import "dotenv/config";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { PrismaPg } from "@prisma/adapter-pg";
import { z } from "zod";
import { PrismaClient, Prisma } from "../../src/generated/prisma/client.js";
import { renderPdfOpening } from "../../src/documents/pdf-files.js";
import { pdfBucket } from "../../src/documents/pdf-storage.service.js";

const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const endpoint = process.env.SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!connectionString || !endpoint || !secret) throw new Error("Database and Supabase storage configuration required");
const after = z.uuid().optional().parse(process.argv[2]);
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const limit = 100;
try {
  const assets = await db.pdfAsset.findMany({
    where: {
      state: "READY", OR: [{ firstPage: null }, { firstPage: { layout: { equals: Prisma.DbNull } } }], documents: { some: {} },
      ...(after && { id: { gt: after } }),
    },
    orderBy: { id: "asc" }, take: limit,
    select: { id: true, objectKey: true, byteSize: true, checksumSha256: true },
  });
  const pages: { id: string; webp: string; layout: Prisma.InputJsonValue }[] = [];
  for (const asset of assets) {
    const dir = await mkdtemp(join(tmpdir(), "cove-page-"));
    const path = join(dir, "file.pdf");
    try {
      const key = asset.objectKey.split("/").map(encodeURIComponent).join("/");
      const response = await fetch(`${endpoint}/storage/v1/object/authenticated/${pdfBucket}/${key}`, {
        headers: { apikey: secret, Authorization: `Bearer ${secret}` },
        redirect: "error", signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok || !response.body) throw new Error("Download failed");
      const hash = createHash("sha256");
      let size = 0;
      await pipeline(response.body, async function* (source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > asset.byteSize) throw new Error("Oversized file");
          hash.update(chunk);
          yield chunk;
        }
      }, createWriteStream(path));
      if (size !== asset.byteSize || hash.digest("hex") !== asset.checksumSha256) throw new Error("File changed");
      const opening = await renderPdfOpening(path);
      if (!opening) throw new Error("Page unavailable");
      pages.push({ id: asset.id, webp: Buffer.from(opening.webp).toString("base64"), layout: opening.layout });
    } catch {
      console.warn(`Skipped PDF asset ${asset.id}`);
      process.exitCode = 1;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  // Upgrade older image-only rows and skip assets removed while rendering.
  const inserted = pages.length ? await db.$executeRaw`
    INSERT INTO pdf_first_pages (asset_id, webp, layout)
    SELECT p.id, decode(p.webp, 'base64'), p.layout
    FROM jsonb_to_recordset(${JSON.stringify(pages)}::jsonb) AS p(id uuid, webp text, layout jsonb)
    JOIN pdf_assets a ON a.id = p.id AND a.state = 'READY'
    ON CONFLICT (asset_id) DO UPDATE SET webp = EXCLUDED.webp, layout = EXCLUDED.layout
    WHERE pdf_first_pages.layout IS NULL` : 0;
  console.log(`Checked ${assets.length} PDFs, added ${inserted} opening layouts.`);
  if (assets.length === limit) console.log(`Continue with pnpm --filter @cove/api db:backfill:pdf-pages ${assets.at(-1)!.id}`);
} finally {
  await db.$disconnect();
}
