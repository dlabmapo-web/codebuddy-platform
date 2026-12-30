import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { nativeRuntimeVersion } from "@cove/grading-runtime";
import { isCompiledLanguage, sameNativeRuntime } from "@cove/shared";
import { gradingDataLimits } from "@cove/shared/grading-limits";
import { frozenNativeDescriptor, matchesExerciseRuntime } from "./native-admission.js";
import { quizSnapshotSchema } from "@cove/shared";
import { Injectable, Logger } from "@nestjs/common";
import { ExecutionTelemetry, withExecutionCaseCount } from "./execution-telemetry.js";

import { PrismaService } from "../database/prisma.service.js";
import { PointAwardService } from "../points/point-award.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { OutputComparator } from "./comparator-pool.js";
import { casePythonError, noPythonError, type PythonErrorFields, withoutNul } from "./python-error-fields.js";
import { differenceOf } from "./output-difference.js";
import type { CompileResult, ExecutionEngine, ExecutionResult } from "./execution-engine.js";
import { evaluateEnhancedCase, GRADING_OVERHEAD_MS } from "./case-evaluator.js";
import { submissionEngine, type SubmissionEngine } from "./submission-session.js";
import {
  awardedWeightFor,
  caseOutcomeFor,
  nextProgress,
  shouldStopAfter,
  summarizeRun,
  summarizeWeightedRun,
  type GradeSummary,
} from "./grading.js";
import {
  isGccPolicy,
  resolveGradingProfile,
  runtimeMismatch,
  type ResolvedGradingProfile,
} from "./grading-profile.js";
import type { GradingProgress } from "./judge.queue.js";
import type { GateSlot } from "./native-job-gate.js";
import { timeScaleOf } from "./time-scaled-engine.js";
import { compileInputFor, redactCompileResult } from "./compile-input.js";

/**
 * After the last test nobody waits for the jail: the node counts it until it is
 * gone, as it does after a test that ran on its own. The worker also ends its
 * connection now, which ends the session too, so a failure here says nothing.
 */
const endSession = (runner: SubmissionEngine) => { void runner.close().catch(() => undefined); };

/** Everything about a submission that grading reads. All of it was frozen when the student submitted. */
const gradingSelect = {
  id: true, userId: true, materialId: true, courseId: true, code: true, gradingRevision: true,
  timeLimitMs: true, memoryLimitMb: true, inputPromptPolicy: true, gradingMode: true,
  gradingSemanticVersion: true, totalTimeLimitMs: true, comparatorTimeLimitMs: true,
  continuationPolicy: true, exitStatusPolicy: true, materialMaximumHundredths: true,
  materialScorePolicy: true, language: true, quizSnapshot: true, gradingPolicySnapshot: true,
  executionRuntimeSnapshot: true, classId: true, regradeRunId: true, status: true,
} as const satisfies Prisma.SubmissionSelect;

type GradingSubmission = Prisma.SubmissionGetPayload<{ select: typeof gradingSelect }>;
export type GradingWork = Omit<GradingSubmission,
  "quizSnapshot" | "gradingPolicySnapshot" | "executionRuntimeSnapshot" | "classId" | "regradeRunId" | "status"
> & {
  quizSnapshot: unknown;
  gradingPolicySnapshot?: unknown;
  executionRuntimeSnapshot?: unknown;
  gradingCases: Array<Omit<Prisma.SubmissionGradingCaseGetPayload<object>, "id" | "submissionId">>;
  classId?: string | null;
  regradeRunId?: string | null;
  /** This claim, and how many there have been. Only submissions are claimed. */
  executionId?: string | null;
  executionAttempt?: number;
};

type GradingTest = GradingWork["gradingCases"][number];

const testChars = (cases: GradingTest[]) => cases.reduce((total, item) => total + item.input.length + item.expectedOutput.length, 0);

/** A paused submission keeps its own copy of tests up to this size. */
const PAUSED_TEST_CHARS = 256 * 1024;

/**
 * The larger tests of paused submissions. A whole class can be paused at once,
 * nearly always on one exercise, so equal tests are kept once. There is room
 * for two exercises of the greatest size.
 */
class PausedTests {
  private readonly names = new WeakMap<object, string>();
  private readonly kept = new Map<string, { tests: Pick<GradingTest, "input" | "expectedOutput">[]; chars: number; users: number }>();
  private chars = 0;

  /** What the submission leaves here until it takes it back, or null when there is no room. */
  leave(cases: GradingTest[], chars: number) {
    let name = this.names.get(cases);
    if (!name) {
      // Tests are frozen with a submission, so one look at them is enough.
      const hash = createHash("sha256");
      for (const { input, expectedOutput } of cases) hash.update(`${input.length} ${expectedOutput.length} `).update(input).update(expectedOutput);
      this.names.set(cases, name = hash.digest("base64"));
    }
    let entry = this.kept.get(name);
    if (!entry) {
      if (this.chars + chars > 2 * gradingDataLimits.testSetChars) return null;
      entry = { tests: cases.map(({ input, expectedOutput }) => ({ input, expectedOutput })), chars, users: 0 };
      this.kept.set(name, entry);
      this.chars += chars;
    }
    entry.users++;
    const { tests } = entry;
    return () => {
      if (!--entry.users) { this.kept.delete(name); this.chars -= entry.chars; }
      return tests;
    };
  }
}

