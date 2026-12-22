// @vitest-environment happy-dom
import React, { act, useCallback, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { monitoringClientEvents, monitoringServerEvents } from '@cove/shared';
import { nextConnectionState, type MonitoringConnectionState } from './connection';
import { useLiveWorkspace } from './use-live-workspace';

const setup = vi.hoisted(() => {
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  const socket = { connected: true, on: vi.fn((name: string, fn: (...args: unknown[]) => void) => {
    if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name)!.add(fn);
  }), off: vi.fn((name: string, fn: (...args: unknown[]) => void) => handlers.get(name)?.delete(fn)), emit: vi.fn() };
  return { socket, handlers };
});
vi.mock('./use-monitoring-socket', () => ({ useMonitoringSocket: () => {
  const [state, setState] = useState<MonitoringConnectionState>('live');
  const report = useCallback((event: Parameters<typeof nextConnectionState>[1]) => setState(current => nextConnectionState(current, event)), []);
  return { socket: setup.socket, state, report };
} }));
vi.mock('./awareness/use-awareness', () => ({ useAwareness: () => ({ remote: { pointer: null }, publishCursor: vi.fn() }) }));

const academyId = '10000000-0000-4000-8000-000000000001';
const classId = '10000000-0000-4000-8000-000000000002';
const membershipId = '10000000-0000-4000-8000-000000000003';
const materialId = '10000000-0000-4000-8000-000000000004';
const draftId = '10000000-0000-4000-8000-000000000005';
const available = { materialId, source: 'student-source-1' };
type Hint = Parameters<typeof useLiveWorkspace>[0]['availableCode'];
type Result = ReturnType<typeof useLiveWorkspace>;
let current: Result;
let root: Root;
let host: HTMLDivElement;
let grant = false;
let refusal = 'MONITORING_STUDENT_UNAVAILABLE';
let syncReply: (() => void) | null;
let server: Y.Doc;

function Harness({ hint }: { hint: Hint }) {
  const result = useLiveWorkspace({ academyId, classId, studentMembershipId: membershipId, autoEdit: true, availableCode: hint });
  useLayoutEffect(() => { current = result; });
  return <p>{result.state}:{result.canEditCode ? 'editable' : 'locked'}</p>;
}
const render = (hint: Hint = null) => act(() => root.render(<Harness hint={hint} />));
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const starts = () => setup.socket.emit.mock.calls.filter(([event]) => event === monitoringClientEvents.watchStart).length;

beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setup.socket.connected = true; grant = false; refusal = 'MONITORING_STUDENT_UNAVAILABLE'; syncReply = null;
  server = new Y.Doc(); server.getText('code').insert(0, 'print(42)');
  setup.socket.emit.mockImplementation((event: string, payload: { sessionId: string; eventId: string }, reply?: (ack: unknown) => void) => {
    if (event === monitoringClientEvents.watchStart) reply?.(grant
      ? { ok: true, eventId: payload.eventId, data: { draftId, materialId, visitId: crypto.randomUUID(), sessionId: payload.sessionId, generation: starts(), mode: 'HELPING' } }
      : { ok: false, eventId: payload.eventId, code: refusal });
    if (event === monitoringClientEvents.documentSync) syncReply = () => reply?.({ ok: true, eventId: payload.eventId,
      data: { draftId, update: Y.encodeStateAsUpdate(server), stateVector: Y.encodeStateVector(server) } });
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount()); host.remove(); server.destroy();
  setup.handlers.clear(); vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals();
});

it('reattaches after a late matching availability hint, then waits for the exact document sync', async () => {
  await render(); await advance(7001); expect(starts()).toBe(4);
  expect(current.denied).toBe('MONITORING_STUDENT_UNAVAILABLE');
  grant = true; await render(available);
  expect(starts()).toBe(5); expect(current.canEditCode).toBe(false);
  expect(current.state).toBe('resynchronizing');
  await act(() => syncReply!());
  expect(current.canEditCode).toBe(true); expect(current.text.toString()).toBe('print(42)');
  await render({ ...available }); await advance(60000);
  expect(starts()).toBe(5); expect(current.canEditCode).toBe(true);
});

