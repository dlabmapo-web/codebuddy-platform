// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSubmission } from './use-submission';

const id = '10000000-0000-4000-8000-000000000001';
const mocks = vi.hoisted(() => ({ submit: vi.fn(), get: vi.fn(), latest: vi.fn() }));
vi.mock('@/lib/orpc', () => ({ orpc: { learn: { submit: mocks.submit, getSubmission: mocks.get, getLatestSubmission: mocks.latest } } }));

class FixtureEventSource extends EventTarget {
  static readonly CLOSED = 2;
  static last: FixtureEventSource; static all: FixtureEventSource[] = [];
  readyState = 1; onerror?: (event: Event) => void;
  constructor(readonly url: string) { super(); FixtureEventSource.last = this; FixtureEventSource.all.push(this); }
  close() { this.readyState = 2; }
  drop() { this.readyState = 0; this.onerror?.(new Event('error')); }
  refuse() { this.readyState = 2; this.onerror?.(new Event('error')); }
  send(type: string, data: unknown) { this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) })); }
}

let root: ReturnType<typeof createRoot>, client: QueryClient, state: ReturnType<typeof useSubmission>;
beforeEach(() => {
  vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('EventSource', FixtureEventSource);
  mocks.submit.mockReset().mockResolvedValue({ submissionId: id, totalCount: 2 });
  mocks.get.mockReset(); mocks.latest.mockReset().mockResolvedValue(null);
});
afterEach(async () => { await act(async () => root.unmount()); client.clear(); vi.unstubAllGlobals(); });

describe('a submission that is checked again', () => {
  it('drops the cases of the first run once, says so, and ends with one verdict', async () => {
    root = createRoot(document.createElement('div'));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Probe() { state = useSubmission({ academyId: 'a', userId: 'u', classId: 'c', materialId: 'm' }); return null; }
    await act(async () => { root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>); });
    await act(async () => { await state.submit('print(1)'); });
    const source = FixtureEventSource.last;
    const progress = (position: number) => source.send('progress', { submissionId: id, position, of: 2, outcome: 'PASSED', isSample: true });
    const shown = () => state.cells.filter((cell) => cell.state === 'done').length;

    await act(async () => { source.send('result', { status: 'RUNNING', passedCount: 0, totalCount: 2 }); progress(1); });
    expect([state.phase, shown()]).toEqual(['running', 1]);

    await act(async () => { source.send('result', { status: 'QUEUED', passedCount: 0, totalCount: 2, retry: 1 }); });
    expect([state.phase, shown(), state.submitting, state.error]).toEqual(['retrying', 0, true, null]);

    // The stream repeats its state; new cases must stay.
    await act(async () => { progress(1); source.send('result', { status: 'RUNNING', passedCount: 0, totalCount: 2, retry: 1 }); });
    expect([state.phase, shown()]).toEqual(['running', 1]);

    mocks.get.mockResolvedValue({ submissionId: id, status: 'PASSED', totalCount: 2, passedCount: 2, cases: [] });
    await act(async () => { source.send('result', { status: 'PASSED', passedCount: 2, totalCount: 2 }); });
    expect([state.result?.status, state.submitting]).toEqual(['PASSED', false]);
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });
});

const resultOf = (submissionId: string, status: 'PASSED' | 'FAILED' = 'PASSED') => ({
  submissionId, materialId: '30000000-0000-4000-8000-000000000001', status, passedCount: 2, totalCount: 2, score: 100, runtimeMs: 5,
  failureReason: null, elapsedSec: 1, attemptCount: 1, createdAt: '2026-12-30T00:00:00.000Z', gradedAt: '2026-12-30T00:00:01.000Z', cases: [],
});
const summaryOf = (submissionId: string, status: 'PENDING' | 'GRADED') => ({ submissionId, createdAt: '2026-12-30T00:00:00.000Z', status, scoreHundredths: status === 'GRADED' ? 10_000 : null, maximumHundredths: 10_000 });
const verdictOf = (submissionId: string) => ({ status: 'PASSED', passedCount: 2, totalCount: 2, submission: resultOf(submissionId), latest: summaryOf(submissionId, 'GRADED') });