/** A submission is run again once after a fault of ours, never more. */
export const MAX_EXECUTION_ATTEMPTS = 2;

/** The submission is queued again. Thrown so its queue job is retried too. */
export class GradingRetry extends Error {
  constructor(submissionId: string) { super(`submission ${submissionId} is queued again after an engine failure`); }
}

/**
 * What is left to write when a submission has run. The caller gives its slot to
 * the next student first: the database needs none.
 */
export type SaveGrade = () => Promise<void>;

/** A save waits this long before its first new try, and twice as long before each further one. */
const SAVE_RETRY_MS = 250;
const SAVE_TRIES = 5;

/** A result does not wait longer than this for messages that only show progress. */
const PROGRESS_WAIT_MS = 2_000;

/** Sends progress in order, while the next test already runs. */
class ProgressLine {
  private last: Promise<void> = Promise.resolve();
  constructor(private readonly report: (progress: GradingProgress) => Promise<void>, private readonly failed: (error: unknown) => void) {}

  send(progress: GradingProgress) {
    this.last = this.last.then(() => this.report(progress)).catch(this.failed);
  }

  /** The page must not get the end before the last test. */
  async sent() {
    const waited = new AbortController();
    await Promise.race([this.last, delay(PROGRESS_WAIT_MS, undefined, { signal: waited.signal }).catch(() => undefined)]);
    waited.abort();
  }
}

/** A result destination. Staff practice supplies this and cannot reach student writes. */
export type GradeSink = {
  complete: (summary: GradeSummary, cases: CaseRow[], weighted: {
    earnedWeight?: number; possibleWeight?: number; appliedScoreHundredths?: number | null;
  }, compileFailure?: { diagnostics: string }) => Promise<void>;
  fail: (reason: string, cases?: CaseRow[]) => Promise<void>;
};

type EliceProfile = Extract<ResolvedGradingProfile, { kind: "elice" }>;

export type CaseRow = {
  position: number;
  isSample: boolean;
  outcome: ExecutionResult["outcome"];
  runtimeMs: number;
  actualOutput: string | null;
  awardedWeight: number | null;
  executionState: "EXECUTED" | "NOT_RUN";
  /** A compiled program's runtime error: how it ended. Null otherwise. */
  exitCode: number | null;
  exitSignal: string | null;
  /** How a wrong output differs, as one word. Kept for hidden tests too, never their output. */
  outputDifference: string | null;
} & PythonErrorFields;

/** The exit fields of a case: only a compiled program's runtime error has them. */
export function caseExit(
  outcome: ExecutionResult["outcome"],
  termination: ExecutionResult["termination"],
): Pick<CaseRow, "exitCode" | "exitSignal"> {
  if (outcome !== "RUNTIME_ERROR" || !termination) return { exitCode: null, exitSignal: null };
  return "exit" in termination
    ? { exitCode: termination.exit, exitSignal: null }
    : { exitCode: null, exitSignal: termination.signal };
}

type AbortReason = "TOTAL_DEADLINE" | "INFRASTRUCTURE_FAILURE";

/** Ends an enhanced run early without it becoming a grade. */
class GradingAbort extends Error {
  constructor(
    readonly reason: AbortReason,
    readonly failureReason: string,
    /**
     * An engine request still running when the run was abandoned. The verdict
     * does not wait for it, but the job does: its slot is counted until the
     * program has actually stopped.
     */
    readonly pendingExecution?: Promise<void>,
  ) {
    super(failureReason);
  }
}

/**
 * Grades one submission.
 *
 * Runs only inside the judge process (see `judge.main.ts`): it is the one place
 * that loads untrusted student code, and it must never share a process with
 * request serving.
 *
 * Dispatch is on the profile frozen with the submission, never the exercise's
 * current settings. Legacy submissions take exactly the path they always did;
 * enhanced ones are judged case by case with their own comparator, weight and
 * limits inside one total budget. Anything unrecognised is refused as a judge
 * fault rather than graded by guesswork.
 */
@Injectable()
export class GradingService {
  private readonly logger = new Logger(GradingService.name);
  private readonly engine: ExecutionEngine;
  private readonly comparator: OutputComparator;
  private readonly baseComparator: OutputComparator;

  constructor(
    private readonly prisma: PrismaService,
    engine: ExecutionEngine,
    /**
     * Points are written inside the same transaction as the progress row, so a
     * solve and what it earned are never observable apart. The service is
     * inert for an academy without the flag, so the judge pays one indexed
     * lookup per accepted first solve and nothing else.
     */
    private readonly points: PointAwardService,
    /**
     * The five comparison modes, in an interpreter that never sees submitted
     * code. Only enhanced profiles use it; legacy comparison stays the pure
     * function it always was.
     */
    comparator: OutputComparator,
    readonly telemetry = new ExecutionTelemetry(),
    /** A native slot that a long submission can give up between two tests. */
    private readonly slot?: GateSlot,
    private readonly pausedTests = new PausedTests(),
  ) {
    this.baseComparator = comparator;
    this.engine = {
      get version() { return engine.version; },
      get timeScale() { return engine.timeScale; },
      run: request => this.telemetry.time("engine", () => engine.run(request)),
      ...(engine.compile ? { compile: request => engine.compile!(request) } : {}),
      ...(engine.release ? { release: lease => engine.release!(lease) } : {}),
      ...(engine.openSession ? { openSession: async request => {
        const session = await engine.openSession!(request);
        return { run: test => this.telemetry.time("engine", () => session.run(test)), close: () => session.close() };
      } } : {}),
      dispose: () => engine.dispose(),
    };
    this.comparator = { get version() { return comparator.version; }, compare: request => this.telemetry.time("compare", () => comparator.compare(request)) };
  }

