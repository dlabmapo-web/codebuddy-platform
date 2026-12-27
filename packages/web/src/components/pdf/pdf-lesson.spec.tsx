// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"handleDisabledFileLoadingAsSuccess":true}}
// The browser suite exercises the external script. These tests only mount React.
import React, { act, useEffect } from 'react';
import { preload } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pdfApi } from '@/lib/pdf-api';
import { downloadPdfAhead, forgetPdfAhead, keepPdfAhead } from './pdf-ahead';
import { PdfLesson } from './pdf-lesson';
import { PDF_LINK_FRESH_MS, pdfQuery } from './pdf-query';
import { pdfWorkerUrl } from './pdf-worker';

const loads = vi.hoisted(() => [] as string[]);
const createWorker = vi.hoisted(() => vi.fn());
vi.mock('react-dom', async (original) => ({ ...await original<typeof import('react-dom')>(), preload: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/classroom/classroom-context', () => ({ useClassroom: () => null }));
vi.mock('@/lib/pdf-api', () => ({ pdfApi: { read: vi.fn() } }));
vi.mock('@/lib/monitoring/student-presence', () => ({ useStudentPresence: () => ({ publishObservation() {} }) }));
vi.mock('@/lib/monitoring/use-material-observation', () => ({ useMaterialObservation() {}, StudentObservationIndicator: () => null }));
vi.mock('@/components/workspace/use-reading-view', () => ({ useReadingView() {} }));
vi.mock('@/components/workspace/use-material-navigation', () => ({ useMaterialNavigation: () => ({}) }));
vi.mock('@/components/workspace/curriculum-navigator', () => ({ WorkspaceCurriculumNavigator: () => null }));
vi.mock('@/components/workspace/curriculum-trigger', () => ({ CurriculumTrigger: () => null }));
vi.mock('@/components/workspace/lesson-chrome', () => ({ LessonHeader: () => null, LessonFooter: () => null }));
vi.mock('@/components/workspace/media-staff-actions', () => ({ MediaStaffActions: () => null }));
vi.mock('@/components/video/video-resource-links', () => ({ VideoResourceLinks: () => null }));
vi.mock('@/lib/workspace/use-navigator-panel', () => ({ useNavigatorPanel: () => ({}) }));
vi.mock('next/dynamic', async () => {
  const { PdfEngine } = await import('./pdf-engine');
  return { default: () => PdfEngine };
});
vi.mock('react-pdf', () => ({
  pdfjs: { GlobalWorkerOptions: {}, PDFWorker: { create: createWorker } },
  Page: () => null,
  Document: function Document({ file }: { file: { url: string } | Blob }) {
    useEffect(() => { loads.push(file instanceof Blob ? 'loaded ahead' : file.url); }, [file]);
    return null;
  },
}));

const result = (url: string, revision = 1) => ({ url, title: 'Slides', course: { id: 'c', title: 'Course' }, lecture: { id: 'l', title: 'Lecture' }, materials: [], pdf: { pageCount: 3, revision, byteSize: 5 } }) as never;
let client: QueryClient, root: Root;
const open = async (initial?: { data: never; token: string }) => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<QueryClientProvider client={client}><PdfLesson academyId="a" materialId="m" initial={initial} /></QueryClientProvider>));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
};
const close = () => act(async () => root.unmount());

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  loads.length = 0;
  vi.mocked(preload).mockClear();
  let link = 0;
  vi.mocked(pdfApi.read).mockReset().mockImplementation(async () => result(`signed-${++link}`));
  client = new QueryClient();
});
afterEach(() => { client.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('requests and loads the PDF once', async () => {
  await open();
  expect(pdfApi.read).toHaveBeenCalledTimes(1);
  expect(loads).toEqual(['signed-1']);
  await close();
});

it.each([true, false])('releases the early PDF worker when leaving the reader (ready=%s)', async ready => {
  const port = { terminate: vi.fn() };
  const worker = { destroy: vi.fn() };
  createWorker.mockReset().mockReturnValue(worker);
  let finish!: (value: typeof port) => void;
  const pending = new Promise<typeof port>(resolve => { finish = resolve; });
  const take = vi.fn(() => pending);
  const script = Object.assign(document.createElement('script'), { takePdfWorker: take });
  script.dataset.pdfWorker = pdfWorkerUrl;
  document.head.append(script);
  try {
    if (ready) finish(port);
    await open({ data: result('signed'), token: 'worker-' + ready });
    expect(take).toHaveBeenCalledOnce();
    expect(loads).toEqual(ready ? ['signed'] : []);
    await close();
    if (!ready) {
      finish(port);
      await pending;
    }
    expect(createWorker).toHaveBeenCalledTimes(ready ? 1 : 0);
    expect(worker.destroy).toHaveBeenCalledTimes(ready ? 1 : 0);
    expect(port.terminate).toHaveBeenCalledOnce();
  } finally {
    script.remove();
  }
});

it('loads from the link the server render read, without asking again', async () => {
  await open({ data: result('from-server'), token: 'first' });
  expect(pdfApi.read).not.toHaveBeenCalled();
  expect(loads).toEqual(['from-server']);
  expect(preload).toHaveBeenCalledWith('from-server', { as: 'fetch', crossOrigin: 'anonymous' });
  await close();
});

it.each([true, false])('joins a pending transfer and falls back to the authorized URL on failure (success=%s)', async success => {
  let finish!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn(() => response));
  const done = downloadPdfAhead('m', { revision: 1, byteSize: 5 }, 'ahead', new AbortController().signal);
  try {
    await open({ data: result('authorized'), token: 'opening-' + success });
    expect(preload).not.toHaveBeenCalled();
    expect(loads).toEqual([]);
    await act(async () => {
      finish(new Response('bytes', { status: success ? 200 : 500 }));
      await done;
    });
    expect(loads).toEqual([success ? 'loaded ahead' : 'authorized']);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    await close();
    forgetPdfAhead();
  }
});

it('reuses a recent link on reopening, and never opens an old one', async () => {
  await open({ data: result('first'), token: 'one' });
  await close();
  await vi.advanceTimersByTimeAsync(60_000);
  await open({ data: result('second'), token: 'two' });
  expect(loads).toEqual(['first', 'first']);
  await close();
  await vi.advanceTimersByTimeAsync(PDF_LINK_FRESH_MS);
  await open({ data: result('third'), token: 'three' });
  expect(loads).toEqual(['first', 'first', 'third']);
  expect(pdfApi.read).not.toHaveBeenCalled();
  await close();
});

it('opens a PDF loaded ahead without downloading it, but only after the page may read it', async () => {
  keepPdfAhead('m', { revision: 1, byteSize: 5 }, new Blob(['bytes']));
  vi.mocked(pdfApi.read).mockRejectedValueOnce(new Error('PDF_NOT_AVAILABLE'));
  await open();
  expect(loads).toEqual([]);
  await close();
  client.clear();
  await open();
  expect(loads).toEqual(['loaded ahead']);
  await close();
  forgetPdfAhead();
});

async function preloadOriginal() {
  await client.fetchQuery(pdfQuery({ academyId: 'a', materialId: 'm' }));
  keepPdfAhead('m', { revision: 1, byteSize: 5 }, new Blob(['bytes']));
}

it('uses the revision the page received even after a successful prefetch', async () => {
  await preloadOriginal();
  try {
    await open({ data: result('revised', 2), token: 'server-revision-2' });
    expect(loads).toEqual(['revised']);
    expect(preload).toHaveBeenCalledWith('revised', { as: 'fetch', crossOrigin: 'anonymous' });
  } finally {
    await close();
    forgetPdfAhead();
  }
});

it('does not open the cached document if the server no longer grants it', async () => {
  await preloadOriginal();
  vi.mocked(pdfApi.read).mockRejectedValueOnce(new Error('PDF_NOT_AVAILABLE'));
  try {
    await open();
    expect(loads).toEqual([]);
    expect(preload).not.toHaveBeenCalled();
  } finally {
    await close();
    forgetPdfAhead();
  }
});

it.each([true, false])('clears prepared pages on a denied replay with a recent URL (layout=%s)', async layout => {
  const openingPages = layout ? [{ width: 612, height: 792, text: [[72, 72, 150, 24, 0, 'Private lecture']] }] : undefined;
  const page = { data: Object.assign(result('original'), { firstPageWebp: 'AQID', openingPages }), token: 'replayed-' + layout };
  await open(page);
  expect(document.querySelector('[data-pdf-first-page]')?.getAttribute('src')).toBe('data:image/webp;base64,AQID');
  if (layout) expect(document.querySelector('[data-pdf-text]')?.textContent).toBe('Private lecture');
  await close();
  vi.mocked(pdfApi.read).mockRejectedValueOnce(new Error('PDF_NOT_AVAILABLE'));
  vi.mocked(preload).mockClear();
  await open(page);
  expect(document.querySelector('[data-pdf-first-page]')).toBeNull();
  expect(document.querySelector('[data-pdf-text]')).toBeNull();
  expect(pdfApi.read).toHaveBeenCalledOnce();
  expect(loads).toEqual(['original']);
  expect(preload).not.toHaveBeenCalled();
  await close();
});
