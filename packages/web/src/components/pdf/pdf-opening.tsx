'use client';

import type { PdfOpeningPage } from '@cove/shared';
import { useLayoutEffect, useState, type RefObject } from 'react';
import { pdfWorkerUrl } from './pdf-worker';

type Fit = 'width' | 'page' | null;
type OpeningRoot = HTMLDivElement & {
  pdfMounted?: boolean;
  pdfDetach?: () => void;
  pdfOpening?: { page: number; fit: Fit; zoom: number; fullscreen: boolean; download: boolean };
};

function takeOpeningState(node: OpeningRoot) {
  node.pdfMounted = true;
  node.pdfDetach?.();
  delete node.pdfDetach;
  const state = node.pdfOpening;
  delete node.pdfOpening;
  return state;
}

/** Keep a student's selection alive if PDF.js finishes while they're copying. */
export function useOpeningSelection(viewport: RefObject<HTMLDivElement | null>, enabled: boolean, rendered: boolean) {
  const [selected, setSelected] = useState(false);
  const watch = enabled && (!rendered || selected);
  useLayoutEffect(() => {
    if (!watch) return;
    function checkSelection() {
      const selection = document.getSelection();
      const sheet = viewport.current?.querySelector('[data-pdf-sheet]:not([hidden])');
      setSelected(Boolean(selection && !selection.isCollapsed && sheet?.contains(selection.anchorNode)));
    }
    checkSelection();
    document.addEventListener('selectionchange', checkSelection);
    return () => document.removeEventListener('selectionchange', checkSelection);
  }, [watch, viewport]);
  return selected;
}

/** The very first clicks may precede React hydration. Adopt them exactly once. */
export function useOpeningControls(root: RefObject<HTMLDivElement | null>, actions: {
  setPage: (page: number) => void;
  setFit: (fit: Fit) => void;
  setZoom: (zoom: number) => void;
  setFallback: (enabled: boolean) => void;
  download: () => Promise<void>;
}) {
  useLayoutEffect(() => {
    const node = root.current as OpeningRoot | null;
    if (!node || node.pdfMounted) return;
    const state = takeOpeningState(node);
    if (!state) return;
    actions.setPage(state.page);
    actions.setFit(state.fit);
    actions.setZoom(state.zoom);
    actions.setFallback(state.fullscreen);
    if (state.download) void actions.download();
  });
}

export function PdfOpeningScript() {
  return <script async src="/pdf-opening-v1.js" data-pdf-worker={pdfWorkerUrl} fetchPriority="high" />;
}

export function OpeningSheets({ pages, image, title, page, fit, zoom, onError }: {
  pages: PdfOpeningPage[];
  image: string;
  title: string;
  page: number;
  fit: Fit;
  zoom: number;
  onError: () => void;
}) {
  return <>
    <PdfOpeningScript />
    {pages.map(({ width, height, text, webp }, i) => {
      const fitPage = `min(100cqw, ${100 * width / height}cqh)`;
      return (
        <div key={i} translate="no" hidden={page !== i + 1} data-pdf-sheet={i + 1} data-width={width} data-fit-page={fitPage}
          className="relative mx-auto bg-white shadow-sm" data-pdf-loading suppressHydrationWarning
          style={{ aspectRatio: `${width} / ${height}`, width: fit === 'page' ? fitPage : fit === 'width' ? '100%' : width * zoom / 100 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img data-pdf-first-page={i === 0 ? '' : undefined} className="absolute inset-0 size-full select-none"
            draggable={false} alt={title} src={`data:image/webp;base64,${webp ?? image}`} onError={onError} />
          {text.length > 0 && (
            <svg viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 size-full cursor-text select-text"
              fill="transparent" data-pdf-text>
              {text.map(([x, y, length, size, angle, value], index) =>
                <text key={index} x={x} y={y} fontSize={size} textLength={length} lengthAdjust="spacingAndGlyphs"
                  transform={angle ? `rotate(${angle} ${x} ${y})` : undefined}>{value}</text>)}
            </svg>
          )}
        </div>
      );
    })}
  </>;
}