  withEngine(engine: ExecutionEngine, slot?: GateSlot): GradingService {
    return new GradingService(this.prisma, engine, this.points, this.baseComparator, this.telemetry, slot, this.pausedTests);
  }

  /** Reads, runs and saves one submission. A caller with slots uses the steps below. */
  async grade(
    submissionId: string,
    report: (progress: GradingProgress) => Promise<void>,
    regradeRunId: string | null = null,
  ): Promise<void> {
    const work = await this.read(submissionId);
    if (!work) return;
    await this.readTests(work);
    const save = await this.run(work, report, regradeRunId);
    await save();
  }

  /**
   * The submission without its tests, which can be large. Null when nothing is
   * left to do: it is gone, or this is a second delivery of the same work.
   */
  async read(submissionId: string): Promise<GradingWork | null> {
    const submission = await this.telemetry.time("load", () => this.prisma.submission.findUnique({
      where: { id: submissionId }, select: gradingSelect,
    }));
    if (submission?.status !== "QUEUED") {
      this.logger.debug(`submission ${submissionId} is ${submission?.status ?? "gone"}`);
      return null;
    }
    const { status: _status, ...work } = submission;
    return { ...work, gradingCases: [] };
  }

  /** Adds the tests, and says how many characters they hold. */
  async readTests(work: GradingWork): Promise<number> {
    work.gradingCases = await this.telemetry.time("load", () => this.prisma.submissionGradingCase.findMany({
      where: { submissionId: work.id }, orderBy: { position: "asc" }, omit: { id: true, submissionId: true },
    }));
    return testChars(work.gradingCases);
  }

  /**
   * Consumes the prepared tests and runs a claimed submission. The returned
   * save needs only the verdict, even for compile errors and aborted runs.
   */
  async run(
    work: GradingWork,
    report: (progress: GradingProgress) => Promise<void>,
    regradeRunId: string | null = null,
  ): Promise<SaveGrade> {
    // Claiming is a conditional update, so a duplicate delivery finds nothing
    // to claim and exits rather than grading the same submission twice. The
    // execution id marks every later write: a worker that was given up for lost
    // no longer holds the row, and what it writes changes nothing.
    const executionId = randomUUID();
    const submission = { ...work, executionId };
    work.gradingCases = [];
    const [claimed] = await this.telemetry.time("claim", () => this.prisma.submission.updateManyAndReturn({
      // A duplicate or early message cannot bypass preparation, even if it
      // arrived on the official queue. Ordinary submissions need no join.
      where: { id: work.id, status: "QUEUED", regradeRunId,
        ...(regradeRunId ? { regradeRun: { preparingUntil: null } } : {}) },
      data: { status: "RUNNING", startedAt: new Date(), executionId, executionAttempt: { increment: 1 } },
      select: { executionAttempt: true },
    }));
    if (!claimed) {
      this.logger.debug(`submission ${work.id} was already claimed`);
      return async () => undefined;
    }
    // The total budget starts at the claim: runner startup, every case and
    // every comparison spend it. Waiting and reading are not the student's time.
    submission.executionAttempt = claimed.executionAttempt;
    const save = await this.executeProfile(submission, report, Date.now());
    // Progress delivery and earlier saves by this student can take seconds.
    // Neither the caller nor the deferred save should pin the test data.
    submission.gradingCases = [];
    return save;
  }

  /** Runs work that is not a submission, and hands its result to `sink`. */
  async execute(
    submission: GradingWork,
    report: (progress: GradingProgress) => Promise<void>,
    claimedAt: number,
    sink?: GradeSink,
  ): Promise<void> {
    const save = await this.executeProfile(submission, report, claimedAt, sink);
    await save();
  }

  private async executeProfile(
    submission: GradingWork,
    report: (progress: GradingProgress) => Promise<void>,
    claimedAt: number,
    sink?: GradeSink,
  ): Promise<SaveGrade> {
    const cases = submission.gradingCases.length;
    const progress = new ProgressLine(
      item => this.telemetry.time("report", () => report(item)),
      error => this.logger.warn(`progress of ${submission.id} was not sent: ${String(error)}`),
    );
    const save = await withExecutionCaseCount(cases, () => this.telemetry.time("grading", () => this.executeBy(submission, progress, claimedAt, sink)));
    return () => withExecutionCaseCount(cases, async () => { await progress.sent(); await save(); });
  }

