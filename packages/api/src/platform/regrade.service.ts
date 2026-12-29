import { NativeAdmission, frozenNativeDescriptor, matchesExerciseRuntime } from "../judge/native-admission.js";
import { JudgeQueue, runtimeQueueName } from "../judge/judge.queue.js";
import type { NativeAnyRuntimeDescriptor } from "@cove/shared";
import { nativeRuntimeVersion } from "@cove/grading-runtime";
import { quizDefinitionSchema } from "@cove/shared";
import { randomUUID } from "node:crypto";
import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  OPERATION_RUNS_PAGE_MAX,
  STALE_PROBLEMS_MAX,
  type ListOperationRunsInput,
  type ListStaleProblemsInput,
  type OperationRun,
  type OperationRunList,
  type PlanRegradeInput,
  type RegradePlan,
  type StaleProblemBoard,
  type StartRegradeInput,
} from "@cove/shared";

import type { ApiEnvironment } from "../config/env.schema.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AuditService } from "../academies/audit.service.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { PlatformAccessService } from "../authorization/platform-access.service.js";
import {
  gradingSnapshotFor,
  resolveGradingProfile,
} from "../judge/grading-profile.js";
import { AppException } from "../common/app-exception.js";
import { currentSupportGrantId } from "../common/request-context.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";

/**
 * The ceiling on one run.
 *
 * A plan is one submission per affected student, so this is a number of
 * students at one problem — a figure in the tens for a class and the low
 * hundreds for an academy. The cap exists so that a mistake somewhere upstream
 * shows up as a refusal an operator can read rather than as a transaction that
 * takes the database down.
 */
export const REGRADE_MAX_SUBMISSIONS = 2_000;

/** How many repairs are written per transaction while a plan is expanded. */
const CREATE_CHUNK = 100;

/**
 * How long a counted-but-unconfirmed plan holds its problem.
 *
 * A plan claims the in-flight slot the moment it is counted, so two people
 * cannot both be looking at one and both confirm it. The cost is that a plan
 * nobody confirms — a closed tab, a browser crash, a reader who thought better
 * of it — would hold that problem forever, and the surface would report it as
 * "running now" while nothing ran. Ten minutes is far longer than reading a
 * confirmation dialog and far shorter than a working day.
 */
const PLAN_ABANDONED_AFTER_MS = 10 * 60_000;

/**
 * How long a dispatched run may go untouched before it is treated as lost.
 *
 * Its repairs are ordinary queued submissions, so BullMQ's own retries and the
 * judge's stale sweep resolve anything survivable long before this. A run still
 * in `RUNNING` an hour later lost its API process mid-dispatch, and holding the
 * problem on its behalf helps nobody.
 */
const RUN_STUCK_AFTER_MS = 60 * 60_000;

/**
 * How long a run may have no repair waiting or being graded.
 *
 * Its repairs are written within seconds of the start. A run that is still
 * `RUNNING` ten minutes later with none of them unfinished lost its last write,
 * or its API process between two parts, and nothing will ever end it.
 */
const ORPHANED_AFTER_MS = 10 * 60_000;

const unfinishedRepair: Prisma.SubmissionWhereInput = { status: { in: ["QUEUED", "RUNNING"] } };

type StaleRow = { submissionId: string; userId: string };

/**
 * Re-grading the submissions a corrected problem left behind.
 *
 * ## The defect this exists to repair
 *
 * When an author corrects a test case, `ProgrammingExercise.gradingRevision`
 * increments. Nothing rewrites the work already graded against the old one, and
 * three surfaces then compare the two revisions and quietly stop trusting what
 * they hold: a student's own problem status falls back to their draft, their
 * overview stops counting the solve, and the teacher's progress view marks the
 * revision stale. Every student who had solved the problem sees it as unsolved,
 * and nothing puts it back.
 *
 * There is a second population with more at stake. A test case whose expected
 * output was wrong *failed correct programs*. Those students were never paid,
 * and re-grading them at the corrected revision takes the `solvedNow` branch in
 * `GradingService` — they are recorded as solving it and earn the award, and
 * any lecture or course they complete by it.
 *
 * ## Why a repair is a new submission
 *
 * A `Submission` owns an immutable snapshot: its grading cases, its limits, its
 * language, and the titles that printed when it was written. Re-running one in
 * place would grade it against the *old* cases and prove nothing; overwriting
 * the snapshot would destroy the history the snapshot exists to protect. So a
 * repair is a new row carrying the student's original code and the problem's
 * current snapshot — which also means it is `QUEUED`, and the judge's
 * claim-by-conditional-update works on it unchanged.
 *
 * `regradeRunId` is what marks it. Two things read that column: `nextProgress`
 * leaves the attempt count alone, and every history a person reads filters it
 * out.
 */
