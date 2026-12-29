import { RegradeRunner } from "./regrade.runner.js";
import type { PrismaService } from "../database/prisma.service.js";
import { frozenNativeDescriptor } from "./native-admission.js";
import { MAX_EXECUTION_ATTEMPTS } from "./grading.service.js";
import { isLiveJobState, JudgeQueue, runtimeQueueName } from "./judge.queue.js";

const PAGE = 100;
/**
 * The next page of waiting rows, oldest first. It starts again at the row the
 * last page ended on: that row may no longer be waiting, and skipping "one"
 * would then skip somebody else.
 */
const pageFrom = (id?: string) => ({ take: PAGE, orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }], ...(id ? { cursor: { id } } : {}) });
const nextPage = (rows: { id: string }[]) => rows.length === PAGE ? rows.at(-1)!.id : undefined;

/** A queued repair is dispatchable only once its entire run is ready. */
export class RuntimeRecovery {
  private runningCursor?: string;
  private queuedCursor?: string;
  private practiceCursor?: string;
  constructor(private readonly prisma: PrismaService, private readonly queue: JudgeQueue, private readonly families: JudgeQueue[] = [queue]) {}

  // A crashed API can leave a partial class holding students' submission
  // slots. End the run and cancel its waiting rows in the same statement.
  // Both workers can do this. PostgreSQL rechecks the deadline after waiting
  // for a batch that refreshed it, and only one worker can win the update.
  private recoverRepairs(queues: string[]) {
    return this.prisma.$queryRaw<Array<{ id: string; regradeRunId: string }>>`
      WITH expired AS (
        UPDATE platform_operation_runs
        SET status = 'FAILED', failure_reason = 'RUN_LOST', finished_at = now(), preparing_until = NULL
        WHERE preparing_until <= now() AND status IN ('RUNNING', 'FAILED')
        RETURNING id
      ), cancelled AS (
        UPDATE submissions SET status = 'CANCELLED', failure_reason = 'RUN_LOST',
          graded_at = now(), regrade_counted_at = now()
        WHERE regrade_run_id IN (SELECT id FROM expired) AND status = 'QUEUED'
      )
      SELECT id, regrade_run_id AS "regradeRunId" FROM submissions
      WHERE execution_queue = ANY(${queues}::text[]) AND regrade_run_id IS NOT NULL
        AND regrade_counted_at IS NULL AND status IN ('PASSED', 'FAILED', 'ERRORED', 'CANCELLED')
      LIMIT ${PAGE}`;
  }

