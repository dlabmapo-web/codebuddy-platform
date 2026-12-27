// @vitest-environment happy-dom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forgetPdfAhead, pdfLoadedAhead } from '@/components/pdf/pdf-ahead';
import { pdfOpenKey, pdfQuery } from '@/components/pdf/pdf-query';
import { pdfApi } from '@/lib/pdf-api';
import { monacoFirstFiles } from '@/lib/monaco/files';
import { afterVisibleContent } from './visible-content';
import { loadMaterialAhead, mayLoadAhead } from './load-ahead';

vi.mock('@/lib/pdf-api', () => ({ pdfApi: { read: vi.fn() } }));
vi.mock('@/components/pdf/pdf-engine', () => ({ pdfWorkerUrl: '/worker.mjs', PdfEngine: () => null }));

const picture = '30000000-0000-4000-8000-000000000000';
const scope = { academyId: 'a', classId: 'c' };
const requested: string[] = [];
let client: QueryClient;
const load = (type: string, problem?: Parameters<typeof loadMaterialAhead>[4], signal = new AbortController().signal) =>
  loadMaterialAhead(client, { materialId: 'm', type: type as never }, scope, signal, problem);
const pdf = (byteSize: number) => ({ url: 'https://files/slides.pdf', pdf: { revision: 4, byteSize } }) as never;

beforeEach(() => {
  requested.length = 0;
  client = new QueryClient();
  vi.mocked(pdfApi.read).mockReset().mockResolvedValue(pdf(5));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit & { priority?: string }) => {
    init.signal?.throwIfAborted();
    expect(init.priority).toBe('low');
    requested.push(url);
    return url.includes('/shown?') ? Response.json({ ids: [picture] }) : new Response('bytes');
  }));
});
afterEach(() => { client.clear(); forgetPdfAhead(); vi.unstubAllGlobals(); });

it('fetches pictures from the addresses the opened lesson uses', async () => {
  await load('WRITTEN_RESPONSE');
  await load('EXPLANATION');
  await load('PROGRAMMING_EXERCISE');
  expect(requested).toEqual([
    '/api/learn/lesson-images/shown?kind=manual&academyId=a&materialId=m&classId=c',
    `/api/learn/lesson-images/${picture}?kind=manual&academyId=a&materialId=m&classId=c`,
    '/api/learn/lesson-images/shown?kind=explanation&academyId=a&materialId=m',
    `/api/learn/lesson-images/${picture}?kind=explanation&academyId=a&materialId=m`,
    '/api/learn/lesson-images/shown?kind=exercise&academyId=a&materialId=m',
    `/api/learn/lesson-images/${picture}?kind=exercise&academyId=a&materialId=m`,
    ...monacoFirstFiles,
  ]);
});

it('uses what the coding workspace already knows, including the attached PDF', async () => {
  await load('PROGRAMMING_EXERCISE', { description: `<img src="cove-asset:${picture}">`, referencePdf: { materialId: 'p', byteSize: 5 } });
  expect(requested.some((url) => url.includes('/shown?'))).toBe(false);
  expect(pdfApi.read).toHaveBeenCalledWith({ academyId: 'a', materialId: 'p', preview: false, exerciseMaterialId: 'm' });
  expect(pdfLoadedAhead('p', 4)?.size).toBe(5);
});

it('leaves the transfer to the reader when Next is clicked while signing', async () => {
  const query = pdfQuery({ academyId: 'a', materialId: 'm' });
  vi.mocked(pdfApi.read).mockImplementationOnce(async () => {
    client.setQueryData([...pdfOpenKey(query), 'reader'], pdf(5));
    return pdf(5);
  });
  await load('PDF_DOCUMENT');
  expect(requested).toEqual(['/worker.mjs']);
  expect(pdfLoadedAhead('m', 4)).toBeUndefined();
});

it('keeps a PDF only for the version it was, and skips a very large one', async () => {
  await load('PDF_DOCUMENT');
  expect(requested).toEqual(['/worker.mjs', 'https://files/slides.pdf']);
  expect(pdfLoadedAhead('m', 4)).toBeDefined();
  expect(pdfLoadedAhead('m', 5)).toBeUndefined();
  forgetPdfAhead();
  client.clear();
  requested.length = 0;
  vi.mocked(pdfApi.read).mockResolvedValue(pdf(40_000_000));
  await load('PDF_DOCUMENT');
  expect(requested).toEqual(['/worker.mjs']);
});

it('stops when the student goes elsewhere, and spares a metered connection', async () => {
  const stop = new AbortController();
  stop.abort();
  await expect(load('WRITTEN_RESPONSE', undefined, stop.signal)).rejects.toThrow();
  expect(requested).toEqual([]);
  expect(mayLoadAhead()).toBe(true);
  vi.stubGlobal('navigator', { connection: { saveData: true } });
  expect(mayLoadAhead()).toBe(false);
  vi.stubGlobal('navigator', { connection: { effectiveType: '2g' } });
  expect(mayLoadAhead()).toBe(false);
});

it('waits for a visible quiz or explanation picture before starting the next lesson', async () => {
  vi.useFakeTimers();
  const image = document.createElement('img');
  image.setAttribute('src', `/api/learn/lesson-images/${picture}?kind=manual`);
  let complete = false;
  Object.defineProperty(image, 'complete', { get: () => complete });
  document.body.append(image);
  const start = vi.fn();
  const cancel = afterVisibleContent(start, 5_000);
  try {
    await vi.advanceTimersByTimeAsync(300);
    expect(start).not.toHaveBeenCalled();
    complete = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(start).toHaveBeenCalledOnce();
  } finally {
    cancel();
    image.remove();
    vi.useRealTimers();
  }
});
