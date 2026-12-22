'use client';

import { studentHandoff } from './student-handoff';
import { createStudentDocumentPublisher } from './student-document-publisher';
import {
  documentSyncResultSchema,
  monitoringClientEvents,
  monitoringServerEvents,
  watchStartedEventSchema,
  type DocumentPersistedEvent,
  type StudentIndicatorState,
  type WatchEndedEvent,
  type WatchStartedEvent,
  type WatchSummaryEvent,
} from '@cove/shared';
import * as React from 'react';
import * as Y from 'yjs';

import type { TerminalTranscript } from '@/lib/workspace/terminal-transcript';
import type { TerminalEvent } from '@/lib/workspace/use-python-runner';

import { retryMonitoringCommand } from './retry-command';
import { monitoringAck } from './types';
import { expiresWhenIdle } from './awareness/pointer-lifecycle';
import { useAwareness } from './awareness/use-awareness';
import { bindYTextToMonaco, type MonacoCodeEditor, type YjsMonacoBinding } from './yjs-monaco';
import { bindYTextToBundle, type BundleHost } from './yjs-bundle';
import { useStudentPresence } from './student-presence';
import { useTerminalMirrorPublisher } from './use-terminal-mirror-publisher';

/**
 * The student's half of live monitoring.
 *
 * Publishes signals and joins the shared document; it never decides a state
 * and never learns who is watching. The indicator it returns is generic by
 * construction — the server sends `MONITORING` or `HELPING` and no name, so
 * there is nothing here that could disclose one.
 *
 * Collaboration binds only once a teacher is actually present. Until then the
 * student's ordinary autosave is the only thing writing their draft, which
 * keeps the everyday path exactly as it was.
 *
 * ## One session per exercise
 *
 * The workspace deliberately does not remount between problems — the Pyodide
 * worker and the editor are kept alive, which is what makes Previous/Next
 * instant. Everything here therefore belongs to an explicit session: an
 * exercise, a class, a draft once one is authorized, and a generation that
 * only ever moves forward. A socket event, a synchronization answer, or an
 * editor registration that names a retired generation changes nothing. Without
 * that, a document opened on one problem stays attached while the next
 * problem's code is written into the same Monaco model, and the two problems'
 * text — and their CRDT histories — end up merged.
 */

/**
 * Where this exercise's collaboration has got to.
 *
 * `local` is the everyday case and the great majority of the time: nobody is
 * watching and nothing is shared. `syncing` is a watch authorized but not yet
 * answered — the room exists, the document does not. `bound` is the editor and
 * the document attached to each other. `retired` is a session the reader has
 * navigated away from, kept only so that a late answer about it can be
 * recognized and ignored.
 */
export type StudentSessionPhase = 'local' | 'syncing' | 'bound' | 'retired';

type StudentSession = {
  generation: number;
  classId: string;
  materialId: string | null;
  /** Null until a watch is authorized and names one. */
  draftId: string | null;
  phase: StudentSessionPhase;
};

