import pdfjs from 'pdfjs-dist/package.json';

export const pdfWorkerUrl = `/pdfjs/${pdfjs.version}/pdf.worker.min.mjs`;

/** Only the first reader can adopt the worker created by the opening script. */
export function takeOpeningWorker() {
  const script = document.querySelector<HTMLScriptElement & { takePdfWorker?: () => Promise<Worker | undefined> }>(
    `script[data-pdf-worker="${pdfWorkerUrl}"]`,
  );
  return script?.takePdfWorker?.();
}
