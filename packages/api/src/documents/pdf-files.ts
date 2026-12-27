import { createHash } from "node:crypto";
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, execFile } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { Request } from "express";
import { pdfMaxUploadBytes, type PdfOpeningPage } from "@cove/shared";
import { AppException } from "../common/app-exception.js";

export function safePdfFilename(name: string) {
  return (
    (name.split(/[\\/]/).pop() ?? "document.pdf")
      .replace(/[\x00-\x1f\x7f"<>:|?*]/g, "_")
      .slice(0, 180) || "document.pdf"
  );
}

/** Backpressure keeps the original file on disk, never a growing array of buffers. */
export async function receivePdf(request: Request) {
  if (Number(request.headers["content-length"]) > pdfMaxUploadBytes) {
    request.resume();
    throw new AppException("PDF_TOO_LARGE", 413);
  }
  const directory = await mkdtemp(join(tmpdir(), "cove-pdf-"));
  const path = join(directory, "upload.pdf");
  const file = await open(path, "wx", 0o600);
  let byteSize = 0;
  const hash = createHash("sha256");
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      byteSize += bytes.length;
      if (byteSize > pdfMaxUploadBytes)
        throw new AppException("PDF_TOO_LARGE", 413);
      hash.update(bytes);
      let written = 0;
      while (written < bytes.length)
        written += (await file.write(bytes, written, bytes.length - written))
          .bytesWritten;
    }
    if (!byteSize) throw new AppException("PDF_INVALID");
    return {
      path,
      byteSize,
      checksumSha256: hash.digest("hex"),
      dispose: () => rm(directory, { recursive: true, force: true }),
    };
  } catch (error) {
    request.resume();
    await rm(directory, { recursive: true, force: true });
    if (error instanceof AppException) throw error;
    throw new AppException("PDF_INVALID");
  } finally {
    await file.close();
  }
}

const parser = `
import { readFile } from 'node:fs/promises';
const { getDocument } = await import(process.argv[2]);
try {
 const file = await readFile(process.argv[1]);
 const data = new Uint8Array(file.buffer, file.byteOffset, file.byteLength);
 if (new TextDecoder().decode(data.slice(0,5)) !== '%PDF-') process.exit(2);
 const task = getDocument({data, isEvalSupported:false, stopAtErrors:true, verbosity:0, useSystemFonts:false, disableFontFace:true, maxImageSize:1});
 const doc = await task.promise;
 if (doc.numPages < 1) process.exit(2);
 for(let n=1; n<=doc.numPages; n++) { const page=await doc.getPage(n); await page.getOperatorList(); page.cleanup(); }
 process.stdout.write(JSON.stringify({pages:doc.numPages}));
 await task.destroy();
} catch { process.exit(2); }
`;

// Rendering is best effort and runs in a different child from validation.
// A page with huge images may exceed the budget without invalidating its PDF.
const renderer = String.raw`
import { fileURLToPath } from 'node:url';
const { getDocument, Util } = await import(process.argv[2]);
const resource = name => fileURLToPath(new URL('../../' + name + '/', process.argv[2]));
const task = getDocument({
  url: process.argv[1], isEvalSupported: false, stopAtErrors: true, verbosity: 0,
  useSystemFonts: false, disableFontFace: true, enableXfa: false,
  standardFontDataUrl: resource('standard_fonts'), cMapUrl: resource('cmaps'),
  cMapPacked: true, wasmUrl: resource('wasm')
});
const doc = await task.promise;
const pages = [];
const round = n => Math.round(n * 100) / 100;
async function render(n) {
  const page = await doc.getPage(n);
  const view = page.getViewport({ scale: 1 });
  const { width, height } = view;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return;
  let webp;
  for (const edge of [1120, 800]) {
    const viewport = page.getViewport({ scale: edge / Math.max(width, height) });
    const target = doc.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvasContext: target.context, viewport }).promise;
    // Keep fine print at 1120 px on compact pages. A large image in the
    // streamed HTML can delay React's first reveal by another 300 ms.
    let bytes = target.canvas.toBuffer('image/webp', edge === 1120 ? 78 : 70);
    if (edge === 800 && bytes.length > 32768) bytes = target.canvas.toBuffer('image/webp', 62);
    // A photo-heavy cover can otherwise disqualify the entire opening.
    // Only the temporary first image gets this last, lower-quality pass.
    if (n === 1 && edge === 800 && bytes.length > 32768) bytes = target.canvas.toBuffer('image/webp', 40);
    doc.canvasFactory.destroy(target);
    if (bytes.length <= (edge === 1120 ? 18432 : 32768)) {
      webp = bytes.toString('base64');
      break;
    }
  }
  if (!webp) return;
  const text = [];
  const content = await page.getTextContent().catch(() => ({ items: [] }));
  for (const item of content.items) {
    if (!item.str || !item.str.trim() || !item.width) continue;
    // PostgreSQL JSONB does not accept NUL or unpaired UTF-16 surrogates.
    const value = item.str.toWellFormed().replaceAll(String.fromCharCode(0), '').replaceAll('\r', ' ');
    const [a,b,c,d,x,y] = Util.transform(view.transform, item.transform);
    const values = [x,y,item.width * view.scale * page.userUnit,Math.hypot(c,d),Math.atan2(b,a)*180/Math.PI];
    if (values.every(Number.isFinite)) text.push([...values.map(round), value]);
    if (text.length > 240) break;
  }
  page.cleanup();
  // Bound both the amount of JSON and the number of DOM nodes in the initial page.
  if (text.length > 240 || Buffer.byteLength(JSON.stringify(text)) > 16384) text.length = 0;
  return { width, height, webp, text };
}
for (let n=1; n<=Math.min(3,doc.numPages); n++) {
  const page = await render(n).catch(() => undefined);
  if (!page || Buffer.byteLength(JSON.stringify([...pages,page])) > 65536) break;
  pages.push(page);
}
process.stdout.write(JSON.stringify(pages));
await task.destroy();
`;