  private async executeBy(
    submission: GradingWork,
    progress: ProgressLine,
    claimedAt: number,
    sink?: GradeSink,
  ): Promise<SaveGrade> {
    const submissionId = submission.id;
    const fail = (reason: string): SaveGrade => () => sink ? sink.fail(reason) : this.fail(submissionId, submission.executionId ?? null, reason);
    if (submission.quizSnapshot) {
      const parsed = quizSnapshotSchema.safeParse(submission.quizSnapshot);
      if (!parsed.success || !parsed.data.definition.choices.some((c) => c.id === submission.code)) return fail("INVALID_QUIZ_SNAPSHOT");
      const passed = submission.code === parsed.data.definition.correctChoiceId;
      return () => this.finalize(submission, {
        status: passed ? "PASSED" : "FAILED", passedCount: passed ? 1 : 0,
        score: passed ? 100 : 0, runtimeMs: 0,
      }, [], {}, sink);
    }

    if (submission.gradingCases.length === 0) return fail("EXERCISE_UNAVAILABLE");

    const profile = resolveGradingProfile(
      submission,
      submission.gradingCases,
      submission.gradingMode === "LEGACY_STDIO"
        ? undefined
        : submission.gradingPolicySnapshot,
    );
    if (profile.kind === "unsupported") {
      this.logger.error(
        `submission ${submissionId} has an unsupported grading profile: ${profile.reason}`,
      );
      return fail("UNSUPPORTED_GRADING_PROFILE");
    }
    let descriptor;
    try { descriptor = frozenNativeDescriptor(submission.executionRuntimeSnapshot); }
    catch { return fail("RUNTIME_VERSION_MISMATCH"); }
    const compiled = isCompiledLanguage(submission.language);
    const nativePolicy = profile.kind === "elice" && (profile.policy?.version === 4 || profile.policy?.version === 7 || isGccPolicy(profile.policy))
      ? profile.policy : undefined;
    if ((descriptor && nativeRuntimeVersion(descriptor) !== this.engine.version) ||
        (!descriptor && this.engine.version.startsWith("native-")) ||
        (nativePolicy && (!descriptor || !sameNativeRuntime(descriptor, nativePolicy.runtime))) ||
        !matchesExerciseRuntime(submission.language, descriptor) ||
        (descriptor && profile.kind === "elice" && !nativePolicy) ||
        (compiled && (!nativePolicy || nativePolicy.version === 4 ||
          nativePolicy.language !== submission.language || !this.engine.compile ||
          (nativePolicy.version === 7 && !this.engine.release)))) return fail("RUNTIME_VERSION_MISMATCH");
    if (profile.kind === "legacy") return this.gradeLegacy(submission, progress, sink);
    // Graded only on the runtimes it was recorded against. Checked before a
    // single case runs, so a mismatch costs nothing but a judge error.
    const mismatch = profile.policy
      ? runtimeMismatch(profile.policy, {
          engine: this.engine.version,
          comparator: this.comparator.version,
        })
      : "no policy snapshot";
    if (mismatch) {
      this.logger.error(`submission ${submissionId} runtime mismatch: ${mismatch}`);
      return fail("RUNTIME_VERSION_MISMATCH");
    }
    return this.gradeElice(submission, profile, claimedAt, progress, sink);
  }

  /** The original path, unchanged in behaviour: equal cases, legacy rules. */
  private async gradeLegacy(
    submission: GradingWork,
    progress: ProgressLine,
    sink?: GradeSink,
  ): Promise<SaveGrade> {
    const submissionId = submission.id;
    const results: CaseRow[] = [];
    const runner = submissionEngine(this.engine, submission.gradingCases.map(({ input }) => ({ input, limitMs: submission.timeLimitMs })));

    try {
      let stopped = false;
      for (const testCase of submission.gradingCases) {
        const position = testCase.position;
        const isSample = testCase.isSample;

        if (stopped) {
          results.push(skipped(position, isSample));
          continue;
        }
        if (results.length && this.slot?.shouldYield()) {
          await runner.close();
          await this.pause(this.slot, submission);
        }

        const run = await runner.engine.run({
          inputPromptPolicy: submission.inputPromptPolicy,
          code: submission.code,
          stdin: testCase.input,
          timeLimitMs: submission.timeLimitMs,
          memoryLimitMb: submission.memoryLimitMb,
        });
        const outcome = caseOutcomeFor({
          engineOutcome: run.outcome,
          stdout: run.stdout,
          expectedOutput: testCase.expectedOutput,
          outputTruncated: run.outputTruncated,
        });

        results.push({
          position,
          isSample,
          outcome,
          runtimeMs: run.runtimeMs,
          // Only a sample may disclose what the code produced. A hidden case
          // records its outcome and nothing else, or a student could
          // reconstruct hidden expectations by submitting probes.
          actualOutput: isSample ? withoutNul(run.stdout.slice(0, 10_000)) : null,
          awardedWeight: null,
          executionState: "EXECUTED",
          exitCode: null,
          exitSignal: null,
          outputDifference: outcome === "WRONG_OUTPUT" ? differenceOf(testCase.expectedOutput, run.stdout, null) : null,
          ...casePythonError({ isSample, language: submission.language, outcome, stderr: run.stderr }),
        });

        progress.send({
          submissionId,
          position,
          of: submission.gradingCases.length,
          outcome,
          isSample,
        });

        if (shouldStopAfter(outcome)) stopped = true;
      }
    } catch (error) {
      this.logger.error(`grading ${submissionId} threw: ${String(error)}`);
      return () => sink ? sink.fail("ENGINE_FAILURE") : this.failOrQueueAgain(submission);
    } finally {
      endSession(runner);
    }

    const summary = summarizeRun(
      results.filter((item) => item.outcome !== "SKIPPED"),
      submission.gradingCases.length,
    );
    return () => this.finalize(submission, summary, results, {}, sink);
  }

