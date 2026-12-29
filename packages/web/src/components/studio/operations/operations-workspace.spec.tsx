// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api-errors';

import { OperationsWorkspace } from './operations-workspace';

const api = vi.hoisted(() => ({
  runs: vi.fn(),
  staleProblems: vi.fn(),
  planRegrade: vi.fn(),
  startRegrade: vi.fn(),
  cancelPlan: vi.fn(),
}));
vi.mock('@/lib/orpc', () => ({ orpc: { platformOperations: api } }));
vi.mock('@/i18n', () => ({ useLocale: () => 'en' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/i18n/client/use-error-text', () => ({
  useErrorText: () => (error: ApiError) => error.code,
}));

// Render the real action and progress cells without the table's menus.
type Column = { id: string; cell: (context: { row: { original: unknown } }) => React.ReactNode };
vi.mock('@/components/studio/data-table', () => ({
  DataTable: ({ columns, data }: { columns: Column[]; data: unknown[] }) => {
    const column = columns.find(({ id }) => id === 'action' || id === 'progress')!;
    return data.length ? column.cell({ row: { original: data[0] } }) : null;
  },
}));
vi.mock('@/components/studio/delete-confirm-dialog', () => ({
  DeleteConfirmDialog: ({ open, onConfirm, confirmLabel }: { open: boolean; onConfirm: () => Promise<void>; confirmLabel: string }) =>
    open ? <button onClick={() => void onConfirm().catch(() => undefined)}>{confirmLabel}</button> : null,
}));

const problem = { materialId: 'm', problemTitle: 'Sum', inFlightRunId: null };
let client: QueryClient, element: HTMLDivElement, root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('React', React);
  for (const mock of Object.values(api)) mock.mockReset();
  api.staleProblems.mockResolvedValue({ rows: [problem] });
  api.runs.mockResolvedValue({ runs: [] });
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: false } } });
  element = document.createElement('div');
  root = createRoot(element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const tick = (ms = 20) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function show() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <OperationsWorkspace academyId="a" initialRuns={null} scopeRunsToAcademy />
      </QueryClientProvider>,
    );
  });
  await tick();
}
async function click(text: string) {
  const button = Array.from(element.querySelectorAll('button')).find((b) => b.textContent === text);
  expect(button?.disabled).toBe(false);
  await act(async () => button!.click());
  await tick();
}

it('restores the action once when history reports the edit, then stops polling', async () => {
  const run = { id: 'r', status: 'RUNNING', dispatchedCount: 101, completedCount: 0, failedCount: 0 };
  api.runs.mockResolvedValueOnce({ runs: [run] }).mockResolvedValue({
    runs: [{ ...run, status: 'FAILED', failureReason: 'EXERCISE_CHANGED' }],
  });
  api.staleProblems.mockResolvedValueOnce({ rows: [{ ...problem, inFlightRunId: 'r' }] });
  await show();
  expect(element.textContent).toContain('board.in_flight');
  await tick(3_100);
  await tick();
  expect(element.textContent).toContain('progress.exercise_changed');
  expect(element.textContent).toContain('board.action');
  await tick(15_000);
  expect(api.staleProblems).toHaveBeenCalledTimes(2);
  expect(api.runs).toHaveBeenCalledTimes(2);
});

it('discards a rejected confirmation and allows a new preview without a reload', async () => {
  api.planRegrade.mockResolvedValue({ ...problem, runId: 'preview', studentCount: 1, currentRevision: 2 });
  api.startRegrade.mockRejectedValue(new ApiError('changed', 409, [], 'OPERATION_PLAN_CHANGED'));
  await show();
  await click('board.action');
  await click('regrade.submit');
  await click('confirm.submit');
  expect(element.textContent).toContain('OPERATION_PLAN_CHANGED');
  expect(element.textContent).not.toContain('confirm.submit');
  await click('regrade.submit');
  expect(api.planRegrade).toHaveBeenCalledTimes(2);
  expect(api.startRegrade).toHaveBeenCalledTimes(1);
});