const MB = 1024 * 1024;
/** The checker's memory ceiling grows with the file it holds, up to 1 GB. */
export function pdfValidationLimits(byteSize: number) {
  const fileMb = Math.ceil(byteSize / MB);
  return {
    rssKb: Math.min(256 + 2 * fileMb, 1024) * 1024,
    heapMb: Math.min(192 + fileMb, 768),
  };
}

let validationQueue: Promise<unknown> = Promise.resolve();

/**
 * Separate heap, wall-clock deadline, and RSS ceiling: uploaded PDFs never run
 * in the API process. One check at a time, so two large uploads never add up.
 *
 * Pictures are not decoded (`maxImageSize: 1`): the check proves the file
 * parses and counts its pages; readers' browsers draw the pictures. Decoding
 * them here is what pushed image-heavy decks of 4 MB and more past the
 * ceiling (QA-002: 11–27 MB decks peaked at 317–333 MB, 135–184 MB without).
 */
export function validatePdf(path: string): Promise<number> {
  const run = validationQueue.then(async () => {
    const output = await runPdfChild(path, parser, 4096, 30_000);
    try {
      const { pages } = JSON.parse(output.toString()) as { pages: number };
      if (Number.isSafeInteger(pages) && pages > 0) return pages;
    } catch { /* Invalid parser output. */ }
    throw new AppException("PDF_INVALID", 422);
  });
  validationQueue = run.catch(() => undefined);
  return run;
}

/** Prepare a bounded opening spread independently of the original PDF. */
export function renderPdfOpening(path: string) {
  const run = validationQueue.then(async () => {
    const bytes = await runPdfChild(path, renderer, 65536, 8_000);
    const pages = JSON.parse(bytes.toString()) as PdfOpeningPage[];
    const first = pages[0];
    if (!first?.webp) return undefined;
    const webp = Buffer.from(first.webp, "base64");
    if (webp.toString("ascii", 0, 4) !== "RIFF" || webp.toString("ascii", 8, 12) !== "WEBP")
      return undefined;
    delete first.webp;
    return { webp: new Uint8Array(webp), layout: pages };
  }).catch(() => undefined);
  validationQueue = run;
  return run;
}

async function runPdfChild(path: string, script: string, maxBytes: number, timeoutMs: number): Promise<Buffer> {
  const limits = pdfValidationLimits((await stat(path)).size);
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        `--max-old-space-size=${limits.heapMb}`,
        "--input-type=module",
        "-e",
        script,
        path,
        pathToFileURL(
          createRequire(import.meta.url).resolve(
            "pdfjs-dist/legacy/build/pdf.mjs",
          ),
        ).href,
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const chunks: Buffer[] = [];
    let length = 0;
    let limited = false;
    const kill = () => {
      limited = true;
      child.kill("SIGKILL");
    };
    const timeout = setTimeout(kill, timeoutMs);
    let checking = false;
    const memory = setInterval(() => {
      if (checking || !child.pid) return;
      checking = true;
      void (async () => {
        try {
          const rss =
            process.platform === "linux"
              ? Number(
                  (await readFile(`/proc/${child.pid}/status`, "utf8")).match(
                    /VmRSS:\s+(\d+)/,
                  )?.[1],
                )
              : Number(
                  (
                    await promisify(execFile)("ps", [
                      "-o",
                      "rss=",
                      "-p",
                      String(child.pid),
                    ])
                  ).stdout.trim(),
                );
          if (rss > limits.rssKb) kill();
        } catch {
          /* Child may already have exited. */
        } finally {
          checking = false;
        }
      })();
    }, 300);
    const finish = () => {
      clearTimeout(timeout);
      clearInterval(memory);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > maxBytes) kill();
      else chunks.push(chunk);
    });
    child.on("error", () => {
      finish();
      reject(new AppException("PDF_INVALID"));
    });
    child.on("close", (code) => {
      finish();
      if (limited) return reject(new AppException("PDF_VALIDATION_LIMIT", 422));
      if (code !== 0) return reject(new AppException("PDF_INVALID", 422));
      resolve(Buffer.concat(chunks));
    });
  });
}
