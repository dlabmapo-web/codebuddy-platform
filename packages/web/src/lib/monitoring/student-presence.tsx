'use client';

import {
  monitoringClientEvents,
  monitoringProtocolVersion,
  monitoringTiming,
  monitoringServerEvents,
  studentSourceChangedSchema,
  type StudentSourceChanged,
  type PresencePublishPayload,
  shouldPublishActivity,
  observationEvents,
  type ObservationWork,
} from '@cove/shared';
import * as React from 'react';
import type { Socket } from 'socket.io-client';
import { useLayoutTranslation } from '@/i18n';

import type {
  ConnectionEvent,
  MonitoringConnectionState,
} from './connection';
import {
  LEARNING_ACTIVITY_EVENTS,
  isPlayingMedia,
} from './student-activity';
import { useMonitoringSocket } from './use-monitoring-socket';

type OpenMaterial = {
  materialId: string | null;
  courseId: string;
  classId: string;
};

type PresenceReason = NonNullable<PresencePublishPayload['reason']>;

type StudentPresence = {
  /** A decision is valid only for this connection and the selected material. */
  source: StudentSourceChanged | null;
  /**
   * The student's one academy-scoped realtime connection.
   *
   * Collaboration consumers attach to this same socket so the private room
   * joined by presence is also the room on which they hear watch events.
   */
  socket: Socket | null;
  /**
   * Which academy this student's connection belongs to.
   *
   * Exposed so a collaboration consumer can address a server command that
   * needs the academy — re-reading the aggregate watch summary after a
   * reconnect — without opening a second socket or threading the id through
   * every page that renders a workspace.
   */
  academyId: string | null;
  state: MonitoringConnectionState;
  report: (event: ConnectionEvent) => void;
  /**
   * What the student has open, for as long as the page holding it is mounted.
   * Null everywhere else, which is what the roster reads as Online.
   */
  setOpenMaterial: (material: OpenMaterial | null) => (() => void) | void;
  publishObservation: (materialId: string, work: ObservationWork) => void;
  watching: boolean;
  /** Any real interaction. A heartbeat on its own is not activity. */
  markActive: () => void;
};

/**
 * A no-op rather than a thrown error. Presence is ambient: a page that renders
 * outside the provider — a teacher's, or a student's before the layout has
 * resolved their role — should go on working silently rather than crash over a
 * signal it was never going to send.
 */
const noop: StudentPresence = {
  source: null,
  watching: false,
  publishObservation: () => undefined,
  socket: null,
  academyId: null,
  state: 'connecting',
  report: () => undefined,
  setOpenMaterial: () => undefined,
  markActive: () => undefined,
};

/**
 * Handed out as a store that never changes itself. The connection opens while
 * the page's own code is still downloading, and a changed context value above
 * a page in that state makes React drop the lesson the server already drew and
 * draw it again. Only the components that read the presence follow the store.
 */
