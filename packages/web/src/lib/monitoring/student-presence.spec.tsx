// @vitest-environment happy-dom
import { monitoringClientEvents, monitoringServerEvents, observationEvents, type PresencePublishPayload } from '@cove/shared';
import React, { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StudentPresenceProvider, useStudentPresence } from './student-presence';

const setup = vi.hoisted(() => {
  const handlers = new Map<string, (value?: unknown) => void>();
  const socket = {
    connected: true, emit: vi.fn(), timeout: vi.fn(),
    on: (event: string, listener: (data?: unknown) => void) => handlers.set(event, listener),
    off: (event: string) => handlers.delete(event),
  };
  socket.timeout.mockReturnValue(socket);
  return { socket, handlers };
});
vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./use-monitoring-socket', () => ({ useMonitoringSocket: () => ({ socket: setup.socket }) }));

const academyId = crypto.randomUUID(), classId = crypto.randomUUID(), courseId = crypto.randomUUID();
const first = crypto.randomUUID(), second = crypto.randomUUID();
const presence = () => setup.socket.emit.mock.calls
  .filter(([event]) => event === monitoringClientEvents.presencePublish).map(([, data]) => data as PresencePublishPayload);
const work = () => setup.socket.emit.mock.calls.filter(([event]) => event === observationEvents.publish);
const receive = (event: string, payload?: unknown) => act(() => { setup.handlers.get(event)?.(payload); });
let root: ReturnType<typeof createRoot>;
let hidden = false, focused = true;

function Lesson({ materialId, answer }: { materialId: string | null; answer: string }) {
  const { setOpenMaterial, publishObservation, source } = useStudentPresence();
  useEffect(() => {
    if (materialId) return setOpenMaterial({ materialId, classId, courseId });
  }, [setOpenMaterial, materialId]);
  useEffect(() => {
    if (materialId) publishObservation(materialId, { answer });
  }, [publishObservation, materialId, answer]);
  return <span>{source?.sourceRevision}</span>;
}

const render = (id: string | null, answer = 'a') => act(() => root.render(
  <StudentPresenceProvider academyId={academyId}><Lesson materialId={id} answer={answer} /></StudentPresenceProvider>,
));
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  root = createRoot(document.createElement('div'));
  hidden = false; focused = true;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
});
afterEach(async () => {
  await act(() => root.unmount());
  setup.handlers.clear();
  vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

it('samples background loads and reconnects, coalesces foreground changes, and drops activity on hide', async () => {
  hidden = true; focused = false;
  await render(first);
  expect(presence()).toMatchObject([{ reason: 'initial', visibility: 'HIDDEN', focused: false, sequence: 1, materialId: first, active: false }]);
  hidden = false; focused = true;
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  expect(presence()).toHaveLength(2);
  expect(presence().at(-1)).toMatchObject({ reason: 'focus', visibility: 'VISIBLE', focused: true, sequence: 2, active: false });
  await act(() => { window.dispatchEvent(new PointerEvent('pointerdown')); });
  expect(presence().at(-1)).toMatchObject({ reason: 'input', active: true, sequence: 3 });
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown'));
    hidden = true; focused = false;
    window.dispatchEvent(new Event('blur'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(presence().at(-1)).toMatchObject({ reason: 'state', visibility: 'HIDDEN', focused: false, active: false, sequence: 4 });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(presence().at(-1)).toMatchObject({ reason: 'heartbeat', active: false, sequence: 5 });
  await receive('disconnect');
  hidden = false; focused = true;
  await receive('connect');
  expect(presence().at(-1)).toMatchObject({ reason: 'reconnect', focused: true, sequence: 6 });
  await act(() => { window.dispatchEvent(new Event('pagehide')); });
  expect(presence().at(-1)?.visibility).toBe('HIDDEN');
  await act(async () => { window.dispatchEvent(new Event('pageshow')); });
  expect(presence().at(-1)?.visibility).toBe('VISIBLE');
});

it('coalesces material replacement, reports an actual dashboard and detaches every listener', async () => {
  await render(first);
  await render(second);
  await render(null);
  expect(presence().map(row => row.materialId)).toEqual([first, second, null]);
  await receive(monitoringServerEvents.sourceRequested);
  expect(presence().at(-1)).toMatchObject({ materialId: null, reason: 'state' });
  await act(() => root.render(null));
  const count = presence().length;
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(presence()).toHaveLength(count);
  expect(setup.handlers.size).toBe(0);
});

it('retains work when unselected, publishes immediately on handoff and ignores older decisions and acknowledgements', async () => {
  const choose = (sourceRevision: number, selected: boolean) => receive(monitoringServerEvents.sourceChanged,
    { classId, materialId: first, selected, sourceRevision });
  await render(first);
  await choose(1, false);
  await render(first, 'new answer');
  await receive(observationEvents.request);
  await act(() => vi.advanceTimersByTimeAsync(15000));
  expect(work()).toHaveLength(0);
  await choose(2, true);
  expect(work()[0]?.[1]).toMatchObject({ sourceRevision: 2, work: { answer: 'new answer' } });
  await choose(3, false);
  await choose(2, true);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(work()).toHaveLength(1);
  await choose(4, true);
  work()[0]![2](null, true);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(work()).toHaveLength(3);
  expect(work()[2]![1]).toMatchObject({ sourceRevision: 4, work: { answer: 'new answer' } });
  work()[2]![2](null, true);
  await choose(4, true);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(work()).toHaveLength(3);
});

it('leaves unsaved content mounted and stops publishing on a protocol mismatch', async () => {
  const host = document.createElement('div');
  const session = createRoot(host);
  try {
    await act(() => session.render(<StudentPresenceProvider academyId={academyId}><textarea /></StudentPresenceProvider>));
    const editor = host.querySelector('textarea')!;
    editor.value = 'unsaved changes';
    const before = presence().length;
    await receive(monitoringServerEvents.protocolRefreshRequired, { required: true });
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(host.querySelector('[role=alert]')?.textContent).toBe('MONITORING_REFRESH_REQUIRED');
    expect(host.querySelector('textarea')).toBe(editor);
    expect(editor.value).toBe('unsaved changes');
    expect(presence()).toHaveLength(before);
  } finally { await act(() => session.unmount()); }
});
