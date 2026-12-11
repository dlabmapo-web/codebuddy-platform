// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import type { DraftOwner, StoredDraft } from '../_lib/draft-store';
import { useDraftAutosave } from './use-draft-autosave';

const io = vi.hoisted(() => ({
  read: vi.fn<(owner: DraftOwner) => Promise<StoredDraft | null>>(),
  write: vi.fn<(owner: DraftOwner, draft: StoredDraft) => Promise<unknown>>(),
  save: vi.fn(),
  savePractice: vi.fn(),
}));

vi.mock('../_lib/draft-store', async (importOriginal) => ({
  ...await importOriginal<typeof import('../_lib/draft-store')>(),
  readLocalDraft: io.read,
  writeLocalDraft: io.write,
}));
vi.mock('@/lib/orpc', () => ({
  orpc: { learn: { saveDraft: io.save, savePracticeDraft: io.savePractice } },
}));

type Props = Parameters<typeof useDraftAutosave>[0];
const starterCode = 'print("starter")';
const defaults: Props = {
  academyId: 'academy',
  classId: 'class',
  userId: 'student',
  materialId: 'exercise-a',
  starterCode,
  serverDraft: null,
};
const saved = {
  outcome: 'SAVED' as const,
  updatedAt: '2026-12-11T00:00:00.000Z',
  serverCode: null,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('useDraftAutosave', () => {
  let host: HTMLElement;
  let root: Root;
  let queryClient: QueryClient;
  let current: ReturnType<typeof useDraftAutosave>;
  let beacon: MockInstance<Navigator['sendBeacon']>;
  let visibility: 'visible' | 'hidden';

  function Harness(props: Props) {
    const draft = useDraftAutosave(props);
    React.useLayoutEffect(() => { current = draft; }, [draft]);
    return null;
  }

  const render = (overrides: Partial<Props> = {}) => act(() => root.render(
    <QueryClientProvider client={queryClient}>
      <Harness {...defaults} {...overrides} />
    </QueryClientProvider>,
  ));

  const hide = () => act(() => {
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const leave = () => act(() => { window.dispatchEvent(new Event('pagehide')); });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.resetAllMocks();
    io.read.mockResolvedValue(null);
    io.write.mockResolvedValue(null);
    io.save.mockResolvedValue(saved);
    io.savePractice.mockResolvedValue(saved);
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    beacon = vi.spyOn(navigator, 'sendBeacon').mockReturnValue(true);
    queryClient = new QueryClient();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    host.remove();
    queryClient.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([['blank', ''], ['nonempty', starterCode]])(
    'keeps a %s starter idle through passive flushes and tab departure, even before local recovery returns',
    async (_label, code) => {
      const recovery = deferred<StoredDraft | null>();
      io.read.mockReturnValueOnce(recovery.promise);
      await render({ starterCode: code });
      expect(current.code).toBe(code);
      expect(current.hydrated).toBe(false);
      const initial = current;

      // Both navigation and the pre-collaboration handoff use this entry point.
      await act(() => current.flushWithoutPromoting());
      await hide();
      await leave();
      expect(io.save).not.toHaveBeenCalled();
      expect(beacon).not.toHaveBeenCalled();
      expect(initial.saveState).toBe('idle');
      expect(initial.hasLocalEdits).toBe(false);

      // An editor notification of the value it was seeded with is not an edit.
      await act(() => current.setCode(code));
      expect(current.hydrated).toBe(false);
      await act(() => { recovery.resolve(null); });
      expect(current.hydrated).toBe(true);
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      await act(() => current.flushWithoutPromoting());
      await hide();
      await leave();
      expect(current.saveState).toBe('idle');
      expect(current.hasLocalEdits).toBe(false);
      expect(io.write).not.toHaveBeenCalled();
      expect(io.save).not.toHaveBeenCalled();
      expect(beacon).not.toHaveBeenCalled();
    },
  );

  it.each([['emptied', ''], ['returned to starter text', starterCode]])(
    'saves actual work that was %s when leaving before the idle timer',
    async (_label, code) => {
      await render();
      await act(() => current.setCode('print("edited")'));
      await act(() => current.setCode(code));
      expect(current.saveState).toBe('local');
      expect(io.write).toHaveBeenLastCalledWith(
        { userId: defaults.userId, academyId: defaults.academyId, materialId: defaults.materialId },
        expect.objectContaining({ code }),
      );

      await act(() => current.flushWithoutPromoting());
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(io.save).toHaveBeenCalledExactlyOnceWith({
        academyId: defaults.academyId, materialId: defaults.materialId, code, baseUpdatedAt: null,
      });
      expect(current.saveState).toBe('saved');
    },
  );

  it('keeps a newer IndexedDB draft eligible even when its text matches the starter', async () => {
    const serverDraft = { code: 'print("earlier server edit")', updatedAt: '2026-12-10T00:00:00.000Z' };
    io.read.mockResolvedValueOnce({ code: starterCode, updatedAt: saved.updatedAt });
    await render({ serverDraft });
    expect(current.code).toBe(starterCode);
    expect(current.hasLocalEdits).toBe(true);
    await act(() => current.flushWithoutPromoting());
    expect(io.save).toHaveBeenCalledExactlyOnceWith({
      academyId: defaults.academyId, materialId: defaults.materialId, code: starterCode,
      baseUpdatedAt: serverDraft.updatedAt,
    });
  });

  it('preserves explicit submit of unmodified starter code', async () => {
    await render();
    await act(() => current.flushNow());
    expect(io.save).toHaveBeenCalledExactlyOnceWith({
      academyId: defaults.academyId, materialId: defaults.materialId, code: starterCode, baseUpdatedAt: null,
    });
  });

  it('ignores a late IndexedDB read for the exercise a student already left', async () => {
    const recovery = deferred<StoredDraft | null>();
    io.read.mockReturnValueOnce(recovery.promise);
    await render();
    await act(() => current.flushWithoutPromoting());
    await render({ materialId: 'exercise-b', starterCode: '# starter B' });
    await act(() => { recovery.resolve({ code: '# local A', updatedAt: saved.updatedAt }); });
    await act(() => current.flushWithoutPromoting());
    expect(current.code).toBe('# starter B');
    expect(current.saveState).toBe('idle');
    expect(io.save).not.toHaveBeenCalled();
  });

  it('flushes an edit under the outgoing exercise without carrying its acknowledgement to the destination', async () => {
    const response = deferred<typeof saved>();
    io.save.mockReturnValueOnce(response.promise);
    await render();
    let outgoing!: Promise<void>;
    await act(() => {
      current.setCode('# edited A');
      outgoing = current.flushWithoutPromoting();
    });
    await render({ materialId: 'exercise-b', starterCode: '# starter B' });
    await act(async () => { response.resolve(saved); await outgoing; });
    await act(() => current.flushWithoutPromoting());
    await hide();

    expect(current.code).toBe('# starter B');
    expect(current.saveState).toBe('idle');
    expect(beacon).not.toHaveBeenCalled();
    expect(io.save).toHaveBeenCalledExactlyOnceWith({
      academyId: defaults.academyId, materialId: defaults.materialId, code: '# edited A', baseUpdatedAt: null,
    });
  });

  it.each([true, false])('hands actual edits to one departure beacon (accepted=%s)', async (accepted) => {
    beacon.mockReturnValue(accepted);
    await render();
    await act(() => current.setCode('# for departure'));
    await hide();
    await leave();

    expect(beacon).toHaveBeenCalledExactlyOnceWith('/api/learn/draft-beacon', expect.any(Blob));
    const payload = beacon.mock.calls[0]?.[1] as Blob;
    expect(JSON.parse(await payload.text())).toEqual({
      academyId: defaults.academyId, materialId: defaults.materialId, code: '# for departure', baseUpdatedAt: null,
    });
    if (accepted) expect(io.save).not.toHaveBeenCalled();
    else expect(io.save).toHaveBeenCalledExactlyOnceWith({
      academyId: defaults.academyId, materialId: defaults.materialId, code: '# for departure', baseUpdatedAt: null,
    });
  });

  it('saves a chosen quiz answer but not the initially unanswered quiz', async () => {
    await render({ starterCode: '' });
    await act(() => current.flushWithoutPromoting());
    expect(io.save).not.toHaveBeenCalled();
    await act(() => current.setCode('selected-choice'));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(io.save).toHaveBeenCalledExactlyOnceWith({
      academyId: defaults.academyId, materialId: defaults.materialId, code: 'selected-choice', baseUpdatedAt: null,
    });
  });

  it('keeps practice edits on the practice save route', async () => {
    await render({ practice: true, preview: true, gradingRevision: 3 });
    await act(() => current.flushWithoutPromoting());
    expect(io.savePractice).not.toHaveBeenCalled();
    await act(() => current.setCode('# staff practice work'));
    await act(() => current.flushWithoutPromoting());
    expect(io.save).not.toHaveBeenCalled();
    expect(io.savePractice).toHaveBeenCalledExactlyOnceWith({
      academyId: defaults.academyId, materialId: defaults.materialId, code: '# staff practice work',
      baseUpdatedAt: null, preview: true, gradingRevision: 3,
    });
  });

  it.each([null, '# historical attempt'])('does not rewrite a saved draft during passive viewing (%s)', async (historicalCode) => {
    const serverDraft = { code: '# saved work', updatedAt: saved.updatedAt };
    await render({ historicalCode, serverDraft });
    expect(current.code).toBe(historicalCode ?? serverDraft.code);
    await act(() => current.flushWithoutPromoting());
    await hide();
    await leave();
    expect(io.save).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });
});
