import type { MonitoringAckResult } from './types';

/** Command-local retries: never apply global retries to unacknowledged awareness. */
export function retryMonitoringCommand<T>({
  send,
  onResult,
  onRetry,
  retryUnavailableStudent = false,
  keepRetrying = false,
}: {
  send: (ack: (result: MonitoringAckResult<T>) => void) => void;
  onResult: (result: MonitoringAckResult<T>) => void;
  onRetry: (result: MonitoringAckResult<T>) => void;
  /** Watch-start only: a material transition can temporarily have no code target. */
  retryUnavailableStudent?: boolean;
  /** Keep an open, authorized watch recoverable through a prolonged service outage. */
  keepRetrying?: boolean;
}): () => void {
  let cancelled = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    if (cancelled) return;
    const current = ++attempt;
    let settled = false;
    const finish = (ack: MonitoringAckResult<T>) => {
      if (cancelled || settled || current !== attempt) return;
      settled = true;
      clearTimeout(timer);
      const unavailable = !ack || (!ack.ok && (ack.code === 'MONITORING_REALTIME_UNAVAILABLE' || ack.code === 'RATE_LIMITED'));
      const noStudent = retryUnavailableStudent && ack && !ack.ok && ack.code === 'MONITORING_STUDENT_UNAVAILABLE';
      if ((unavailable && (keepRetrying || attempt < 4)) || (noStudent && attempt < 4)) {
        onRetry(ack);
        timer = setTimeout(run, Math.min(30_000, 1_000 * 2 ** Math.min(attempt - 1, 5)));
      } else {
        onResult(ack);
      }
    };
    timer = setTimeout(() => finish(undefined), 8_000);
    send(finish);
  };
  run();
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
