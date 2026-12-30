import { quizFeedbackSchema } from "./quiz.js";
import { z } from "zod";
import { caseComparatorSchema } from "./course.js";
import { latestSubmissionSchema } from "./latest-submission.js";
import { programmingAssessmentSchema } from "./programming-review.js";

/**
 * Submission results as a student may see them.
 *
 * The disclosure rule is structural, like `learn.ts`: a case carries `input`,
 * `expectedOutput`, and `actualOutput` only when it is a sample. A hidden case
 * reports its position and outcome and nothing else — otherwise a student can
 * reconstruct hidden expectations by submitting probes and reading the diff.
 */

export const submissionStatuses = [
  "QUEUED",
  "RUNNING",
  "PASSED",
  "FAILED",
  "ERRORED",
  "CANCELLED",
  "RECORDED",
] as const;
export const submissionStatusSchema = z.enum(submissionStatuses);
export type SubmissionStatus = z.infer<typeof submissionStatusSchema>;

export const caseOutcomes = [
  "PASSED",
  /**
   * Output correct, but slower than the case's soft threshold.
   *
   * Correct for "did this run pass", and not the same as PASSED for scoring:
   * the case awards `weight - softPenalty`. Anything deciding points must
   * distinguish the two; anything deciding correctness must treat them alike.
   */
  "PASSED_WITH_WARNING",
  "WRONG_OUTPUT",
  "RUNTIME_ERROR",
  "TIME_LIMIT",
  "MEMORY_LIMIT",
  "SKIPPED",
] as const;
export const caseOutcomeSchema = z.enum(caseOutcomes);
export type CaseOutcome = z.infer<typeof caseOutcomeSchema>;

/**
 * Whether a case produced the right output.
 *
 * A soft-timeout warning did: the student's answer was correct and only the
 * points differ. Correctness and scoring diverge from here on, so anything
 * asking "did this case pass" must call this rather than compare to `PASSED`,
 * and anything asking "what did it earn" must read the awarded weight instead
 * of inferring points from a passed count.
 */
export function isOutputCorrect(outcome: CaseOutcome): boolean {
  return outcome === "PASSED" || outcome === "PASSED_WITH_WARNING";
}

/** A verdict is in hand; anything else is still moving. */
export function isTerminalStatus(status: SubmissionStatus): boolean {
  return status !== "QUEUED" && status !== "RUNNING";
}

/**
 * A judge fault is not a wrong answer. It must not count as an attempt, and the
 * student must be told the difference.
 */
export function isJudgeFault(status: SubmissionStatus): boolean {
  return status === "ERRORED";
}

/**
 * How a compiled program ended, as its trusted exec gate reported it. Named
 * here, not passed through as a number, so a client never interprets raw
 * kernel values; anything unexpected is `OTHER`.
 */
export const programExitSignals = [
  "SIGSEGV",
  "SIGFPE",
  "SIGABRT",
  "SIGSYS",
  "SIGBUS",
  "SIGILL",
  "SIGKILL",
  "OTHER",
] as const;
export const programExitSignalSchema = z.enum(programExitSignals);
export type ProgramExitSignal = z.infer<typeof programExitSignalSchema>;

/** A Python exception that ended a public case. See `parsePythonError`. */
export const pythonErrorDetailSchema = z.object({
  type: z.string().min(1).max(100),
  message: z.string().max(500),
  line: z.number().int().positive().nullable(),
});

export const submissionCaseSchema = z.object({
  position: z.number().int().positive(),
  isSample: z.boolean(),
  outcome: caseOutcomeSchema,
  runtimeMs: z.number().int().nonnegative().nullable(),
  /** Sample cases only — see the note above. */
  input: z.string().nullable(),
  expectedOutput: z.string().nullable(),
  actualOutput: z.string().nullable(),
  /**
   * Weighted grading only; null on a legacy result, where every case is worth
   * the same. What a case is worth is not a hidden expectation — Elice's own
   * messages show it — so hidden cases carry it too.
   */
  weight: z.number().int().nonnegative().nullable().default(null),
  awardedWeight: z.number().int().nonnegative().nullable().default(null),
  /**
   * A C/C++ runtime error's exit code or signal. Null for a hidden case
   * whenever the reader may not see hidden cases: a program chooses its
   * ending, so `return getchar();` would disclose hidden input through it.
   */
  exitCode: z.number().int().min(0).max(255).nullable().optional(),
  exitSignal: programExitSignalSchema.nullable().optional(),
  /**
   * The Python exception that ended a public case, for the error coach. Never
   * present on a hidden case: a program could raise its hidden input.
   */
  pythonError: pythonErrorDetailSchema.nullable().optional(),
  /** How a public case's output was compared. Public cases only. */
  comparator: caseComparatorSchema.nullable().optional(),
});
export type SubmissionCaseResult = z.infer<typeof submissionCaseSchema>;