  /**
   * Weighted grading with the five comparators.
   *
   * Continues past a wrong answer, a crash and an individual timeout, each
   * case in its own fresh runner, while the total budget lasts. What ends it
   * with an aborted run is an infrastructure deadline or a fault of
   * ours — the runner, or a comparator that could not judge the output. Such a
   * run is recorded as aborted, keeps its partial weights as diagnostics, and
   * touches no best score, completion or reward.
   */
  private async gradeElice(
    submission: GradingWork,
    profile: EliceProfile,
    claimedAt: number,
    progress: ProgressLine,
    sink?: GradeSink,
  ): Promise<SaveGrade> {
    const submissionId = submission.id;
    // Wall clock: a scaled engine spends `timeScale` times the authored budget.
    let deadline = claimedAt + Math.ceil(profile.totalTimeLimitMs * timeScaleOf(this.engine)) + GRADING_OVERHEAD_MS;
    let executionBudgetMs = profile.totalTimeLimitMs;
    const results: CaseRow[] = [];
    const cases = submission.gradingCases;
    let build: { artifact: string; lease: string } | undefined;
    const caseLimitMs = (testCase: (typeof cases)[number]) => testCase.effectiveTimeLimitMs ?? submission.timeLimitMs;
    const runner = submissionEngine(this.engine, cases.map(testCase => ({ input: testCase.input, limitMs: caseLimitMs(testCase) })));

    try {
      if (isCompiledLanguage(submission.language)) {
        if (submission.language === "JAVA") progress.send({ submissionId, phase: "compiling" });
        // Once per attempt, within the job's deadline and never a case's limit.
        const compiled = await this.compileFor(submission, profile, deadline);
        // Even a late compiler reply owns a lease until the finally block.
        if (compiled.status === "COMPILED") build = { artifact: compiled.artifact, lease: compiled.lease };
        assertWithin(deadline);
        if (compiled.status === "COMPILE_ERROR") {
          const { diagnostics } = compiled;
          return this.prepareCompileError(submission, profile, diagnostics, sink);
        }
        if (submission.language === "JAVA") progress.send({ submissionId, phase: "running" });
      }
      let stopped = false;
      for (const testCase of cases) {
        const { position, isSample } = testCase;
        if (stopped || executionBudgetMs <= 0) {
          results.push({ ...skipped(position, isSample), awardedWeight: 0 });
          continue;
        }

        if (results.length && this.slot?.shouldYield()) {
          const pausedAt = Date.now();
          // The slot is free only once the submission's jail is gone.
          await runner.close();
          // A lease could end during the pause, and a leased program cannot be
          // removed when the store is full. The cache normally still has it.
          const { lease } = build ?? {};
          build = undefined;
          if (lease) await this.releaseBuild(submissionId, lease);
          await this.pause(this.slot, submission);
          if (lease) {
            const again = await this.compileFor(submission, profile, deadline + Date.now() - pausedAt);
            if (again.status !== "COMPILED") throw new Error("A paused program did not compile again");
            build = { artifact: again.artifact, lease: again.lease };
          }
          // Waiting in line and compiling again are not the student's time.
          deadline += Date.now() - pausedAt;
        }

        const evaluation = await evaluateEnhancedCase(
          { engine: runner.engine, comparator: this.comparator },
          {
            inputPromptPolicy: submission.inputPromptPolicy,
            code: submission.code,
            memoryLimitMb: submission.memoryLimitMb,
            outputLimitBytes: profile.policy?.ceilings.outputBytes,
            comparatorTimeLimitMs: profile.comparatorTimeLimitMs,
            deadlineAt: deadline,
            executionBudgetMs,
            testCase: {
              input: testCase.input,
              expectedOutput: testCase.expectedOutput,
              comparator: testCase.comparator,
              softTimeLimitMs: testCase.softTimeLimitMs,
              caseLimitMs: caseLimitMs(testCase),
            },
            ...(build ? { build } : {}),
          },
        );
        if (evaluation.kind === "deadline") {
          throw new GradingAbort(
            "TOTAL_DEADLINE",
            "TOTAL_DEADLINE",
            evaluation.pendingExecution,
          );
        }
        if (evaluation.kind === "grader-fault") {
          // Never a wrong answer: the output was not judged at all.
          this.logger.error(
            `grading ${submissionId} case ${position}: ${evaluation.fault}${
              evaluation.detail ? ` (${evaluation.detail})` : ""
            }`,
          );
          throw new GradingAbort("INFRASTRUCTURE_FAILURE", evaluation.fault);
        }
        const run = evaluation.run;
        const outcome = evaluation.outcome;
        executionBudgetMs -= Math.min(
          executionBudgetMs,
          caseLimitMs(testCase),
          Math.max(0, run.runtimeMs),
        );
        results.push({
          position,
          isSample,
          outcome,
          runtimeMs: run.runtimeMs,
          actualOutput: isSample ? withoutNul(run.stdout.slice(0, 10_000)) : null,
          awardedWeight: awardedWeightFor({
            outcome,
            weight: testCase.weight,
            softPenalty: testCase.softPenalty,
          }),
          executionState: "EXECUTED",
          outputDifference: outcome === "WRONG_OUTPUT" ? differenceOf(testCase.expectedOutput, run.stdout, testCase.comparator) : null,
          ...caseExit(outcome, run.termination),
          ...casePythonError({ isSample, language: submission.language, outcome, stderr: run.stderr }),
        });

        progress.send({
          submissionId,
          position,
          of: cases.length,
          outcome,
          isSample,
        });

        if (
          profile.continuationPolicy === "LEGACY_STOP_ON_RESOURCE" &&
          shouldStopAfter(outcome)
        ) {
          stopped = true;
        }
      }
      // Once more before anything is final: a grade must never be recorded for
      // a run that ended after its deadline.
      assertWithin(deadline);
    } catch (error) {
      const abort =
        error instanceof GradingAbort
          ? error
          : new GradingAbort("INFRASTRUCTURE_FAILURE", "ENGINE_FAILURE");
      if (!(error instanceof GradingAbort)) {
        this.logger.error(`grading ${submissionId} threw: ${String(error)}`);
      }
      const saveAbort = this.prepareAbort(submission, abort, results, sink);
      const save = async () => {
        if (!sink && !(error instanceof GradingAbort) && await this.queueAgain(submission)) throw new GradingRetry(submissionId);
        await saveAbort();
      };
      if (!abort.pendingExecution) return save;
      // The verdict is known, so the student gets it now. The slot is counted
      // until the program the judge stopped waiting for has stopped running,
      // also when the database refuses the write.
      try {
        await progress.sent();
        await save();
      } finally {
        await abort.pendingExecution;
      }
      return async () => undefined;
    } finally {
      endSession(runner);
      // After the last case and its cleanup: the program may now be evicted.
      if (build) await this.releaseBuild(submissionId, build.lease);
    }

    const summary = summarizeWeightedRun({
      cases: results.map((item) => ({
        outcome: item.outcome,
        runtimeMs: item.runtimeMs,
        awardedWeight: item.awardedWeight ?? 0,
      })),
      caseWeights: cases.map((testCase) => testCase.weight),
      materialMaximumHundredths: profile.materialMaximumHundredths,
      materialScorePolicy: profile.materialScorePolicy,
    });
    return () => this.finalize(submission, summary, results, {
      earnedWeight: summary.earnedWeight,
      possibleWeight: summary.possibleWeight,
      appliedScoreHundredths: summary.appliedScoreHundredths,
    }, sink);
  }

