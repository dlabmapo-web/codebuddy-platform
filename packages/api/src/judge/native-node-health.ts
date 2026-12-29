import { readFile, writeFile } from "node:fs/promises";
import type { NativeAnyRuntimeDescriptor, NativeReleaseManifest } from "@cove/shared";

type Engine = NativeAnyRuntimeDescriptor["engine"];

/** Three missed pulses: what the launcher said last is no longer known to be true. */
const STALE_MS = 15_000;
/** When a broken compiled language is checked again. The last wait repeats. */
const REPROBE_AFTER_MS = [30_000, 60_000, 120_000, 600_000] as const;
/** How long the whole node may stay unready before it restarts itself. */
export const NODE_RECOVERY_MS = 60_000;
const EXIT_LIMIT = 3;
const EXIT_WINDOW_MS = 30 * 60_000;

/** The languages this release gives to classes. Python carries the node, so it always counts. */
export function enabledEngines(manifest: NativeReleaseManifest): Set<Engine> {
  const languages = new Set(manifest.eligibility.flatMap(entry => entry.languages ?? ["PYTHON"]));
  return new Set<Engine>(["native-cpython",
    ...(manifest.gcc && (languages.has("C") || languages.has("CPP")) ? ["native-gcc" as const] : []),
    ...(manifest.java && languages.has("JAVA") ? ["native-java" as const] : [])]);
}

/**
 * What is known about one language, and since when. Two things must be true
 * before a student's work can reach it: the launcher can run it (`ready`), and
 * Redis has this node on the list that the API chooses from (`registered`).
 * Only the first can be cured by a new check or a restart of the node.
 */
export class FamilyHealth {
  /** The last answer, however old. `ready` also asks that it is recent. */
  healthy = false;
  private since: number;
  private checkedAt: number;
  private reprobes = 0;
  private reprobeAt: number;
  private registeredAt?: number;
  private unregisteredSince: number;

  constructor(readonly engine: Engine, readonly enabled: boolean, private readonly now: () => number = () => performance.now()) {
    this.since = this.checkedAt = this.unregisteredSince = now();
    this.reprobeAt = this.since + REPROBE_AFTER_MS[0];
  }

  note(healthy: boolean) {
    this.checkedAt = this.now();
    if (healthy === this.healthy) return;
    this.healthy = healthy;
    this.since = this.checkedAt;
    this.reprobes = 0;
    this.reprobeAt = this.since + REPROBE_AFTER_MS[0];
  }

  get ready() {
    return this.healthy && this.now() - this.checkedAt < STALE_MS;
  }

  get unreadyMs() {
    if (this.ready) return 0;
    return this.now() - (this.healthy ? this.checkedAt : this.since);
  }

  get readyMs() {
    return this.ready ? this.now() - this.since : 0;
  }

  noteRegistered(accepted: boolean) {
    if (!accepted && this.registered) this.unregisteredSince = this.now();
    this.registeredAt = accepted ? this.now() : undefined;
  }

  /** An entry in Redis ends by itself after 15 seconds, and so does this. */
  get registered() {
    return this.registeredAt !== undefined && this.now() - this.registeredAt < STALE_MS;
  }

  /** New work can reach this language on this node. */
  get serving() {
    return this.ready && this.registered;
  }

  get notServingMs() {
    if (this.serving) return 0;
    const lost = this.registeredAt === undefined ? this.unregisteredSince : this.registeredAt + STALE_MS;
    return Math.max(this.unreadyMs, this.registered ? 0 : this.now() - lost);
  }

  /** True once for each check that is due. */
  takeReprobe() {
    if (this.healthy || !this.enabled || this.now() < this.reprobeAt) return false;
    this.reprobes++;
    this.reprobeAt = this.now() + REPROBE_AFTER_MS[Math.min(this.reprobes, REPROBE_AFTER_MS.length - 1)]!;
    return true;
  }
}

/**
 * The restarts this node asked for itself, kept in a file that outlives the
 * container. A fault that a restart does not cure must not restart forever:
 * after three in 30 minutes the node stays up, unready, and an alert tells a
 * person. Thirty healthy minutes clear the count.
 */
export class RecoveryLedger {
  private exits: number[] = [];
  total = 0;
  stopped = false;

  private constructor(private readonly path: string | undefined, private readonly now: () => number) {}

  static async open(path: string | undefined, now: () => number = Date.now) {
    const ledger = new RecoveryLedger(path, now);
    if (path) {
      try {
        const saved = JSON.parse(await readFile(path, "utf8")) as { exits?: unknown; total?: unknown };
        if (Array.isArray(saved.exits)) ledger.exits = saved.exits.filter((at): at is number => Number.isFinite(at));
        if (Number.isSafeInteger(saved.total)) ledger.total = saved.total as number;
      } catch { /* The first start, or a file cut short: nothing is known. */ }
    }
    return ledger;
  }

  /** Records an exit before it happens. False means: stay up. */
  async recordExit(): Promise<boolean> {
    if (this.stopped || !this.path) return false;
    const recent = this.exits.filter(at => this.now() - at < EXIT_WINDOW_MS);
    if (recent.length >= EXIT_LIMIT) { this.stopped = true; return false; }
    try { await this.save([...recent, this.now()], this.total + 1); }
    catch (error) {
      // Uncounted restarts could go on without end.
      console.error("native recovery state cannot be written", String(error));
      this.stopped = true;
      return false;
    }
    return true;
  }

  async noteHealthy(readyMs: number) {
    if (readyMs < EXIT_WINDOW_MS || (!this.exits.length && !this.stopped)) return;
    this.stopped = false;
    await this.save([], this.total).catch(error => console.error("native recovery state cannot be written", String(error)));
  }

  /** In place: the worker owns this file, not the shared folder around it. */
  private async save(exits: number[], total: number) {
    await writeFile(this.path!, JSON.stringify({ exits, total }), { mode: 0o600 });
    this.exits = exits;
    this.total = total;
  }
}
