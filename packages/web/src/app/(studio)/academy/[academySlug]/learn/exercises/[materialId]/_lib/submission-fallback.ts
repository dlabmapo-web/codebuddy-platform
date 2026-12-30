export type SubmissionFallback = {
  /** The stream delivered something: the quiet time starts again. */
  touch(): void;
  /** The stream is gone for good. */
  lost(): void;
  cancel(): void;
};

const EVERY_MS = 10_000;
const AFTER_LOSS_MS = 2_000;
const FAST_READS = 24;
const SLOW_EVERY_MS = 30_000;
const MAX_READS = FAST_READS + 12;

/**
 * Reads the submission while its stream is quiet or gone. It never submits
 * again. After four minutes, slow down to cover long queues and five-minute
 * programs. A hidden tab reads nothing. On return it catches up once.
 */
export function createSubmissionFallback(read: (last: boolean) => void, quietMs: number): SubmissionFallback {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dueAt = 0;
  let stopped = false;
  let reads = 0;
  const clear = () => { if (timer) clearTimeout(timer); timer = null; };
  const wait = () => {
    clear();
    if (stopped || document.hidden) return;
    timer = setTimeout(() => {
      timer = null; reads++;
      read(reads === MAX_READS);
      schedule(reads < FAST_READS ? EVERY_MS : SLOW_EVERY_MS);
    }, Math.max(0, dueAt - Date.now()));
  };
  const cancel = () => { stopped = true; clear(); document.removeEventListener('visibilitychange', wait); };
  const schedule = (after: number) => {
    if (reads >= MAX_READS) cancel();
    dueAt = Date.now() + after;
    wait();
  };
  document.addEventListener('visibilitychange', wait);
  return { touch: () => schedule(quietMs), lost: () => schedule(AFTER_LOSS_MS), cancel };
}