export const submissionResultSchema = z.object({
  submissionPolicy: z.enum(["AUTOMATIC", "MANUAL_REVIEW"]).optional(),
  manualAssessment: programmingAssessmentSchema.nullable().optional(),
  quiz: quizFeedbackSchema.nullable().optional(),
  submissionId: z.uuid(),
  materialId: z.uuid(),
  status: submissionStatusSchema,
  passedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  /**
   * 0-100. Every problem is worth the same, whatever its case count. Under
   * weighted grading it is earned over possible weight, so a 30/30/40 problem
   * passing only its last case reads 40, not 33.
   */
  score: z.number().int().min(0).max(100).nullable(),
  /** Weighted grading only: the points behind `score`. Null on legacy. */
  earnedWeight: z.number().int().nonnegative().nullable().default(null),
  possibleWeight: z.number().int().nonnegative().nullable().default(null),
  runtimeMs: z.number().int().nonnegative().nullable(),
  failureReason: z.string().nullable(),
  elapsedSec: z.number().int().nonnegative(),
  attemptCount: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  gradedAt: z.iso.datetime().nullable(),
  cases: z.array(submissionCaseSchema),
  /** C/C++ only: the program did not compile, so no case ran. */
  compileFailed: z.boolean().optional(),
  /** GCC's messages for a program that did not compile. */
  compileDiagnostics: z.string().nullable().optional(),
}).superRefine((value, ctx) => {
  if (value.status === "RECORDED") {
    if (value.submissionPolicy !== "MANUAL_REVIEW" || value.score !== null || value.totalCount !== 0 ||
        value.passedCount !== 0 || value.cases.length !== 0 || value.runtimeMs !== null || value.gradedAt !== null ||
        value.earnedWeight !== null || value.possibleWeight !== null || value.quiz != null || value.compileFailed || value.compileDiagnostics != null) {
      ctx.addIssue({code: "custom", message: "Recorded submissions must be ungraded manual receipts."});
    }
  } else if (value.score === null || value.submissionPolicy === "MANUAL_REVIEW" || value.manualAssessment != null) {
    ctx.addIssue({code: "custom", message: "Automatic submissions require a numeric judge score."});
  }
});
export type SubmissionResult = z.infer<typeof submissionResultSchema>;

export const submissionSummarySchema = z.object({
  submissionId: z.uuid(),
  status: submissionStatusSchema,
  passedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  runtimeMs: z.number().int().nonnegative().nullable(),
  createdAt: z.iso.datetime(),
  compileFailed: z.boolean().optional(),
});
export type SubmissionSummary = z.infer<typeof submissionSummarySchema>;

export const submitExerciseSchema = z.object({
  academyId: z.uuid(),
  materialId: z.uuid(),
  classId: z.uuid(),
  requestId: z.uuid().optional(),
  manualAssessmentVersion: z.literal(1).optional(),
  projectFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  code: z.string().min(1).max(100_000),
  /**
   * Which sitting this attempt belongs to. The server owns the elapsed value
   * and derives it from the session's own `startedAt`, so the browser names a
   * session and never reports a duration.
   *
   * Optional so a client that predates solve sessions still submits; the
   * attempt simply records no solve time rather than being refused.
   */
  solveSessionId: z.uuid().optional(),
});

export const submissionAcceptedSchema = z.object({
  submissionId: z.uuid(),
  totalCount: z.number().int().nonnegative(),
  result: submissionResultSchema.optional(),
  /** What `getLatestSubmission` would answer now, so that the page need not ask. */
  latest: latestSubmissionSchema.optional(),
}).superRefine((value, ctx) => {
  if (value.totalCount === 0 && value.result?.status !== "RECORDED") ctx.addIssue({code: "custom", path: ["totalCount"], message: "Zero cases require a recorded manual submission."});
});

export const submissionInputSchema = z.object({
  academyId: z.uuid(),
  submissionId: z.uuid(),
});

/* --------------------------------------------------------- live progress */

/**
 * Pushed over SSE while a submission runs. Modelled on the same
 * `job.updateProgress` mechanism already used for streaming in `docquery`.
 */
export const submissionProgressEventSchema = z.object({
  submissionId: z.uuid(),
  position: z.number().int().positive(),
  of: z.number().int().positive(),
  outcome: caseOutcomeSchema,
  isSample: z.boolean(),
});
export type SubmissionProgressEvent = z.infer<
  typeof submissionProgressEventSchema
>;

/**
 * The stream's `result` event: how far the submission is. The last one also
 * carries what `getSubmission` and `getLatestSubmission` would answer, so the
 * page shows a verdict without another request. A part that is missing or not
 * understood reads as absent, and the page then asks for it.
 */
export const submissionResultEventSchema = z.object({
  status: submissionStatusSchema,
  /** Runs that ended by a fault of the judge. */
  retry: z.number().int().nonnegative().default(0),
  submission: submissionResultSchema.optional().catch(undefined),
  latest: latestSubmissionSchema.optional().catch(undefined),
});

/* ------------------------------------------------------------ pure logic */

/**
 * A submission is graded case by case, so the panel fills in as results
 * arrive. Cases not yet reported render as pending rather than absent, which
 * keeps the checklist from reflowing as it completes.
 */
export type CaseCell =
  | { state: "pending"; position: number }
  | { state: "done"; position: number; outcome: CaseOutcome; isSample: boolean };

export function buildCaseCells(input: {
  totalCount: number;
  reported: ReadonlyArray<{
    position: number;
    outcome: CaseOutcome;
    isSample: boolean;
  }>;
}): CaseCell[] {
  const byPosition = new Map(
    input.reported.map((item) => [item.position, item]),
  );
  return Array.from({ length: input.totalCount }, (_unused, index) => {
    const position = index + 1;
    const done = byPosition.get(position);
    return done
      ? {
          state: "done" as const,
          position,
          outcome: done.outcome,
          isSample: done.isSample,
        }
      : { state: "pending" as const, position };
  });
}

/**
 * Grading stops at the first failure, so a student sees "3 of 10" rather than a
 * count that silently excludes cases nobody ran. Skipped cases are not failures
 * and must not read as though the code was wrong ten times over.
 */
export function summarizeOutcomes(
  cases: ReadonlyArray<{ outcome: CaseOutcome }>,
): { passed: number; failed: number; skipped: number } {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const item of cases) {
    if (item.outcome === "PASSED") passed += 1;
    else if (item.outcome === "SKIPPED") skipped += 1;
    else failed += 1;
  }
  return { passed, failed, skipped };
}
