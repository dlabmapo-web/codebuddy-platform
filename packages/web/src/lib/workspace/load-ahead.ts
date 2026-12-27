/**
 * Downloading what a student will probably open next, while they are busy with
 * what is on screen. Files go into the browser's own cache, so opening the
 * material later finds them there. Nothing here opens a material: views,
 * attempts and progress are recorded only by the page itself.
 */
import { lessonImageRoute, lessonImageUrl, type LessonImageQuery, type MaterialType } from '@cove/shared';
import type { QueryClient } from '@tanstack/react-query';
import { monacoFirstFiles } from '@/lib/monaco/files';
import { downloadPdfAhead, importPdfEngine, pdfLoadedAhead, PDF_AHEAD_MAX_BYTES } from '@/components/pdf/pdf-ahead';
import { pdfOpenKey, pdfQuery, type PdfTarget } from '@/components/pdf/pdf-query';
import { privateImageIds } from '@/lib/lesson-images';

/** A lesson with more pictures than this loads the rest when it is opened. */
const MOST_PICTURES = 10;
export const pythonRuntimeFiles = ['/pyodide-worker.js?v=8', ...['pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'].map((file) => `/pyodide/${file}`)];

export type NextMaterial = { materialId: string; type: MaterialType };
export type AheadScope = { academyId: string; classId?: string };
/** What the coding workspace already knows about the next problem. */
export type KnownProblem = { description: string; referencePdf?: { materialId: string; byteSize: number } | null };

/** Never on a connection the student pays for by the megabyte, or one with no room to spare. */
export function mayLoadAhead(): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } };
  return !connection?.saveData && !/2g$/.test(connection?.effectiveType ?? '');
}

/** One file at a time, behind anything the page itself asks for. */
export async function loadFilesAhead(urls: readonly string[], signal: AbortSignal): Promise<void> {
  for (const url of urls) {
    signal.throwIfAborted();
    const response = await fetch(url, { signal, priority: 'low' });
    await response.arrayBuffer();
  }
}

/** The PDF reader's code and its worker. */
export async function loadPdfReaderAhead(signal: AbortSignal): Promise<void> {
  const { pdfWorkerUrl } = await importPdfEngine();
  await loadFilesAhead([pdfWorkerUrl], signal);
}

async function loadPdfAhead(client: QueryClient, target: PdfTarget, signal: AbortSignal) {
  signal.throwIfAborted();
  const query = pdfQuery(target);
  // A quick Next can mount the reader while the worker is still downloading.
  // Once it owns the file, a second signed URL would mean a second transfer.
  const opened = () => client.getQueryCache().find({ queryKey: pdfOpenKey(query), exact: false });
  if (opened()) return;
  const [{ url, pdf }] = await Promise.all([client.fetchQuery(query), loadPdfReaderAhead(signal)]);
  signal.throwIfAborted();
  if (opened() || pdf.byteSize > PDF_AHEAD_MAX_BYTES || pdfLoadedAhead(target.materialId, pdf.revision)) return;
  await downloadPdfAhead(target.materialId, pdf, url, signal);
}

async function loadPicturesAhead(query: LessonImageQuery, signal: AbortSignal, known?: string[]) {
  let ids = known;
  if (!ids) {
    const { kind, academyId, materialId, classId } = query;
    const response = await fetch(`${lessonImageRoute}shown?${new URLSearchParams({ kind, academyId, materialId, ...(classId ? { classId } : {}) })}`, { signal, priority: 'low' });
    if (!response.ok) return;
    ids = (await response.json() as { ids: string[] }).ids;
  }
  await loadFilesAhead(ids.slice(0, MOST_PICTURES).map((id) => lessonImageUrl(id, query)), signal);
}

/** The addresses must match the ones the opened page uses, or the files are downloaded twice. */
export async function loadMaterialAhead(client: QueryClient, { materialId, type }: NextMaterial, { academyId, classId }: AheadScope, signal: AbortSignal, problem?: KnownProblem): Promise<void> {
  if (type === 'PDF_DOCUMENT') return loadPdfAhead(client, { academyId, materialId }, signal);
  if (type === 'EXPLANATION') return loadPicturesAhead({ kind: 'explanation', academyId, materialId }, signal);
  if (type === 'WRITTEN_RESPONSE' || type === 'MULTIPLE_CHOICE') return loadPicturesAhead({ kind: 'manual', academyId, materialId, classId }, signal);
  if (type === 'VIDEO_LESSON') return;
  await loadPicturesAhead({ kind: type === 'TURTLE_EXERCISE' ? 'manual' : 'exercise', academyId, materialId, ...(type === 'TURTLE_EXERCISE' ? { classId } : {}) },
    signal, problem && privateImageIds(problem.description));
  if (problem?.referencePdf && problem.referencePdf.byteSize <= PDF_AHEAD_MAX_BYTES)
    await loadPdfAhead(client, { academyId, materialId: problem.referencePdf.materialId, exerciseMaterialId: materialId }, signal);
  await loadFilesAhead(monacoFirstFiles, signal);
}
