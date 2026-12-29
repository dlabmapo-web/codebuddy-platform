import { nativeRuntimeVersion } from "@cove/grading-runtime";
import { nativeAnyRuntimeDescriptorSchema, type NativeAnyRuntimeDescriptor } from "@cove/shared";
import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { type Job, WaitingError, Queue, QueueEvents, Worker, type ConnectionOptions } from "bullmq";
import { Redis } from "ioredis";

export const GRADING_QUEUE = "cove-grading";
export const PRACTICE_QUEUE = "cove-staff-practice";

/**
 * Maintenance re-grading, deliberately not `GRADING_QUEUE`.
 *
 * BullMQ shares concurrency across one queue's worker, so a repair of every
 * affected student at one problem would put each live submission behind the
 * whole run. A student waiting minutes on a queue they cannot see is a worse
 * failure than the record this is repairing.
 *
 * The two queues share a process and therefore share the interpreter pool, so a
 * repair still takes one of `JUDGE_CONCURRENCY`'s slots while it runs — see
 * `REGRADE_CONCURRENCY`, which defaults to one for exactly that reason.
 */
export const REGRADE_QUEUE = "cove-regrade";

/**
 * Public sample checks, a queue of their own.
 *
 * Practice runs are short and ephemeral: a job is removed the moment it ends,
 * and is never retried — replaying a student's code automatically after a
 * crash would run it twice for one click. What protects official grading from
 * them is not this queue but the judge's shared capacity gate, which reserves
 * a slot for submissions (`execution-capacity.ts`).
 */
export const SAMPLE_QUEUE = "cove-sample-checks";

/** Raised before a submission is claimed, after pausing the affected consumers. */
export class RuntimeOfflineBeforeClaim extends Error {}

async function processWhenReady<T>(job: Job, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof RuntimeOfflineBeforeClaim) || !job.token) throw error;
    // Keep the same job and retry budget for a compatible worker.
    await job.moveToWait(job.token);
    throw new WaitingError();
  }
}

/** The job will still run, or runs now. Any other job has ended or is gone. */
export function isLiveJobState(state: string | undefined): boolean {
  return state === "waiting" || state === "active" || state === "delayed" || state === "prioritized";
}

export type WorkKind = "official" | "practice" | "sample" | "regrade";
export function runtimeQueueName(kind: WorkKind, descriptor?: NativeAnyRuntimeDescriptor | null): string {
  const base = { official: GRADING_QUEUE, practice: PRACTICE_QUEUE, sample: SAMPLE_QUEUE, regrade: REGRADE_QUEUE }[kind];
  if (!descriptor) return base;
  // CPython's names are unchanged since native grading began; compiled families have their own.
  const family = descriptor.engine === "native-cpython" ? "native-v1" : `${descriptor.engine}-v1`;
  return `${base}-${family}-${nativeRuntimeVersion(descriptor).slice(`${descriptor.engine}-`.length)}`;
}

/**
 * A public sample check, or with `kind: "ai-help"` an AI help check: the code
 * in a student's editor on every example, for AI help after Run or Test run.
 * An older worker finds no sample check by that id and does nothing; the API
 * then answers "busy".
 */
export type SampleCheckJob = { checkId: string; kind?: "ai-help" };

export type GradingJob = { submissionId: string };
/**
 * A run in the background lane that writes no student record. `library` names
 * an AI library check rather than a staff attempt; an older worker finds no
 * attempt by that id and does nothing, and the check is dispatched again.
 */
export type PracticeJob = { attemptId: string; kind?: "library" };

/**
 * One repair, and the run and request it belongs to.
 *
 * `requestId` rides along so the console click that caused this can be found in
 * the worker's log, which is the only place the two meet.
 */
export type RegradeJob = {
  runId: string;
  submissionId: string;
  requestId: string | null;
};

/**
 * Progress pushed while a submission runs, mirroring the `job.updateProgress`
 * streaming already proven in the `docquery` worker.
 */
