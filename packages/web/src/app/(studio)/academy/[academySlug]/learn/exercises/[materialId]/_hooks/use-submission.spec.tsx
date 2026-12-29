// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSubmission } from './use-submission';

const id = '10000000-0000-4000-8000-000000000001';
const mocks = vi.hoisted(() => ({ submit: vi.fn(), get: vi.fn() }));
vi.mock('@/lib/orpc', () => ({ orpc: { learn: { submit: mocks.submit, getSubmission: mocks.get } } }));
vi.mock('@/components/workspace/use-latest-submission', () => ({ useLatestSubmission: () => ({ refetch: vi.fn(), data: null, isFetching: false, isPending: false, isError: false }) }));

class FixtureEventSource extends EventTarget {
  static last: FixtureEventSource;
  constructor(readonly url: string) { super(); FixtureEventSource.last = this; }
  close() {}
  send(type: string, data: unknown) { this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) })); }
}

let root: ReturnType<typeof createRoot>, client: QueryClient, state: ReturnType<typeof useSubmission>;
beforeEach(() => {
  vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('EventSource', FixtureEventSource);
  mocks.submit.mockReset().mockResolvedValue({ submissionId: id, totalCount: 2 });
  mocks.get.mockReset();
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

    // The stream repeats its state every two seconds; new cases must stay.
    await act(async () => { progress(1); source.send('result', { status: 'RUNNING', passedCount: 0, totalCount: 2, retry: 1 }); });
    expect([state.phase, shown()]).toEqual(['running', 1]);

    mocks.get.mockResolvedValue({ submissionId: id, status: 'PASSED', totalCount: 2, passedCount: 2, cases: [] });
    await act(async () => { source.send('result', { status: 'PASSED', passedCount: 2, totalCount: 2 }); });
    expect([state.result?.status, state.submitting]).toEqual(['PASSED', false]);
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });
});