@Injectable()
export class RegradeService {
  private readonly logger = new Logger(RegradeService.name);
  private nativeQueue?: JudgeQueue;
  private nativeAdmission?: NativeAdmission;
  private native() {
    const redisUrl = this.config.get<string>("REDIS_URL");
    if (!redisUrl) throw new Error("Native repair requires Redis");
    this.nativeQueue ??= new JudgeQueue(redisUrl);
    return this.nativeAdmission ??= new NativeAdmission(this.config, this.prisma, this.nativeQueue);
  }
  async onModuleDestroy() { await this.nativeQueue?.close(); }

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: PlatformAccessService,
    private readonly academyAccess: AcademyAccessService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<ApiEnvironment, true>,
  ) {}

  /* --------------------------------------------------------- authorization */

  /**
   * Who may repair one academy's records.
   *
   * Two axes answer, and the order matters. A Cove operator holding
   * `platform.health.read` may act in any academy — that is the whole point of
   * the console. An academy's own Team Lead or Manager may act in theirs, and
   * nowhere else, through `curriculum.regrade`.
   *
   * The academy axis is the one that carries the argument. Re-grading was first
   * written as an operator-only act on the reasoning that it is nobody's job
   * inside the academy — but the person who *causes* it is an academy's own
   * Team Lead correcting a test case, and they are the one who knows which
   * problem was wrong and which class is waiting on it. Making them ask Cove to
   * repair their own students' records is the kind of dependency that ends in a
   * support ticket for a button.
   *
   * Platform is tried first rather than last. `AcademyAccessService` resolves
   * an operator standing in an academy as `MANAGER`, so checking it first would
   * make an operator's authority look like a membership in the audit trail.
   */
  private async authorize(
    identity: SupabaseIdentity,
    academyId: string,
  ): Promise<{ userId: string; viaPlatform: boolean }> {
    try {
      const operator = await this.access.requirePermission(
        identity.authUserId,
        "platform.health.read",
      );
      return { userId: operator.userId, viaPlatform: true };
    } catch (error) {
      if (!isPlatformDenial(error)) throw error;
    }
    const actor = await this.academyAccess.requirePermission(
      identity.authUserId,
      academyId,
      "curriculum.regrade",
    );
    return { userId: actor.userId, viaPlatform: false };
  }

  /**
   * The console's cross-academy reads, which no academy role can make.
   *
   * "Every run on the platform" is a question only an operator has, and an
   * academy asking it would be asking about other customers.
   */
  private async requireOperator(identity: SupabaseIdentity): Promise<void> {
    await this.access.requirePermission(
      identity.authUserId,
      "platform.health.read",
    );
  }

  /* ------------------------------------------------------------- the board */

  /**
   * Problems whose grading moved on without their submissions.
   *
   * One query per question rather than one per problem: the stale rows are
   * grouped in the database, and the titles are read for the handful of
   * materials that came back. Walking the academy's problems and counting each
   * would be a query per exercise on a page whose purpose is to show many.
   */
  async staleProblems(
    identity: SupabaseIdentity,
    input: ListStaleProblemsInput,
  ): Promise<StaleProblemBoard> {
    await this.authorize(identity, input.academyId);

    const rows = await this.prisma.$queryRaw<
      {
        materialId: string;
        currentRevision: number;
        staleCount: number;
        studentCount: number;
      }[]
    >`
      WITH latest AS (
        -- Each student's most recent verdict per problem, repairs included.
        -- Counting every behind-revision row instead would keep a problem on
        -- this board after its students had been repaired, because their
        -- original submission is still behind and still exists.
        SELECT DISTINCT ON (s.material_id, s.user_id)
          s.material_id,
          s.user_id,
          s.grading_revision AS revision
        FROM submissions s
        JOIN courses c ON c.id = s.course_id
        WHERE c.academy_id = ${input.academyId}::uuid
          AND s.status IN ('PASSED', 'FAILED')
        ORDER BY s.material_id, s.user_id, s.created_at DESC, s.id DESC
      ),
      behind AS (
        SELECT l.material_id, e.grading_revision AS current_revision
        FROM latest l
        JOIN programming_exercises e ON e.material_id = l.material_id
        WHERE l.revision < e.grading_revision
      )
      SELECT
        b.material_id AS "materialId",
        b.current_revision AS "currentRevision",
        COUNT(*)::int AS "studentCount",
        -- Every old answer still on file for this problem, which is the volume
        -- of history behind the repair rather than the work it will do.
        (
          SELECT COUNT(*)::int
          FROM submissions old
          WHERE old.material_id = b.material_id
            AND old.status IN ('PASSED', 'FAILED')
            AND old.grading_revision < b.current_revision
        ) AS "staleCount"
      FROM behind b
      GROUP BY b.material_id, b.current_revision
      ORDER BY COUNT(*) DESC, b.material_id
      LIMIT ${STALE_PROBLEMS_MAX + 1}
    `;
    // One more than the ceiling, so "there are more" is a fact rather than a
    // guess from a full page.
    const truncated = rows.length > STALE_PROBLEMS_MAX;
    if (truncated) rows.length = STALE_PROBLEMS_MAX;
    if (rows.length === 0) {
      return { rows: [], academyId: input.academyId, truncated: false };
    }

    const materialIds = rows.map((row) => row.materialId);
    const [materials, inFlight] = await Promise.all([
      this.prisma.material.findMany({
        where: { id: { in: materialIds } },
        select: {
          id: true,
          title: true,
          lecture: {
            select: {
              title: true,
              courseModule: {
                select: {
                  title: true,
                  course: { select: { id: true, title: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.platformOperationRun.findMany({
        where: {
          operation: "REGRADE_STALE_SUBMISSIONS",
          targetId: { in: materialIds },
          // A claim only counts while it is still alive, which is the same
          // cutoff `releaseAbandoned` writes with. Reading it as "any PLANNING
          // or RUNNING row" deadlocked the page: an abandoned plan showed the
          // problem as running, the running label replaced the button that
          // selects it, and the sweep that would have freed it only runs when
          // somebody plans — which they could no longer do.
          //
          // Applied as a filter rather than by sweeping here, because a board
          // is a read. The row is still tidied up, by the next plan against it.
          OR: [
            {
              status: "PLANNING" as const,
              createdAt: { gte: new Date(Date.now() - PLAN_ABANDONED_AFTER_MS) },
            },
            {
              status: "RUNNING" as const,
              startedAt: { gte: new Date(Date.now() - RUN_STUCK_AFTER_MS) },
              OR: [
                { startedAt: { gte: new Date(Date.now() - ORPHANED_AFTER_MS) } },
                { submissions: { some: unfinishedRepair } },
              ],
            },
          ],
        },
        select: { id: true, targetId: true },
      }),
    ]);

    const byId = new Map(materials.map((material) => [material.id, material]));
    const runByTarget = new Map(
      inFlight.map((run) => [run.targetId, run.id] as const),
    );

    return {
      academyId: input.academyId,
      truncated,
      rows: rows.flatMap((row) => {
        const material = byId.get(row.materialId);
        // A material deleted since its submissions were written. There is
        // nothing to re-grade against, and `grade()` would fail every job
        // `EXERCISE_UNAVAILABLE`, so it is not offered.
        if (!material) return [];
        const courseModule = material.lecture.courseModule;
        return [
          {
            materialId: row.materialId,
            problemTitle: material.title,
            courseId: courseModule.course.id,
            courseTitle: courseModule.course.title,
            moduleTitle: courseModule.title,
            lectureTitle: material.lecture.title,
            currentRevision: row.currentRevision,
            staleCount: row.staleCount,
            studentCount: row.studentCount,
            inFlightRunId: runByTarget.get(row.materialId) ?? null,
          },
        ];
      }),
    };
  }

  /* -------------------------------------------------------------- planning */

  /**
   * Counts what a re-grade would touch, and claims the problem while the
   * operator decides.
   *
   * The run is created before the count is shown, which is deliberate: it takes
   * the in-flight slot immediately, so two operators cannot both be looking at
   * a plan for the same problem and both confirm it. The cost is a `PLANNING`
   * row for a plan somebody abandoned, which is exactly the trace that explains
   * a question nobody asked out loud.
   */
  async planRegrade(
    identity: SupabaseIdentity,
    input: PlanRegradeInput,
    context: { requestId: string },
  ): Promise<RegradePlan> {
    const actor = await this.authorize(identity, input.academyId);
    const { material, currentRevision } = await this.requireProblem(input);

    const stale = await this.staleFor(input.materialId, currentRevision);
    if (stale.length === 0) {
      throw new AppException("OPERATION_PLAN_EMPTY", HttpStatus.CONFLICT);
    }
    if (stale.length > REGRADE_MAX_SUBMISSIONS) {
      throw new AppException("OPERATION_PLAN_TOO_LARGE", HttpStatus.CONFLICT);
    }

    await this.releaseAbandoned(input.materialId);

    const supportGrantId = currentSupportGrantId() ?? null;
    const run = await this.prisma
      .$transaction(async (tx) => {
        const created = await tx.platformOperationRun.create({
          data: {
            academyId: input.academyId,
            operation: "REGRADE_STALE_SUBMISSIONS",
            targetType: "material",
            targetId: input.materialId,
            actorUserId: actor.userId,
            requestId: context.requestId,
            supportGrantId,
            status: "PLANNING",
            plannedRevision: currentRevision,
            // One repair per student: `staleFor` already reduced to each
            // student's most recent stale attempt, so these two are the same
            // number and the console says so rather than implying more work.
            plannedCount: stale.length,
            studentCount: stale.length,
          },
        });
        await this.audit.write(tx, {
          actorUserId: actor.userId,
          academyId: input.academyId,
          action: "platform.regrade.planned",
          targetType: "material",
          targetId: input.materialId,
          after: {
            runId: created.id,
            revision: currentRevision,
            plannedCount: stale.length,
          },
          requestId: context.requestId,
        });
        return created;
      })
      .catch((error) => {
        throw this.asInFlightConflict(error);
      });

    return {
      runId: run.id,
      materialId: input.materialId,
      problemTitle: material.title,
      currentRevision,
      plannedCount: stale.length,
      studentCount: stale.length,
    };
  }

  /**
   * Gives back a slot nobody is using.
   *
   * Runs before every plan rather than on a timer: the only moment anybody
   * cares that a problem is claimed is when somebody wants to claim it, and a
   * sweep that fires then needs no scheduler, no second process, and no
   * reasoning about what happens when two of them run at once.
   *
   * Both states are marked `FAILED` rather than deleted. A run that was counted
   * and abandoned is a real thing that happened, and the runs table is where
   * somebody looks to find out why a problem sat there.
   */
  private async releaseAbandoned(materialId: string): Promise<void> {
    const now = Date.now();
    await this.prisma.platformOperationRun.updateMany({
      where: {
        operation: "REGRADE_STALE_SUBMISSIONS",
        targetId: materialId,
        status: "PLANNING",
        createdAt: { lt: new Date(now - PLAN_ABANDONED_AFTER_MS) },
      },
      data: {
        status: "FAILED",
        failureReason: "PLAN_ABANDONED",
        finishedAt: new Date(),
      },
    });
    await this.prisma.platformOperationRun.updateMany({
      where: {
        operation: "REGRADE_STALE_SUBMISSIONS",
        targetId: materialId,
        status: "RUNNING",
        OR: [
          { startedAt: { lt: new Date(now - RUN_STUCK_AFTER_MS) } },
          { startedAt: { lt: new Date(now - ORPHANED_AFTER_MS) }, submissions: { none: unfinishedRepair } },
        ],
      },
      data: {
        status: "FAILED",
        failureReason: "RUN_LOST",
        finishedAt: new Date(),
      },
    });
  }

  /**
   * The reader closed the dialog without confirming.
   *
   * The tidy half of `releaseAbandoned`: this frees the problem immediately
   * instead of ten minutes later, which is what somebody who changed their mind
   * and wants to pick a different problem actually needs. The sweep stays,
   * because a closed tab never calls this.
   */
  async cancelPlan(
    identity: SupabaseIdentity,
    input: StartRegradeInput,
  ): Promise<{ cancelled: boolean }> {
    const run = await this.prisma.platformOperationRun.findUnique({
      where: { id: input.runId },
      select: { academyId: true },
    });
    if (!run) return { cancelled: false };
    await this.authorize(identity, run.academyId);

    // Filtered on PLANNING, so a confirm that landed first wins and a cancel
    // arriving after it cannot stop a run that is already dispatching.
    const released = await this.prisma.platformOperationRun.updateMany({
      where: { id: input.runId, status: "PLANNING" },
      data: {
        status: "FAILED",
        failureReason: "PLAN_CANCELLED",
        finishedAt: new Date(),
      },
    });
    return { cancelled: released.count > 0 };
  }

  /* ------------------------------------------------------------ dispatching */

  /**
   * Writes the repairs and hands them to the judge.
   *
   * Expansion is synchronous rather than a fan-out job, because a plan is one
   * row per affected student at one problem and `REGRADE_MAX_SUBMISSIONS`
   * refuses anything that is not. The grading itself is not synchronous: these
   * rows leave `QUEUED` and the judge takes them at its own pace.
   *
   * The plan is re-read here rather than trusted from `planRegrade`. A student
   * may have resubmitted while the confirmation dialog was open, and re-grading
   * a submission they have already superseded would repair a record with older
   * code than the student's own.
   */
  async startRegrade(
    identity: SupabaseIdentity,
    input: StartRegradeInput,
    dispatch: (job: {
      runId: string;
      submissionId: string;
      requestId: string | null;
    }, descriptor?: NativeAnyRuntimeDescriptor | null) => Promise<void>,
  ): Promise<OperationRun> {
    const run = await this.prisma.platformOperationRun.findUnique({
      where: { id: input.runId },
    });
    if (!run) {
      throw new AppException("OPERATION_RUN_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    // Authorized against the run's own academy, read first. A Team Lead may
    // only start a run in the academy they hold, and the run is what says which
    // academy that is — taking it from the caller would let them name theirs.
    const actor = await this.authorize(identity, run.academyId);
    if (run.status !== "PLANNING") {
      throw new AppException("OPERATION_RUN_NOT_PENDING", HttpStatus.CONFLICT);
    }

    const { currentRevision } = await this.requireProblem({
      academyId: run.academyId,
      materialId: run.targetId,
    });
    // Whoever changes the plan's status first has it. A second confirmation,
    // or a cancel that came first, finds no plan any more and changes nothing.
    const claim = async (
      db: Pick<Prisma.TransactionClient, "platformOperationRun">,
      data: Prisma.PlatformOperationRunUpdateManyMutationInput,
    ) => {
      const { count } = await db.platformOperationRun.updateMany({
        where: { id: run.id, status: "PLANNING" },
        data,
      });
      if (count === 0) {
        throw new AppException("OPERATION_RUN_NOT_PENDING", HttpStatus.CONFLICT);
      }
    };
    // The operator approved this revision and at most this many students.
    // A new submission can shrink a plan, but an edit or a larger class
    // requires a new preview. Release the old plan in the same conditional write.
    if (run.plannedRevision !== currentRevision) {
      await claim(this.prisma, { status: "FAILED", finishedAt: new Date(), failureReason: "EXERCISE_CHANGED" });
      throw new AppException("SAMPLE_CHECK_STALE", HttpStatus.CONFLICT);
    }
    const stale = await this.staleFor(run.targetId, currentRevision);
    if (stale.length > REGRADE_MAX_SUBMISSIONS || stale.length > run.studentCount) {
      const code = stale.length > REGRADE_MAX_SUBMISSIONS ? "OPERATION_PLAN_TOO_LARGE" : "OPERATION_PLAN_CHANGED";
      await claim(this.prisma, { status: "FAILED", finishedAt: new Date(), failureReason: code });
      throw new AppException(code, HttpStatus.CONFLICT);
    }
    if (stale.length === 0) {
      await claim(this.prisma, { status: "COMPLETED", finishedAt: new Date(), plannedCount: 0, studentCount: 0 });
      return this.run(identity, { runId: run.id });
    }

    const intents: Array<{ submissionId: string; descriptor: NativeAnyRuntimeDescriptor | null }> = [];
    // Finish every durable chunk before touching Redis. An outage must not erase the later work.
    for (let index = 0; index < stale.length; index += CREATE_CHUNK) {
      const chunk = stale.slice(index, index + CREATE_CHUNK);
      try {
        // Read committed, so that what is read after the lock includes every
        // submission the lock waited for.
        intents.push(...await this.prisma.$transaction(async tx => {
          await this.holdProblem(tx, run.targetId);
          // The start, its audit entry and the first repairs are one write. If
          // any of them fails there is still only a plan, and the same
          // confirmation works later. A run that had started without repairs
          // would hold the problem until somebody noticed.
          if (index === 0) {
            await claim(tx, {
              status: "RUNNING",
              startedAt: new Date(),
              plannedCount: stale.length,
              studentCount: stale.length,
            });
            await this.audit.write(tx, {
              actorUserId: actor.userId,
              academyId: run.academyId,
              action: "platform.regrade.started",
              targetType: "material",
              targetId: run.targetId,
              before: { revision: currentRevision, plannedCount: stale.length },
              requestId: run.requestId ?? undefined,
              supportGrantId: run.supportGrantId ?? undefined,
            });
          }
          const rows = await this.writeRepairs(tx, run.id, run.targetId, currentRevision, chunk.map(row => row.userId));
          // The run waits only for what is written. A student who was left out
          // stays on the board, or has a newer submission of their own.
          const leftOut = chunk.length - rows.length;
          const last = index + CREATE_CHUNK >= stale.length;
          const nothing = last && intents.length + rows.length === 0;
          // Earlier batches are visible to recovery. Release them only in
          // the transaction that commits the last batch. A late API process
          // must roll back its inserts if recovery already ended the run.
          const { count } = await tx.platformOperationRun.updateMany({ where: { id: run.id, status: "RUNNING" }, data: {
            preparingUntil: last ? null : new Date(Date.now() + ORPHANED_AFTER_MS),
            dispatchedCount: { increment: rows.length },
            plannedCount: { decrement: leftOut },
            studentCount: { decrement: leftOut },
            ...(nothing ? { status: "COMPLETED", finishedAt: new Date() } : {}),
          } });
          if (!count) throw new AppException("OPERATION_RUN_NOT_PENDING", HttpStatus.CONFLICT);
          return rows;
        }, { isolationLevel: "ReadCommitted", timeout: 10_000 }));
      } catch (error) {
        if (isExerciseChanged(error)) {
          await this.withdraw(run.id, index === 0 ? "PLANNING" : "RUNNING");
          throw error;
        }
        if (index === 0 || (error instanceof AppException && error.code === "OPERATION_RUN_NOT_PENDING")) throw error;
        this.logger.warn(`regrade ${run.id}: stopped after ${intents.length} of ${stale.length} repairs: ${String(error)}`);
        // A failed batch can still leave a smaller valid run. Never enqueue
        // that work if the write that makes it ready failed or lost a race.
        const { count } = await this.prisma.platformOperationRun.updateMany({
          where: { id: run.id, status: "RUNNING", preparingUntil: { not: null }, dispatchedCount: intents.length },
          data: {
            preparingUntil: null,
            plannedCount: intents.length,
            studentCount: intents.length,
            ...(intents.length === 0 ? { status: "FAILED", failureReason: "RUN_LOST", finishedAt: new Date() } : {}),
          },
        });
        if (!count) throw new AppException("OPERATION_RUN_NOT_PENDING", HttpStatus.CONFLICT);
        break;
      }
    }

    let dispatched = 0;
    const deadline = Date.now() + 5_000;
    for (const { submissionId, descriptor } of intents) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          dispatch({ runId: run.id, submissionId, requestId: run.requestId }, descriptor),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Regrade dispatch deadline")), remaining); }),
        ]);
        dispatched += 1;
      } catch {
        // Stable BullMQ IDs dedupe late acknowledgements; persisted intents are recovered by the matching family.
      } finally { clearTimeout(timer); }
    }
    this.logger.log(
      `[${run.requestId ?? "-"}] regrade ${run.id}: recorded ${intents.length} repair intents, ${dispatched} enqueue acknowledgements`,
    );
    return this.run(identity, { runId: run.id });
  }

  /**
   * Takes back a run whose exercise changed before all its repairs were written.
   *
   * None was handed to the judge yet. Grading them would judge a part of the
   * class by the old tests, so they are cancelled, and those students are
   * offered again with everybody else. The exercise is free for a new plan at
   * once.
   */
  private async withdraw(runId: string, status: "PLANNING" | "RUNNING"): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.platformOperationRun.updateMany({
        where: { id: runId, status },
        data: { status: "FAILED", failureReason: "EXERCISE_CHANGED", finishedAt: now, preparingUntil: null },
      });
      if (count === 0 || status === "PLANNING") return;
      await tx.submission.updateMany({
        where: { regradeRunId: runId, status: "QUEUED" },
        data: { status: "CANCELLED", failureReason: "EXERCISE_CHANGED", gradedAt: now, regradeCountedAt: now },
      });
    });
  }

  /* ---------------------------------------------------------------- reading */

  async run(
    identity: SupabaseIdentity,
    input: { runId: string },
  ): Promise<OperationRun> {
    const run = await this.prisma.platformOperationRun.findUnique({
      where: { id: input.runId },
      include: runInclude,
    });
    if (!run) {
      throw new AppException("OPERATION_RUN_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    await this.authorize(identity, run.academyId);
    return this.toRun(run);
  }

  async runs(
    identity: SupabaseIdentity,
    input: ListOperationRunsInput,
  ): Promise<OperationRunList> {
    // Narrowed to one academy, an academy role may ask. Unnarrowed, this is
    // "every run on the platform", which is an operator's question and would
    // otherwise be an academy reading about other customers.
    if (input.academyId) await this.authorize(identity, input.academyId);
    else await this.requireOperator(identity);

    const runs = await this.prisma.platformOperationRun.findMany({
      where: input.academyId ? { academyId: input.academyId } : {},
      orderBy: { createdAt: "desc" },
      take: Math.min(input.limit, OPERATION_RUNS_PAGE_MAX),
      include: runInclude,
    });
    const titles = await this.titlesFor(runs.map((run) => run.targetId));
    return { runs: runs.map((run) => this.toRun(run, titles)) };
  }

  /* ------------------------------------------------------------- internals */

  /**
   * §5.10's five rules, written once.
   *
   * `DISTINCT ON` is rule 4: one row per student, their most recent terminal
   * attempt. Re-grading the earlier ones would repair nothing the latest does
   * not, at a cost proportional to how much a student struggled — which is the
   * wrong thing for a repair to be proportional to.
   *
   * **The revision test is applied after that, not before it, and a repair is
   * an ordinary row inside it.** Filtering repairs out first was a bug: their
   * original submission stayed the newest row that matched, so a student came
   * back stale after being repaired and every later run re-graded them again.
   * Letting a repair be the newest submission makes the query self-correcting —
   * a student repaired at the current revision is no longer behind, and a
   * second revision bump makes their repair stale in turn, which is exactly
   * what should happen.
   */
  private async staleFor(
    materialId: string,
    currentRevision: number,
    db: Pick<Prisma.TransactionClient, "$queryRaw"> = this.prisma,
    among?: string[],
  ): Promise<StaleRow[]> {
    return db.$queryRaw<StaleRow[]>`
      SELECT latest."submissionId", latest."userId"
      FROM (
        SELECT DISTINCT ON (s.user_id)
          s.id AS "submissionId",
          s.user_id AS "userId",
          s.grading_revision AS revision
        FROM submissions s
        WHERE s.material_id = ${materialId}::uuid
          AND s.status IN ('PASSED', 'FAILED')
          ${among ? Prisma.sql`AND s.user_id = ANY(${among}::uuid[])` : Prisma.empty}
        ORDER BY s.user_id, s.created_at DESC, s.id DESC
      ) latest
      WHERE latest.revision < ${currentRevision}
        -- One submission per student is graded at a time. Somebody whose own
        -- new one is being graded needs no repair, and a repair next to it
        -- would be refused together with everybody else's.
        AND NOT EXISTS (
          SELECT 1 FROM submissions active
          WHERE active.material_id = ${materialId}::uuid
            AND active.user_id = latest."userId"
            AND active.status IN ('QUEUED', 'RUNNING')
        )
      LIMIT ${REGRADE_MAX_SUBMISSIONS + 1}
    `;
  }

  /**
   * Keeps authors and students of one problem out until the transaction ends.
   *
   * An author's edit locks the course first, so it is wholly before or wholly
   * after the repairs, and the two cannot wait for each other. A submission
   * holds the material `FOR SHARE` from before it reads the exercise until it
   * is saved: each one is either saved and visible to the next statement here,
   * or waits and then finds the repair. Without this a repair could be written
   * from code the student had just replaced.
   */
  private async holdProblem(tx: Prisma.TransactionClient, materialId: string): Promise<void> {
    await tx.$queryRaw`
      SELECT id FROM courses WHERE id = (
        SELECT cm.course_id FROM materials m
        JOIN lectures l ON l.id = m.lecture_id
        JOIN course_modules cm ON cm.id = l.course_module_id
        WHERE m.id = ${materialId}::uuid
      ) FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM materials WHERE id = ${materialId}::uuid FOR NO KEY UPDATE`;
  }

  /**
   * One chunk of repairs, each a new submission carrying the student's code and
   * the problem's current snapshot. Call it with the problem held: who still
   * needs a repair, and from which code, is decided here and not in the plan.
   *
   * `revision` is the one the whole run repairs to. An author may save between
   * two chunks, and one class must not be judged by two sets of tests.
   *
   * The problem is read once and everything is written in one statement each,
   * because students who submit wait for this transaction.
   *
   * `solveSessionId` and `solveElapsedSec` are deliberately absent: nobody sat
   * down and solved anything, and a synthetic solve time would corrupt the
   * teacher analytics that read those columns. `classId` is copied, because
   * point attribution and class rankings must keep describing the class the
   * work was actually done in — and a submission written before class
   * attribution existed has none, which is why those students' records are
   * repaired and their points are not.
   */
  private async writeRepairs(
    tx: Prisma.TransactionClient,
    runId: string,
    materialId: string,
    revision: number,
    userIds: string[],
  ): Promise<Array<{ submissionId: string; descriptor: NativeAnyRuntimeDescriptor | null }>> {
    const material = await tx.material.findUnique({
      where: { id: materialId },
      select: {
        title: true,
        position: true,
        programmingExercise: {
          select: {
            quiz: true,
            description: true,
            gradingRevision: true,
            language: true,
            sourceProject: true,
            timeLimitMs: true,
            memoryLimitMb: true,
            // The profile, whole: a repair is graded by the rules the
            // exercise has now, exactly as a fresh submission would be.
            gradingMode: true,
            gradingSemanticVersion: true,
            inputPromptPolicy: true,
            totalTimeLimitMs: true,
            comparatorTimeLimitMs: true,
            continuationPolicy: true,
            exitStatusPolicy: true,
            materialMaximumHundredths: true,
            materialScorePolicy: true,
            testCases: {
              orderBy: { position: "asc" },
              select: {
                input: true,
                expectedOutput: true,
                visibility: true,
                comparator: true,
                weight: true,
                timeLimitMsOverride: true,
                softTimeLimitMs: true,
                softPenalty: true,
                label: true,
              },
            },
          },
        },
        lecture: {
          select: {
            title: true,
            position: true,
            courseModule: {
              select: {
                title: true,
                position: true,
                course: { select: { title: true } },
              },
            },
          },
        },
      },
    });
    const exercise = material?.programmingExercise;
    if (exercise && exercise.gradingRevision !== revision) {
      // "This problem was updated. Refresh the page and try again."
      throw new AppException("SAMPLE_CHECK_STALE", HttpStatus.CONFLICT);
    }
    if (!material || !exercise || (!exercise.quiz && exercise.testCases.length === 0)) return [];
    const quiz = exercise.quiz == null ? null : quizDefinitionSchema.parse(exercise.quiz);
    // Same admission rule as a student's submission: no repair for a profile
    // no grader can judge.
    if (!quiz && resolveGradingProfile(exercise, exercise.testCases).kind === "unsupported") return [];

    const stale = await this.staleFor(materialId, revision, tx, userIds);
    const originals = await tx.submission.findMany({
      where: { id: { in: stale.map((row) => row.submissionId) } },
      select: {
        id: true,
        userId: true,
        sourceMaterialId: true,
        executionRuntimeSnapshot: true, engineVersion: true,
        courseId: true,
        course: { select: { academyId: true } },
        classId: true,
        code: true,
      },
    });

    // The runtime that will actually judge it, exactly as `SubmissionService`
    // stamps it: a repair is graded now, by this deployment, and must say so.
    // One class was graded on one runtime, or on very few.
    const runtimes = new Map<string, Promise<{ descriptor: NativeAnyRuntimeDescriptor | null; engineVersion: string; snapshot: ReturnType<typeof gradingSnapshotFor> }>>();
    const runtimeFor = (original: (typeof originals)[number], origin: NativeAnyRuntimeDescriptor | null) => {
      const engineVersion = origin ? origin.comparator.version : (original.engineVersion?.replace(/^pyodide-/, "") ?? this.config.get("PYODIDE_VERSION", { infer: true }));
      const key = JSON.stringify([original.course.academyId, engineVersion, origin]);
      const known = runtimes.get(key) ?? (async () => {
        const descriptor = origin && await this.native().retain(origin, {
          academyId: original.course.academyId, materialId, gradingRevision: exercise.gradingRevision, context: "live", kind: "regrade",
        }, exercise, tx);
        return { descriptor, engineVersion, snapshot: gradingSnapshotFor(exercise, { engineVersion, descriptor }) };
      })();
      runtimes.set(key, known);
      return known;
    };

    const { courseModule } = material.lecture;
    const created: Array<{ submissionId: string; descriptor: NativeAnyRuntimeDescriptor | null }> = [];
    const rows: Prisma.SubmissionCreateManyInput[] = [];
    let cases: ReturnType<typeof gradingSnapshotFor>["cases"] = [];
    for (const original of originals) {
      if (quiz && !quiz.choices.some((c) => c.id === original.code)) continue;
      const origin = frozenNativeDescriptor(original.executionRuntimeSnapshot);
      // A repair runs on the original's family. An exercise moved between
      // runtime families since has no runtime that could judge both.
      if (!quiz && !matchesExerciseRuntime(exercise.language, origin)) continue;
      const { descriptor, engineVersion, snapshot } = await runtimeFor(original, origin);
      const id = randomUUID();
      cases = quiz ? [] : snapshot.cases;
      rows.push({
        id,
        userId: original.userId,
        materialId,
        sourceMaterialId: original.sourceMaterialId,
        courseId: original.courseId,
        classId: original.classId,
        regradeRunId: runId,
        gradingRevision: exercise.gradingRevision,
        language: exercise.language,
        timeLimitMs: exercise.timeLimitMs,
        memoryLimitMb: exercise.memoryLimitMb,
        ...snapshot.submission,
        ...(quiz ? { quizSnapshot: { version: 1, title: material.title, description: exercise.description, definition: quiz } } : {}),
        code: original.code,
        totalCount: quiz ? 1 : exercise.testCases.length,
        engineVersion: descriptor ? nativeRuntimeVersion(descriptor) : engineVersion,
        executionQueue: runtimeQueueName("regrade", descriptor),
        problemTitle: material.title,
        courseTitle: courseModule.course.title,
        moduleTitle: courseModule.title,
        lectureTitle: material.lecture.title,
        modulePosition: courseModule.position,
        lecturePosition: material.lecture.position,
        problemPosition: material.position,
      });
      created.push({ submissionId: id, descriptor });
    }
    const [first, ...others] = created.map((row) => row.submissionId);
    if (!first) return [];
    await tx.submission.createMany({ data: rows });
    if (cases.length === 0) return created;
    // The tests are the same for every repair, whatever its runtime, and can be
    // megabytes. They are sent once and copied inside the database.
    await tx.submissionGradingCase.createMany({ data: cases.map((testCase) => ({ ...testCase, submissionId: first })) });
    if (others.length > 0) {
      await tx.$executeRaw`
        INSERT INTO submission_grading_cases (id, submission_id, position, input, expected_output, is_sample, comparator,
          weight, time_limit_ms_override, soft_time_limit_ms, soft_penalty, label, effective_time_limit_ms)
        SELECT gen_random_uuid(), other.id, c.position, c.input, c.expected_output, c.is_sample, c.comparator,
          c.weight, c.time_limit_ms_override, c.soft_time_limit_ms, c.soft_penalty, c.label, c.effective_time_limit_ms
        FROM submission_grading_cases c CROSS JOIN unnest(${others}::uuid[]) AS other(id)
        WHERE c.submission_id = ${first}::uuid`;
    }
    return created;
  }

  private async requireProblem(input: {
    academyId: string;
    materialId: string;
  }): Promise<{ material: { title: string }; currentRevision: number }> {
    const material = await this.prisma.material.findFirst({
      where: {
        id: input.materialId,
        lecture: {
          courseModule: { course: { academyId: input.academyId } },
        },
      },
      select: {
        title: true,
        programmingExercise: { select: { gradingRevision: true } },
      },
    });
    if (!material?.programmingExercise) {
      throw new AppException("EXERCISE_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    return {
      material: { title: material.title },
      currentRevision: material.programmingExercise.gradingRevision,
    };
  }

  /**
   * The partial unique index, read back as a refusal an operator understands.
   *
   * Postgres raises this, not a read-then-write, so two operators confirming
   * the same problem at the same moment race in the database and exactly one
   * wins. See `platform_operation_runs_one_in_flight_key`.
   */
  private asInFlightConflict(error: unknown): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return new AppException("OPERATION_ALREADY_RUNNING", HttpStatus.CONFLICT);
    }
    return error;
  }

  private async titlesFor(
    materialIds: string[],
  ): Promise<Map<string, string>> {
    if (materialIds.length === 0) return new Map();
    const materials = await this.prisma.material.findMany({
      where: { id: { in: materialIds } },
      select: { id: true, title: true },
    });
    return new Map(materials.map((material) => [material.id, material.title]));
  }

  private toRun(
    run: Prisma.PlatformOperationRunGetPayload<{ include: typeof runInclude }>,
    titles?: Map<string, string>,
  ): OperationRun {
    return {
      id: run.id,
      academyId: run.academyId,
      academySlug: run.academy.slug,
      academyName: run.academy.name,
      operation: run.operation,
      targetType: run.targetType,
      targetId: run.targetId,
      targetTitle: titles?.get(run.targetId) ?? null,
      actorName: run.actor.displayName ?? run.actor.username ?? "—",
      status: run.status,
      plannedCount: run.plannedCount,
      studentCount: run.studentCount,
      dispatchedCount: run.dispatchedCount,
      completedCount: run.completedCount,
      failedCount: run.failedCount,
      failureReason: run.failureReason,
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      finishedAt: run.finishedAt?.toISOString() ?? null,
    };
  }
}

/**
 * "You are not a Cove operator" — and nothing else.
 *
 * Only this one code means *try the academy axis instead*. A suspended account
 * or an incomplete profile must propagate: those are true of the caller
 * everywhere, and falling through would re-ask the same question of a different
 * service and answer it with a worse sentence.
 */
function isPlatformDenial(error: unknown): boolean {
  return (
    error instanceof AppException && error.code === "PLATFORM_ACCESS_DENIED"
  );
}

function isExerciseChanged(error: unknown): boolean {
  return error instanceof AppException && error.code === "SAMPLE_CHECK_STALE";
}

const runInclude = {
  academy: { select: { slug: true, name: true } },
  actor: { select: { displayName: true, username: true } },
} as const;