export type GradingProgress = { submissionId: string; phase: "compiling" | "running"; position?: never } | {
  submissionId: string;
  position: number;
  of: number;
  outcome: string;
  isSample: boolean;
};

const TOKEN_BUCKET_SCRIPT = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local values = redis.call('HMGET', key, 'tokens', 'updated_at')
local tokens = tonumber(values[1]) or capacity
local updated_at = tonumber(values[2]) or now_ms
local refill = math.max(0, now_ms - updated_at) * capacity / window_ms
tokens = math.min(capacity, tokens + refill)
if tokens < 1 then
  redis.call('HSET', key, 'tokens', tokens, 'updated_at', now_ms)
  redis.call('PEXPIRE', key, window_ms)
  return 0
end
tokens = tokens - 1
redis.call('HSET', key, 'tokens', tokens, 'updated_at', now_ms)
redis.call('PEXPIRE', key, window_ms)
return 1
`;

export function redisConnection(url: string): ConnectionOptions {
  const parsed = new URL(url);
  if (!["redis:", "rediss:"].includes(parsed.protocol)) throw new Error("Unsupported Redis protocol");
  return {
    host: parsed.hostname.replace(/^\[|\]$/g, ""),
    port: Number(parsed.port || 6379),
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db: Number(parsed.pathname.slice(1) || 0),
    ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),
    // BullMQ blocking connections own their retry policy.
    maxRetriesPerRequest: null,
  };
}

/**
 * Owns the queue handle and its event stream.
 *
 * Producers (the API) and the consumer (the judge process) both build on this,
 * but only the judge ever constructs a `Worker`.
 */
@Injectable()
export class JudgeQueue implements OnModuleDestroy {
  private readonly logger = new Logger(JudgeQueue.name);
  private queueInstance: Queue<GradingJob> | null = null;
  private practiceInstance: Queue<PracticeJob> | null = null;
  private regradeInstance: Queue<RegradeJob> | null = null;
  private sampleInstance: Queue<SampleCheckJob> | null = null;
  private eventsInstance: QueueEvents | null = null;
  private practiceEventsInstance: QueueEvents | null = null;
  private sampleEventsInstance: QueueEvents | null = null;
  private rateLimitClient: Redis | null = null;
  private rateLimitConnection: Promise<void> | null = null;

  private readonly families = new Map<string, JudgeQueue>();
  readonly descriptor?: NativeAnyRuntimeDescriptor;
  constructor(private readonly redisUrl: string, descriptor?: NativeAnyRuntimeDescriptor) {
    this.descriptor = descriptor ? nativeAnyRuntimeDescriptorSchema.parse(descriptor) : undefined;
    if (this.descriptor) { Object.freeze(this.descriptor.comparator); Object.freeze(this.descriptor); }
  }
  /** Bound producer/event connections across retained releases. No per-submission clients. */
  forRuntime(descriptor?: NativeAnyRuntimeDescriptor | null): JudgeQueue {
    if (!descriptor) {
      if (this.descriptor) throw new Error("Native queue cannot dispatch compatibility work");
      return this;
    }
    const name = runtimeQueueName("official", descriptor);
    if (name === runtimeQueueName("official", this.descriptor)) return this;
    let family = this.families.get(name);
    if (!family) {
      if (this.families.size >= 16) throw new Error("Too many retained runtime queue families");
      family = new JudgeQueue(this.redisUrl, descriptor);
      this.families.set(name, family);
    }
    return family;
  }

  get queue(): Queue<GradingJob> {
    this.queueInstance ??= new Queue<GradingJob>(runtimeQueueName("official", this.descriptor), {
      connection: redisConnection(this.redisUrl),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 2_000 },
        removeOnComplete: { age: 3_600, count: 1_000 },
        removeOnFail: { age: 86_400 },
      },
    });
    return this.queueInstance;
  }

  get practiceQueue(): Queue<PracticeJob> {
    this.practiceInstance ??= new Queue<PracticeJob>(runtimeQueueName("practice", this.descriptor), {
      connection: redisConnection(this.redisUrl),
      defaultJobOptions: { attempts: 2, backoff: { type: "exponential", delay: 2_000 },
        removeOnComplete: { age: 3_600, count: 1_000 }, removeOnFail: { age: 86_400 } },
    });
    return this.practiceInstance;
  }

  get regradeQueue(): Queue<RegradeJob> {
    this.regradeInstance ??= new Queue<RegradeJob>(runtimeQueueName("regrade", this.descriptor), {
      connection: redisConnection(this.redisUrl),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 5_000 },
        // Kept far longer than a grading job. A run is read back hours later by
        // an operator asking what happened, and a failed repair that vanished
        // overnight is the one they most need to see.
        removeOnComplete: { age: 86_400, count: 5_000 },
        removeOnFail: { age: 7 * 86_400 },
      },
    });
    return this.regradeInstance;
  }

  get sampleQueue(): Queue<SampleCheckJob> {
    this.sampleInstance ??= new Queue<SampleCheckJob>(runtimeQueueName("sample", this.descriptor), {
      connection: redisConnection(this.redisUrl),
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: { age: 3_600 },
      },
    });
    return this.sampleInstance;
  }

  /** Bounded operational counts only; job bodies/identifiers never leave here. */
  async diagnostics() {
    const queues = [this.queue, this.practiceQueue, this.sampleQueue, this.regradeQueue] as const;
    const kinds = ["official", "practice", "sample", "regrade"] as const;
    const results = await Promise.allSettled(queues.map(async (queue, index) => {
      const [countsResult, oldestResult] = await Promise.allSettled([queue.getJobCounts("waiting", "active", "delayed", "failed"), queue.getWaiting(0, 0)]);
      if (countsResult.status === "rejected" || oldestResult.status === "rejected") throw new Error("Queue diagnostics unavailable");
      const counts = countsResult.value, oldest = oldestResult.value;
      return { kind: kinds[index]!, waiting: counts.waiting ?? 0, active: counts.active ?? 0,
        delayed: counts.delayed ?? 0, failed: counts.failed ?? 0,
        oldestWaitMs: oldest[0] ? Math.max(0, Date.now() - oldest[0].timestamp) : 0 };
    }));
    return results.map(result => { if (result.status === "rejected") throw new Error("Queue diagnostics unavailable"); return result.value; });
  }

  /** `jobId` is the check id: a retried dispatch cannot run a check twice. */
  async enqueueSampleCheck(checkId: string, descriptor?: NativeAnyRuntimeDescriptor | null): Promise<void> {
    await (descriptor ? this.forRuntime(descriptor) : this).sampleQueue.add("sample", { checkId }, { jobId: checkId });
  }

  /** `jobId` is the check id: a retried dispatch cannot run a check twice. */
  async enqueueAiHelpCheck(checkId: string, descriptor?: NativeAnyRuntimeDescriptor | null): Promise<void> {
    await (descriptor ? this.forRuntime(descriptor) : this).sampleQueue.add("ai-help", { checkId, kind: "ai-help" }, { jobId: checkId });
  }

  /**
   * Removes a check that has not started. A job already running is locked
   * and stays; the worker sees the cancel and discards its result.
   */
  async removeSampleCheck(checkId: string, descriptor?: NativeAnyRuntimeDescriptor | null): Promise<void> {
    const job = await (descriptor ? this.forRuntime(descriptor) : this).sampleQueue.getJob(checkId);
    await job?.remove().catch(() => undefined);
  }

  get practiceEvents(): QueueEvents {
    this.practiceEventsInstance ??= new QueueEvents(runtimeQueueName("practice", this.descriptor), { connection: redisConnection(this.redisUrl) });
    return this.practiceEventsInstance;
  }

  /** Finished sample-lane jobs, for AI help waiting on its example check. */
  get sampleEvents(): QueueEvents {
    this.sampleEventsInstance ??= new QueueEvents(runtimeQueueName("sample", this.descriptor), { connection: redisConnection(this.redisUrl) });
    return this.sampleEventsInstance;
  }

  get events(): QueueEvents {
    this.eventsInstance ??= new QueueEvents(runtimeQueueName("official", this.descriptor), {
      connection: redisConnection(this.redisUrl),
    });
    return this.eventsInstance;
  }

  /**
   * `jobId` is the submission id, so BullMQ deduplicates: a retried request or
   * a double-clicked button cannot enqueue the same grading twice.
   */
  async enqueue(submissionId: string, descriptor?: NativeAnyRuntimeDescriptor | null): Promise<void> {
    await (descriptor ? this.forRuntime(descriptor) : this).queue.add(
      "grade",
      { submissionId },
      { jobId: submissionId },
    );
  }

  async enqueuePractice(attemptId: string, descriptor?: NativeAnyRuntimeDescriptor | null): Promise<void> {
    await (descriptor ? this.forRuntime(descriptor) : this).practiceQueue.add("practice", { attemptId }, { jobId: attemptId });
  }

  async enqueueLibraryCheck(checkId: string, descriptor?: NativeAnyRuntimeDescriptor | null): Promise<void> {
    await (descriptor ? this.forRuntime(descriptor) : this).practiceQueue.add("library-check", { attemptId: checkId, kind: "library" }, { jobId: checkId });
  }

  /** Dispatch again a check whose job was lost or whose worker did not know it. */
  async redispatchLibraryCheck(checkId: string, descriptor?: NativeAnyRuntimeDescriptor | null): Promise<void> {
    const queue = (descriptor ? this.forRuntime(descriptor) : this).practiceQueue;
    const job = await queue.getJob(checkId);
    if (isLiveJobState(await job?.getState())) return;
    await job?.remove().catch(() => undefined);
    await this.enqueueLibraryCheck(checkId, descriptor);
  }

  /**
   * A repair, identified by its run *and* its submission.
   *
   * Deliberately not `jobId: submissionId`, which is what `enqueue` uses so a
   * double-clicked submit cannot grade twice. A repair is a new row and would
   * not collide with a live job anyway, but naming the run keeps the id
   * readable in a worker log and makes a retried dispatch inside one run
   * deduplicate exactly as the live path does.
   */
  async enqueueRegrade(job: RegradeJob, descriptor?: NativeAnyRuntimeDescriptor | null): Promise<void> {
    await (descriptor ? this.forRuntime(descriptor) : this).regradeQueue.add("regrade", job, {
      jobId: `regrade-${job.runId}-${job.submissionId}`,
    });
  }

  /**
   * A Redis token bucket shared by every API replica. Keeping it beside the
   * queue means a Redis outage fails submission before a durable row is
   * created, avoiding a permanently in-flight record that blocks retries.
   */
  /**
   * A plain Redis client for counters and short-lived records, shared by the
   * submission limiter and sample checks. Fails fast rather than queueing
   * commands, so a Redis outage is an error the caller can report.
   */
  async redis(): Promise<Redis> {
    if (!this.rateLimitClient || this.rateLimitClient.status === "end") {
      this.rateLimitClient = new Redis(this.redisUrl, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        lazyConnect: true,
      });
      this.rateLimitClient.on("error", (error) => {
        this.logger.warn(`redis client: ${error.message}`);
      });
      this.rateLimitConnection = this.rateLimitClient.connect();
    }
    await this.rateLimitConnection;
    return this.rateLimitClient;
  }

  async consumeSubmissionToken(
    userId: string,
    capacity: number,
    windowMs: number,
  ): Promise<boolean> {
    const client = await this.redis();
    const result = await client.eval(
      TOKEN_BUCKET_SCRIPT,
      1,
      `cove:submission-rate:${userId}`,
      String(capacity),
      String(windowMs),
      String(Date.now()),
    );
    return Number(result) === 1;
  }

  createWorker(
    handler: (job: {
      data: GradingJob;
      updateProgress: (progress: GradingProgress) => Promise<void>;
      queuedAtMs?: number;
    }) => Promise<unknown>,
    concurrency: number,
  ): Worker<GradingJob> {
    const worker = new Worker<GradingJob>(
      runtimeQueueName("official", this.descriptor),
      (job) => processWhenReady(job, () =>
        handler({
          data: job.data,
          queuedAtMs: job.timestamp,
          updateProgress: (progress) => job.updateProgress(progress),
        })),
      // A native worker holds many fetched jobs. If it dies, a whole class waits
      // for them: their locks end after 15 seconds instead of 30.
      { connection: redisConnection(this.redisUrl), autorun: this.descriptor?.engine !== "native-java", concurrency,
        ...(this.descriptor ? { stalledInterval: 10_000, lockDuration: 15_000 } : {}) },
    );

    worker.on("failed", (job, error) => {
      this.logger.error(
        `grading job ${job?.id ?? "unknown"} failed: ${error.message}`,
      );
    });
    return worker;
  }

  createPracticeWorker(handler: (job: PracticeJob, queuedAtMs?: number) => Promise<void>, concurrency: number): Worker<PracticeJob> {
    const worker = new Worker<PracticeJob>(runtimeQueueName("practice", this.descriptor), (job) => processWhenReady(job, () => handler(job.data, job.timestamp)), {
      connection: redisConnection(this.redisUrl), autorun: this.descriptor?.engine !== "native-java", concurrency,
    });
    worker.on("failed", (job, error) => this.logger.error(`practice job ${job?.id ?? "unknown"} failed: ${error.message}`));
    return worker;
  }

  createRegradeWorker(
    handler: (job: { data: RegradeJob; queuedAtMs?: number }) => Promise<unknown>,
    concurrency: number,
  ): Worker<RegradeJob> {
    const worker = new Worker<RegradeJob>(
      runtimeQueueName("regrade", this.descriptor),
      (job) => processWhenReady(job, () => handler({ data: job.data, queuedAtMs: job.timestamp })),
      { connection: redisConnection(this.redisUrl), autorun: this.descriptor?.engine !== "native-java", concurrency },
    );
    worker.on("failed", (job, error) => {
      this.logger.error(
        `[${job?.data.requestId ?? "-"}] regrade job ${job?.id ?? "unknown"} failed: ${error.message}`,
      );
    });
    return worker;
  }

  createSampleWorker(
    handler: (job: { data: SampleCheckJob; queuedAtMs?: number }) => Promise<unknown>,
    concurrency: number,
    onFailed: (checkId: string, error: Error) => void,
  ): Worker<SampleCheckJob> {
    const worker = new Worker<SampleCheckJob>(
      runtimeQueueName("sample", this.descriptor),
      (job) => processWhenReady(job, () => handler({ data: job.data, queuedAtMs: job.timestamp })),
      { connection: redisConnection(this.redisUrl), autorun: this.descriptor?.engine !== "native-java", concurrency },
    );
    worker.on("failed", (job, error) => {
      if (job) onFailed(job.data.checkId, error);
      // Never the source or the expected output: only which check failed.
      this.logger.error(`sample check ${job?.id ?? "unknown"} failed: ${error.message}`);
    });
    return worker;
  }

  async close(): Promise<void> {
    await Promise.all([...this.families.values()].map(family => family.close()));
    this.families.clear();
    await this.queueInstance?.close();
    await this.practiceInstance?.close();
    await this.regradeInstance?.close();
    await this.sampleInstance?.close();
    await this.eventsInstance?.close();
    await this.practiceEventsInstance?.close();
    await this.sampleEventsInstance?.close();
    await this.rateLimitClient?.quit().catch(() => undefined);
    this.queueInstance = null;
    this.practiceInstance = null;
    this.regradeInstance = null;
    this.sampleInstance = null;
    this.eventsInstance = null;
    this.practiceEventsInstance = null;
    this.sampleEventsInstance = null;
    this.rateLimitClient = null;
    this.rateLimitConnection = null;
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}
