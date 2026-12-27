'use client';

import { useEffect, useState } from 'react';
import type { PDFWorker } from 'pdfjs-dist';
import { Document, Page, pdfjs } from 'react-pdf';
import { useTranslation } from 'react-i18next';
import { anchorProps } from '@/lib/monitoring/awareness/surfaces';
import { ensureReadableStreamIterator } from '@/lib/readable-stream-iterator';
import { PdfLoading } from './pdf-loading';
import { pdfWorkerUrl, takeOpeningWorker } from './pdf-worker';
import 'react-pdf/dist/Page/TextLayer.css';

export { pdfWorkerUrl };

// Keep the searchable/selectable text layer available on Safari as well as canvas rendering.
ensureReadableStreamIterator();
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
const options = {
  isEvalSupported: false,
  enableXfa: false,
  stopAtErrors: true,
};

function useDocumentOptions() {
  const [settings, setSettings] = useState<typeof options & { worker?: PDFWorker }>();
  useEffect(() => {
    let active = true;
    let port: Worker | undefined;
    let worker: PDFWorker | undefined;
    // Strict Mode may disconnect the effect before the first mount commits.
    void Promise.resolve().then(async () => {
      if (!active) return;
      try {
        port = await takeOpeningWorker();
        if (!active) return port?.terminate();
        if (port) worker = pdfjs.PDFWorker.create({ port });
      } catch {
        port?.terminate();
      }
      if (active) setSettings(worker ? { ...options, worker } : options);
    });
    return () => {
      active = false;
      // PDF.js leaves caller-supplied ports alive when the document closes.
      worker?.destroy();
      port?.terminate();
    };
  }, []);
  return settings;
}

export function PdfEngine({ file, page, scale, onLoaded, onFileError, onPageError, onRendered, onSize }: {
  file: Blob | { url: string };
  page: number;
  scale: number;
  onLoaded: (count: number) => void;
  onFileError: () => void;
  onPageError: () => void;
  onRendered: () => void;
  onSize: (size: { width: number; height: number }) => void;
}) {
  const { t } = useTranslation('content');
  const [progress, setProgress] = useState<number>();
  const settings = useDocumentOptions();
  if (!settings) return <PdfLoading />;
  return (
    <Document
      suspense={false}
      file={file}
      options={settings}
      error={<p role="alert">{t('pdf.unavailable')}</p>}
      onLoadSuccess={document => onLoaded(document.numPages)}
      onLoadProgress={({ loaded, total }) => { if (total) setProgress(Math.min(100, Math.round((loaded / total) * 100))); }}
      loading={<PdfLoading progress={progress} />}
      onLoadError={onFileError}
    >
      <div className="mx-auto w-fit" {...anchorProps(`pdf-page:${page}`)}>
        <Page
          key={page}
          className="mx-auto w-fit shadow-sm"
          pageNumber={page}
          scale={Math.max(0.1, scale)}
          renderTextLayer
          renderAnnotationLayer={false}
          error={<p role="alert">{t('pdf.unavailable')}</p>}
          onRenderSuccess={onRendered}
          onLoadError={onPageError}
          onRenderError={onPageError}
          onLoadSuccess={p => {
            const view = p.getViewport({ scale: 1 });
            onSize({ width: view.width, height: view.height });
          }}
          loading={<PdfLoading />}
        />
      </div>
    </Document>
  );
}
