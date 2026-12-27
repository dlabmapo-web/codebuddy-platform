import type { PdfMetadata } from '@cove/shared';

/** A larger PDF waits until it is opened. */
export const PDF_AHEAD_MAX_BYTES = 15_000_000;

type Version = Pick<PdfMetadata, 'revision' | 'byteSize'>;
/**
 * The PDF loaded for the next lesson, in this tab's memory only. A signed link
 * expires in minutes, while a student may read for an hour. The page still has
 * to be allowed to open the PDF before this file is used.
 */
let kept: { materialId: string; revision: number; file: Blob } | null = null;
let pending: { materialId: string; revision: number; done: Promise<void> } | undefined;

export function pendingPdf(materialId: string, revision: number) {
  return pending?.materialId === materialId && pending.revision === revision ? pending.done : undefined;
}

/** A click during prefetch can join the transfer even if storage disallows HTTP caching. */
export function downloadPdfAhead(materialId: string, pdf: Version, url: string, signal: AbortSignal) {
  const active = pendingPdf(materialId, pdf.revision);
  if (active) return active;
  const done = fetch(url, { signal, priority: 'low' })
    .then(async response => {
      if (response.ok) keepPdfAhead(materialId, pdf, await response.blob());
    })
    // A failed prefetch leaves the reader free to try its authorized link.
    .catch(() => undefined)
    .finally(() => { if (pending?.done === done) pending = undefined; });
  pending = { materialId, revision: pdf.revision, done };
  return done;
}

export function keepPdfAhead(materialId: string, { revision, byteSize }: Version, file: Blob) {
  if (file.size === byteSize) kept = { materialId, revision, file };
}

export function pdfLoadedAhead(materialId: string, revision: number): Blob | undefined {
  return kept?.materialId === materialId && kept.revision === revision ? kept.file : undefined;
}

/**
 * The reader's code. It carries the same chunk name as the import in
 * `pdf-canvas.tsx`: without it the two are packed differently, and opening a
 * PDF waits for the difference.
 */
let readyEngine: typeof import('./pdf-engine').PdfEngine | undefined;
export const preparedPdfEngine = () => readyEngine;
export async function importPdfEngine() {
  const reader = await import(/* webpackChunkName: "pdf-canvas" */ './pdf-engine');
  readyEngine = reader.PdfEngine;
  return reader;
}

/** For a file that would not open: the next try downloads it. */
export function forgetPdfAhead() {
  kept = null;
}