it('reauthorizes when the student enters the previewed lesson and fences its new document sync', async () => {
  grant = true; await render(available); await act(() => syncReply!());
  const firstDoc = current.doc, staleSync = syncReply!;
  await render(null); // Staff previews B while the student remains on A.
  expect(starts()).toBe(1);
  const nextMaterialId = '10000000-0000-4000-8000-000000000006';
  const nextDraftId = '10000000-0000-4000-8000-000000000007';
  const nextServer = new Y.Doc(); nextServer.getText('code').insert(0, 'print("lesson B")');
  setup.socket.emit.mockImplementation((event: string, payload: { sessionId: string; eventId: string }, reply?: (ack: unknown) => void) => {
    if (event === monitoringClientEvents.watchStart) reply?.({ ok: true, eventId: payload.eventId,
      data: { draftId: nextDraftId, materialId: nextMaterialId, visitId: crypto.randomUUID(), sessionId: payload.sessionId, generation: starts(), mode: 'HELPING' } });
    if (event === monitoringClientEvents.documentSync) syncReply = () => reply?.({ ok: true, eventId: payload.eventId,
      data: { draftId: nextDraftId, update: Y.encodeStateAsUpdate(nextServer), stateVector: Y.encodeStateVector(nextServer) } });
  });
  try {
    const nextAvailable = { materialId: nextMaterialId, source: 'student-source-2' };
    await render(nextAvailable);
    expect(starts()).toBe(2);
    expect(current.canEditCode).toBe(false);
    expect(current.session?.materialId).toBe(nextMaterialId);
    await act(() => staleSync());
    expect(current.canEditCode).toBe(false);
    await render({ ...nextAvailable }); expect(starts()).toBe(2);
    await act(() => syncReply!());
    expect(current.canEditCode).toBe(true);
    expect(current.text.toString()).toBe('print("lesson B")');
    expect(firstDoc.isDestroyed).toBe(true);
    await render({ ...nextAvailable, source: 'fresh-snapshot-same-lesson' });
    await render(null); await render(nextAvailable); await advance(60000);
    expect(starts()).toBe(2);
  } finally { nextServer.destroy(); }
});

it('bounds recovery for an already available target and rearms only on a new source or return', async () => {
  await render(available); await advance(7001); await advance(7001); expect(starts()).toBe(8);
  await render({ ...available }); await advance(60000); expect(starts()).toBe(8);
  await render({ ...available, source: 'student-source-2' }); await advance(7001); expect(starts()).toBe(12);
  await render(null); await render({ ...available, source: 'student-source-2' });
  await advance(7001); expect(starts()).toBe(16);
});

it.each(['MONITORING_ACCESS_DENIED', 'MONITORING_REFRESH_REQUIRED'])('does not recover a terminal %s refusal', async code => {
  refusal = code; await render(); await render(available); await advance(60000);
  expect(starts()).toBe(1); expect(current.canEditCode).toBe(false);
});

it('leaves unrelated reading, disconnected sockets and student switches alone', async () => {
  await render(); await advance(7001); expect(starts()).toBe(4);
  await render(null); await advance(30000); expect(starts()).toBe(4);
  setup.socket.connected = false; await render(available); expect(starts()).toBe(4);
  setup.socket.connected = true;
  await act(async () => { await current.prepareStudentSwitch(); });
  await render({ ...available, source: 'new-source' }); expect(starts()).toBe(4);
});

it('cancels unavailable retries on unmount', async () => {
  await render(); expect(starts()).toBe(1);
  await act(() => root.render(null)); await advance(60000); expect(starts()).toBe(1);
});

it('ignores a document-sync acknowledgement after the workspace unmounts', async () => {
  grant = true; await render(available);
  const late = syncReply!; const doc = current.doc;
  await act(() => root.render(null));
  await act(() => late());
  expect(doc.isDestroyed).toBe(true);
  expect(current.canEditCode).toBe(false);
});