function createPresenceStore(initial: StudentPresence) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    initial: () => initial,
    get: () => current,
    set: (next: StudentPresence) => {
      if (next === current) return;
      current = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

const StudentPresenceContext = React.createContext(createPresenceStore(noop));

export function useStudentPresence(): StudentPresence {
  const store = React.useContext(StudentPresenceContext);
  return React.useSyncExternalStore(store.subscribe, store.get, store.initial);
}

/**
 * The student's presence, published for as long as they are in this academy.
 *
 * Mounted once per tab by the academy layout. All tabs report their location,
 * but only the connection chosen by the server publishes live work.
 *
 * It reports; it never decides. The server reads these signals and derives the
 * state, which is what stops a modified client from calling itself Solving
 * forever.
 */
export function StudentPresenceProvider({
  academyId,
  children,
}: {
  academyId: string;
  children: React.ReactNode;
}) {
  const { socket, state, report } = useMonitoringSocket();
  const [source, setSource] = React.useState<StudentSourceChanged | null>(null);
  const sourceRef = React.useRef<StudentSourceChanged | null>(null);
  const sequenceRef = React.useRef(0);
  const [watching, setWatching] = React.useState(false);
  const [refreshRequired, setRefreshRequired] = React.useState(false);
  const workRef = React.useRef<{ materialId: string; work: ObservationWork; dirty: boolean } | null>(null);
  const revisionRef = React.useRef(0);
  const ownerRef = React.useRef<symbol | null>(null);
  const indicatorRevisionRef = React.useRef(-1);
  const publishObservation = React.useCallback((materialId: string, work: ObservationWork) => {
    const previous = workRef.current;
    if (previous?.materialId === materialId && JSON.stringify(previous.work) === JSON.stringify(work)) return;
    workRef.current = { materialId, work, dirty: true };
  }, []);
  const materialRef = React.useRef<OpenMaterial | null>(null);
  const activeRef = React.useRef(false);
  const pageHiddenRef = React.useRef(false);
  const lastPublishedAtRef = React.useRef<number | null>(null);
  const publishRef = React.useRef<(reason: PresenceReason) => void>(() => undefined);

  const markActive = React.useCallback(() => {
    if (document.hidden || pageHiddenRef.current) return;
    activeRef.current = true;
    // Straight out rather than on the next beat, so Solving lands within
    // seconds of the keystroke that earned it. The floor keeps continuous
    // typing and a moving pointer down to one frame per interval.
    if (shouldPublishActivity(lastPublishedAtRef.current, Date.now())) {
      publishRef.current('state');
    }
  }, []);

  const closeActivity = React.useCallback(() => {
    activeRef.current = false;
    // A stop signal is never throttled: leaving a tab or pausing a lesson must
    // close the server's interval before another cadence can be billed.
    publishRef.current('state');
  }, []);

  const setOpenMaterial = React.useCallback(
    (material: OpenMaterial | null) => {
      const owner = Symbol();
      ownerRef.current = owner;
      const previous = materialRef.current;
      materialRef.current = material;
      if (workRef.current && workRef.current.materialId !== material?.materialId) workRef.current = null;
      // Opening or leaving an exercise moves the student between Solving and
      // Online, so it goes out immediately rather than waiting for a beat.
      if (
        previous?.materialId !== material?.materialId ||
        previous?.courseId !== material?.courseId ||
        previous?.classId !== material?.classId
      ) {
        publishRef.current('state');
      }
      return () => {
        if (ownerRef.current !== owner) return;
        // React runs the previous effect's cleanup before the next material
        // registers. Do not report a synthetic trip through the dashboard.
        queueMicrotask(() => {
          if (ownerRef.current !== owner) return;
          materialRef.current = null;
          workRef.current = null;
          publishRef.current('state');
        });
      };
    },
    [],
  );

  React.useEffect(() => {
    if (!socket) return;

    let disposed = false;
    let incompatible = false;
    let connectedOnce = false;
    let queued: PresenceReason | null = null;
    let lastIntent: number | null = null;
    const hidden = () => pageHiddenRef.current || document.hidden;
    const publish = (reason: PresenceReason) => {
      if (!socket.connected || disposed || incompatible) return;
      const visible = !hidden();
      const focused = visible && document.hasFocus();
      lastPublishedAtRef.current = Date.now();
      socket.emit(monitoringClientEvents.presencePublish, {
        protocolVersion: monitoringProtocolVersion,
        academyId,
        materialId: materialRef.current?.materialId ?? null,
        courseId: materialRef.current?.courseId ?? null,
        classId: materialRef.current?.classId ?? null,
        visibility: visible ? 'VISIBLE' : 'HIDDEN',
        focused,
        reason: !focused && (reason === 'focus' || reason === 'input') ? 'state' : reason,
        sequence: ++sequenceRef.current,
        active: visible && activeRef.current,
      });
      activeRef.current = false;
      if (workRef.current && reason === 'heartbeat') workRef.current.dirty = true;
    };
    publishRef.current = publish;

    // Read the settled browser state once for each burst of focus/visibility
    // events. A focus event is intent. A reconnect or an idle beat isn't.
    const schedule = (reason: PresenceReason) => {
      if (queued) {
        if (reason === 'focus') queued = reason;
        return;
      }
      queued = reason;
      queueMicrotask(() => {
        const reason = queued;
        queued = null;
        if (reason) publish(reason);
      });
    };
    const onFocus = () => schedule('focus');
    const onVisibility = () => {
      if (hidden()) activeRef.current = false;
      schedule('state');
    };
    const onPageHide = () => {
      pageHiddenRef.current = true;
      activeRef.current = false;
      queued = null;
      publish('state');
    };
    const onPageShow = () => {
      pageHiddenRef.current = false;
      schedule('state');
    };
    const onActivity = (event: Event) => {
      if (hidden()) return;
      // Scroll, mouse drift and editor callbacks can be programmatic. Only
      // direct input in a focused window can take over from another tab.
      if (event.type !== 'pointermove' && event.type !== 'scroll' && document.hasFocus() &&
          shouldPublishActivity(lastIntent, Date.now())) {
        lastIntent = Date.now();
        activeRef.current = true;
        if (!sourceRef.current?.selected || shouldPublishActivity(lastPublishedAtRef.current, lastIntent)) {
          publish('input');
        }
      } else markActive();
    };
    const onVideoProgress = (event: Event) => {
      const video = event.target;
      if (!(video instanceof HTMLMediaElement)) return;
      if (isPlayingMedia(video)) markActive();
    };
    const onVideoStop = (event: Event) => {
      if (event.target instanceof HTMLMediaElement) closeActivity();
    };

    // Presence describes this connection. Send only the current material and
    // activity on rejoin, including changes made during the interruption.
    const onConnect = () => {
      publish(connectedOnce ? 'reconnect' : 'initial');
      connectedOnce = true;
    };
    const timer = setInterval(() => publish('heartbeat'), monitoringTiming.presenceHeartbeatMs);
    const publishWork = () => {
      const entry = workRef.current;
      const material = materialRef.current;
      const decision = sourceRef.current;
      if (!socket.connected || !entry?.dirty || !material?.classId || entry.materialId !== material.materialId ||
          !decision?.selected || decision.classId !== material.classId || decision.materialId !== material.materialId) return;
      socket.timeout(5000).emit(observationEvents.publish, { academyId, classId: material.classId, materialId: entry.materialId,
        sourceRevision: decision.sourceRevision, revision: ++revisionRef.current, work: entry.work },
        (failure: Error | null, accepted: boolean) => {
          if (!failure && accepted && workRef.current === entry && sourceRef.current === decision) entry.dirty = false;
        });
    };
    const requestWork = () => { if (workRef.current) workRef.current.dirty = true; publishWork(); };
    const onIndicator = (event: { watching: boolean; revision: number }) => {
      if (!Number.isSafeInteger(event.revision) || event.revision <= indicatorRevisionRef.current) return;
      indicatorRevisionRef.current = event.revision;
      setWatching(event.watching === true);
    };
    const onSource = (data: unknown) => {
      const parsed = studentSourceChangedSchema.safeParse(data);
      if (!socket.connected || incompatible || !parsed.success) return;
      const next = parsed.data;
      const previous = sourceRef.current;
      if (previous && previous.sourceRevision >= next.sourceRevision) return;
      sourceRef.current = next;
      setSource(next);
      if (next.selected) {
        requestWork();
      } else {
        activeRef.current = false;
      }
    };
    const disconnected = () => {
      sourceRef.current = null;
      setSource(null);
      setWatching(false);
      activeRef.current = false;
    };
    // A fallback after a different tab disconnects is reauthorized from
    // this tab's current location, even if its last beat was lost.
    const confirmLocation = () => publish('state');
    const requireRefresh = () => {
      // A protocol upgrade must never force a reload over an unsaved edit.
      incompatible = true;
      disconnected();
      setRefreshRequired(true);
    };
    socket.on(monitoringServerEvents.protocolRefreshRequired, requireRefresh);
    socket.on(monitoringServerEvents.sourceRequested, confirmLocation);
    socket.on(monitoringServerEvents.sourceChanged, onSource);
    socket.on('connect', onConnect);
    if (socket.connected) onConnect();
    socket.on(observationEvents.request, requestWork);
    socket.on(observationEvents.indicator, onIndicator);
    socket.on('disconnect', disconnected);
    const workTimer = setInterval(publishWork, 500);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    for (const type of LEARNING_ACTIVITY_EVENTS) {
      globalThis.addEventListener(type, onActivity, {
        capture: true,
        passive: true,
      });
    }
    // Media events do not bubble consistently, so delegation uses capture.
    globalThis.document?.addEventListener('playing', onVideoProgress, true);
    globalThis.document?.addEventListener('timeupdate', onVideoProgress, true);
    globalThis.document?.addEventListener('pause', onVideoStop, true);
    globalThis.document?.addEventListener('ended', onVideoStop, true);
    return () => {
      clearInterval(timer);
      clearInterval(workTimer);
      socket.off(observationEvents.request, requestWork);
      socket.off(observationEvents.indicator, onIndicator);
      socket.off('disconnect', disconnected);
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      socket.off(monitoringServerEvents.protocolRefreshRequired, requireRefresh);
      socket.off(monitoringServerEvents.sourceRequested, confirmLocation);
      socket.off(monitoringServerEvents.sourceChanged, onSource);
      for (const type of LEARNING_ACTIVITY_EVENTS) {
        globalThis.removeEventListener(type, onActivity, { capture: true });
      }
      globalThis.document?.removeEventListener('playing', onVideoProgress, true);
      globalThis.document?.removeEventListener('timeupdate', onVideoProgress, true);
      globalThis.document?.removeEventListener('pause', onVideoStop, true);
      globalThis.document?.removeEventListener('ended', onVideoStop, true);
      socket.off('connect', onConnect);
      publishRef.current = () => undefined;
    };
  }, [academyId, closeActivity, markActive, socket]);

  const value = React.useMemo(
    () => ({ academyId, markActive, report, setOpenMaterial, socket, state, watching, publishObservation, source }),
    [academyId, markActive, report, setOpenMaterial, socket, state, watching, publishObservation, source],
  );

  // The value only carries callbacks that use refs later; none is read here.
  // eslint-disable-next-line react-hooks/refs
  const [store] = React.useState(() => createPresenceStore(value));
  React.useLayoutEffect(() => { store.set(value); }, [store, value]);

  return (
    <StudentPresenceContext.Provider value={store}>
      {children}
      {refreshRequired ? <MonitoringRefreshNotice /> : null}
    </StudentPresenceContext.Provider>
  );
}

function MonitoringRefreshNotice() {
  const { t } = useLayoutTranslation('errors');
  return (
    <div role="alert" className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-warning bg-card px-4 py-3 text-sm text-ink shadow">
      {t('MONITORING_REFRESH_REQUIRED')}
    </div>
  );
}
