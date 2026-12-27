'use client';
import { MaterialReadFailure } from '@/components/workspace/material-read-failure';
import { type ComponentProps, type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isImeComposing } from '@/lib/workspace/terminal-keys';
import { surfaceProps } from '@/lib/monitoring/awareness/surfaces';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize,
  Minus,
  Plus,
  MoveHorizontal,
  Scan,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { pdfApi } from '@/lib/pdf-api';
import { PdfLoading } from './pdf-loading';
import { forgetPdfAhead, pdfLoadedAhead, preparedPdfEngine } from './pdf-ahead';
import type { usePdf } from './pdf-query';
import { useClassroom } from '@/components/classroom/classroom-context';
import { useStudentPresence } from '@/lib/monitoring/student-presence';
import dynamic from 'next/dynamic';
import { OpeningSheets, useOpeningControls, useOpeningSelection } from './pdf-opening';

// Let Next advertise the engine chunks in the HTML. Only the browser
// evaluates PDF.js, which needs DOMMatrix and a canvas.
const LazyEngine = dynamic<ComponentProps<typeof import('./pdf-engine').PdfEngine>>(
  () => typeof window === 'undefined'
    ? Promise.resolve(() => <PdfLoading />)
    : import(/* webpackChunkName: "pdf-canvas" */ './pdf-engine').then(m => m.PdfEngine),
  { loading: () => <PdfLoading /> },
);
type PageTurn = -1 | 1 | 'first' | 'last';
const pageKeys = new Map<string, PageTurn>([
  ['ArrowLeft', -1], ['PageUp', -1], ['Home', 'first'],
  ['ArrowRight', 1], ['PageDown', 1], ['End', 'last'],
]);
const pageShortcuts = Array.from(pageKeys.keys()).join(' ');
const button =
  'grid size-9 shrink-0 place-items-center rounded-md text-brand transition-colors hover:bg-brand/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:text-sub/35 disabled:hover:bg-transparent';
