import { ResourceBank, type Lane } from "@cove/grading-runtime";
import type { NativeAnyRuntimeDescriptor, NativeNodeResources } from "@cove/shared";

type Reservation = ReturnType<ResourceBank["acquire"]>;
type Engine = NativeAnyRuntimeDescriptor["engine"];

/** Slot time after which a submission is long, and the least a long one keeps a slot from another long one. */
const LONG_WORK_MS = 3_000;

export type GateJob = {
  memoryMb: number;
  lane: Lane;
  engine: Engine;
  /** The student of a submission: one slot each. Background work has none. */
  ownerId?: string;
};

/** A held slot. Work asks at each test boundary whether to give it up for a while. */
export type GateSlot = {
  shouldYield(): boolean;
  /** Gives the slot up, joins the end of the line, and returns the wait in milliseconds. */
  yield(): Promise<number>;
};

/** The worker is stopping. Work that never got a slot was not started. */
export class GateStoppedError extends Error {
  constructor() { super("Native worker draining"); }
}

type Entry = GateJob & {
  reservation?: Reservation;
  /** Slot time of earlier turns, and the start of the present one. */
  usedMs: number;
  since: number;
  /** A paused submission is already being graded: it is not a queue wait. */
  paused: boolean;
  waitingSince: number;
  resolve: () => void;
  reject: (error: Error) => void;
};

export function nativeBackgroundCapable(r: NativeNodeResources) {
  return r.cpuSlots > r.officialReservedSlots && r.envelopeMemoryMb - r.serviceOverheadMb - r.officialReservedMemoryMb >= 512 + r.caseOverheadMb + r.scratchMb;
}
/**
 * Conservative whole-job reservations before claiming any database row. Cases remain sequential.
 *
 * First come, first served, with two limits on submissions: one slot per
 * student, and one slot that long programs leave free for short ones.
 */
export class NativeJobGate {
  private readonly bank: ResourceBank;
  private readonly now: () => number;
  private readonly longLimit: number;
  private stopped = false;
  private readonly waiting = new Set<Entry>();
  private readonly active = new Set<Entry>();

  constructor(resources: NativeNodeResources, options: { now?: () => number } = {}) {
    if (resources.maxCaseMemoryMb < 512) throw new Error("Native classroom queue requires capacity through 512 MiB");
    this.bank = new ResourceBank(resources);
    this.now = options.now ?? (() => performance.now());
    this.longLimit = Math.max(1, resources.cpuSlots - 1);
  }

  stop() {
    this.stopped = true;
    for (const job of this.waiting) job.reject(new GateStoppedError());
    this.waiting.clear();
  }

  /** Jobs that have not started, by language and lane. Redis already counts them as active. */
  snapshot() {
    const groups = new Map<string, { engine: Engine; lane: Lane; waiting: number; oldestWaitMs: number }>();
    for (const job of this.waiting) {
      if (job.paused) continue;
      const key = `${job.engine}:${job.lane}`;
      const group = groups.get(key) ?? { engine: job.engine, lane: job.lane, waiting: 0, oldestWaitMs: 0 };
      group.waiting++;
      group.oldestWaitMs = Math.max(group.oldestWaitMs, this.now() - job.waitingSince);
      groups.set(key, group);
    }
    return [...groups.values()];
  }

  slots() {
    return this.bank.snapshot();
  }

  private isLong(job: Entry) {
    return job.lane === "official" && job.usedMs + (job.reservation ? this.now() - job.since : 0) > LONG_WORK_MS;
  }

  private ownerActive(job: Entry) {
    if (job.lane !== "official" || !job.ownerId) return false;
    for (const other of this.active) if (other.lane === "official" && other.ownerId === job.ownerId) return true;
    return false;
  }

  private longActive() {
    let count = 0;
    for (const job of this.active) if (this.isLong(job)) count++;
    return count;
  }

  private take(job: Entry) {
    if (this.ownerActive(job)) return false;
    try { job.reservation = this.bank.acquire(job.engine === "native-java" ? 512 : job.memoryMb, job.lane); }
    catch { return false; }
    job.since = this.now();
    this.active.add(job);
    return true;
  }

  private release(job: Entry) {
    if (!job.reservation) return;
    job.usedMs += this.now() - job.since;
    job.reservation.cleaned();
    job.reservation = undefined;
    this.active.delete(job);
  }

  /**
   * Who may start now, best first. While a long program runs, other work goes
   * ahead of the long ones that wait. When none runs, the order of arrival
   * decides, so that short programs that never stop coming cannot keep a long
   * one out.
   */
  private line() {
    const line = [...this.waiting], long = this.longActive();
    if (!long) return line;
    const short = line.filter(job => !this.isLong(job));
    return long < this.longLimit ? [...short, ...line.filter(job => this.isLong(job))] : short;
  }

  /**
   * Admits the first job that fits on release. An ineligible background job
   * must never prevent official work from using the reserved slot.
   */
  private dispatch() {
    while (this.bank.idleSlots) {
      const job = this.line().find(waiting => this.take(waiting));
      if (!job) return;
      this.waiting.delete(job);
      job.resolve();
    }
  }

  private enter(job: Entry) {
    return new Promise<void>((resolve, reject) => {
      if (this.stopped) { reject(new GateStoppedError()); return; }
      job.resolve = resolve; job.reject = reject;
      job.waitingSince = this.now();
      this.waiting.add(job);
      this.dispatch();
    });
  }

  /**
   * Whether this job should stop here for others: another one would run in its
   * place, or it is one long program too many while others wait.
   */
  private shouldYield(job: Entry) {
    if (this.stopped || !job.reservation || !this.isLong(job) || !this.waiting.size) return false;
    const turnOver = this.now() - job.since > LONG_WORK_MS;
    const { usedMs, since } = job;
    // Tried for real and put back, all in one step: the bank decides what fits.
    this.release(job);
    const tooMany = this.longActive() >= this.longLimit;
    let found = false;
    for (const other of this.waiting) {
      if (this.ownerActive(other) || (other.ownerId === job.ownerId && other.lane === "official")) continue;
      if (this.isLong(other)) {
        if (tooMany) { found = true; break; }
        if (!turnOver) continue;
      }
      if (!this.take(other)) continue;
      this.release(other);
      found = true;
      break;
    }
    if (!this.take(job)) throw new Error("Native slot was lost");
    job.usedMs = usedMs; job.since = since;
    return found;
  }

  async run<T>(work: GateJob, action: (slot: GateSlot) => Promise<T>): Promise<T> {
    const { memoryMb } = work;
    if (!Number.isInteger(memoryMb) || memoryMb < 16 || memoryMb > 512) throw new Error("Work exceeds native classroom capacity");
    const job: Entry = { ...work, usedMs: 0, since: 0, paused: false, waitingSince: 0, resolve: () => undefined, reject: () => undefined };
    await this.enter(job);
    try {
      return await action({
        shouldYield: () => this.shouldYield(job),
        yield: async () => {
          const paused = this.now();
          job.paused = true;
          this.release(job);
          await this.enter(job);
          job.paused = false;
          return this.now() - paused;
        },
      });
    } finally {
      this.release(job);
      this.dispatch();
    }
  }
}