it.each([false, true])('retains teacher work after a draft is deleted (edit acknowledged: %s)', async acknowledged => {
  grant = true;
  await render(available);
  await act(() => syncReply!());
  await act(() => current.text.insert(current.text.length, '\n# teacher edit'));
  const edit = setup.socket.emit.mock.calls.find(([event]) => event === monitoringClientEvents.documentUpdate)!;
  if (acknowledged) await act(() => edit[2]({ ok: true, eventId: edit[1].eventId, data: { applied: true } }));
  const dispatch = (event: string, payload?: unknown) => act(() => {
    for (const handler of setup.handlers.get(event) ?? []) handler(payload);
  });
  const failure = { draftId, persisted: false, snapshotVersion: '1' };
  await dispatch(monitoringServerEvents.documentPersisted, failure);
  await dispatch(monitoringServerEvents.documentPersisted, { ...failure, draftId: 'old', discarded: true });
  expect(current.canEditCode).toBe(true);
  await dispatch(monitoringServerEvents.documentPersisted, { ...failure, discarded: true });
  await dispatch('disconnect');
  await dispatch('connect');
  await act(() => current.follow());
  expect(starts()).toBe(1);
  expect(current.pendingRecovery).toBe('discarded');
  expect(current.canEditCode).toBe(false);
  expect(await current.prepareStudentSwitch()).toBe(false);
  expect(current.text.toString()).toContain('# teacher edit');
  await act(() => current.discardPendingEdits());
  expect(starts()).toBe(2);
  await act(() => syncReply!());
  expect(current.canEditCode).toBe(true);
  expect(current.text.toString()).toBe('print(42)');
});

it('preserves unacknowledged edits instead of starting availability recovery over a blocked buffer', async () => {
  grant = true; await render(); await act(() => syncReply!());
  await act(() => current.text.insert(current.text.length, '\n# unsent teacher edit'));
  setup.socket.connected = false;
  await act(() => { for (const handler of setup.handlers.get('disconnect') ?? []) handler(); });
  grant = false; setup.socket.connected = true;
  await act(() => { for (const handler of setup.handlers.get('connect') ?? []) handler(); });
  await advance(7001);
  expect(current.pendingRecovery).toBe('blocked');
  const attempts = starts();
  await render(available); await advance(60000);
  expect(starts()).toBe(attempts);
  expect(current.text.toString()).toContain('# unsent teacher edit');
  expect(current.canEditCode).toBe(false);
});

it('ignores the old synchronization reply and keeps a revoked student watch closed on reconnect', async () => {
  grant = true;
  await render(available);
  const previousReply = syncReply!;
  const dispatch = (event: string, payload?: unknown) => act(() => {
    for (const handler of setup.handlers.get(event) ?? []) handler(payload);
  });
  await dispatch('disconnect');
  await act(() => previousReply());
  expect(current.canEditCode).toBe(false);
  await dispatch(monitoringServerEvents.accessRevoked, { classId, studentMembershipId: 'other' });
  await dispatch('connect');
  expect(starts()).toBe(2);
  const revokedReply = syncReply!;
  await dispatch(monitoringServerEvents.accessRevoked, { classId, studentMembershipId: membershipId });
  await dispatch('disconnect'); await dispatch('connect'); await act(() => revokedReply());
  expect(starts()).toBe(2);
  expect(current.canEditCode).toBe(false);
});

it('keeps the teacher visit and draft while a newer student tab replaces terminal and run state', async () => {
  grant = true;
  await render(available); await act(() => syncReply!());
  const visit = current.session?.visitId;
  const receive = (name: string, payload: object) => act(() => {
    for (const listener of setup.handlers.get(name) ?? []) listener({ draftId, ...payload });
  });
  const snapshot = (sourceRevision: number, text: string) => receive(monitoringServerEvents.terminalChanged, {
    kind: 'snapshot', sourceRevision, clientRunId: 'first-run', sequence: 1, lines: [{ kind: 'stdout', text }],
    lifecycle: 'STARTED', passedCount: 0, sampleCount: 0, awaitingInput: true, truncated: false,
  });
  await snapshot(1, 'first');
  expect(current.terminal.lines[0]?.text).toBe('first');
  await receive(monitoringServerEvents.runChanged, { sourceRevision: 1, output: 'first' });
  expect(current.run?.output).toBe('first');
  await receive(monitoringServerEvents.terminalChanged, { sourceRevision: 2, kind: 'clear' });
  expect(current.terminal.lines).toEqual([]);
  expect(current.run).toBeNull();
  await snapshot(3, 'back again');
  await receive(monitoringServerEvents.terminalChanged, { sourceRevision: 1, kind: 'clear' });
  await snapshot(1, 'stale');
  await receive(monitoringServerEvents.runChanged, { sourceRevision: 2, output: 'stale' });
  expect(current.run).toBeNull();
  expect(current.terminal.lines[0]?.text).toBe('back again');
  expect(current.terminal.awaitingInput).toBe(true);
  expect(starts()).toBe(1);
  expect(current.session?.visitId).toBe(visit);
  expect(current.canEditCode).toBe(true);
});