  /**
   * Gives the slot up until it is this submission's turn again. Large tests are
   * shared for that time. Only when there is no room for them are they let go
   * and read again, in one statement and completely: they may be shared later.
   */
  private async pause(slot: GateSlot, submission: GradingWork): Promise<void> {
    const cases = submission.gradingCases;
    const chars = testChars(cases);
    if (chars <= PAUSED_TEST_CHARS) { await slot.yield(); return; }
    const takeBack = this.pausedTests.leave(cases, chars);
    for (const item of cases) item.input = item.expectedOutput = "";
    let tests;
    try { await slot.yield(); } finally { tests = takeBack?.(); }
    if (tests) {
      cases.forEach((item, index) => Object.assign(item, tests[index]));
      return;
    }
    const saved = new Map((await this.prisma.submissionGradingCase.findMany({
      where: { submissionId: submission.id },
      select: { position: true, input: true, expectedOutput: true },
    })).map(item => [item.position, item]));
    for (const item of cases) {
      const again = saved.get(item.position);
      // Never judged against an empty test: this is a fault of ours, and is retried.
      if (!again) throw new Error(`Test ${item.position} is missing after a pause`);
      item.input = again.input;
      item.expectedOutput = again.expectedOutput;
    }
  }

  private async releaseBuild(submissionId: string, lease: string): Promise<void> {
    await this.engine.release?.(lease).catch((error: unknown) =>
      this.logger.warn(`release ${submissionId}: ${String(error)}`));
  }

  /** Compiles an attempt, leased until the job's deadline and its cleanup. */
  private async compileFor(submission: GradingWork, profile: EliceProfile, deadline: number): Promise<CompileResult> {
    const language = submission.language;
    if (!isCompiledLanguage(language)) throw new Error("Expected a compiled language");
    // A multi-file attempt composes its project; one that cannot is the
    // learner's compile error, said plainly, and nothing is compiled.
    const input = compileInputFor(language, submission.code, profile.policy);
    if (!input.ok) return { status: "COMPILE_ERROR", reason: "ERRORS", diagnostics: input.diagnostics, compileMs: 0, cached: false };
    const result = await this.engine.compile!({
      ...input.request,
      leaseMs: Math.min(30 * 60_000, Math.max(1000, deadline - Date.now() + GRADING_OVERHEAD_MS)),
    });
    return redactCompileResult(result, input.hiddenPaths);
  }