  async sweep() {
    const descriptor = this.queue.descriptor;
    // Match the persisted queue as well as the immutable snapshot. One batch
    // covers all installed families, including accepted work during an outage.
    const official = new Map(this.families.map(q => [runtimeQueueName("official", q.descriptor), q]));
    const repairs = this.families.map(q => runtimeQueueName("regrade", q.descriptor));
    const practice = new Map(this.families.map(q => [q.descriptor ? runtimeQueueName("practice", q.descriptor) : null, q]));
    const family = descriptor ? { executionQueue: { in: [...official.keys(), ...repairs] } }
      : { OR: [{ executionQueue: null }, { executionQueue: repairs[0] }] };
    const select = { id: true, status: true, executionQueue: true, executionRuntimeSnapshot: true, regradeRunId: true, startedAt: true, executionId: true, executionAttempt: true } as const;
    // Queue repair cannot be starved by long healthy RUNNING jobs. Every list is
    // read in pages that rotate, so row 101 is reached on the next sweep.
    const [queued, running, uncounted, attempts] = await Promise.all([
      this.prisma.submission.findMany({ where: { ...family, status: "QUEUED", createdAt: { lt: new Date(Date.now() - 30_000) },
        regradeRun: { isNot: { preparingUntil: { not: null } } } },
        ...pageFrom(this.queuedCursor), select }),
      this.prisma.submission.findMany({ where: { ...family, status: "RUNNING", ...(this.runningCursor ? { id: { gt: this.runningCursor } } : {}) },
        take: 100, orderBy: { id: "asc" }, select }),
      this.recoverRepairs(repairs),
      this.prisma.staffPracticeAttempt.findMany({
        where: { executionQueue: descriptor ? { in: [...practice.keys()].filter((name): name is string => name !== null) } : null, status: { in: ["QUEUED", "RUNNING"] }, createdAt: { lt: new Date(Date.now() - 30_000) } },
        ...pageFrom(this.practiceCursor), select: { id: true, executionQueue: true, status: true, startedAt: true },
      }),
    ]);
    this.runningCursor = nextPage(running);
    this.queuedCursor = nextPage(queued);
    this.practiceCursor = nextPage(attempts);
    const rows = [...queued, ...running];
    for (const row of rows) {
      const runtime = frozenNativeDescriptor(row.executionRuntimeSnapshot);
      // A corrupt stored queue cannot authorize execution on another release.
      const queue = official.get(runtimeQueueName("official", runtime));
      const expected = row.regradeRunId ? runtimeQueueName("regrade", runtime)
        : runtime ? runtimeQueueName("official", runtime) : null;
      if (!queue || row.executionQueue !== expected) continue;
      const target = row.regradeRunId ? queue.regradeQueue : queue.queue;
      const jobId = row.regradeRunId ? `regrade-${row.regradeRunId}-${row.id}` : row.id;
      const job = await target.getJob(jobId);
      const state = await job?.getState();
      const dispatch = () => row.regradeRunId
        ? queue.enqueueRegrade({ runId: row.regradeRunId, submissionId: row.id, requestId: null })
        : queue.enqueue(row.id);
      // The id is taken until a finished job is gone. Work that is waiting,
      // delayed or running keeps its job: adding it again changes nothing.
      const clearFinished = async () => { if (!isLiveJobState(state)) await job?.remove().catch(() => undefined); };
      if (row.status === "RUNNING") {
        // BullMQ renews its lock while a healthy job runs; wall-clock age alone proves nothing.
        if (state === "active" || !row.startedAt || Date.now() - row.startedAt.getTime() < 60_000) continue;
        const claim = { id: row.id, status: "RUNNING" as const, startedAt: row.startedAt, executionId: row.executionId };
        if (row.executionAttempt < MAX_EXECUTION_ATTEMPTS) {
          // Once more on a healthy worker. A stop between any two of these steps
          // leaves a row that the next sweep still finds.
          await clearFinished();
          const { count } = await this.prisma.submission.updateMany({ where: claim, data: { status: "QUEUED", executionId: null } });
          if (count) await dispatch();
          continue;
        }
        await this.prisma.submission.updateMany({ where: claim,
          data: { status: "ERRORED", failureReason: "WORKER_LOST", gradedAt: new Date() } });
        if (row.regradeRunId) await new RegradeRunner(this.prisma).account({ runId: row.regradeRunId, submissionId: row.id, requestId: null });
        continue;
      }
      if (state === "failed") { await job!.retry(); continue; }
      if (isLiveJobState(state)) continue;
      // No job, or one that ended without grading this row.
      await clearFinished();
      await dispatch();
    }
    for (const row of uncounted) await new RegradeRunner(this.prisma).account({ runId: row.regradeRunId!, submissionId: row.id, requestId: null });
    for (const row of attempts) {
      const queue = practice.get(row.executionQueue);
      if (!queue) continue;
      const job = await queue.practiceQueue.getJob(row.id);
      const state = await job?.getState();
      if (row.status === "QUEUED") {
        if (state === "failed") await job!.retry();
        else if (!job) await queue.enqueuePractice(row.id);
      } else if (state !== "active" && row.startedAt && Date.now() - row.startedAt.getTime() >= 60_000) {
        await this.prisma.staffPracticeAttempt.updateMany({ where: { id: row.id, status: "RUNNING", startedAt: row.startedAt },
          data: { status: "ERRORED", gradedAt: new Date() } });
      }
    }
  }
}
