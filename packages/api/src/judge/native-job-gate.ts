import { ResourceBank, type Lane } from "@cove/grading-runtime";
import type { NativeAnyRuntimeDescriptor, NativeNodeResources } from "@cove/shared";

type Reservation = ReturnType<ResourceBank["acquire"]>;

export function nativeBackgroundCapable(r: NativeNodeResources) {
  return r.cpuSlots > r.officialReservedSlots && r.envelopeMemoryMb - r.serviceOverheadMb - r.officialReservedMemoryMb >= 512 + r.caseOverheadMb + r.scratchMb;
}
/** Conservative whole-job reservations before claiming any database row. Cases remain sequential. */
export class NativeJobGate {
  private readonly bank: ResourceBank;
  private stopped = false;
  constructor(resources: NativeNodeResources) {
    if (resources.maxCaseMemoryMb < 512) throw new Error("Native classroom queue requires capacity through 512 MiB");
    this.bank = new ResourceBank(resources);
  }
  private readonly waiting = new Set<{
    memory: number;
    lane: Lane;
    resolve: (reservation: Reservation) => void;
    reject: (error: Error) => void;
  }>();

  stop() {
    this.stopped = true;
    for (const job of this.waiting) job.reject(new Error("Native worker draining"));
    this.waiting.clear();
  }

  // Admit the oldest job that fits on release. An ineligible background job
  // must never prevent official work from using the reserved slot.
  private dispatch() {
    for (const job of this.waiting) {
      if (!this.bank.idleSlots) break;
      let reservation: Reservation;
      try { reservation = this.bank.acquire(job.memory, job.lane); }
      catch { continue; }
      this.waiting.delete(job);
      job.resolve(reservation);
    }
  }

  async run<T>(memoryMb: number, lane: Lane, action: () => Promise<T>, engine?: NativeAnyRuntimeDescriptor["engine"]): Promise<T> {
    if (!Number.isInteger(memoryMb) || memoryMb < 16 || memoryMb > 512) throw new Error("Work exceeds native classroom capacity");
    if (this.stopped) throw new Error("Native worker draining");
    // Java compilation needs the full class. Cases retain the authored limit.
    const memory = engine === "native-java" ? 512 : memoryMb;
    const reservation = await new Promise<Reservation>((resolve, reject) => {
      this.waiting.add({ memory, lane, resolve, reject });
      this.dispatch();
    });
    try { return await action(); }
    finally {
      reservation.cleaned();
      this.dispatch();
    }
  }
}
