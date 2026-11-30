import { monitoringClientEvents, monitoringLimits } from '@cove/shared';
import type { Socket } from 'socket.io-client';
import { mergeUpdates } from 'yjs';

import type { MonitoringAckResult } from './types';

/** Send edits immediately. If delivery stalls, retain and combine missing Yjs operations. */
export function createStudentDocumentPublisher(socket: Socket, isCurrent: (draftId: string) => boolean) {
  let draft: string | null = null;
  let generation = 0;
  let queue: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let replaying = false;
  let delay = 300; // One token in the gateway's 240 updates/minute bucket.

  function reset() {
    generation++;
    draft = null;
    clearTimeout(timer);
    timer = undefined;
    queue = [];
    replaying = false;
    delay = 300;
  }

  function schedule(draftId: string) {
    if (timer !== undefined || replaying || !queue.length) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (!socket.connected || !isCurrent(draftId)) { reset(); return; }
      let size = queue[0]!.byteLength;
      let count = 1;
      while (count < queue.length && size + queue[count]!.byteLength <= monitoringLimits.documentUpdateMaxBytes) {
        size += queue[count++]!.byteLength;
      }
      const batch = queue.splice(0, count);
      replaying = true;
      send(draftId, batch.length === 1 ? batch[0]! : mergeUpdates(batch), true);
    }, delay);
  }

  function send(draftId: string, update: Uint8Array, replay: boolean) {
    const attempt = generation;
    socket.timeout(5_000).emit(monitoringClientEvents.documentUpdate,
      { eventId: crypto.randomUUID(), draftId, update }, (error: Error | null, ack?: MonitoringAckResult<{ applied: true }>) => {
        if (generation !== attempt || !socket.connected || !isCurrent(draftId)) return;
        if (replay) replaying = false;
        if (error || !ack || (!ack.ok && (ack.code === 'RATE_LIMITED' || ack.code === 'MONITORING_REALTIME_UNAVAILABLE'))) {
          queue.push(update);
          if (replay) delay = Math.min(delay * 2, 3_000);
        } else if (ack.ok && replay) delay = 300;
        schedule(draftId);
      });
  }

  function publish(draftId: string, update: Uint8Array) {
    if (!socket.connected || !isCurrent(draftId)) return;
    if (draft !== draftId) { reset(); draft = draftId; }
    if (timer !== undefined || replaying) queue.push(update);
    else send(draftId, update, false);
  }
  return { publish, reset };
}
