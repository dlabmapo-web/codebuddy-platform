import { measuredNativeClient } from "./native-telemetry.js";
import { startNativeMonitor, type NativeNodeStatus, type NativeQueueCensus } from "./native-monitor.js";
import { enabledEngines, FamilyHealth, NODE_RECOVERY_MS, RecoveryLedger } from "./native-node-health.js";
import { ExecutionTelemetry, withExecutionKind, type ExecutionKind } from "./execution-telemetry.js";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { NativeExecutionClient } from "@cove/grading-runtime";
import { PrismaService } from "../database/prisma.service.js";
import { PointAwardService } from "../points/point-award.service.js";
import { ComparatorPool } from "./comparator-pool.js";
import { actualComparatorIdentity } from "./comparator-identity.js";
import { GateStoppedError, NativeJobGate, nativeBackgroundCapable } from "./native-job-gate.js";
import { metricsToken } from "./metrics-token.js";
import { loadNativeManifest, frozenNativeDescriptor, nativeReadinessKey, NATIVE_READINESS_HEARTBEAT } from "./native-admission.js";
import { JudgeQueue, RuntimeOfflineBeforeClaim, runtimeQueueName } from "./judge.queue.js";
import { GradingService, type SaveGrade } from "./grading.service.js";
import { AiHelpCheckRunner } from "./ai-help-check.runner.js";
import { LibraryCheckRunner } from "./library-check.runner.js";
import { PracticeRunner } from "./practice.runner.js";
import { RegradeRunner } from "./regrade.runner.js";
import { SampleCheckRunner } from "./sample-check.runner.js";
import { SampleCheckStore } from "./sample-check.store.js";
import { ExecutionCapacity } from "./execution-capacity.js";
import { practiceSnapshotSchema } from "./practice-snapshot.js";
import { RuntimeRecovery } from "./runtime-recovery.js";
import type { Worker } from "bullmq";
import type { NativeAnyRuntimeDescriptor } from "@cove/shared";
import { setTimeout as delay } from "node:timers/promises";

/** Within the production stop grace period; the node is already withdrawn from admission. */
const NATIVE_DRAIN_MS = 5 * 60_000;
/** A node that restarts itself lets running work finish for this long. */
const RECOVERY_DRAIN_MS = 30_000;
/** More than a working Redis needs. Twice this still ends before the next pulse. */
const REGISTRATION_TIMEOUT_MS = 2_000;
/** Queue counts are read this often, and reported until they are three rounds old. */
const CENSUS_MS = 15_000;
/**
 * Submissions fetched per slot. The gate can only be fair to those it sees, and
 * paused programs stay fetched, so this must be more than a few classes at
 * once: with 24 in all, 24 slow programs kept the next student out in Redis.
 * One that waits here is only an id, and a paused one keeps little (see
 * `GradingService.pause`).
 */
const OFFICIAL_FETCH_PER_SLOT = 32;

/** Execution nodes need no API/Supabase/BFF credentials. Pool arithmetic is an explicit fleet budget. */
export const nativeWorkerEnvironmentSchema = z.object({
  JUDGE_RUNTIME_FAMILY: z.literal("native"),
  NATIVE_GRADING_MANIFEST: z.string().startsWith("/"),
  NATIVE_GRADING_SOCKET: z.string().startsWith("/"),
  DATABASE_URL: z.string().url().refine(v => ["postgres:", "postgresql:"].includes(new URL(v).protocol)),
  REDIS_URL: z.string().url().refine(v => ["redis:", "rediss:"].includes(new URL(v).protocol)),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(16).default(2),
  DATABASE_CONNECTION_BUDGET: z.coerce.number().int().positive(),
  DATABASE_API_POOL_BUDGET: z.coerce.number().int().nonnegative(),
  DATABASE_OPERATIONAL_RESERVE: z.coerce.number().int().min(1),
  JUDGE_FLEET_WORKER_COUNT: z.coerce.number().int().positive(),
  JUDGE_HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  JUDGE_HEALTH_BIND: z.union([z.ipv4(), z.ipv6()]).default("127.0.0.1"),
  JUDGE_METRICS_SECRET_FILE: z.string().startsWith("/").optional(),
  /** Where the node counts its own restarts. Without it, it never restarts itself. */
  NATIVE_RECOVERY_STATE: z.string().startsWith("/").optional(),
  JUDGE_COMPARATOR_POOL_SIZE: z.coerce.number().int().min(1).max(8).default(1),
  /** One jail for all tests of a submission (Python, C and C++). Off: a new jail for every test. */
  NATIVE_JAIL_SESSIONS: z.preprocess(v => v === "true" || v === true, z.boolean()).default(false),
}).superRefine((e, ctx) => {
  if (e.DATABASE_API_POOL_BUDGET + e.DATABASE_OPERATIONAL_RESERVE + e.DATABASE_POOL_MAX * e.JUDGE_FLEET_WORKER_COUNT > e.DATABASE_CONNECTION_BUDGET)
    ctx.addIssue({ code: "custom", message: "Fleet database pools exceed connection budget" });
});