  /**
   * A program that did not compile: the learner's failed attempt, worth 0 and
   * counted as an attempt, with compiler messages and no case run. It goes through
   * `finalize` like any verdict, so progress and history see one rule.
   */
  private prepareCompileError(
    submission: GradingWork,
    profile: EliceProfile,
    diagnostics: string,
    sink?: GradeSink,
  ): SaveGrade {
    const results = submission.gradingCases.map((testCase) => ({
      ...skipped(testCase.position, testCase.isSample),
      awardedWeight: 0,
    }));
    const summary = summarizeWeightedRun({
      cases: results.map((item) => ({ outcome: item.outcome, runtimeMs: 0, awardedWeight: 0 })),
      caseWeights: submission.gradingCases.map((testCase) => testCase.weight),
      materialMaximumHundredths: profile.materialMaximumHundredths,
      materialScorePolicy: profile.materialScorePolicy,
    });
    return () => this.finalize(submission, { ...summary, status: "FAILED" }, results, {
      earnedWeight: 0,
      possibleWeight: summary.possibleWeight,
      appliedScoreHundredths: summary.appliedScoreHundredths,
    }, sink, { diagnostics });
  }

  /**
   * An enhanced run that ended without a verdict.
   *
   * Recorded as a judge fault — no attempt, no best score, no completion, no
   * points — with the cases that did run kept as evidence and the rest marked
   * as never executed, so none of them reads as a wrong answer.
   */
  private prepareAbort(
    submission: GradingWork,
    abort: GradingAbort,
    executed: CaseRow[],
    sink?: GradeSink,
  ): SaveGrade {
    const ran = new Set(executed.map((item) => item.position));
    const rows = [
      ...executed,
      ...submission.gradingCases
        .filter((testCase) => !ran.has(testCase.position))
        .map((testCase) => ({
          ...skipped(testCase.position, testCase.isSample),
          awardedWeight: 0,
        })),
    ].sort((left, right) => left.position - right.position);
    const earnedWeight = executed.reduce(
      (total, item) => total + (item.awardedWeight ?? 0),
      0,
    );
    const possibleWeight = submission.gradingCases.reduce(
      (total, testCase) => total + testCase.weight,
      0,
    );

    if (sink) return () => sink.fail(abort.failureReason, rows);
    return () => this.save(submission, () => this.prisma.$transaction(async (tx) => {
      const updated = await tx.submission.updateMany({
        where: { id: submission.id, status: "RUNNING", executionId: submission.executionId ?? null },
        data: {
          status: "ERRORED",
          failureReason: abort.failureReason,
          gradingAborted: true,
          gradingAbortReason: abort.reason,
          earnedWeight,
          possibleWeight,
          gradedAt: new Date(),
        },
      });
      if (updated.count === 0) return;
      await tx.submissionCase.createMany({
        data: rows.map((item) => ({ submissionId: submission.id, ...item })),
      });
    }));
  }

  /** Persists a completed verdict and the progress it implies, atomically. */
  private async finalize(
    submission: GradingWork,
    summary: GradeSummary,
    results: CaseRow[],
    weighted: {
      earnedWeight?: number;
      possibleWeight?: number;
      appliedScoreHundredths?: number | null;
    },
    sink?: GradeSink,
    compileFailure?: { diagnostics: string },
  ): Promise<void> {
    if (sink) { await sink.complete(summary, results, weighted, compileFailure); return; }
    const submissionId = submission.id;
    // One transaction: a verdict and the progress it implies must never be
    // observable apart.
    await this.save(submission, () => this.prisma.$transaction(async (tx) => {
      const updated = await tx.submission.updateMany({
        where: { id: submissionId, status: "RUNNING", executionId: submission.executionId ?? null },
        data: {
          status: summary.status,
          passedCount: summary.passedCount,
          score: summary.score,
          runtimeMs: summary.runtimeMs,
          ...weighted,
          ...(compileFailure ? { compileFailed: true, compileDiagnostics: compileFailure.diagnostics } : {}),
          gradedAt: new Date(),
        },
      });
      if (updated.count === 0) return;

      await tx.submissionCase.createMany({
        data: results.map((item) => ({ submissionId, ...item })),
      });

      const materialId = submission.materialId;
      if (!materialId) return;
      // Lock the authored revision until this commit; an edit during execution cannot move current progress.
      // The same statement says whether this was an exam submission: those keep
      // their verdict for the teacher but never move practice progress or points.
      const revisions = await tx.$queryRaw<Array<{ grading_revision: number; in_exam: boolean }>>`SELECT grading_revision,
        EXISTS (SELECT 1 FROM submissions s WHERE s.id = ${submissionId}::uuid AND s.test_attempt_id IS NOT NULL) AS in_exam
        FROM programming_exercises WHERE material_id = ${materialId}::uuid FOR SHARE`;
      if (revisions[0]?.grading_revision !== submission.gradingRevision) return;
      if (revisions[0]?.in_exam) return;

      const previous = await tx.studentExerciseProgress.findUnique({
        where: {
          userId_materialId: {
            userId: submission.userId,
            materialId,
          },
        },
      });
      const progress = nextProgress({
        previous,
        status: summary.status,
        passedCount: summary.passedCount,
        score: summary.score,
        // Read off the row rather than passed in by the caller, so no dispatch
        // path can forget it. See §5.4 of the console operations design.
        isRepair: submission.regradeRunId != null,
      });

      await tx.studentExerciseProgress.upsert({
        where: {
          userId_materialId: {
            userId: submission.userId,
            materialId,
          },
        },
        create: {
          userId: submission.userId,
          materialId,
          status: progress.status,
          attemptCount: progress.attemptCount,
          bestPassed: progress.bestPassed,
          bestScore: progress.bestScore,
          gradingRevision: submission.gradingRevision,
          firstSolvedAt: progress.solvedNow ? new Date() : null,
          lastAttemptAt: new Date(),
        },
        update: {
          status: progress.status,
          attemptCount: progress.attemptCount,
          bestPassed: progress.bestPassed,
          bestScore: progress.bestScore,
          gradingRevision: submission.gradingRevision,
          ...(progress.solvedNow ? { firstSolvedAt: new Date() } : {}),
          lastAttemptAt: new Date(),
        },
      });

      // `solvedNow` is the only branch that can earn anything: a repeat solve
      // pays nothing, and only a first solve can complete a lecture. Awarding
      // here rather than after the transaction is what makes a retried job
      // safe — the dedupe key absorbs the repeat, and a rolled-back verdict
      // takes its points with it.
      if (progress.solvedNow && submission.classId) {
        await this.points.awardSolve(tx, {
          userId: submission.userId,
          materialId,
          courseId: submission.courseId,
          classId: submission.classId,
          now: new Date(),
        });
      }
    }));
  }

