import { monitoringClientEvents, monitoringLimits } from '@cove/shared';
import type { Socket } from 'socket.io-client';
import { mergeUpdates } from 'yjs';

import type { MonitoringAckResult } from './types';

/** Send edits immediately. If delivery stalls, retain and combine missing Yjs operations. */
export function createStudentDocumentPublisher(socket: Socket, isCurrent: (draftId: string) => boolean, projectFingerprint?: string, onRejected?: () => void) {
  let draft: string | null = null;
  let generation = 0;
  let queue: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;
  let delay = 300; // One token in the gateway's 240 updates/minute bucket.

  function reset() {
    generation++;
    draft = null;
    clearTimeout(timer);
    timer = undefined;
    queue = [];
    sending = false;
    delay = 300;
  }

  function drain(draftId: string) {
    if (sending || timer !== undefined || !queue.length) return;
    if (!socket.connected || !isCurrent(draftId)) { reset(); return; }
    let bytes = queue[0]!.byteLength;
    let count = 1;
    while (count < queue.length && bytes + queue[count]!.byteLength <= monitoringLimits.documentUpdateMaxBytes) {
      bytes += queue[count++]!.byteLength;
    }
    const batch = queue.splice(0, count);
    const update = batch.length === 1 ? batch[0]! : mergeUpdates(batch);
    const attempt = generation;
    sending = true;
    // One request per student at a time. Keystrokes that arrive before its
    // acknowledgement travel together immediately after it succeeds.
    socket.timeout(5_000).emit(monitoringClientEvents.documentUpdate,
      { eventId: crypto.randomUUID(), draftId, update, projectFingerprint }, (error: Error | null, ack?: MonitoringAckResult<{ applied: true }>) => {
        if (generation !== attempt) return;
        sending = false;
        if (!socket.connected || !isCurrent(draftId)) { reset(); return; }
        if (error || !ack || (!ack.ok && (ack.code === 'RATE_LIMITED' || ack.code === 'MONITORING_REALTIME_UNAVAILABLE'))) {
          queue.unshift(update);
          timer = setTimeout(() => { timer = undefined; drain(draftId); }, delay);
          delay = Math.min(delay * 2, 3_000);
          return;
        }
        if (!ack.ok) {
          reset();
          if (projectFingerprint) onRejected?.();
          return;
        }
        delay = 300;
        drain(draftId);
      });
  }

  function publish(draftId: string, update: Uint8Array) {
    if (!socket.connected || !isCurrent(draftId)) return;
    if (draft !== draftId) { reset(); draft = draftId; }
    queue.push(update);
    drain(draftId);
  }
  return { publish, reset };
}
