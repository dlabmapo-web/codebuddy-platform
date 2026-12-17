'use client';
import * as React from 'react';
import { observationEvents, observationVersion, observationSnapshotSchema, observationAwarenessEventSchema, type ObservationAwarenessEvent, type ObservationWork, observationAccessEnded, type ObservationSnapshot } from '@cove/shared';
import { useMonitoringSocket } from './use-monitoring-socket';

export function useObservationWatch(scope: { academyId: string; classId: string; membershipId: string }) {
  const { academyId, classId, membershipId } = scope;
  const { socket, state, report } = useMonitoringSocket({ classId: scope.classId, studentMembershipId: scope.membershipId }, { channel: 'observation' });
  const [snapshot, setSnapshot] = React.useState<ObservationSnapshot | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const scopeKey = `${academyId}:${classId}:${membershipId}`;
  const [lastWork, setLastWork] = React.useState<{ scope: string; work: Record<string, ObservationWork> }>({ scope: scopeKey, work: {} });
  const [awareness, setAwareness] = React.useState<ObservationAwarenessEvent | null>(null);
  const session = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!socket) return;
    const scope = { academyId, classId, membershipId };
    session.current ??= crypto.randomUUID();
    let active = true;
    let accessEnded = false;
    let attempts = 0;
    let request = 0;
    let sequence = -1;
    let sourceRevision = 0;
    let latest: ObservationSnapshot | null = null;
    let awarenessSource = ''; let awarenessSequence = -1;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const accept = (data: unknown) => {
      const parsed = observationSnapshotSchema.safeParse(data);
      if (!active || accessEnded || !parsed.success || parsed.data.academyId !== scope.academyId ||
        parsed.data.classId !== scope.classId || parsed.data.membershipId !== scope.membershipId) return false;
      const next = parsed.data;
      const revision = next.sourceRevision ?? 0;
      const leaving = next.state === 'OFFLINE' || next.state === 'RECONNECTING';
      if (next.sequence <= sequence || (!leaving && revision < sourceRevision)) return true;
      if (revision && revision < sourceRevision) return true;
      if (next.work && latest?.work && next.materialId === latest.materialId &&
          next.source === latest.source && next.sourceRevision === latest.sourceRevision &&
          next.revision < latest.revision) return true;
      if (revision > sourceRevision) {
        awarenessSource = '';
        awarenessSequence = -1;
        sourceRevision = revision;
      }
      latest = next;
      sequence = next.sequence;
      setSnapshot(parsed.data);
      setAwareness(previous => previous?.sourceRevision === next.sourceRevision &&
        previous?.source === parsed.data.source && previous?.materialId === parsed.data.materialId &&
        parsed.data.state !== 'OFFLINE' && parsed.data.state !== 'RECONNECTING' ? previous : null);
      if (parsed.data.materialId && parsed.data.work) {
        const id = parsed.data.materialId; const work = parsed.data.work;
        setLastWork(previous => {
          const entries = Object.entries(previous.scope === scopeKey ? previous.work : {}).filter(([key]) => key !== id).slice(-4);
          return { scope: scopeKey, work: { ...Object.fromEntries(entries), [id]: work } };
        });
      }
      return true;
    };
    const start = () => {
      if (!active || accessEnded || !socket.connected) return;
      const current = ++request;
      sequence = -1;
      clearTimeout(retry);
      setError(null);
      socket.timeout(10000).emit(observationEvents.start, { ...scope, sessionId: session.current, version: observationVersion },
        (failure: Error | null, reply: { ok: boolean; code?: string; snapshot?: unknown }) => {
          if (!active || accessEnded || current !== request) return;
          if (!failure && reply?.ok && accept(reply.snapshot)) { attempts = 0; report({ type: 'synchronized' }); }
          else {
            setError(reply?.code ?? 'MONITORING_REALTIME_UNAVAILABLE');
            const denied = observationAccessEnded(reply?.code);
            if (denied) { accessEnded = true; setSnapshot(null); setAwareness(null); setLastWork({ scope: scopeKey, work: {} }); }
            report({ type: denied ? 'revoked' : 'degraded' });
            if (!denied && socket.connected) retry = setTimeout(start, Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5)));
          }
        });
    };
    const revoked = (event: { classId?: string; studentMembershipId?: string | null }) => {
      if (event.classId !== scope.classId || (event.studentMembershipId && event.studentMembershipId !== scope.membershipId)) return;
      accessEnded = true; clearTimeout(retry);
      setSnapshot(null); setAwareness(null); setLastWork({ scope: scopeKey, work: {} }); setError('MONITORING_ACCESS_DENIED'); report({ type: 'revoked' });
    };
    const resync = (event: { classId?: string; membershipId?: string }) => {
      if (event.classId !== classId || event.membershipId !== membershipId) return;
      report({ type: 'recovery_failed' }); start();
    };
    const receiveAwareness = (data: unknown) => {
      const parsed = observationAwarenessEventSchema.safeParse(data);
      if (!active || accessEnded || !parsed.success) return;
      const next = parsed.data;
      if (sourceRevision && (next.sourceRevision !== sourceRevision || next.source !== latest?.source ||
          next.materialId !== latest?.materialId || latest.state === 'OFFLINE' || latest.state === 'RECONNECTING')) return;
      if (next.academyId !== academyId || next.classId !== classId || next.membershipId !== membershipId ||
        Date.now() - next.sentAt > 5000 || (awarenessSource === next.source && next.sequence <= awarenessSequence)) return;
      awarenessSource = next.source; awarenessSequence = next.sequence;
      // Like the coding monitor, the student's last position stays until an
      // explicit clear or the source/session lifecycle ends. Idle is not leave.
      setAwareness(next);
    };
    const clearAwareness = () => { ++request; clearTimeout(retry); awarenessSource = ''; awarenessSequence = -1; setAwareness(null); };
    socket.on(observationEvents.awareness, receiveAwareness);
    socket.on('disconnect', clearAwareness);
    socket.on('connect', start);
    socket.on(observationEvents.snapshot, accept);
    socket.on('access.revoked', revoked);
    socket.on(observationEvents.resync, resync);
    if (socket.connected) start();
    return () => {
      active = false; clearTimeout(retry); socket.off(observationEvents.awareness, receiveAwareness); socket.off('disconnect', clearAwareness); socket.off('connect', start); socket.off(observationEvents.snapshot, accept); socket.off('access.revoked', revoked);
      socket.off(observationEvents.resync, resync);
      socket.emit(observationEvents.stop);
    };
  }, [socket, academyId, classId, membershipId, scopeKey, report]);
  return { socket, snapshot, state, error, lastWork: lastWork.scope === scopeKey && state !== 'revoked' ? lastWork.work : {}, awareness: state === 'live' && snapshot?.state !== 'OFFLINE' && snapshot?.state !== 'RECONNECTING' && awareness?.sourceRevision === snapshot?.sourceRevision && awareness?.source === snapshot?.source && awareness?.materialId === snapshot?.materialId ? awareness : null };
}