  /**
   * Writes a result, and tries again when the database is away for a moment.
   *
   * Repeating is safe, also after a write that succeeded without an answer:
   * every write needs the row to be `RUNNING` under this execution, and the
   * first one ends that. When no try succeeds, the submission is run once more.
   */
  private async save(submission: GradingWork, write: () => Promise<void>): Promise<void> {
    for (let tries = 1; ; tries++) {
      try { await this.telemetry.time("commit", write); return; }
      catch (error) {
        this.logger.warn(`saving ${submission.id} failed, try ${tries} of ${SAVE_TRIES}: ${String(error)}`);
        if (tries === SAVE_TRIES) { await this.failOrQueueAgain(submission); return; }
        await delay(SAVE_RETRY_MS * 2 ** (tries - 1));
      }
    }
  }

  /** After a fault of ours: one more run, or the end. */
  private async failOrQueueAgain(submission: GradingWork): Promise<void> {
    if (await this.queueAgain(submission)) throw new GradingRetry(submission.id);
    await this.fail(submission.id, submission.executionId ?? null, "ENGINE_FAILURE");
  }

  /**
   * Puts a submission back in line after its first engine failure. False when
   * it has already been run twice, or when this worker no longer holds it.
   */
  private async queueAgain(submission: GradingWork): Promise<boolean> {
    if (!submission.executionId || (submission.executionAttempt ?? MAX_EXECUTION_ATTEMPTS) >= MAX_EXECUTION_ATTEMPTS) return false;
    const { count } = await this.prisma.submission.updateMany({
      where: { id: submission.id, status: "RUNNING", executionId: submission.executionId },
      data: { status: "QUEUED", executionId: null },
    });
    return count > 0;
  }

  /** A judge fault. Never counted against the student's attempts. */
  private async fail(submissionId: string, executionId: string | null, reason: string): Promise<void> {
    await this.prisma.submission.updateMany({
      where: { id: submissionId, status: "RUNNING", executionId },
      data: { status: "ERRORED", failureReason: reason, gradedAt: new Date() },
    });
  }

  /**
   * Re-enqueues work orphaned by a crash. A submission left RUNNING past the
   * threshold had its process die mid-job; without this the student waits on a
   * verdict that will never arrive.
   */
  async sweepStale(input: {
    queuedOlderThanMs: number;
    runningOlderThanMs: number;
  }): Promise<{ requeue: string[]; errored: number }> {
    const queuedCutoff = new Date(Date.now() - input.queuedOlderThanMs);
    const runningCutoff = new Date(Date.now() - input.runningOlderThanMs);
    const [queued, errored] = await this.prisma.$transaction([
      this.prisma.submission.findMany({
        where: { executionQueue: null, status: "QUEUED", createdAt: { lt: queuedCutoff } },
        select: { id: true },
        take: 100,
      }),
      this.prisma.submission.updateMany({
        where: { executionQueue: null, status: "RUNNING", startedAt: { lt: runningCutoff } },
        data: {
          status: "ERRORED",
          failureReason: "WORKER_LOST",
          gradedAt: new Date(),
        },
      }),
    ]);
    if (errored.count > 0) {
      this.logger.warn(`swept ${errored.count} stale running submissions`);
    }
    return { requeue: queued.map((item) => item.id), errored: errored.count };
  }
}

/** Aborts the run once its total budget is spent. */
function assertWithin(deadline: number): void {
  if (Date.now() > deadline) {
    throw new GradingAbort("TOTAL_DEADLINE", "TOTAL_DEADLINE");
  }
}

/** A case that never ran. Never readable as an executed wrong answer. */
function skipped(position: number, isSample: boolean): CaseRow {
  return {
    position,
    isSample,
    outcome: "SKIPPED",
    runtimeMs: 0,
    actualOutput: null,
    awardedWeight: null,
    executionState: "NOT_RUN",
    exitCode: null,
    exitSignal: null,
    outputDifference: null,
    ...noPythonError,
  };
}