export function useStudentMonitoring({
  projectFingerprint,
  classId,
  courseId,
  materialId,
  onBeforeCollaborate,
  onAfterCollaborate,
  ready,
  hasLocalEdits = true,
  draftBase,
  onDraftConflict,
  statementWidth,
  terminal,
}: {
  projectFingerprint?: string;
  classId: string;
  courseId: string | null;
  materialId: string | null;
  /**
   * Whether the editor's buffer is this student's settled draft.
   *
   * The first bind of a draft hands that buffer to the server, so it must be
   * the right one before it happens. Two things can make it wrong. On a cached
   * revisit it is briefly the code the workspace query was cached with, and
   * publishing it would overwrite newer local work. While an old submission is
   * open for review it is not the student's draft at all, and publishing it
   * would replace their work with an attempt they only looked at.
   */
  ready: boolean;
  /** Only an unsaved student buffer may seed a fresh shared document. */
  hasLocalEdits?: boolean;
  /** Text the local edit was based on, for an initial concurrent handoff. */
  draftBase?: string;
  onDraftConflict?: () => void;
  /**
   * The width the student reads the statement at. Sent to watching teachers
   * so they mirror this layout instead of the student rescaling for them.
   */
  statementWidth?: number | null;
  /**
   * Persists the local draft, so the server seeds the document from it.
   *
   * Must not promote a reviewed submission the student never edited: being
   * watched is not a decision to replace their draft with an old attempt.
   */
  onBeforeCollaborate?: () => Promise<void>;
  onAfterCollaborate?: (snapshot: { code: string; updatedAt: string }) => void;
  /**
   * The student's own terminal, mirrored to whoever is watching.
   *
   * Passed in rather than created here: the runner belongs to the workspace and
   * knows nothing about monitoring, and this hook knows nothing about Python.
   */
  terminal: {
    subscribeTerminal: (listener: (event: TerminalEvent) => void) => () => void;
    readTranscript: () => TerminalTranscript;
  };
  /**
   * What the teacher's caret is called on this student's screen.
   *
   * Generic on purpose — "Teacher", never a name. The student is told that
   * somebody is helping and never which member of staff it is, and the
   * awareness payload carries no name for a modified client to reveal.
   */
  teacherLabel: string;
}) {
  const {
    academyId,
    markActive,
    setOpenMaterial,
    socket,
    state,
    report,
    source,
  } = useStudentPresence();
  const selected = source === undefined || Boolean(source?.selected &&
    source.classId === classId && source.materialId === materialId);
  const sourceRevision = selected ? source?.sourceRevision : null;
  const sourceRevisionRef = React.useRef(sourceRevision);
  const recoverBindingRef = React.useRef<() => void>(() => undefined);
  const callbacks = React.useRef({ onBeforeCollaborate, onAfterCollaborate, onDraftConflict, draftBase });
  React.useLayoutEffect(() => {
    callbacks.current = { onBeforeCollaborate, onAfterCollaborate, onDraftConflict, draftBase };
    sourceRevisionRef.current = sourceRevision;
  }, [onBeforeCollaborate, onAfterCollaborate, onDraftConflict, draftBase, sourceRevision]);
  const [indicator, setIndicator] = React.useState<StudentIndicatorState>('NONE');
  /** Re-sends the student's awareness; set once the awareness hook exists. */
  const announceRef = React.useRef<() => void>(() => undefined);
  /**
   * The last aggregate this workspace accepted.
   *
   * Revision, not arrival order: a summary is published by whichever API
   * instance handled the change, two of them do not share a clock, and the
   * older of two can reach this client second. `-1` means none has been
   * accepted for the current draft yet.
   */
  const summaryRevisionRef = React.useRef(-1);
  const receiveSummaryRef = React.useRef<(event: WatchSummaryEvent) => void>(() => undefined);
  /** How many watches the server last said were open on this draft. */
  const watcherCountRef = React.useRef(0);
  const [session, setSession] = React.useState<StudentSession>(() => ({
    generation: 0,
    classId,
    materialId,
    draftId: null,
    phase: 'local',
  }));
  // Socket handlers outlive any one render, so they read the session through a
  // ref rather than closing over the value they were created with.
  const sessionRef = React.useRef(session);
  const publish = React.useCallback((next: StudentSession) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  /**
   * One document per draft, replaced whenever the draft changes.
   *
   * Reusing it across problems merges two exercises' histories into one CRDT,
   * which then synchronizes back to the server as though the student had
   * written the concatenation.
   */
  const [doc, setDoc] = React.useState(() => new Y.Doc());
  // Socket handlers outlive any one render, so the current document is read
  // through a ref rather than closed over.
  const docRef = React.useRef(doc);
  const editorRef = React.useRef<MonacoCodeEditor | null>(null);
  /** A multi-file exercise's files, which bind as one bundle rather than one model. */
  const bundleHostRef = React.useRef<BundleHost | null>(null);
  const bindingRef = React.useRef<YjsMonacoBinding | null>(null);
  /** Whether this session's authoritative snapshot has arrived. */
  const [rejectedDraft, setRejectedDraft] = React.useState<string | null>(null);
  const discardedDraftRef = React.useRef<string | null>(null);
  const syncedRef = React.useRef(false);
  const cancelSyncRef = React.useRef<() => void>(() => {});
  const publisherRef = React.useRef<ReturnType<typeof createStudentDocumentPublisher> | null>(null);
  /**
   * Drafts this client has already handed its buffer to.
   *
   * The first bind of a draft is a handoff: the editor holds work the server
   * has never seen, so the model wins. Every later bind — a rebind after a
   * teacher left and returned, or after a reconnect — must take the document
   * instead, or the whole buffer is republished and whatever the teacher did
   * in the meantime is undone.
   */
  const handedOffRef = React.useRef<Set<string>>(new Set());
  const localEditsRef = React.useRef(hasLocalEdits);
  const seedFromModelRef = React.useRef(hasLocalEdits);
  React.useLayoutEffect(() => {
    localEditsRef.current = hasLocalEdits;
    // The student can type after the watch starts and before its first snapshot.
    // A completed background autosave must not clear that handoff in flight.
    if (hasLocalEdits && sessionRef.current.phase === 'syncing' && !bindingRef.current) {
      seedFromModelRef.current = true;
    }
  }, [hasLocalEdits]);

  /* ------------------------------------------------------------- presence */

  /**
   * Presence lives in the academy layout, not here. This hook is mounted only
   * inside an exercise, and a student is on the roster the whole time they are
   * signed in — so all this page owns is telling the one publisher which
   * exercise is open, and marking activity while it is.
   */
  React.useEffect(() => {
    if (!materialId || !courseId) return;
    return setOpenMaterial({ materialId, courseId, classId });
  }, [classId, courseId, materialId, setOpenMaterial]);

  /* -------------------------------------------------------- the lifecycle */

  /**
   * Detaches this session from the editor and the socket, for good.
   *
   * Called before the destination's code is written into Monaco, and on
   * teardown. The binding goes first: while it is attached, any write to the
   * model — including the controlled `value` the workspace is about to change
   * — is reported as a local edit and published into the outgoing problem's
   * document.
   */
  const retire = React.useCallback(() => {
    cancelSyncRef.current();
    bindingRef.current?.destroy();
    bindingRef.current = null;
    syncedRef.current = false;
    const current = sessionRef.current;
    if (current.phase === 'retired' && current.draftId === null) return;
    sessionRef.current = { ...current, draftId: null, phase: 'retired' };
    setSession(sessionRef.current);
    setIndicator('NONE');
  }, []);

  /**
   * A different exercise is a different session, and a different document.
   *
   * A layout effect, not a render-time adjustment and not an ordinary effect.
   * The ordering is the whole point: `@monaco-editor/react` writes a changed
   * `value` into the model from a passive effect, and a child's passive
   * effects run before this component's. A passive effect here would therefore
   * see the destination's code already in a model still bound to the outgoing
   * problem's document — which is the contamination this exists to prevent.
   * Layout effects run before any of them.
   *
   * `beforeCommit` calls `retire` ahead of this on every guarded transition;
   * this is what catches everything else, including a class changing underneath
   * the workspace.
   */
  const identityRef = React.useRef(`${classId}:${materialId ?? ''}`);
  React.useLayoutEffect(() => {
    const identity = `${classId}:${materialId ?? ''}`;
    if (identityRef.current === identity && sessionRef.current.phase !== 'retired' && !docRef.current.isDestroyed) return;
    const changedIdentity = identityRef.current !== identity;
    identityRef.current = identity;
    bindingRef.current?.destroy();
    bindingRef.current = null;
    syncedRef.current = false;
    if (changedIdentity) handedOffRef.current = new Set();
    const replacement = new Y.Doc();
    const stale = docRef.current;
    docRef.current = replacement;
    setDoc(replacement);
    stale.destroy();
    publish({
      generation: sessionRef.current.generation + 1,
      classId,
      materialId,
      draftId: null,
      phase: 'local',
    });
    setIndicator('NONE');
  }, [classId, materialId, publish]);

  /**
   * Binds when both halves are ready, in either order.
   *
   * Monaco is loaded dynamically and the socket answers on its own schedule,
   * so neither "the editor mounted" nor "the snapshot arrived" can be the
   * trigger on its own — whichever happens second has to complete the binding,
   * or a fast sync leaves the student unbound for the whole visit.
   */
  const readyRef = React.useRef(ready);
  const bindIfReady = React.useCallback(() => {
    const current = sessionRef.current;
    const editor = editorRef.current;
    if (
      !editor || !editor.getModel() ||
      sourceRevisionRef.current === null ||
      !readyRef.current ||
      !syncedRef.current ||
      current.draftId === null ||
      current.materialId === null ||
      current.phase === 'retired'
    ) {
      return;
    }
    if (bindingRef.current && current.phase === 'bound') return;
    if (!bindingRef.current) {
      const firstHandoff = !handedOffRef.current.has(current.draftId);
      let seed: 'model' | 'text' = firstHandoff && seedFromModelRef.current ? 'model' : 'text';
      const { draftBase, onDraftConflict } = callbacks.current;
      if (seed === 'model' && draftBase !== undefined) {
        const text = docRef.current.getText('code');
        const local = bundleHostRef.current?.read() ?? editor.getModel()!.getValue();
        const handoff = studentHandoff(draftBase, local, text.toString());
        if (handoff.kind === 'conflict') {
          // Preserve both buffers. Never silently replace an overlapping edit
          // from another tab or teacher with this tab's stale full snapshot.
          onDraftConflict?.();
          return;
        }
        if (handoff.kind === 'merge') {
          const { at, remove, insert } = handoff.edit;
          text.doc?.transact(() => {
            if (remove) text.delete(at, remove);
            if (insert) text.insert(at, insert);
          });
        }
        if (handoff.kind !== 'model') seed = 'text';
      }
      handedOffRef.current.add(current.draftId);
      bindingRef.current = bundleHostRef.current
        ? bindYTextToBundle(docRef.current.getText('code'), bundleHostRef.current, {
          seed,
          pointerIdentity: { draftId: current.draftId, material: current.materialId },
        })
        : bindYTextToMonaco(docRef.current.getText('code'), editor, {
          seed,
          pointerIdentity: { draftId: current.draftId, material: current.materialId },
        });
    }
    publish({ ...current, phase: 'bound' });
    // The presence socket starts as resynchronizing. A validated document and
    // editor binding complete that handshake; otherwise the student's pointer
    // eligibility guard hides every teacher marker despite receiving packets.
    if (socket?.connected) report({ type: 'synchronized' });
  }, [publish, report, socket]);

  // Whichever of the three preconditions settles last completes the binding.
  React.useEffect(() => {
    readyRef.current = ready;
    if (ready) bindIfReady();
  }, [bindIfReady, ready]);

  /* ------------------------------------------------- the teacher's arrival */

  React.useEffect(() => {
    if (!socket) return;

    const rejectDraft = () => {
      // Keep the editor intact so the student can recover local work.
      syncedRef.current = false;
      setRejectedDraft(sessionRef.current.draftId);
      report({ type: 'recovery_failed' });
      publish({ ...sessionRef.current, phase: 'syncing' });
    };
    const publisher = createStudentDocumentPublisher(socket, draftId =>
      sessionRef.current.draftId === draftId && sessionRef.current.phase !== 'retired' && syncedRef.current,
      projectFingerprint, rejectDraft);
    publisherRef.current = publisher;
    const onPersisted = (event: DocumentPersistedEvent) => {
      if (!event.discarded || event.draftId !== sessionRef.current.draftId) return;
      discardedDraftRef.current = event.draftId;
      cancelSyncRef.current();
      publisher.reset();
      rejectDraft();
    };
    const onWatchStarted = (event: WatchStartedEvent, resync = false) => {
      if (event.draftId === discardedDraftRef.current) return;
      const current = sessionRef.current;
      const revision = sourceRevisionRef.current;
      if (revision === null || (event.sourceRevision !== undefined && event.sourceRevision !== revision)) return;
      // A watch is about one exercise in one class. An event naming anywhere
      // else describes a session this workspace is no longer in, and adopting
      // its draft id would label this problem's bytes with that one's.
      if (
        current.phase === 'retired' ||
        event.classId !== current.classId ||
        event.materialId !== current.materialId
      ) {
        return;
      }
      // A second teacher joining a draft this workspace is already bound to
      // is an addition, not a new session. Reseeding here would destroy a
      // Y.Doc the first teacher is actively editing, tear down the binding
      // under the student's cursor, and remount the statement they are
      // reading — all because somebody else opened a tab.
      if (!resync && current.draftId === event.draftId && current.phase === 'bound') {
        // The newcomer has never seen this student's statement width or
        // pointer; the first teacher has, so this is sent for the new one.
        announceRef.current();
        // The summary that follows carries the authoritative indicator; this
        // is the optimistic half, so the student is not told "nobody" for the
        // width of a round trip.
        setIndicator((previous) =>
          previous === 'HELPING' ? previous : event.indicator,
        );
        return;
      }

      setIndicator(event.indicator);
      if (current.draftId !== event.draftId || current.phase === 'local') seedFromModelRef.current = localEditsRef.current;
      // A reconnect to the same draft keeps Monaco writing into this Y.Doc
      // while its state vector is in flight. Rebinding from a snapshot here
      // would erase keystrokes made between authorization and synchronization.
      // A different draft is a different document. Reusing this one would
      // merge two problems' histories and send the result to the server.
      if (current.draftId !== null && current.draftId !== event.draftId) {
        publisher.reset();
        bindingRef.current?.destroy();
        bindingRef.current = null;
        handedOffRef.current = new Set();
        const replacement = new Y.Doc();
        const stale = docRef.current;
        docRef.current = replacement;
        setDoc(replacement);
        stale.destroy();
      }
      // A new draft is a new aggregate; the previous draft's revisions say
      // nothing about it and must not suppress its first summary.
      if (current.draftId !== event.draftId) {
        summaryRevisionRef.current = -1;
        watcherCountRef.current = 0;
      }
      syncedRef.current = false;
      publish({ ...current, draftId: event.draftId, phase: 'syncing' });
      // The ordinary draft snapshot is still saved, but it must not gate the
      // realtime room: a slow HTTP request would otherwise leave the student
      // unable to receive teacher edits. On sync, the binding seeds the CRDT
      // from the student's current Monaco model and sends the server whatever
      // it is missing, so unsaved work is preserved independently of this
      // background durability write.
      void callbacks.current.onBeforeCollaborate?.();
      cancelSyncRef.current();
      cancelSyncRef.current = retryMonitoringCommand({
        keepRetrying: true,
        send: done => socket.emit(monitoringClientEvents.documentSync, {
          eventId: crypto.randomUUID(),
          draftId: event.draftId,
          stateVector: Y.encodeStateVector(docRef.current),
        }, monitoringAck(done)),
        onRetry: () => {},
        onResult: ack => {
          if (syncedRef.current || revision !== sourceRevisionRef.current ||
              current.generation !== sessionRef.current.generation || event.draftId !== sessionRef.current.draftId) return;
          if (!ack?.ok) {
            if (ack?.code === 'MONITORING_STUDENT_UNAVAILABLE' || ack?.code === 'MONITORING_ACCESS_DENIED') rejectDraft();
            return;
          }
          const result = documentSyncResultSchema.safeParse(ack.data);
          if (result.success) onSynced(result.data);
        },
      });
    };

    const onIndicator = (payload: { state: StudentIndicatorState }) => {
      if (sessionRef.current.phase === 'retired') return;
      setIndicator(payload.state);
    };

    /**
     * The authoritative count of who is watching this exercise.
     *
     * This — and not `watch.ended` — owns the indicator and the document's
     * lifetime. A per-visit ending cannot: one of several teachers closing a
     * tab is not this student's session ending, and acting on it would clear
     * the indicator and unbind the document while the others were still
     * reading, or still typing.
     */
    const onWatchSummary = (event: WatchSummaryEvent) => {
      const current = sessionRef.current;
      if (current.phase === 'retired') return;
      // A summary about a draft this workspace has left describes a document
      // whose lifetime is no longer this session's to decide.
      if (event.draftId !== null && event.draftId !== current.draftId) return;
      // Strictly newer, so a summary that lost a race on the wire cannot
      // resurrect a count that has already been superseded.
      if (event.revision <= summaryRevisionRef.current) return;
      summaryRevisionRef.current = event.revision;
      watcherCountRef.current = event.watcherCount;
      setIndicator(event.indicator);

      // Somebody is still watching. Everything stays bound: the document, the
      // binding, and the statement the student is reading.
      if (event.watcherCount > 0) return;

      // The final release, and the only place the handoff may happen. A
      // snapshot is present only when the authoritative document flushed
      // successfully; without one the server is still holding the text, and
      // resuming ordinary snapshot writes would race it.
      if (!event.snapshot) return;
      cancelSyncRef.current();
      callbacks.current.onAfterCollaborate?.(event.snapshot);
      publisher.reset();
      if (current.draftId === null) return;
      bindingRef.current?.destroy();
      bindingRef.current = null;
      syncedRef.current = false;
      handedOffRef.current = new Set();
      // Keep the revision fence until the material identity changes.
      // The document goes with the last watch. The editor is untouched and the
      // ordinary autosave still owns this text, so nothing is lost — and a
      // later watch starts from the server's copy rather than from a history
      // this client has been carrying around unattached.
      const replacement = new Y.Doc();
      const stale = docRef.current;
      docRef.current = replacement;
      setDoc(replacement);
      stale.destroy();
      publish({ ...current, draftId: null, phase: 'local' });
    };

    /**
     * One teacher's watch ended.
     *
     * Deliberately almost inert on this side now. It is retained only for the
     * durable snapshot a single-watcher release carries, and even that is
     * applied only when the aggregate agrees nobody is left — because a
     * snapshot handed over while another teacher is still typing would let
     * this client's autosave overwrite what they wrote.
     */
    const onWatchEnded = (event: WatchEndedEvent) => {
      const current = sessionRef.current;
      if (current.phase === 'retired') return;
      if (event.draftId !== null && event.draftId !== current.draftId) return;
      if (event.classId !== current.classId) return;
      if (watcherCountRef.current > 0) return;
      if (event.snapshot) callbacks.current.onAfterCollaborate?.(event.snapshot);
    };

    const onSynced = (event: {
      draftId: string;
      update: Uint8Array | ArrayBuffer;
      stateVector: Uint8Array | ArrayBuffer;
    }) => {
      const current = sessionRef.current;
      if (event.draftId !== current.draftId || event.draftId === discardedDraftRef.current || current.phase === 'retired') return;
      cancelSyncRef.current();
      Y.applyUpdate(docRef.current, toBytes(event.update), 'server');
      // Idempotent: Yjs updates converge, and binding is guarded on its own,
      // so a duplicated synchronization costs nothing and changes nothing.
      syncedRef.current = true;
      setRejectedDraft(null);
      bindIfReady();
      const missing = Y.encodeStateAsUpdate(
        docRef.current,
        toBytes(event.stateVector),
      );
      if (missing.byteLength > 2) {
        publisher.publish(event.draftId, missing);
      }
    };

    const onUpdated = (event: { draftId: string; update: Uint8Array }) => {
      // An update for another draft belongs to another problem's document.
      if (event.draftId !== sessionRef.current.draftId || event.draftId === discardedDraftRef.current) return;
      Y.applyUpdate(docRef.current, toBytes(event.update), 'remote');
    };

    socket.on(monitoringServerEvents.watchStarted, onWatchStarted);
    socket.on(monitoringServerEvents.watchEnded, onWatchEnded);
    receiveSummaryRef.current = onWatchSummary;
    socket.on(monitoringServerEvents.watchSummary, onWatchSummary);
    socket.on(monitoringServerEvents.studentIndicator, onIndicator);
    // A broadcast has no command identity. Once using source revisions,
    // accept only the matching command acknowledgement across A → B → A.
    const syncBroadcast = (event: Parameters<typeof onSynced>[0]) => {
      if (sourceRevisionRef.current === undefined) onSynced(event);
    };
    socket.on(monitoringServerEvents.documentSynced, syncBroadcast);
    socket.on(monitoringServerEvents.documentUpdated, onUpdated);
    socket.on(monitoringServerEvents.documentPersisted, onPersisted);
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let bindingRequest = 0;
    let bindingAttempts = 0;
    const requestBinding = () => {
      const current = sessionRef.current;
      const revision = sourceRevisionRef.current;
      if (revision === null) return;
      if (!active || !socket.connected || !academyId || !current.materialId || current.phase === 'retired') return;
      clearTimeout(retry);
      const request = ++bindingRequest;
      const generation = current.generation;
      socket.timeout(5000).emit(monitoringClientEvents.studentBindingFetch, { eventId: crypto.randomUUID(), academyId,
        classId: current.classId, materialId: current.materialId, sourceRevision: revision }, (failure: Error | null, ack: { ok: boolean; data?: unknown; code?: string }) => {
        if (!active || request !== bindingRequest || sessionRef.current.generation !== generation ||
            sourceRevisionRef.current !== revision) return;
        const parsed = watchStartedEventSchema.safeParse(ack?.data);
        if (!failure && ack?.ok && parsed.success) { bindingAttempts = 0; onWatchStarted(parsed.data, true); }
        else if ((failure || !ack?.ok) && !['MONITORING_DISABLED', 'MONITORING_ACCESS_DENIED'].includes(ack?.code ?? '') && bindingAttempts++ < 5) {
          retry = setTimeout(requestBinding, Math.min(bindingAttempts, 5) * 1000);
        }
      });
    };
    const disconnect = () => {
      cancelSyncRef.current();
      publisher.reset();
      ++bindingRequest;
      clearTimeout(retry);
      bindingAttempts = 0;
      syncedRef.current = false;
      const current = sessionRef.current;
      if (current.phase === 'bound') publish({ ...current, phase: 'syncing' });
    };
    socket.on('disconnect', disconnect);
    // Keep the authorized document and its publisher alive while another
    // tab supplies the live view. Only a loss of transport resets the queue.
    const recover = () => {
      ++bindingRequest;
      clearTimeout(retry);
      bindingAttempts = 0;
      cancelSyncRef.current();
      if (!bindingRef.current) syncedRef.current = false;
      requestBinding();
    };
    recoverBindingRef.current = recover;
    const connected = () => {
      if (sourceRevisionRef.current === undefined) requestBinding();
    };
    socket.on('connect', connected);
    requestBinding();
    return () => {
      active = false; cancelSyncRef.current(); publisher.reset(); publisherRef.current = null;
      recoverBindingRef.current = () => undefined;
      clearTimeout(retry); socket.off('connect', connected);
      socket.off('disconnect', disconnect);
      socket.off(monitoringServerEvents.watchStarted, onWatchStarted);
      socket.off(monitoringServerEvents.watchEnded, onWatchEnded);
      socket.off(monitoringServerEvents.watchSummary, onWatchSummary);
      socket.off(monitoringServerEvents.studentIndicator, onIndicator);
      socket.off(monitoringServerEvents.documentSynced, syncBroadcast);
      socket.off(monitoringServerEvents.documentUpdated, onUpdated);
      socket.off(monitoringServerEvents.documentPersisted, onPersisted);
    };
  }, [academyId, classId, materialId, projectFingerprint, report, bindIfReady, publish, socket]);

  const priorSelection = React.useRef(sourceRevision);
  React.useEffect(() => {
    const previous = priorSelection.current;
    priorSelection.current = sourceRevision;
    if (previous !== sourceRevision) recoverBindingRef.current();
  }, [sourceRevision]);

  /**
   * After a gap, ask rather than infer.
   *
   * A workspace whose transport was down cannot know which summaries it
   * missed, and an indicator rebuilt from an incomplete event stream is wrong
   * in both directions — it can claim a teacher who has left, or clear one who
   * is still reading. The reconnect therefore re-reads the authoritative
   * aggregate, and the revision guard discards it if a push happened to win
   * the race.
   */
  React.useEffect(() => {
    if (!socket || !academyId) return;
    const refetchSummary = () => {
      const current = sessionRef.current;
      if (!current.draftId || current.phase === 'retired') return;
      socket.emit(
        monitoringClientEvents.watchSummaryFetch,
        {
          eventId: crypto.randomUUID(),
          academyId,
          draftId: current.draftId,
        },
        (ack: { ok: boolean; data?: WatchSummaryEvent } | undefined) => {
          if (!ack?.ok || !ack.data) return;
          receiveSummaryRef.current(ack.data);
        },
      );
    };
    socket.on('connect', refetchSummary);
    const timer = setInterval(() => { if (socket.connected) refetchSummary(); }, 30_000);
    if (socket.connected) refetchSummary();
    return () => {
      clearInterval(timer);
      socket.off('connect', refetchSummary);
    };
  }, [academyId, socket]);

  /** Local edits leave as bounded updates while a teacher is in the room. */
  React.useEffect(() => {
    if (!socket) return;
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      const current = sessionRef.current;
      if (
        !current.draftId || !socket.connected || !syncedRef.current ||
        current.phase === 'retired' ||
        origin === 'remote' ||
        origin === 'server'
      ) {
        return;
      }
      publisherRef.current?.publish(current.draftId, update);
    };
    doc.on('update', onUpdate);
    return () => doc.off('update', onUpdate);
  }, [doc, socket]);

  React.useEffect(
    () => () => {
      bindingRef.current?.destroy();
      bindingRef.current = null;
      docRef.current.destroy();
    },
    [],
  );

  /* -------------------------------------------------------------- awareness */

  // The same hook the teacher runs, with the origins swapped: this side sends
  // the student's cursor and mouse, and renders the teacher's.
  //
  // The teacher's arrow fades three seconds after it stops moving. The student
  // is working, not supervising, and an arrow parked over their code says
  // somebody is following along when nobody may be.
  const draftId = selected && session.classId === classId && session.materialId === materialId
    ? session.draftId : null;
  const { peers, remote, announce } = useAwareness({
    draftId,
    sourceRevision: sourceRevision ?? undefined,
    peerOrigin: 'TEACHER',
    remoteCursor: expiresWhenIdle,
    remotePointer: expiresWhenIdle,
    socket,
    statementWidth: statementWidth ?? null,
  });
  React.useEffect(() => {
    announceRef.current = announce;
  }, [announce]);

  const [editor, setEditor] = React.useState<MonacoCodeEditor | null>(null);
  /**
   * Activity, whether or not anybody is watching.
   *
   * Deliberately outside the `draftId` gate below. A student arrowing through
   * their code is working, and until this was split out that only counted once
   * a teacher had already opened them — so the roster reported different
   * things about identical behaviour depending on who was looking.
   */
  React.useEffect(() => {
    if (!editor) return;
    const cursorListener = editor.onDidChangeCursorSelection(markActive);
    const contentListener = editor.onDidChangeModelContent(markActive);
    return () => {
      cursorListener.dispose();
      contentListener.dispose();
    };
  }, [editor, markActive]);

  /* ---------------------------------------------------------------- terminal */

  // The live terminal mirror. It publishes only while a draft room exists, so
  // an unwatched student's runs stay entirely local.
  useTerminalMirrorPublisher({
    draftId,
    sourceRevision: sourceRevision ?? undefined,
    readTranscript: terminal.readTranscript,
    socket,
    subscribeTerminal: terminal.subscribeTerminal,
  });

  /* -------------------------------------------------------------- publishing */

  const publishRun = React.useCallback(
    (run: {
      clientRunId: string;
      lifecycle: 'STARTED' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
      sampleCount: number;
      passedCount: number;
      output: string;
    }) => {
      markActive();
      if (!socket?.connected || !draftId || sourceRevision !== sourceRevisionRef.current) return;
      socket.emit(monitoringClientEvents.runActivity, {
        draftId, sourceRevision,
        ...run,
        // Bounded before it leaves: the teacher needs the shape of the output,
        // not a megabyte of it.
        output: run.output.slice(0, 4_000),
        at: new Date().toISOString(),
      });
    },
    [draftId, markActive, socket, sourceRevision],
  );

  const publishResult = React.useCallback(
    (submissionId: string) => {
      if (!socket?.connected || !draftId || sourceRevision !== sourceRevisionRef.current) return;
      // An id only. The server reads the verdict back and decides what the
      // teacher is told about it.
      socket.emit(monitoringClientEvents.resultPublish, { draftId, submissionId, sourceRevision });
    },
    [draftId, socket, sourceRevision],
  );

  return {
    /**
     * Whether a shared document exists right now.
     *
     * The same condition that gates awareness publishing, exposed so the
     * statement can switch onto its fixed canvas for exactly as long as there
     * is a peer to share coordinates with — and not one render longer.
     */
    collaborating: session.draftId !== null,
    editRejected: !!draftId && rejectedDraft === draftId,
    boundDraftId: session.phase === 'bound' && state === 'live' ? draftId : null,
    phase: session.phase,
    indicator:
      indicator !== 'NONE' && state === 'reconnecting' ? 'RECONNECTING' : indicator,
    markActive,
    publishResult,
    publishRun,
    /** The teacher's mouse, for the page to draw over its own panes. */
    remote,
    /**
     * Every teacher currently pointing at this workspace.
     *
     * Plural because five of them can be, and each has an arrow of their own.
     * The single `remote` above is the first of these, kept for the caret —
     * Monaco draws one remote caret, and a student being helped is being
     * helped by whoever is typing.
     */
    peers,
    /** Source identity is valid only for the synchronized, currently displayed session. */
    pointerMaterialId: selected && state === 'live' && session.phase === 'bound' && session.classId === classId &&
      session.materialId === materialId ? session.materialId : null,
    /** Handed to the editor so collaboration can bind to the live model. */
    registerEditor: React.useCallback(
      (instance: MonacoCodeEditor, host?: BundleHost) => {
        editorRef.current = instance;
        // Only a real bundle host binds as files; anything else is one model.
        bundleHostRef.current = host && typeof host.apply === 'function' && typeof host.read === 'function' ? host : null;
        setEditor(instance);
        // The snapshot may already be here: whichever arrived second binds.
        bindIfReady();
      },
      [bindIfReady],
    ),
    /**
     * Detaches this exercise's collaboration before its editor is reused.
     *
     * The workspace calls this as part of committing a transition, ahead of
     * writing the destination's code into the model that is still bound to
     * this problem's document.
     */
    retire,
    /**
     * A deliberate whole-buffer replacement — Reset — routed through the
     * document rather than around it, so a watching teacher's editor and the
     * server's copy follow rather than diverge.
     */
    replaceDocument: React.useCallback((text: string) => {
      bindingRef.current?.replace(text);
    }, []),
    /**
     * Shared with the feedback thread, which listens on the same connection.
     *
     * Exposed rather than opened twice: `useMonitoringSocket` creates a socket
     * per call, and a second one would join the student's rooms again and
     * double every event the page receives.
     */
    socket,
  };
}

function toBytes(value: Uint8Array | ArrayBuffer): Uint8Array {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}
