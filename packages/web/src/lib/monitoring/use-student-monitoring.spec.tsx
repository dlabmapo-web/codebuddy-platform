// @vitest-environment happy-dom
import React, { Activity, act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { encodeFileBundle, monitoringClientEvents, monitoringServerEvents, type StudentSourceChanged } from '@cove/shared';
import { MonacoModelDouble } from './monaco-model-double';
import type { BundleHost } from './yjs-bundle';
import { useStudentMonitoring } from './use-student-monitoring';
const setup = vi.hoisted(() => {
  const academyId = '10000000-0000-4000-8000-000000000001', classId = '10000000-0000-4000-8000-000000000002';
  const materialId = '10000000-0000-4000-8000-000000000003', draftId = '10000000-0000-4000-8000-000000000004';
  const handlers = new Map<string, Set<(value: unknown) => void>>();
  const socket = { connected: true, on: vi.fn((name: string, fn: (value: unknown) => void) => { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name)!.add(fn); }),
    off: vi.fn((name: string, fn: (value: unknown) => void) => handlers.get(name)?.delete(fn)), timeout: vi.fn(), emit: vi.fn() };
  socket.timeout.mockReturnValue(socket);
  const report = vi.fn((event: { type: string }) => { if (event.type === 'synchronized') state.connection = 'live'; });
  const binding = vi.fn<(...args: unknown[]) => { destroy: () => void }>(() => ({ destroy: vi.fn() }));
  const state = { source: undefined as StudentSourceChanged | null | undefined, academyId, classId, materialId, draftId, handlers, socket, report, connection: 'live' as 'live' | 'resynchronizing' | 'reconnecting', binding, open: vi.fn(() => () => {}), mark: vi.fn() };
  return state;
});
vi.mock('./student-presence', () => ({ useStudentPresence: () => ({ source: setup.source, socket: setup.socket, academyId: setup.academyId, state: setup.connection, report: setup.report, setOpenMaterial: setup.open, markActive: setup.mark }) }));
vi.mock('./awareness/use-awareness', () => ({ useAwareness: () => ({ peers: [], remote: { pointer: null, cursor: null } }) }));
vi.mock('./yjs-monaco', () => ({ bindYTextToMonaco: setup.binding }));
vi.mock('./use-terminal-mirror-publisher', () => ({ useTerminalMirrorPublisher: () => {} }));
afterEach(() => { setup.source = undefined; setup.connection = 'live'; setup.socket.connected = true; setup.handlers.clear(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
it.each([
  [false, 'live'], [true, 'live'], [false, 'resynchronizing'], [true, 'resynchronizing'],
] as const)('reacquires a restored coding page and preserves only an unsaved handoff (%s, %s)', async (hasLocalEdits, initialConnection) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setup.connection = initialConnection;
  const serverDoc = new Y.Doc(); serverDoc.getText('code').insert(0, 'print(42)');
  setup.socket.emit.mockImplementation((name: string, _data: unknown, reply?: (...args: unknown[]) => void) => {
    if (name === monitoringClientEvents.studentBindingFetch) reply?.(null, { ok: true, data: { classId: setup.classId, studentMembershipId: setup.academyId,
      materialId: setup.materialId, draftId: setup.draftId, indicator: 'HELPING', startedAt: new Date().toISOString() } });
    if (name === monitoringClientEvents.documentSync) for (const handler of setup.handlers.get(monitoringServerEvents.documentSynced) ?? []) handler({ draftId: setup.draftId,
      update: Y.encodeStateAsUpdate(serverDoc), stateVector: Y.encodeStateVector(serverDoc) });
  });
  const editor = { getModel: () => ({}), onDidChangeCursorSelection: () => ({ dispose() {} }), onDidChangeModelContent: () => ({ dispose() {} }) };
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const terminal = {} as Parameters<typeof useStudentMonitoring>[0]['terminal'];
  function Harness() {
    const state = useStudentMonitoring({ classId: setup.classId, courseId: setup.academyId, materialId: setup.materialId, ready: true, hasLocalEdits, teacherLabel: 'Teacher', terminal });
    const registerEditor = state.registerEditor;
    useEffect(() => registerEditor(editor as never), [registerEditor]);
    return <button data-pointer-material={state.pointerMaterialId} onClick={state.retire}>{state.phase}</button>;
  }
  try {
    await act(() => root.render(<Activity mode="visible"><Harness /></Activity>));
    expect(host.textContent).toBe('bound'); expect(setup.binding).toHaveBeenCalledTimes(1);
    expect(setup.report).toHaveBeenCalledWith({ type: 'synchronized' });
    expect(host.querySelector('button')?.getAttribute('data-pointer-material')).toBe(setup.materialId);
    setup.connection = 'reconnecting';
    await act(() => root.render(<Activity mode="visible"><Harness /></Activity>));
    expect(host.querySelector('button')?.getAttribute('data-pointer-material')).toBeNull();
    setup.connection = 'live';
    await act(() => root.render(<Activity mode="visible"><Harness /></Activity>));
    expect(setup.binding.mock.calls[0]?.[2]).toMatchObject({ seed: hasLocalEdits ? 'model' : 'text' });
    await act(() => host.querySelector('button')!.click());
    await act(() => root.render(<Activity mode="hidden"><Harness /></Activity>));
    await act(() => root.render(<Activity mode="visible"><Harness /></Activity>));
    expect(host.textContent).toBe('bound'); expect(setup.binding).toHaveBeenCalledTimes(2);
    expect(setup.binding.mock.calls[1]?.[2]).toMatchObject({ seed: 'text' });
  } finally { await act(() => root.unmount()); host.remove(); serverDoc.destroy(); }
});

it.each([true, false])('reports readiness only after the authorized snapshot binds to an editor on a connected socket (%s)', async connected => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setup.connection = 'resynchronizing';
  const serverDoc = new Y.Doc(); serverDoc.getText('code').insert(0, 'print(42)');
  setup.socket.emit.mockImplementation((name: string, _data: unknown, reply?: (...args: unknown[]) => void) => {
    if (name === monitoringClientEvents.studentBindingFetch) reply?.(null, { ok: true, data: {
      classId: setup.classId, studentMembershipId: setup.academyId, materialId: setup.materialId,
      draftId: setup.draftId, indicator: 'HELPING', startedAt: new Date().toISOString(),
    } });
  });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const terminal = {} as Parameters<typeof useStudentMonitoring>[0]['terminal'];
  const editor = { getModel: () => ({}), onDidChangeCursorSelection: () => ({ dispose() {} }), onDidChangeModelContent: () => ({ dispose() {} }) };
  function Harness({ dirty = false }: { dirty?: boolean }) {
    const state = useStudentMonitoring({ classId: setup.classId, courseId: setup.academyId, materialId: setup.materialId, ready: true, hasLocalEdits: dirty, teacherLabel: 'Teacher', terminal });
    const registerEditor = state.registerEditor;
    useEffect(() => registerEditor(editor as never), [registerEditor]);
    return <span>{state.phase}</span>;
  }
  const sync = (draftId: string) => act(() => {
    for (const handler of setup.handlers.get(monitoringServerEvents.documentSynced) ?? []) handler({
      draftId, update: Y.encodeStateAsUpdate(serverDoc), stateVector: Y.encodeStateVector(serverDoc),
    });
  });
  try {
    await act(() => root.render(<Harness />));
    expect(host.textContent).toBe('syncing'); expect(setup.report).not.toHaveBeenCalled();
    await act(() => root.render(<Harness dirty />));
    await act(() => root.render(<Harness />));
    await sync('different-draft'); expect(setup.report).not.toHaveBeenCalled();
    setup.socket.connected = connected;
    await sync(setup.draftId); expect(host.textContent).toBe('bound');
    expect(setup.binding.mock.calls[0]?.[2]).toMatchObject({ seed: 'model' });
    expect(setup.report).toHaveBeenCalledTimes(connected ? 1 : 0);
  } finally { await act(() => root.unmount()); host.remove(); serverDoc.destroy(); }
});

it('warns only for the discarded live draft and keeps the student buffer available', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const model = new MonacoModelDouble('student work');
  const noListener = () => ({ dispose() {} });
  const editor = { getModel: () => model, onDidChangeCursorSelection: noListener, onDidChangeModelContent: noListener };
  const terminal = {} as Parameters<typeof useStudentMonitoring>[0]['terminal'];
  const server = new Y.Doc();
  const receive = (event: string, payload: unknown) => {
    for (const handler of setup.handlers.get(event) ?? []) handler(payload);
  };
  setup.socket.emit.mockImplementation((event, _data, reply) => {
    if (event === monitoringClientEvents.studentBindingFetch) reply(null, { ok: true, data: {
      classId: setup.classId, studentMembershipId: setup.academyId, materialId: setup.materialId,
      draftId: setup.draftId, indicator: 'HELPING', startedAt: new Date().toISOString(),
    } });
    if (event === monitoringClientEvents.documentSync) receive(monitoringServerEvents.documentSynced, {
      draftId: setup.draftId, update: Y.encodeStateAsUpdate(server), stateVector: Y.encodeStateVector(server),
    });
  });
  function Harness() {
    const { phase, editRejected, registerEditor } = useStudentMonitoring({
      classId: setup.classId, courseId: setup.academyId, materialId: setup.materialId,
      ready: true, teacherLabel: 'Teacher', terminal,
    });
    useEffect(() => registerEditor(editor as never), [registerEditor]);
    return <span>{editRejected ? 'warning' : phase}</span>;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  const failure = { draftId: setup.draftId, persisted: false, snapshotVersion: '0' };
  try {
    await act(() => root.render(<Harness />));
    await act(() => {
      receive(monitoringServerEvents.documentPersisted, failure);
      receive(monitoringServerEvents.documentPersisted, { ...failure, draftId: 'old', discarded: true });
    });
    expect(host.textContent).toBe('bound');
    await act(() => receive(monitoringServerEvents.documentPersisted, { ...failure, discarded: true }));
    await act(() => receive(monitoringServerEvents.documentSynced, {
      draftId: setup.draftId, update: Y.encodeStateAsUpdate(server), stateVector: Y.encodeStateVector(server),
    }));
    expect(host.textContent).toBe('warning');
    expect(setup.report).toHaveBeenCalledWith({ type: 'recovery_failed' });
    expect(model.getValue()).toBe('student work');
  } finally {
    await act(() => root.unmount());
    server.destroy();
  }
});

it('recovers an idle student whose first document sync requests time out', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const source = new Y.Doc();
  source.getText('code').insert(0, 'print(42)');
  let requests = 0;
  setup.socket.emit.mockImplementation((name: string, _data: unknown, reply?: (...args: unknown[]) => void) => {
    if (name === monitoringClientEvents.studentBindingFetch) reply?.(null, { ok: true, data: {
      classId: setup.classId, studentMembershipId: setup.academyId, materialId: setup.materialId,
      draftId: setup.draftId, indicator: 'HELPING', startedAt: new Date().toISOString(),
    } });
    if (name === monitoringClientEvents.documentSync && ++requests === 5) reply?.({
      ok: true, data: { draftId: setup.draftId, update: Y.encodeStateAsUpdate(source), stateVector: Y.encodeStateVector(source) },
    });
  });
  const terminal = {} as Parameters<typeof useStudentMonitoring>[0]['terminal'];
  const noListener = () => ({ dispose() {} });
  const editor = { getModel: () => ({}), onDidChangeCursorSelection: noListener, onDidChangeModelContent: noListener };
  function Harness() {
    const { phase, registerEditor } = useStudentMonitoring({ classId: setup.classId, courseId: setup.academyId,
      materialId: setup.materialId, ready: true, teacherLabel: 'Teacher', terminal });
    useEffect(() => registerEditor(editor as never), [registerEditor]);
    return <span>{phase}</span>;
  }
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    await act(() => root.render(<Harness />));
    await act(() => vi.advanceTimersByTimeAsync(50_000));
    expect(node.textContent).toBe('bound');
    expect(requests).toBe(5);
  } finally { await act(() => root.unmount()); source.destroy(); vi.useRealTimers(); }
});