export async function bootstrapNativeWorker(configuration: Record<string, unknown>, { exit = code => process.exit(code), observe }: {
  exit?: (code: number) => void;
  /** Each stage of each submission, for the isolated benchmark. */
  observe?: ConstructorParameters<typeof ExecutionTelemetry>[0];
} = {}) {
  const env = nativeWorkerEnvironmentSchema.parse(configuration);
  const manifest = await loadNativeManifest(env.NATIVE_GRADING_MANIFEST);
  const gate = new NativeJobGate(manifest.resources);
  const prisma = new PrismaService(new ConfigService(env) as never);
  const queue = new JudgeQueue(env.REDIS_URL, manifest.descriptor);
  const telemetry = new ExecutionTelemetry(observe);
  const comparator = new ComparatorPool(env.JUDGE_COMPARATOR_POOL_SIZE, {}, telemetry);
  let monitor: ReturnType<typeof startNativeMonitor> | undefined;
  const background = nativeBackgroundCapable(manifest.resources);
  const lanes = background ? ["official", "background"] as const : ["official"] as const;
  /**
   * One consumer set per runtime family on this node: CPython always, plus the
   * compiled runtimes present in the manifest. All share the job gate, so they share the
   * node's slots and memory. Each family's readiness is its own: a GCC
   * problem withdraws GCC and leaves Python admitting work.
   */
  type Family = { descriptor: NativeAnyRuntimeDescriptor; queue: JudgeQueue; probe: NativeExecutionClient; workers: Worker[]; health: FamilyHealth };
  const enabled = enabledEngines(manifest);
  const families: Family[] = [manifest.descriptor, ...(manifest.gcc ? [manifest.gcc] : []), ...(manifest.java ? [manifest.java] : [])].map(descriptor => ({
    descriptor,
    queue: queue.forRuntime(descriptor),
    probe: new NativeExecutionClient({ socketPath: env.NATIVE_GRADING_SOCKET, descriptor, lane: "official" }),
    workers: [],
    health: new FamilyHealth(descriptor.engine, enabled.has(descriptor.engine)),
  }));
  const [python] = families;
  const probe = python.probe;
  const workers = () => families.flatMap(family => family.workers);
  const nodeId = randomUUID();
  const store = new SampleCheckStore(() => queue.redis());
  let pulse: NodeJS.Timeout | undefined;
  let sweep: NodeJS.Timeout | undefined;
  let census: NodeJS.Timeout | undefined;
  let pulseBusy = false;
  let stopped = false;
  let slots: NativeNodeStatus["slots"] = null;
  let queues: { at: number; counts: NativeQueueCensus } | undefined;
  let redis: { status: string } | undefined;
  const ledger = await RecoveryLedger.open(env.NATIVE_RECOVERY_STATE);
  const consumerState = new Map<Family, Promise<void>>();
  const setConsumersReady = (family: Family, healthy: boolean) => {
    const next = (consumerState.get(family) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      // A stopping node still pauses a broken language: its jobs go back to the
      // queue, and a running consumer would fetch them again at once.
      if (stopped && healthy) return;
      await Promise.all(family.workers.map(w => healthy ? w.resume() : w.pause(true)));
    });
    consumerState.set(family, next);
    return next;
  };
  let readinessWork: Promise<void> = Promise.resolve();
  let recoveryWork: Promise<void> = Promise.resolve();
  /** The last save of each student. A save has left its slot, so the gate does not know it. */
  const saves = new Map<string, Promise<void>>();
  let closing: Promise<void> | undefined;
  const onSignal = () => { void close(); };
  const withdraw = async (only?: Family) => {
    const redis = await queue.redis();
    await Promise.all((only ? [only] : families).flatMap(family =>
      lanes.map(lane => redis.zrem(nativeReadinessKey(family.descriptor, lane), nodeId))));
  };
  // Withdrawn readiness stops new admission here at once. Work already queued
  // for this runtime is finished before the consumers close, so a release that
  // replaces the node never strands accepted submissions on a queue nobody serves.
  // A broken language cannot finish its queue here, so nothing waits for it.
  const drain = async () => {
    const end = Date.now() + NATIVE_DRAIN_MS;
    while (Date.now() < end) {
      const queues = families.filter(family => family.health.healthy)
        .flatMap(({ queue: q }) => background ? [q.queue, q.practiceQueue, q.regradeQueue, q.sampleQueue] : [q.queue]);
      const counts = await Promise.all(queues.map(q => q.getJobCounts("waiting", "prioritized", "delayed", "active")));
      if (counts.every(c => !c.waiting && !c.prioritized && !c.delayed && !c.active)) return;
      await delay(250);
    }
  };
  const shutdown = async (recovering: boolean) => {
    stopped = true;
    clearInterval(pulse); clearInterval(sweep); clearInterval(census);
    if (!recovering) await Promise.all([readinessWork, recoveryWork]);
    await withdraw().catch(() => undefined);
    if (workers().length && !recovering) await drain().catch(error => console.error("native drain failed", String(error)));
    // Paused first, or work the gate returns to the queue is fetched again here.
    await Promise.all(workers().map(w => w.pause(true)));
    gate.stop();
    process.off("SIGTERM", onSignal); process.off("SIGINT", onSignal);
    const end = Date.now() + RECOVERY_DRAIN_MS;
    const busy = () => gate.slots().active > 0 || saves.size > 0;
    while (recovering && busy() && Date.now() < end) await delay(100);
    // Work cut off here is found by the sweep of the next node and run once more.
    await Promise.all(workers().map(w => w.close(recovering && busy())));
    await monitor?.close();
    await Promise.all(families.map(family => family.probe.dispose()));
    await comparator.dispose(); await queue.close(); await prisma.$disconnect();
  };
  const close = () => closing ??= shutdown(false);
  /** The whole node is broken: leave, so that Docker starts a clean one. */
  let restarting = false;
  const restart = async () => {
    if (closing || restarting) return;
    restarting = true;
    try { if (!(await ledger.recordExit()) || closing) return; }
    finally { restarting = false; }
    console.error(`native node unready for ${Math.round(python.health.unreadyMs / 1000)} s: restarting it`);
    closing = shutdown(true);
    await Promise.race([closing.catch(error => console.error("native recovery shutdown failed", String(error))), delay(RECOVERY_DRAIN_MS + 15_000)]);
    exit(1);
  };
  try {
    await comparator.warmUp();
    const actual = await actualComparatorIdentity();
    const expected = manifest.descriptor.comparator;
    if (comparator.version !== `pyodide-${expected.version}` || Object.keys(actual).some(key => actual[key as keyof typeof actual] !== expected[key as keyof typeof expected]))
      throw new Error("Native comparator artifacts differ from certified descriptor");
    let nextCompletionProbe = 0;
    const ready = async () => {
      if (pulseBusy || stopped) return;
      pulseBusy = true;
      nextCompletionProbe = performance.now() + 250;
      try {
        await Promise.all(families.map(async family => {
          const health = await family.probe.health().catch(() => undefined);
          if (stopped) return;
          family.health.note(health?.ready === true);
          if (family === python && health) slots = { active: health.active, draining: health.draining, quarantined: health.quarantined };
          const register = async () => {
            await setConsumersReady(family, true);
            const client = await queue.redis();
            await Promise.all(lanes.map(lane => client.eval(NATIVE_READINESS_HEARTBEAT, 1, nativeReadinessKey(family.descriptor, lane), nodeId)));
          };
          let accepted = false;
          try {
            // Commands to a Redis that does not answer wait without end. The
            // launcher is asked again in time whatever Redis does.
            if (health?.ready) accepted = await Promise.race([register().then(() => true), delay(REGISTRATION_TIMEOUT_MS, false, { ref: false })]);
          } catch (error) { console.error(`${family.descriptor.engine} could not be registered in Redis`, String(error)); }
          family.health.noteRegistered(accepted);
          if (accepted) return;
          await setConsumersReady(family, false).catch(() => undefined);
          await Promise.race([withdraw(family).catch(() => undefined), delay(REGISTRATION_TIMEOUT_MS, undefined, { ref: false })]);
        }));
        redis = await queue.redis().catch(() => undefined);
      } finally { pulseBusy = false; }
    };
    /** Checks a withdrawn compiled language again, in a slot of its own. */
    const reprobe = (family: Family) => gate.run({ memoryMb: 512, lane: background ? "background" : "official", engine: family.descriptor.engine },
      async () => { if ((await family.probe.reprobe()).ready) await ready(); });
    /** After each pulse: what this node can repair without a person. */
    const recover = async () => {
      if (stopped) return;
      if (python.health.unreadyMs >= NODE_RECOVERY_MS) { await restart(); return; }
      await ledger.noteHealthy(python.health.readyMs);
      if (!python.health.ready) return;
      for (const family of families)
        if (family !== python && family.health.takeReprobe())
          void reprobe(family).catch(error => console.error(`${family.descriptor.engine} could not be checked again`, String(error)));
    };
    if (!(await probe.health()).ready) throw new Error("Native launcher is not ready");
    const grading = new GradingService(prisma, probe, new PointAwardService(prisma), comparator, telemetry);
    type Work = { memoryMb: number; descriptor: unknown; kind: ExecutionKind; ownerId?: string; prepare?: () => Promise<number> };
    const execute = async <T>(family: Family, { memoryMb, descriptor, kind, ownerId, prepare }: Work, action: (grading: GradingService, client: NativeExecutionClient) => Promise<T>) => {
      const lane = kind === "official" ? "official" : "background";
      const frozen = frozenNativeDescriptor(descriptor);
      if (!frozen || runtimeQueueName("official", family.descriptor) !== runtimeQueueName("official", frozen)) throw new Error("Native queue/descriptor mismatch");
      const requested = performance.now();
      const result = await gate.run({ memoryMb, lane, engine: frozen.engine, ownerId, prepare }, async slot => {
        telemetry.observe("slot_wait", performance.now() - requested, kind);
        const client = new NativeExecutionClient({ socketPath: env.NATIVE_GRADING_SOCKET, descriptor: frozen, lane });
        try {
          try {
            if (!(await client.health()).ready) throw new Error("Native launcher unavailable before claim");
          } catch (error) {
            family.health.note(false);
            await setConsumersReady(family, false); await withdraw(family).catch(() => undefined);
            // Nothing was started: a submission waits for a healthy node
            // without using up one of its two tries.
            if (lane === "official" || frozen.engine === "native-java") throw new RuntimeOfflineBeforeClaim();
            throw error;
          }
          return await action(grading.withEngine(measuredNativeClient(client, telemetry, { sessions: env.NATIVE_JAIL_SESSIONS }), slot), client);
        } finally { await client.dispose(); }
      }).catch((error: unknown) => {
        // The node stops before this submission got a slot.
        if (lane === "official" && error instanceof GateStoppedError) throw new RuntimeOfflineBeforeClaim();
        throw error;
      });
      // Coalesce full-fleet probes and Redis heartbeats during a burst. The
      // pre-claim check above and periodic pulse remain unconditional. Nobody
      // waits for this one: neither the slot nor the student's result.
      if (!pulseBusy && performance.now() >= nextCompletionProbe) readinessWork = ready();
      return result;
    };
    /**
     * The tests are read before a slot, the claim happens inside it and
     * a normal verdict is written after the slot is free.
     * One student's results are saved one after the other: every save adds up
     * that student's points of the day, and two at once would not see each other.
     */
    const grade = async (family: Family, kind: "official" | "regrade", submissionId: string, report: Parameters<GradingService["grade"]>[1], regradeRunId?: string | null) => {
      const work = await grading.read(submissionId);
      if (!work) return;
      const save: SaveGrade = await execute(family,
        { memoryMb: work.memoryLimitMb, descriptor: work.executionRuntimeSnapshot, kind, ownerId: kind === "official" ? work.userId : undefined, prepare: () => grading.readTests(work) },
        g => telemetry.time("service", () => g.run(work, report, regradeRunId)));
      const saved = gate.saving(async () => {
        await saves.get(work.userId)?.catch(() => undefined);
        await save();
      });
      saves.set(work.userId, saved);
      try { await saved; } finally { if (saves.get(work.userId) === saved) saves.delete(work.userId); }
    };
    for (const family of families) {
      const q = family.queue;
      family.workers.push(q.createWorker(job => withExecutionKind("official", async () => {
        if (job.queuedAtMs !== undefined) telemetry.observe("queue", Math.max(0, Date.now() - job.queuedAtMs));
        await grade(family, "official", job.data.submissionId, job.updateProgress);
      }, job.data.submissionId), manifest.resources.cpuSlots * OFFICIAL_FETCH_PER_SLOT));
      if (!background) continue;
      family.workers.push(q.createPracticeWorker(async job => {
        const row = job.kind === "library"
          ? await prisma.aiLibraryCheck.findUnique({ where: { id: job.attemptId }, select: { snapshot: true } })
          : await prisma.staffPracticeAttempt.findUniqueOrThrow({ where: { id: job.attemptId }, select: { snapshot: true } });
        // A library check goes with its exercise; nothing is left to run.
        if (!row) return;
        const snapshot = practiceSnapshotSchema.parse(row.snapshot);
        await execute(family, { memoryMb: snapshot.memoryLimitMb, descriptor: snapshot.executionRuntimeSnapshot, kind: "practice" }, g => withExecutionKind("practice", () => telemetry.time("service", () => job.kind === "library" ? new LibraryCheckRunner(prisma, g).run(job.attemptId) : new PracticeRunner(prisma, g).run(job.attemptId)), job.attemptId));
      }, 1));
      family.workers.push(q.createRegradeWorker(job => withExecutionKind("regrade",
        () => new RegradeRunner(prisma, { grade: (id, report, runId) => grade(family, "regrade", id, report, runId) }).run(job.data), job.data.submissionId), 1));
      // Compiled Run and Test are each a compile plus one case: every background
      // slot may serve them. The job gate still keeps the official reserve.
      const sampleConcurrency = family.descriptor.engine !== "native-cpython"
        ? Math.max(1, manifest.resources.cpuSlots - manifest.resources.officialReservedSlots)
        : 1;
      family.workers.push(q.createSampleWorker(async job => {
        // AI help after Run and Test run (the campus courses design, §6): the
        // student's code on the examples. Its check lives in the database, not
        // in the sample store, so it must be told apart here; without this the
        // job ended unread and the student was told the grader was busy.
        if (job.data.kind === "ai-help") {
          const row = await prisma.aiHelpCheck.findUnique({ where: { id: job.data.checkId }, select: { snapshot: true } });
          if (!row) return;
          const snapshot = practiceSnapshotSchema.safeParse(row.snapshot);
          if (!snapshot.success) { await new AiHelpCheckRunner(prisma, grading, new ExecutionCapacity(2)).markFailed(job.data.checkId); return; }
          // The native gate holds the background slot; the runner's own capacity never waits.
          await execute(family, { memoryMb: snapshot.data.memoryLimitMb, descriptor: snapshot.data.executionRuntimeSnapshot, kind: "sample" }, g => withExecutionKind("sample", () => telemetry.time("service", () => new AiHelpCheckRunner(prisma, g, new ExecutionCapacity(2)).run(job.data.checkId))));
          return;
        }
        const record = await store.get(job.data.checkId);
        if (!record) return;
        const kind = record.kind === "run" ? "run" : "sample";
        await execute(family, { memoryMb: record.snapshot.memoryLimitMb, descriptor: record.snapshot.executionRuntimeSnapshot, kind }, async (_, client) => {
          // Native gate already reserves background capacity for the entire job.
          await withExecutionKind(kind, () => telemetry.time("service", () => new SampleCheckRunner(store, measuredNativeClient(client, telemetry), comparator, new ExecutionCapacity(2)).run(job.data.checkId)), job.data.checkId);
        });
      }, sampleConcurrency, id => {
        void new SampleCheckRunner(store, probe, comparator, new ExecutionCapacity(2)).markFailed(id);
        void new AiHelpCheckRunner(prisma, grading, new ExecutionCapacity(2)).markFailed(id);
      }));
    }
    await Promise.all(workers().map(w => w.waitUntilReady()));
    await ready();
    pulse = setInterval(() => {
      if (!pulseBusy) readinessWork = ready();
      void recover().catch(error => console.error("native recovery failed", String(error)));
    }, 5_000);
    if (env.JUDGE_HEALTH_PORT) {
      let counting = false;
      const count = async () => {
        if (counting) return;
        counting = true;
        try {
          const counts = await Promise.all(families.filter(family => family.health.enabled).map(async family =>
            (await family.queue.diagnostics()).map(({ kind, waiting, oldestWaitMs }) => ({ engine: family.descriptor.engine, kind, waiting, oldestWaitMs }))));
          queues = { at: performance.now(), counts: counts.flat() };
        } catch { /* The last count ages out and is no longer reported. */ }
        finally { counting = false; }
      };
      void count();
      census = setInterval(() => void count(), CENSUS_MS);
    }
    const recovery = new RuntimeRecovery(prisma, queue, families.map(family => family.queue));
    let recovering = false;
    sweep = setInterval(() => {
      if (recovering) return;
      recovering = true;
      recoveryWork = recovery.sweep().catch(error => console.error("native recovery failed", String(error))).finally(() => { recovering = false; });
    }, 30_000);
    process.once("SIGTERM", onSignal); process.once("SIGINT", onSignal);
    /** Ready means that new work can reach every language this release offers, not only Python. */
    const status = (): NativeNodeStatus => {
      const redisReady = redis?.status === "ready";
      return {
        ready: !stopped && redisReady && families.every(({ health }) => !health.enabled || health.serving),
        redis: redisReady,
        families: families.map(({ health }) => ({ engine: health.engine, enabled: health.enabled, ready: health.serving, runtimeReady: health.ready, unreadyMs: health.notServingMs })),
        slots, gate: gate.snapshot(),
        queues: queues && performance.now() - queues.at < 3 * CENSUS_MS ? queues.counts : null,
        recovery: { exits: ledger.total, stopped: ledger.stopped },
      };
    };
    monitor = startNativeMonitor({ port: env.JUDGE_HEALTH_PORT, bind: env.JUDGE_HEALTH_BIND, secret: metricsToken(undefined, env.JUDGE_METRICS_SECRET_FILE), telemetry, status });
    return { close, queue, prisma, health: async () => status().ready, status, metrics: () => telemetry.snapshot() };
  } catch (error) { await close(); throw error; }
}
