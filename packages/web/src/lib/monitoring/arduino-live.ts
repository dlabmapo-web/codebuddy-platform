'use client';

import { arduinoChangedSchema, arduinoRequestSchema, monitoringClientEvents, monitoringServerEvents, type ArduinoState } from '@cove/shared';
import * as React from 'react';
import type { Socket } from 'socket.io-client';
import type { LiveWorkspaceSession } from './use-live-workspace';

export type ArduinoWatch = { socket: Socket | null; draftId: string | null };
const sequences = new WeakMap<Socket, number>();

// A snapshot supersedes all earlier frames, including any dropped during a burst.
export function usePublishArduino(watch: ArduinoWatch | undefined, state: ArduinoState) {
  const socket = watch?.socket;
  const draftId = watch?.draftId;
  const latest = React.useRef(state);
  const schedule = React.useRef<(() => void) | null>(null);
  const signature = JSON.stringify(state);
  React.useLayoutEffect(() => { latest.current = state; }, [state]);
  React.useEffect(() => {
    if (!socket || !draftId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function send(requestId?: string) {
      if (!socket?.connected) return;
      const sequence = (sequences.get(socket) ?? 0) + 1;
      sequences.set(socket, sequence);
      socket.emit(monitoringClientEvents.arduinoStatus, { draftId, sequence, state: latest.current, requestId });
    }
    const request = (payload: unknown) => {
      const parsed = arduinoRequestSchema.safeParse(payload);
      if (parsed.success && parsed.data.draftId === draftId) send(parsed.data.requestId);
    };
    schedule.current = () => {
      timer ??= setTimeout(() => { timer = undefined; send(); }, 120);
    };
    socket.on(monitoringServerEvents.arduinoRequest, request);
    schedule.current();
    return () => {
      clearTimeout(timer);
      schedule.current = null;
      socket.off(monitoringServerEvents.arduinoRequest, request);
    };
  }, [socket, draftId]);
  React.useEffect(() => { schedule.current?.(); }, [signature]);
}

export function useArduinoStatus(socket: Socket | null, session: LiveWorkspaceSession | null, source: string | null, fingerprint?: string) {
  const [frame, setFrame] = React.useState<{ key: string; state: ArduinoState } | null>(null);
  const { draftId, sessionId, generation, visitId } = session ?? {};
  const key = [draftId, sessionId, generation, visitId, source, fingerprint].join('/');
  if (frame && frame.key !== key) setFrame(null);
  React.useEffect(() => {
    if (!socket || !draftId || !source || !fingerprint) return;
    const requestId = crypto.randomUUID();
    let sequence = -1;
    const receive = (payload: unknown) => {
      const parsed = arduinoChangedSchema.safeParse(payload);
      if (!parsed.success) return;
      const event = parsed.data;
      if (event.draftId !== draftId || event.source !== source || event.state.fingerprint !== fingerprint ||
        event.identity.visitId !== visitId || event.identity.sessionId !== sessionId || event.identity.generation !== generation ||
        (event.requestId && event.requestId !== requestId) || event.sequence <= sequence) return;
      sequence = event.sequence;
      setFrame({ key, state: event.state });
    };
    socket.on(monitoringServerEvents.arduinoChanged, receive);
    socket.emit(monitoringClientEvents.arduinoResync, { draftId, requestId, identity: { sessionId, generation, visitId } });
    return () => { socket.off(monitoringServerEvents.arduinoChanged, receive); };
  }, [socket, draftId, source, fingerprint, key, sessionId, generation, visitId]);
  return frame?.key === key ? frame.state : null;
}