it.each([false, true])('merges edits before, during and at rejoin with a concurrent teacher edit (bundle %s)', async bundle => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const actual = await vi.importActual<typeof import('./yjs-monaco')>('./yjs-monaco');
  if (!bundle) setup.binding.mockImplementationOnce((...args) =>
    actual.bindYTextToMonaco(...args as Parameters<typeof actual.bindYTextToMonaco>));
  const format = (main: string, helper: string) => bundle
    ? encodeFileBundle([{ path: 'main.c', content: main }, { path: 'helper.c', content: helper }])
    : main + ' ' + helper;
  const initial = format('AB', 'xy');
  const authority = new Y.Doc();
  const text = authority.getText('code');
  text.insert(0, initial);
  const model = new MonacoModelDouble(initial);
  const noListener = () => ({ dispose() {} });
  const editor = { getModel: () => model, onDidChangeCursorSelection: noListener, onDidChangeModelContent: noListener,
    onDidScrollChange: noListener, onDidLayoutChange: noListener, onDidChangeConfiguration: noListener, onDidChangeModel: noListener };
  let files = initial;
  let changed: (() => void) | undefined;
  const host: BundleHost = {
    read: () => files, apply: value => { files = value; },
    onLocalChange: callback => { changed = callback; return { dispose: () => { changed = undefined; } }; },
  };
  const read = () => bundle ? files : model.getValue();
  const insertBeforeB = (value: string) => {
    if (bundle) { files = files.replace('B', value + 'B'); changed?.(); }
    else model.typeAt(model.getPositionAt(read().indexOf('B')), value);
  };
  const receive = (event: string, payload?: unknown) => {
    for (const listener of setup.handlers.get(event) ?? []) listener(payload);
  };
  let releaseSync!: () => void;
  setup.socket.emit.mockImplementation((name: string, payload: { update: Uint8Array; stateVector: Uint8Array }, reply?: (...args: unknown[]) => void) => {
    if (name === monitoringClientEvents.studentBindingFetch) reply?.(null, { ok: true, data: {
      classId: setup.classId, studentMembershipId: setup.academyId, materialId: setup.materialId,
      draftId: setup.draftId, indicator: 'HELPING', startedAt: new Date().toISOString(),
    } });
    if (name === monitoringClientEvents.documentSync) releaseSync = () => receive(monitoringServerEvents.documentSynced, {
      draftId: setup.draftId, update: Y.encodeStateAsUpdate(authority, payload.stateVector), stateVector: Y.encodeStateVector(authority),
    });
    if (name === monitoringClientEvents.documentUpdate) { Y.applyUpdate(authority, payload.update); reply?.(null, { ok: true }); }
  });
  const terminal = {} as Parameters<typeof useStudentMonitoring>[0]['terminal'];
  function Workspace() {
    const { phase, registerEditor } = useStudentMonitoring({ classId: setup.classId, courseId: setup.academyId,
      materialId: setup.materialId, ready: true, hasLocalEdits: false, teacherLabel: 'Teacher', terminal });
    useEffect(() => registerEditor(editor as never, bundle ? host : undefined), [registerEditor]);
    return <span>{phase}</span>;
  }
  const node = document.createElement('div'); const root = createRoot(node);
  try {
    await act(() => root.render(<Workspace />)); await act(() => releaseSync());
    await act(() => insertBeforeB('P'));
    expect(text.toString()).toBe(format('APB', 'xy'));
    setup.socket.connected = false;
    await act(() => receive('disconnect'));
    await act(() => insertBeforeB('Q'));
    setup.socket.connected = true;
    await act(() => receive('connect'));
    expect(node.textContent).toBe('syncing');
    await act(() => insertBeforeB('R'));
    expect(text.toString()).toBe(format('APB', 'xy'));
    text.insert(text.toString().indexOf('xy') + 1, 'T');
    await act(() => releaseSync());
    expect(node.textContent).toBe('bound');
    expect(read()).toBe(format('APQRB', 'xTy'));
    expect(text.toString()).toBe(read());
  } finally { await act(() => root.unmount()); authority.destroy(); }
});