describe('a verdict without another request', () => {
  const render = async (props: Partial<Parameters<typeof useSubmission>[0]> = {}) => {
    root = createRoot(document.createElement('div'));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Probe(more: Partial<Parameters<typeof useSubmission>[0]>) { state = useSubmission({ academyId: 'a', userId: 'u', classId: 'c', materialId: 'm', ...more }); return null; }
    const show = (next: typeof props) => act(async () => { root.render(<QueryClientProvider client={client}><Probe {...next} /></QueryClientProvider>); });
    await show(props);
    return show;
  };
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const hide = (hidden: boolean) => act(async () => { vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden); document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
  beforeEach(() => { vi.useFakeTimers(); mocks.latest.mockReset().mockResolvedValue(null); FixtureEventSource.all.length = 0; });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('shows the result and its summary from one event, and asks for nothing', async () => {
    mocks.submit.mockResolvedValue({ submissionId: id, totalCount: 2, latest: summaryOf(id, 'PENDING') });
    await render(); await wait(0);
    const stale = vi.spyOn(client, 'invalidateQueries');
    await act(async () => { await state.submit('print(1)'); });
    expect(state.latestSubmission).toEqual(summaryOf(id, 'PENDING'));
    await wait(9_000);
    await act(async () => { FixtureEventSource.last.send('result', verdictOf(id)); });
    expect([state.result?.score, state.latestSubmission, state.submitting]).toEqual([100, summaryOf(id, 'GRADED'), false]);
    await wait(60_000);
    // One read of the summary when the page opened. The outline is refreshed after the verdict.
    expect([mocks.latest.mock.calls.length, mocks.get.mock.calls.length, FixtureEventSource.all.length]).toEqual([1, 0, 1]);
    expect(stale.mock.calls).toEqual([[{ queryKey: ['learn', 'a'] }]]);
  });

  it.each([['an older API', {}], ['a result it does not understand', { submission: { submissionId: id, status: 'PASSED' }, latest: 7 }]])('asks for the result after %s', async (_name, more) => {
    mocks.get.mockResolvedValue(resultOf(id));
    await render(); await act(async () => { await state.submit('print(1)'); });
    await act(async () => { FixtureEventSource.last.send('result', { status: 'PASSED', passedCount: 2, totalCount: 2, ...more }); });
    expect([mocks.get.mock.calls.length, state.result?.score, state.submitting]).toEqual([1, 100, false]);
  });

  it('follows a submission that was running when the page opened', async () => {
    mocks.latest.mockResolvedValue(summaryOf(id, 'PENDING'));
    await render(); await wait(0);
    expect(FixtureEventSource.all.map(source => source.url)).toEqual([`/api/learn/submissions/${id}/stream?academyId=a`]);
    // The student may go on working, and nothing polls beside the stream.
    expect([state.submitting, state.result]).toEqual([false, null]);
    await wait(9_000); expect(mocks.latest).toHaveBeenCalledTimes(1);
    await act(async () => { FixtureEventSource.last.send('result', verdictOf(id)); });
    expect([state.result?.score, state.latestSubmission?.status]).toEqual([100, 'GRADED']);
    await wait(30_000); expect([FixtureEventSource.all.length, mocks.latest.mock.calls.length, mocks.get.mock.calls.length]).toEqual([1, 1, 0]);
  });

  it('does not replace the earlier attempt that the student has opened', async () => {
    mocks.latest.mockResolvedValue(summaryOf(id, 'PENDING'));
    await render({ initialResult: resultOf('20000000-0000-4000-8000-000000000001', 'FAILED') as never }); await wait(0);
    await act(async () => { FixtureEventSource.last.send('result', verdictOf(id)); });
    expect([state.result?.status, state.latestSubmission?.status]).toEqual(['FAILED', 'GRADED']);
  });

  it('never shows a verdict in the next exercise', async () => {
    mocks.latest.mockImplementation(async ({ materialId }: { materialId: string }) => materialId === 'm' ? summaryOf(id, 'PENDING') : null);
    const show = await render(); await wait(0);
    const first = FixtureEventSource.last;
    let answer!: (value: unknown) => void; mocks.get.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    await act(async () => { first.send('result', { status: 'PASSED' }); });
    await act(async () => state.reset()); await show({ materialId: 'next' }); await wait(0);
    await act(async () => { answer(resultOf(id)); first.send('result', verdictOf(id)); });
    expect([state.result, state.latestSubmission]).toEqual([null, null]);
  });

  it('reads every ten seconds after the stream is gone, not while the tab is hidden, and at once on return', async () => {
    mocks.get.mockResolvedValue({ ...resultOf(id), status: 'RUNNING' });
    await render(); await act(async () => { await state.submit('print(1)'); });
    const reads = () => mocks.get.mock.calls.length;
    await act(async () => { FixtureEventSource.last.refuse(); });
    await wait(2_000); expect(reads()).toBe(1);
    await wait(9_000); expect(reads()).toBe(1);
    await wait(1_000); expect(reads()).toBe(2);
    await hide(true); await wait(60_000); expect(reads()).toBe(2);
    mocks.get.mockResolvedValue(resultOf(id));
    await hide(false);
    expect([reads(), state.result?.score, state.submitting]).toEqual([3, 100, false]);
    await wait(60_000); expect(reads()).toBe(3);
  });

  it('leaves a dropped connection to the browser', async () => {
    await render(); await act(async () => { await state.submit('print(1)'); });
    await act(async () => { FixtureEventSource.last.drop(); }); await wait(9_000);
    expect(mocks.get).not.toHaveBeenCalled();
    await act(async () => { FixtureEventSource.last.send('result', verdictOf(id)); });
    expect([state.result?.score, state.error]).toEqual([100, null]);
  });

  it.each(['GRADED', 'PENDING'] as const)('keeps the newer %s attempt when another tab’s earlier verdict arrives late', async status => {
    const newer = '20000000-0000-4000-8000-000000000001';
    const latest = { ...summaryOf(newer, status), createdAt: '2026-12-30T00:01:00.000Z', scoreHundredths: status === 'GRADED' ? 3000 : null };
    mocks.submit.mockResolvedValue({ submissionId: id, totalCount: 2, latest: summaryOf(id, 'PENDING') });
    await render(); await wait(0);
    await act(async () => { await state.submit('print(1)'); });
    const earlier = FixtureEventSource.last;
    mocks.latest.mockResolvedValue(latest);
    await act(async () => { state.refreshSummary(); }); await wait(1);
    expect(state.latestSubmission).toEqual(latest);
    await act(async () => { earlier.send('result', verdictOf(id)); }); await wait(1);
    expect(state.latestSubmission).toEqual(latest);
    expect(state.result?.submissionId).toBe(id);
    if (status === 'PENDING') expect(FixtureEventSource.last.url).toContain(newer);
  });

  it('keeps a teacher correction ahead of a delayed acceptance and verdict for the same attempt', async () => {
    const corrected = { ...summaryOf(id, 'GRADED'), scoreHundredths: 8500, reviewVersion: 2 };
    mocks.latest.mockResolvedValue(corrected);
    mocks.submit.mockResolvedValue({ submissionId: id, totalCount: 2, latest: summaryOf(id, 'PENDING') });
    await render(); await wait(1);
    await act(async () => { await state.submit('print(1)'); });
    expect(state.latestSubmission).toEqual(corrected);
    await act(async () => { FixtureEventSource.last.send('result', verdictOf(id)); }); await wait(1);
    expect(state.latestSubmission).toEqual(corrected);
    expect(state.submitting).toBe(false);
  });

  const loseStream = async () => {
    mocks.submit.mockResolvedValue({ submissionId: id, totalCount: 2, latest: summaryOf(id, 'PENDING') });
    mocks.get.mockResolvedValue({ ...resultOf(id), status: 'RUNNING' });
    await render(); await wait(0);
    await act(async () => { await state.submit('print(1)'); });
    await act(async () => { FixtureEventSource.last.refuse(); });
  };

  it('recovers a five-minute run after losing the stream, even with a wait in the queue', async () => {
    await loseStream();
    await wait(330_000);
    mocks.get.mockResolvedValue(resultOf(id));
    mocks.latest.mockResolvedValue(summaryOf(id, 'GRADED'));
    await wait(30_000);
    expect([state.result?.score, state.submitting]).toEqual([100, false]);
    expect(mocks.submit).toHaveBeenCalledOnce();
  });

  it('leaves Submit usable and lets Refresh retrieve a grade after automatic reads end', async () => {
    await loseStream();
    await wait(600_000);
    expect(state.submitting).toBe(false);
    const count = mocks.get.mock.calls.length;
    await wait(120_000);
    expect(mocks.get).toHaveBeenCalledTimes(count);
    mocks.get.mockResolvedValue(resultOf(id));
    mocks.latest.mockResolvedValue(summaryOf(id, 'GRADED'));
    await act(async () => { state.refreshSummary(); }); await wait(1);
    expect([state.result?.score, state.latestSubmission?.status]).toEqual([100, 'GRADED']);
    expect(mocks.get).toHaveBeenCalledTimes(count + 1);
    expect(mocks.submit).toHaveBeenCalledOnce();
  });

  it('loads a newly completed summary once even before a lost stream is due for recovery', async () => {
    await loseStream();
    mocks.get.mockResolvedValue(resultOf(id));
    mocks.latest.mockResolvedValue(summaryOf(id, 'GRADED'));
    await act(async () => { state.refreshSummary(); }); await wait(1);
    expect([state.result?.score, state.submitting]).toEqual([100, false]);
    await wait(60_000);
    expect(mocks.get).toHaveBeenCalledOnce();
  });

  it('keeps recovering after a transient read failure and stops after a refusal', async () => {
    await loseStream();
    mocks.get.mockRejectedValueOnce(new Error('disconnected')).mockRejectedValueOnce({ status: 403 });
    await wait(2_000);
    expect(state.submitting).toBe(true);
    await wait(60_000);
    expect([mocks.get.mock.calls.length, state.submitting, state.error]).toEqual([2, false, { status: 403 }]);
    expect(mocks.submit).toHaveBeenCalledOnce();
  });

  it('cancels a stalled recovery request so the next check can retrieve the result', async () => {
    await loseStream();
    let aborted = false;
    mocks.get.mockImplementationOnce((_input, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); });
    })).mockResolvedValue(resultOf(id));
    mocks.latest.mockResolvedValue(summaryOf(id, 'GRADED'));
    await wait(12_000);
    expect(mocks.get).toHaveBeenCalledOnce();
    await wait(10_000);
    expect([aborted, state.result?.score, state.submitting]).toEqual([true, 100, false]);
    expect(mocks.submit).toHaveBeenCalledOnce();
  });

  it('still offers Refresh when the score has arrived but the detail request failed', async () => {
    await loseStream();
    mocks.latest.mockResolvedValue(summaryOf(id, 'GRADED'));
    mocks.get.mockRejectedValueOnce(new Error('disconnected')).mockResolvedValue(resultOf(id));
    await act(async () => { state.refreshSummary(); }); await wait(1);
    expect([state.latestSubmission?.status, state.summaryError]).toEqual(['GRADED', true]);
    await act(async () => { state.refreshSummary(); }); await wait(1);
    expect([state.result?.score, state.submitting, state.summaryError]).toEqual([100, false, false]);
    expect(mocks.submit).toHaveBeenCalledOnce();
  });

  it('follows the running attempt again after a second submit was refused', async () => {
    mocks.latest.mockResolvedValue(summaryOf(id, 'PENDING')); mocks.submit.mockRejectedValue(new Error('SUBMISSION_IN_FLIGHT'));
    await render(); await wait(0);
    await act(async () => { await state.submit('print(2)'); });
    expect([FixtureEventSource.all.length, FixtureEventSource.all[0]!.readyState, state.error]).toEqual([2, 2, expect.any(Error)]);
    await act(async () => { FixtureEventSource.last.send('result', verdictOf(id)); });
    expect([state.result?.score, state.error]).toEqual([100, null]);
  });
});