const group = 'flex h-[42px] shrink-0 items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 shadow-sm';
const numberInput = 'h-9 rounded-md border border-brand/15 bg-brand-soft/50 text-center text-[13px] font-semibold tabular-nums text-brand outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
const fitButton = 'aria-pressed:bg-brand aria-pressed:text-on-brand aria-pressed:shadow-sm aria-[pressed=false]:text-sub aria-[pressed=false]:hover:bg-brand-soft aria-[pressed=false]:hover:text-brand inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40';
export function PdfCanvas({
  query,
  academyId,
  materialId,
  preview = false,
  exerciseMaterialId,
  initialPage,
  alignmentRevision,
  observing = false,
  waitingForFile = false,
}: {
  query: ReturnType<typeof usePdf>;
  academyId: string;
  materialId: string;
  preview?: boolean;
  exerciseMaterialId?: string;
  initialPage?: number;
  alignmentRevision?: number;
  observing?: boolean;
  waitingForFile?: boolean;
}) {
  const { t } = useTranslation('content');
  const classroom = useClassroom();
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const data = query.data;
  const [error, setError] = useState<string>();
  const [Engine] = useState(() => preparedPdfEngine() ?? LazyEngine);
  const [rendered, setRendered] = useState(false);
  const [inputError, setInputError] = useState(false);
  const [page, setPage] = useState(initialPage ?? 1);
  useLayoutEffect(() => {
    if (viewport.current) {
      viewport.current.scrollTop = 0;
      viewport.current.scrollLeft = 0;
    }
  }, [page]);
  const [alignment, setAlignment] = useState({ page: initialPage, revision: alignmentRevision });
  const { publishObservation } = useStudentPresence();
  if (alignment.page !== initialPage || alignment.revision !== alignmentRevision) {
    setAlignment({ page: initialPage, revision: alignmentRevision });
    if (initialPage) setPage(initialPage);
  }
  useEffect(() => {
    if (!classroom && !observing && !preview && !exerciseMaterialId && data) publishObservation(materialId, { pdfPage: page });
  }, [classroom, observing, preview, exerciseMaterialId, materialId, page, data, publishObservation]);
  const [zoom, setZoom] = useState(100);
  const [fit, setFit] = useState<'width' | 'page' | null>('page');
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [original, setOriginal] = useState({ width: 612, height: 792 });
  const opening = !observing && !error && (initialPage ?? 1) === 1 && data?.firstPageWebp
    ? data.openingPages : undefined;
  const selected = useOpeningSelection(viewport, Boolean(opening?.length), rendered);
  const prepared = !rendered || selected ? opening : undefined;
  const sheet = prepared?.[page - 1];
  const bounds = sheet ?? original;
  const [fallback, setFallback] = useState(false);
  const renewed = useRef(false);
  const load = () => query.refetch();
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      // Hidden mobile/reference tabs retain their renderer and last valid geometry.
      if (node.clientWidth > 32 && node.clientHeight > 32)
        setSize({ width: node.clientWidth - 32, height: node.clientHeight - 32 });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [data]);
  // Keyed by the link alone: a new object restarts the download.
  const url = data?.url;
  const revision = data?.pdf?.revision ?? 0;
  const file = useMemo(() => (url && !waitingForFile ? pdfLoadedAhead(materialId, revision) ?? { url } : undefined), [materialId, revision, url, waitingForFile]);
  const scale =
    fit === 'width'
      ? size.width / bounds.width
      : fit === 'page'
        ? Math.min(size.width / bounds.width, size.height / bounds.height)
        : zoom / 100;
  const shownZoom = Math.round(scale * 100);
  async function download() {
    try {
      const result = await pdfApi.read({
        academyId,
        materialId,
        preview,
        exerciseMaterialId,
        download: true,
      });
      const link = document.createElement('a');
      link.href = result.url;
      link.download = result.pdf.originalFilename;
      link.click();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF_STORAGE_FAILED');
    }
  }
  async function fullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    if (fallback) {
      setFallback(false);
      return;
    }
    try {
      await root.current?.requestFullscreen();
    } catch {
      setFallback(true);
    }
    viewport.current?.focus({ preventScroll: true });
  }
  const changeZoom = (value: number) => {
    if (Number.isFinite(value)) {
      setFit(null);
      setZoom(Math.min(300, Math.max(25, value)));
    }
  };
  useOpeningControls(root, { setPage, setFit, setZoom, setFallback, download });
  if (query.isError) return <MaterialReadFailure embedded error={query.error}
    retry={() => void load()} retrying={query.isFetching} />;
  if (!data) return <PdfLoading />;

  const turnPage = (turn: PageTurn) => {
    const last = data.pdf.pageCount;
    const destination = (current: number) => turn === 'first' ? 1 : turn === 'last' ? last
      : Math.min(last, Math.max(1, current + turn));
    const target = destination(page);
    if (target !== page) {
      // A disabled page button drops focus. Keep the reverse shortcut available.
      if (target === 1 || target === last) viewport.current?.focus({ preventScroll: true });
      setInputError(false);
    }
    setPage(destination);
  };
  const onPageKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Only the slide surface and page arrows own these shortcuts, never a child control.
    if (event.target !== event.currentTarget || event.defaultPrevented || event.ctrlKey ||
        event.metaKey || event.altKey || event.shiftKey || isImeComposing(event.nativeEvent)) return;
    const turn = pageKeys.get(event.key);
    if (turn === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) turnPage(turn);
  };

  return (
    <div
      ref={root}
      className={
        fallback
          ? 'fixed inset-0 z-[100] flex flex-col bg-canvas'
          : 'flex h-full min-h-0 flex-col bg-canvas'
      }
      data-pdf-start={prepared?.length ? '' : undefined}
      data-testid="pdf-reader" {...surfaceProps('pdf')}
    >
      {error ? (
        <p role="alert" className="p-2 text-danger">
          {t('pdf.unavailable')}
          <button onClick={() => void load()} className="ml-3 underline">
            {t('pdf.retry')}
          </button>
        </p>
      ) : null}
      <div ref={viewport} role="region" tabIndex={0} aria-label={t('pdf.page')}
        aria-keyshortcuts={pageShortcuts} onKeyDown={onPageKeyDown}
        className="relative min-h-0 flex-1 overflow-auto p-4 [container-type:size] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">
        {!prepared && !rendered && !error && !observing && page === 1 && data.firstPageWebp ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="absolute inset-0 z-10 size-full bg-canvas object-contain p-4" alt={data.title}
            data-pdf-first-page src={`data:image/webp;base64,${data.firstPageWebp}`} onError={() => setRendered(true)} />
        ) : null}
        {prepared?.length ? <OpeningSheets pages={prepared} image={data.firstPageWebp!} title={data.title}
          page={page} fit={fit} zoom={zoom} onError={() => setRendered(true)} /> : null}
        <div suppressHydrationWarning data-pdf-renderer className={sheet ? 'invisible absolute inset-4 overflow-hidden' : undefined}>
          {file ? <Engine
            file={file} page={page} scale={scale}
            onRendered={() => setRendered(true)}
            onSize={setOriginal}
            onLoaded={count => {
              setPage(current => Math.min(current, count));
              setError(undefined);
            }}
            onPageError={() => setError('PDF_NOT_AVAILABLE')}
            onFileError={() => {
              forgetPdfAhead();
              if (!renewed.current) {
                renewed.current = true;
                void load();
              } else setError('PDF_NOT_AVAILABLE');
            }}
          /> : <PdfLoading />}
        </div>
      </div>
      {/* Every reader control sits in one bar under the page, as in Elice
          (QA S-09): zoom and fit on the left, page turning in the middle,
          download and fullscreen on the right. The page arrows are icons in
          the reader's own frame, so they do not read as the lesson bar's
          이전/다음 below. Narrow panes wrap the three groups, centred. */}
      <div className="@container shrink-0 border-t border-border bg-canvas/80 px-3 py-2" role="group" aria-label={t('pdf.controls')}>
        <div className="flex flex-wrap items-center justify-center gap-2 @2xl:grid @2xl:grid-cols-[1fr_auto_1fr]">
          <div className="flex flex-wrap items-center justify-center gap-2 @2xl:justify-self-start">
            <div className={group}>
              <button type="button" className={button} title={t('pdf.zoom_out')} suppressHydrationWarning data-pdf-action="minus" aria-label={t('pdf.zoom_out')}
                disabled={shownZoom <= 25} onClick={() => changeZoom(shownZoom - 25)}>
                <Minus aria-hidden className="size-4" />
              </button>
              <label className="relative flex h-9 items-center">
                <input data-pdf-action="zoom" aria-label={t('pdf.zoom')} className={`${numberInput} w-[66px] pr-4`} type="number" min={25} max={300} value={shownZoom}
                  onChange={(e) => changeZoom(Number(e.target.value))} />
                <span aria-hidden className="pointer-events-none absolute right-2 text-[11px] font-medium text-brand/70">%</span>
              </label>
              <button type="button" className={button} title={t('pdf.zoom_in')} suppressHydrationWarning data-pdf-action="plus" aria-label={t('pdf.zoom_in')}
                disabled={shownZoom >= 300} onClick={() => changeZoom(shownZoom + 25)}>
                <Plus aria-hidden className="size-4" />
              </button>
            </div>
            <div className={group}>
              <button type="button" className={fitButton}
                suppressHydrationWarning data-pdf-action="fit-width" aria-pressed={fit === 'width'} onClick={() => setFit('width')}>
                <MoveHorizontal aria-hidden className="size-3.5" />{t('pdf.fit_width')}
              </button>
              <button type="button" className={fitButton}
                suppressHydrationWarning data-pdf-action="fit-page" aria-pressed={fit === 'page'} onClick={() => setFit('page')}>
                <Scan aria-hidden className="size-3.5" />{t('pdf.fit_page')}
              </button>
            </div>
          </div>
          <div className="flex flex-col items-center gap-1" role="group" aria-label={t('pdf.page')}>
            <div className={group}>
              <button type="button" className={button} title={`${t('pdf.previous_page')} (←)`} suppressHydrationWarning data-pdf-action="previous" aria-label={t('pdf.previous_page')}
                disabled={page <= 1} onKeyDown={onPageKeyDown} onClick={() => turnPage(-1)}>
                <ChevronLeft aria-hidden className="size-4" />
              </button>
              <label className="flex h-9 items-center gap-1.5 pr-1 text-xs tabular-nums text-sub">
                <span className="sr-only">{t('pdf.page')}</span>
                <input data-pdf-action="page" aria-label={t('pdf.page')} className={`${numberInput} w-11`} type="number" min={1} max={data.pdf.pageCount} value={page}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (n >= 1 && n <= data.pdf.pageCount && Number.isInteger(n)) {
                      setPage(n); setInputError(false);
                    } else setInputError(true);
                  }} />
                <span className="whitespace-nowrap">/ {data.pdf.pageCount}</span>
              </label>
              <button type="button" className={button} title={`${t('pdf.next_page')} (→)`} suppressHydrationWarning data-pdf-action="next" aria-label={t('pdf.next_page')}
                disabled={page >= data.pdf.pageCount} onKeyDown={onPageKeyDown} onClick={() => turnPage(1)}>
                <ChevronRight aria-hidden className="size-4" />
              </button>
            </div>
            {inputError ? (
              <p role="alert" className="text-xs text-danger">
                {t('pdf.invalid_page', { total: data.pdf.pageCount })}
              </p>
            ) : null}
          </div>
          <div className={`${group} @2xl:justify-self-end`}>
            <button type="button" className={`${button} bg-brand-soft hover:bg-brand/15`} title={t('pdf.download')} data-pdf-action="download" aria-label={t('pdf.download')}
              onClick={() => void download()}><Download aria-hidden className="size-4" /></button>
            <button type="button" className={button} title={t('pdf.fullscreen')} data-pdf-action="fullscreen" aria-label={t('pdf.fullscreen')}
              onClick={() => void fullscreen()}><Maximize aria-hidden className="size-4" /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