it('recovers only the selected duplicate tab and discards a stale sync acknowledgement across A → B → A', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); const root = createRoot(host);
  const terminal = {} as Parameters<typeof useStudentMonitoring>[0]['terminal'];
  const editor = { getModel: () => ({}), onDidChangeCursorSelection: () => ({ dispose() {} }), onDidChangeModelContent: () => ({ dispose() {} }) };
  function Harness() {
    const { phase, registerEditor, publishRun } = useStudentMonitoring({
      classId: setup.classId, courseId: setup.academyId, materialId: setup.materialId,
      ready: true, hasLocalEdits: false, teacherLabel: 'Teacher', terminal,
    });
    useEffect(() => registerEditor(editor as never), [registerEditor]);
    return <button onClick={() => publishRun({ clientRunId: 'test', lifecycle: 'COMPLETED', sampleCount: 0, passedCount: 0, output: 'ok' })}>{phase}</button>;
  }
  const select = (sourceRevision: number, selected: boolean) => {
    setup.source = { classId: setup.classId, materialId: setup.materialId, sourceRevision, selected };
    return act(() => root.render(<Harness />));
  };
  const syncs: Array<() => void> = [];
  const source = new Y.Doc();
  source.getText('code').insert(0, 'newer student work');
  const started = { classId: setup.classId, materialId: setup.materialId, studentMembershipId: setup.academyId, draftId: setup.draftId,
    indicator: 'HELPING', startedAt: new Date().toISOString() };
  setup.socket.emit.mockImplementation((name: string, data: { sourceRevision?: number }, reply?: (...args: unknown[]) => void) => {
    if (name === monitoringClientEvents.studentBindingFetch) reply?.(null, { ok: true, data: { ...started, sourceRevision: data.sourceRevision } });
    if (name === monitoringClientEvents.documentSync) syncs.push(() => reply?.({ ok: true, data: {
      draftId: setup.draftId, update: Y.encodeStateAsUpdate(source), stateVector: Y.encodeStateVector(source),
    } }));
  });
  try {
    await select(1, false);
    await act(() => { for (const handler of setup.handlers.get(monitoringServerEvents.watchStarted) ?? []) handler({ ...started, sourceRevision: 1 }); });
    expect(syncs).toHaveLength(0);
    await select(2, true);
    await select(3, false);
    await select(4, true);
    expect(syncs).toHaveLength(2);
    await act(() => syncs[0]!());
    expect(setup.binding).not.toHaveBeenCalled();
    await act(() => syncs[1]!());
    expect(setup.binding).toHaveBeenCalledTimes(1);
    await select(4, true);
    expect(syncs).toHaveLength(2);
    await act(() => host.querySelector('button')!.click());
    expect(setup.socket.emit).toHaveBeenCalledWith(monitoringClientEvents.runActivity, expect.objectContaining({ sourceRevision: 4 }));
    await select(5, false);
    await act(() => host.querySelector('button')!.click());
    expect(setup.socket.emit.mock.calls.filter(([name]) => name === monitoringClientEvents.runActivity)).toHaveLength(1);
    expect(host.textContent).toBe('bound');
  } finally { await act(() => root.unmount()); source.destroy(); }
});
