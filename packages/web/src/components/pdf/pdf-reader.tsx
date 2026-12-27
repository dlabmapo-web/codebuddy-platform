'use client';
import { use, useEffect, useState, type ComponentProps } from 'react';
import { useLessonServerRead } from '@/lib/server-read';
import { PdfCanvas } from './pdf-canvas';
import { preload } from 'react-dom';
import { pdfLoadedAhead, pendingPdf } from './pdf-ahead';
import { usePdf, type InitialReference } from './pdf-query';

export function PdfReader({ initial, ...props }: Omit<ComponentProps<typeof PdfCanvas>, 'query'> & { initial?: InitialReference }) {
  const result = initial && use(initial);
  const seed = useLessonServerRead(result?.data.materialId === props.materialId ? result : null)?.data;
  const query = usePdf(props, seed);
  return <PdfReaderWithQuery {...props} query={query} />;
}

/**
 * Asks for the PDF's link, and starts its download, while the reader's code is
 * still on its way. The options must match the reader's own request (CORS, no
 * cookies), or the browser downloads the file twice.
 */
export function PdfReaderWithQuery(props: ComponentProps<typeof PdfCanvas>) {
  const { data, isError } = props.query;
  const pending = data && !isError && pendingPdf(props.materialId, data.pdf.revision);
  const [, update] = useState(0);
  useEffect(() => {
    if (!pending) return;
    let active = true;
    void pending.then(() => { if (active) update(n => n + 1); });
    return () => { active = false; };
  }, [pending]);
  if (data && !pending && !pdfLoadedAhead(props.materialId, data.pdf.revision)) preload(data.url, { as: 'fetch', crossOrigin: 'anonymous' });
  return <PdfCanvas {...props} waitingForFile={Boolean(pending)} />;
}
