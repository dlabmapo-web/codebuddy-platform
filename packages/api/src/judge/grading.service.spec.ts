import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaService } from "../database/prisma.service.js";
import type { ComparisonResult, OutputComparator } from "./comparator-pool.js";
import type { ExecutionEngine, ExecutionResult } from "./execution-engine.js";
import type { PointAwardService } from "../points/point-award.service.js";
import { GradingRetry, GradingService } from "./grading.service.js";

const submissionId = "50000000-0000-4000-8000-000000000001";

/** With sessions the engine runs a submission's tests in one sandbox. No verdict, score or message may change. */
let sessions = false;
const describeBoth = (name: string, suite: () => void) =>
  describe.each([["a sandbox for every test", false], ["one session", true]] as const)(`${name} (%s)`, (_label, enabled) => {
    beforeEach(() => { sessions = enabled; return () => { sessions = false; }; });
    suite();
  });

const legacyCase = {
  comparator: "STDOUT",
  weight: 1,
  timeLimitMsOverride: null,
  softTimeLimitMs: null,
  softPenalty: null,
  label: null,
  effectiveTimeLimitMs: null,
};

const legacyProfile = {
  gradingMode: "LEGACY_STDIO",
  gradingSemanticVersion: "legacy-v1",
  totalTimeLimitMs: null,
  comparatorTimeLimitMs: null,
  continuationPolicy: "LEGACY_STOP_ON_RESOURCE",
  exitStatusPolicy: "FAIL_ON_RUNTIME_ERROR",
  materialMaximumHundredths: null,
  materialScorePolicy: null,
  gradingPolicySnapshot: null,
  regradeRunId: null,
  classId: null,
};

const eliceProfile = {
  ...legacyProfile,
  gradingMode: "ELICE_STDIO",
  gradingSemanticVersion: "elice-v1",
  totalTimeLimitMs: 60_000,
  comparatorTimeLimitMs: 100,
  continuationPolicy: "CONTINUE_WITHIN_BUDGET",
  materialMaximumHundredths: 10_000,
  materialScorePolicy: "PROPORTIONAL",
  gradingPolicySnapshot: {
    version: 1,
    semanticVersion: "elice-v1",
    runtime: { engine: "pyodide", engineVersion: "0.27.5" },
    comparator: { runtime: "pyodide-cpython", engineVersion: "0.27.5", budgetMs: 100 },
    ceilings: {
      totalTimeLimitMs: 60_000,
      caseTimeLimitMs: 1_000,
      memoryLimitMb: 256,
      outputBytes: 262_144,
    },
  },
};

/** The E2 calculator shape from the research spec: three cases, 30/30/40. */
function weightedCases(overrides: Array<Record<string, unknown>> = []) {
  return [30, 30, 40].map((weight, index) => ({
    position: index + 1,
    isSample: index === 0,
    input: `case-${index + 1}`,
    expectedOutput: `answer-${index + 1}`,
    ...legacyCase,
    weight,
    effectiveTimeLimitMs: 1_000,
    ...(overrides[index] ?? {}),
  }));
}

function createService(options?: {
  claimed?: number;
  currentRevision?: number;
  profile?: Record<string, unknown>;
  cases?: Array<Record<string, unknown>>;
  run?: (stdin: string, timeLimitMs: number) => Promise<ExecutionResult>;
  compare?: (request: { actual: string; expected: string }) => ComparisonResult;
  engineVersion?: string;
  comparatorVersion?: string | null;
  timeScale?: number;
}) {
  const submission = {
    id: submissionId,
    status: "QUEUED",
    userId: "10000000-0000-4000-8000-000000000001",
    materialId: "20000000-0000-4000-8000-000000000001",
    courseId: "30000000-0000-4000-8000-000000000001",
    gradingRevision: 1,
    timeLimitMs: 1_000,
    memoryLimitMb: 256,
    code: "print(input())",
    ...legacyProfile,
    ...(options?.profile ?? {}),
    gradingCases: options?.cases ?? [
      {
        position: 1,
        isSample: true,
        input: "one",
        expectedOutput: "wrong",
        ...legacyCase,
      },
      {
        position: 2,
        isSample: false,
        input: "secret",
        expectedOutput: "secret",
        ...legacyCase,
      },
    ],
    material: {
      programmingExercise: {
        gradingRevision: options?.currentRevision ?? 1,
      },
    },
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ grading_revision: options?.currentRevision ?? 1 }]),
    submission: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    submissionCase: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
    studentExerciseProgress: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
    },
  };
  const { gradingCases, ...row } = submission;
  const updateMany = vi.fn().mockResolvedValue({ count: options?.claimed ?? 1 });
  const prisma = {
    submission: {
      updateMany,
      // The claim is one more conditional update, which also says how many claims there were.
      updateManyAndReturn: vi.fn(async (input: unknown) => (await updateMany(input)).count
        ? [{ executionAttempt: (options?.profile?.executionAttempt as number | undefined) ?? 2 }] : []),
      findUnique: vi.fn().mockResolvedValue(row),
      findMany: vi.fn().mockResolvedValue([]),
    },
    submissionGradingCase: { findMany: vi.fn().mockResolvedValue(gradingCases) },
    $transaction: vi.fn(async (input: unknown) => {
      if (typeof input === "function") return input(tx);
      return [{}, { count: 0 }];
    }),
  } as unknown as PrismaService;
  const engine = {
    version: options?.engineVersion ?? "pyodide-0.27.5",
    timeScale: options?.timeScale,
    run: options?.run
      ? vi.fn((request: { stdin: string; timeLimitMs: number }) =>
          options.run!(request.stdin, request.timeLimitMs),
        )
      : vi.fn().mockResolvedValue({
          stdout: "one",
          stderr: "",
          outcome: "PASSED",
          runtimeMs: 10,
        }),
    dispose: vi.fn(),
  } as unknown as ExecutionEngine;
  // The same runs, asked for through a session.
  if (sessions) engine.openSession = async shared => ({ run: test => engine.run({ ...shared, ...test }), close: async () => undefined });
  const comparator = {
    version:
      options?.comparatorVersion === undefined ? "pyodide-0.27.5" : options.comparatorVersion,
    compare: vi.fn(async (request: { actual: string; expected: string }) =>
      options?.compare
        ? options.compare(request)
        : request.actual.trimEnd() === request.expected
          ? { kind: "match" as const }
          : { kind: "no-match" as const },
    ),
  } satisfies OutputComparator;
  // The award service is stubbed rather than exercised here: what this suite
  // owns is the verdict, and what it must prove about points is only that the
  // solve branch is the one that calls them.
  const points = {
    awardSolve: vi.fn().mockResolvedValue(undefined),
  } as unknown as PointAwardService;
  return {
    prisma,
    tx,
    engine,
    comparator,
    points,
    service: new GradingService(prisma, engine, points, comparator),
  };
}

/** A program that prints the right answer for the cases in `correct`. */
function answers(correct: number[], runtimeMs = 10) {
  return async (stdin: string): Promise<ExecutionResult> => {
    const index = Number(stdin.split("-")[1]);
    return {
      stdout: correct.includes(index) ? `answer-${index}\n` : "nope",
      stderr: "",
      outcome: "PASSED",
      runtimeMs,
    };
  };
}

describeBoth("GradingService.grade", () => {
  it.each([false, true])("uses the frozen prompt policy and keeps equality strict, enhanced=%s", async (enhanced) => {
    const profile = enhanced ? { ...eliceProfile, inputPromptPolicy: "IGNORE", gradingSemanticVersion: "elice-v2",
      gradingPolicySnapshot: { ...eliceProfile.gradingPolicySnapshot, version: 3, semanticVersion: "elice-v2", inputPromptPolicy: "IGNORE" } }
      : { ...legacyProfile, inputPromptPolicy: "IGNORE", gradingSemanticVersion: "legacy-v2" };
    const cases = [{ ...legacyCase, position: 1, isSample: true, input: "4\n", expectedOutput: "answer" }];
    for (const [stdout, status] of [["answer\n", "PASSED"], ["answer\ndebug\n", "FAILED"]]) {
      const { service, engine, tx } = createService({ profile, cases,
        run: async () => ({ stdout: stdout!, stderr: "", outcome: "PASSED", runtimeMs: 5 }) });
      await service.grade(submissionId, async () => undefined);
      expect(engine.run).toHaveBeenCalledWith(expect.objectContaining({ inputPromptPolicy: "IGNORE" }));
      expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status }),
      }));
    }
  });

  it("runs every case after a wrong answer, so each one is reported", async () => {
    // A wrong answer on one case says nothing about the others. Stopping here
    // used to score a student for cases nobody ran — the whole reason the
    // student who fails only case 3 was recorded at 40 instead of 80.
    const { service, tx, engine } = createService();
    const report = vi.fn().mockResolvedValue(undefined);

    await service.grade(submissionId, report);

    expect(engine.run).toHaveBeenCalledTimes(2);
    expect(tx.submissionCase.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          position: 1,
          isSample: true,
          outcome: "WRONG_OUTPUT",
          actualOutput: "one",
        }),
        expect.objectContaining({
          position: 2,
          isSample: false,
          outcome: "WRONG_OUTPUT",
          // Still null: a hidden case reports its outcome and never what the
          // code produced, whether or not grading continued past it.
          actualOutput: null,
          // Only how it differs, as one word, for the AI teacher's summary.
          outputDifference: expect.stringMatching(/^[a-z_]+$/),
        }),
      ],
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ position: 1, isSample: true }),
    );
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ position: 2, isSample: false }),
    );
    expect(tx.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ passedCount: 0, score: 0 }),
      }),
    );
    expect(tx.studentExerciseProgress.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ bestScore: 0 }),
        update: expect.objectContaining({ bestScore: 0 }),
      }),
    );
  });

  it("stops after a timeout, and skips what is left", async () => {
    // Every remaining case would burn the full time limit and fail the same
    // way, so continuing costs a judge slot and tells nobody anything.
    const { service, tx, engine } = createService();
    (engine.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      stdout: "",
      stderr: "",
      outcome: "TIME_LIMIT",
      runtimeMs: 1_000,
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(engine.run).toHaveBeenCalledTimes(1);
    expect(tx.submissionCase.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ position: 1, outcome: "TIME_LIMIT" }),
        expect.objectContaining({ position: 2, outcome: "SKIPPED" }),
      ],
    });
  });

  it("does nothing on duplicate delivery after the conditional claim loses", async () => {
    const { service, prisma, engine } = createService({ claimed: 0 });

    await service.grade(submissionId, vi.fn());

    expect(engine.run).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("completes a stale revision without overwriting current progress", async () => {
    const { service, tx } = createService({ currentRevision: 2 });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submission.updateMany).toHaveBeenCalled();
    expect(tx.submissionCase.createMany).toHaveBeenCalled();
    expect(tx.studentExerciseProgress.findUnique).not.toHaveBeenCalled();
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
  });

  it("marks a skipped case as never executed", async () => {
    // A skip must not read as an executed wrong answer to anything that
    // trusts the execution state.
    const { service, tx, engine } = createService();
    (engine.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      stdout: "",
      stderr: "",
      outcome: "TIME_LIMIT",
      runtimeMs: 1_000,
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submissionCase.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ outcome: "TIME_LIMIT", executionState: "EXECUTED" }),
        expect.objectContaining({ outcome: "SKIPPED", executionState: "NOT_RUN" }),
      ],
    });
  });
});

describeBoth("GradingService.grade — weighted profiles", () => {
  const grade = async (correct: number[]) => {
    const created = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: answers(correct),
    });
    await created.service.grade(submissionId, vi.fn().mockResolvedValue(undefined));
    return created;
  };

  it.each([
    [[3], 40, 40, "FAILED"],
    [[1, 2], 60, 60, "FAILED"],
    [[1, 2, 3], 100, 100, "PASSED"],
  ])(
    "30/30/40: passing %j scores %i, not the equal-case figure",
    async (correct, score, earned, status) => {
      // The research spec's E2 fixture. Equal weighting would record 33 and
      // 67 for the first two; weighted grading is what makes them 40 and 60.
      const { tx } = await grade(correct);

      expect(tx.submission.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status,
            score,
            earnedWeight: earned,
            possibleWeight: 100,
            appliedScoreHundredths: earned * 100,
          }),
        }),
      );
      expect(tx.studentExerciseProgress.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ bestScore: score }),
        }),
      );
    },
  );

  it("records what every case earned", async () => {
    const { tx } = await grade([2, 3]);

    expect(tx.submissionCase.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ position: 1, outcome: "WRONG_OUTPUT", awardedWeight: 0 }),
        expect.objectContaining({ position: 2, outcome: "PASSED", awardedWeight: 30 }),
        expect.objectContaining({ position: 3, outcome: "PASSED", awardedWeight: 40 }),
      ],
    });
  });

  it("judges each case with its own comparator and the profile's budget", async () => {
    const { comparator } = await (async () => {
      const created = createService({
        profile: eliceProfile,
        cases: weightedCases([{ comparator: "STDOUT_REGEX" }, {}, { comparator: "STDOUT_NOMATCH" }]),
        run: answers([1, 2, 3]),
      });
      await created.service.grade(submissionId, vi.fn().mockResolvedValue(undefined));
      return created;
    })();

    expect(comparator.compare.mock.calls.map(([request]) => request)).toEqual([
      expect.objectContaining({ comparator: "STDOUT_REGEX", budgetMs: 100 }),
      expect.objectContaining({ comparator: "STDOUT", budgetMs: 100 }),
      expect.objectContaining({ comparator: "STDOUT_NOMATCH", budgetMs: 100 }),
    ]);
  });

  it("continues past a timeout, which legacy grading would stop at", async () => {
    const { service, tx, engine } = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: async (stdin) =>
        stdin === "case-1"
          ? { stdout: "", stderr: "", outcome: "TIME_LIMIT", runtimeMs: 1_000 }
          : answers([2, 3])(stdin),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(engine.run).toHaveBeenCalledTimes(3);
    expect(tx.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "FAILED", score: 70, earnedWeight: 70 }),
      }),
    );
  });

  it("applies each case's own time limit", async () => {
    const { service, engine } = createService({
      profile: eliceProfile,
      cases: weightedCases([{ effectiveTimeLimitMs: 2_500 }]),
      run: answers([1, 2, 3]),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect((engine.run as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toEqual(
      expect.objectContaining({ timeLimitMs: 2_500 }),
    );
  });

  it("pays a slow correct answer its weight less the penalty, and still passes it", async () => {
    const { service, tx } = createService({
      profile: eliceProfile,
      cases: weightedCases([{}, {}, { softTimeLimitMs: 50, softPenalty: 10 }]),
      run: async (stdin) => answers([1, 2, 3], stdin === "case-3" ? 51 : 50)(stdin),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submissionCase.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ outcome: "PASSED", awardedWeight: 30 }),
        expect.objectContaining({ outcome: "PASSED", awardedWeight: 30 }),
        expect.objectContaining({ outcome: "PASSED_WITH_WARNING", awardedWeight: 30 }),
      ],
    });
    // Fully correct, so the run passes; the points are where it shows.
    expect(tx.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "PASSED", score: 90, earnedWeight: 90 }),
      }),
    );
  });

  it("does not penalize a run that lands exactly on the soft threshold", async () => {
    const { service, tx } = createService({
      profile: eliceProfile,
      cases: weightedCases([{}, {}, { softTimeLimitMs: 50, softPenalty: 10 }]),
      run: answers([1, 2, 3], 50),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ score: 100 }) }),
    );
  });

  it.each([
    [{ kind: "invalid-pattern", detail: "unterminated" }, "COMPARATOR_INVALID_PATTERN"],
    [{ kind: "timeout" }, "COMPARATOR_TIMEOUT"],
    [{ kind: "error", detail: "gone" }, "COMPARATOR_FAILURE"],
  ] as const)(
    "reports %j as a judge fault, never a wrong answer",
    async (result, reason) => {
      const { service, tx, prisma } = createService({
        profile: eliceProfile,
        cases: weightedCases(),
        run: answers([1, 2, 3]),
        compare: () => result,
      });

      await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

      expect(tx.submission.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: "ERRORED",
            failureReason: reason,
            gradingAborted: true,
            gradingAbortReason: "INFRASTRUCTURE_FAILURE",
          }),
        }),
      );
      // An aborted run is not a grade: no progress, no attempt, no points.
      expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
      expect(tx.submissionCase.createMany).toHaveBeenCalledWith({
        data: [1, 2, 3].map((position) =>
          expect.objectContaining({
            position,
            outcome: "SKIPPED",
            executionState: "NOT_RUN",
          }),
        ),
      });
      void prisma;
    },
  );

  it("grades cumulative execution-budget exhaustion and skips remaining cases", async () => {
    const { service, tx, engine } = createService({
      profile: { ...eliceProfile, totalTimeLimitMs: 1_000 },
      cases: weightedCases(),
      run: async (stdin, timeLimitMs) => stdin === "case-1"
        ? { stdout: "answer-1", stderr: "", outcome: "PASSED", runtimeMs: 600 }
        : { stdout: "", stderr: "", outcome: "TIME_LIMIT", runtimeMs: timeLimitMs + 100 },
    });
    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));
    expect((engine.run as ReturnType<typeof vi.fn>).mock.calls[1]![0].timeLimitMs).toBe(400);
    expect(engine.run).toHaveBeenCalledTimes(2);
    expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "FAILED", score: 30, earnedWeight: 30, possibleWeight: 100 }),
    }));
    expect(tx.submissionCase.createMany).toHaveBeenCalledWith({ data: [
      expect.objectContaining({ position: 1, outcome: "PASSED", executionState: "EXECUTED" }),
      expect.objectContaining({ position: 2, outcome: "TIME_LIMIT", executionState: "EXECUTED" }),
      expect.objectContaining({ position: 3, outcome: "SKIPPED" }),
    ] });
    expect(tx.studentExerciseProgress.upsert).toHaveBeenCalled();
  });

  it("counts an equal case/total timeout as a normal failed attempt", async () => {
    const { service, tx, engine } = createService({
      profile: { ...eliceProfile, totalTimeLimitMs: 1_000 },
      cases: weightedCases().slice(0, 1),
      run: async (_stdin, timeLimitMs) => ({ stdout: "", stderr: "", outcome: "TIME_LIMIT", runtimeMs: timeLimitMs + 100 }),
    });
    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));
    expect(engine.run).toHaveBeenCalledWith(expect.objectContaining({ timeLimitMs: 1_000 }));
    expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", score: 0 }) }));
    expect(tx.studentExerciseProgress.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ attemptCount: 1 }) }));
  });

  it("aborts on an engine fault rather than blaming the student", async () => {
    const { service, tx } = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: async () => {
        throw new Error("sandbox did not answer in time");
      },
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "ERRORED",
          failureReason: "ENGINE_FAILURE",
          gradingAbortReason: "INFRASTRUCTURE_FAILURE",
        }),
      }),
    );
  });

  it.each([
    ["an unknown semantic version", { ...eliceProfile, gradingSemanticVersion: "elice-v9" }, undefined],
    ["a missing policy snapshot", { ...eliceProfile, gradingPolicySnapshot: null }, undefined],
    ["a weighted profile worth nothing", eliceProfile, weightedCases([{ weight: 0 }, { weight: 0 }, { weight: 0 }])],
    ["a legacy snapshot carrying a weight", legacyProfile, weightedCases()],
  ])("refuses %s instead of guessing", async (_name, profile, cases) => {
    const { service, prisma, engine } = createService({
      profile,
      cases: cases ?? weightedCases(),
      run: answers([1, 2, 3]),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(engine.run).not.toHaveBeenCalled();
    expect(prisma.submission.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "ERRORED",
          failureReason: "UNSUPPORTED_GRADING_PROFILE",
        }),
      }),
    );
  });

});

describeBoth("GradingService.grade — the total deadline covers every wait", () => {
  it("passes an older submission's frozen output ceiling to the engine", async () => {
    const {service, engine} = createService({profile: eliceProfile, cases: weightedCases(), run: answers([1, 2, 3])});
    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));
    expect(engine.run).toHaveBeenCalledWith(expect.objectContaining({outputLimitBytes: 262_144}));
  });
  it("refuses a snapshot with an unsupported output ceiling before execution", async () => {
    const profile = {...eliceProfile, gradingPolicySnapshot: {
      ...eliceProfile.gradingPolicySnapshot, ceilings: {
        ...eliceProfile.gradingPolicySnapshot.ceilings, outputBytes: 8 * 1024 * 1024 + 1,
      },
    }};
    const {service, engine, tx} = createService({profile, cases: weightedCases()});
    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));
    expect(engine.run).not.toHaveBeenCalled();
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
  });
  const aborted = expect.objectContaining({
    data: expect.objectContaining({
      status: "ERRORED",
      failureReason: "TOTAL_DEADLINE",
      gradingAborted: true,
      gradingAbortReason: "TOTAL_DEADLINE",
    }),
  });

  it("hands the comparator the run's deadline, not just a budget", async () => {
    const before = Date.now();
    const { service, comparator } = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: answers([1, 2, 3]),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    const request = comparator.compare.mock.calls[0]![0] as unknown as { deadlineAt: number };
    // Claimed just after `before`, and the budget is the profile's 60 s.
    expect(request.deadlineAt).toBeGreaterThanOrEqual(before + 65_000);
    expect(request.deadlineAt).toBeLessThanOrEqual(Date.now() + 65_000);
  });

  it("aborts when the deadline passes while a comparison is queued", async () => {
    // The finding: time spent waiting for a comparator was not the run's, so
    // the last case could be judged — and the grade finalized — after the
    // submission's deadline.
    const { service, tx } = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: answers([1, 2, 3]),
      compare: () => ({ kind: "deadline" }),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submission.updateMany).toHaveBeenCalledWith(aborted);
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
  });

  it("does not accept a case that comes back after the deadline", async () => {
    // A run is capped at what is left, but waiting for a runner is not, so a
    // result can arrive late. It is not a grade.
    const { service, tx } = createService({
      // The shortest total a profile may have. Each case "waits for a runner"
      // beyond the student budget plus five seconds of infrastructure overhead.
      profile: { ...eliceProfile, totalTimeLimitMs: 1_000 },
      cases: weightedCases(),
      run: async (stdin) => {
        await new Promise((resolve) => setTimeout(resolve, 6_100));
        return answers([1, 2, 3])(stdin);
      },
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submission.updateMany).toHaveBeenCalledWith(aborted);
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
  }, 10_000);

  it("does not charge the run for a slow progress message", async () => {
    // The answers were in on time. Telling the page about them is our work.
    const { service, tx } = createService({
      profile: { ...eliceProfile, totalTimeLimitMs: 1_000 },
      cases: weightedCases(),
      run: answers([1, 2, 3]),
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await service.grade(submissionId, vi.fn(async (progress: { position?: number }) => { if (progress.position === 3) vi.setSystemTime(Date.now() + 6_100); }));
    } finally { vi.useRealTimers(); }

    expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "PASSED" }),
    }));
  });

  // A scaled engine spends `timeScale` times the authored budget, so the wall
  // clock it is held to grows with it. Only Date is faked: a "slow" run moves
  // the clock exactly as far as it says, and nothing else has to wait.
  it.each([
    [1, "aborts it"],
    [2.5, "still grades it"],
  ] as const)("at scale %s, a run 6.1 s past a 1 s budget %s", async (timeScale, expected) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { service, tx, engine } = createService({
        timeScale,
        profile: { ...eliceProfile, totalTimeLimitMs: 1_000 },
        cases: weightedCases(),
        run: async (stdin) => {
          if (stdin === "case-1") vi.setSystemTime(Date.now() + 6_100);
          return answers([1, 2, 3])(stdin);
        },
      });

      await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

      if (timeScale === 1) {
        expect(tx.submission.updateMany).toHaveBeenCalledWith(aborted);
        return;
      }
      expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: "PASSED" }),
      }));
      // 7.5 s of wall clock in all and 1.4 s of it left: 560 ms of authored time.
      expect((engine.run as ReturnType<typeof vi.fn>).mock.calls[1]![0].timeLimitMs).toBe(560);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("GradingService — read, run, save", () => {
  const verdict = (status: string) => expect.objectContaining({ data: expect.objectContaining({ status }) });
  const patient = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  /** The three steps apart, as a worker with slots takes them. */
  async function runOnly(service: GradingService, report: (progress: unknown) => Promise<void> = async () => undefined) {
    const work = (await service.read(submissionId))!;
    await service.readTests(work);
    return service.run(work, report);
  }

  it("reads the submission first without its tests, and says how large the tests are", async () => {
    const { service, prisma } = createService({ profile: eliceProfile, cases: weightedCases() });
    const work = (await service.read(submissionId))!;
    expect(work.gradingCases).toEqual([]);
    expect(prisma.submissionGradingCase.findMany).not.toHaveBeenCalled();
    expect(await service.readTests(work)).toBe(weightedCases().reduce((sum, item) => sum + item.input.length + item.expectedOutput.length, 0));
    expect(prisma.submission.updateMany).not.toHaveBeenCalled();
  });

  it("writes only the claim until the caller saves, so the slot can go to the next student first", async () => {
    const { service, prisma, tx } = createService({ profile: eliceProfile, cases: weightedCases(), run: answers([1, 2, 3]) });
    const save = await runOnly(service);
    expect(prisma.submission.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await save();
    expect(tx.submission.updateMany).toHaveBeenCalledWith(verdict("PASSED"));
  });

  it("releases the prepared tests before waiting for a save, without changing the source rows", async () => {
    const cases = weightedCases();
    const { service, tx } = createService({ profile: eliceProfile, cases, run: answers([1, 2, 3]) });
    const work = (await service.read(submissionId))!;
    await service.readTests(work);
    const save = await service.run(work, async () => undefined);
    expect(work.gradingCases).toEqual([]);
    expect(cases).toEqual(weightedCases());
    await save();
    expect(tx.submission.updateMany).toHaveBeenCalledWith(verdict("PASSED"));
  });

  it("runs the next test while a message is on its way, sends them in order, and ends after the last", async () => {
    const order: string[] = [], held: Array<() => void> = [];
    const { service, tx } = createService({ profile: eliceProfile, cases: weightedCases(),
      run: async stdin => { order.push(`run ${stdin}`); return answers([1, 2, 3])(stdin); } });
    tx.submission.updateMany.mockImplementation(async () => { order.push("save"); return { count: 1 }; });
    const save = await runOnly(service, async progress => {
      await new Promise<void>(resolve => held.push(resolve));
      order.push(`sent ${(progress as { position: number }).position}`);
    });
    expect(order).toEqual(["run case-1", "run case-2", "run case-3"]);
    const saved = save();
    for (let sent = 0; sent < 3; sent++) { await vi.waitFor(() => expect(held).toHaveLength(sent + 1)); held[sent]!(); }
    await saved;
    expect(order.slice(3)).toEqual(["sent 1", "sent 2", "sent 3", "save"]);
  });

  it("saves the grade when progress fails, and waits two seconds at most when it hangs", async () => {
    const failing = createService({ profile: eliceProfile, cases: weightedCases(), run: answers([1, 2, 3]) });
    await failing.service.grade(submissionId, async () => { throw new Error("Redis went away"); });
    expect(failing.tx.submission.updateMany).toHaveBeenCalledWith(verdict("PASSED"));

    const hanging = createService({ profile: eliceProfile, cases: weightedCases(), run: answers([1, 2, 3]) });
    const save = await runOnly(hanging.service, () => new Promise(() => undefined));
    const began = Date.now();
    await save();
    expect(Date.now() - began).toBeLessThan(3_000);
    expect(hanging.tx.submission.updateMany).toHaveBeenCalledWith(verdict("PASSED"));
  });

  it("saves again when the database was away for a moment", async () => {
    const { service, prisma, tx } = createService({ profile: { ...eliceProfile, executionAttempt: 1 }, cases: weightedCases(), run: answers([1, 2, 3]) });
    vi.mocked(prisma.$transaction).mockRejectedValueOnce(new Error("connection reset")).mockRejectedValueOnce(new Error("connection reset"));
    await service.grade(submissionId, async () => undefined);
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    expect(tx.submission.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.studentExerciseProgress.upsert).toHaveBeenCalledTimes(1);
    // Never put back in line: the program does not run a second time.
    expect(prisma.submission.updateMany).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the first save had succeeded without an answer", async () => {
    const { service, prisma, tx, points } = createService({ profile: { ...eliceProfile, executionAttempt: 1, classId: "40000000-0000-4000-8000-000000000001" }, cases: weightedCases(), run: answers([1, 2, 3]) });
    const commit = vi.mocked(prisma.$transaction).getMockImplementation()! as (input: unknown) => Promise<unknown>;
    vi.mocked(prisma.$transaction).mockImplementationOnce((async (input: unknown) => { await commit(input); tx.submission.updateMany.mockResolvedValue({ count: 0 }); throw new Error("connection reset"); }) as never);
    await service.grade(submissionId, async () => undefined);
    expect(tx.submission.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.submissionCase.createMany).toHaveBeenCalledTimes(1);
    expect(points.awardSolve).toHaveBeenCalledTimes(1);
  });

  it.each([[1, "runs it once more"], [2, "ends it as our fault"]])("after five failed saves of run %i it %s", async (attempt) => {
    const { service, prisma } = createService({ profile: { ...eliceProfile, executionAttempt: attempt }, cases: weightedCases(), run: answers([1, 2, 3]) });
    vi.mocked(prisma.$transaction).mockRejectedValue(new Error("connection reset"));
    const save = await runOnly(service);
    patient();
    try {
      const saved = save().then(() => "ended", (error: unknown) => error);
      await vi.advanceTimersByTimeAsync(10_000);
      const last = () => vi.mocked(prisma.submission.updateMany).mock.lastCall![0]!.data;
      if (attempt === 1) {
        expect(await saved).toBeInstanceOf(GradingRetry);
        expect(last()).toEqual({ status: "QUEUED", executionId: null });
      } else {
        expect(await saved).toBe("ended");
        expect(last()).toMatchObject({ status: "ERRORED", failureReason: "ENGINE_FAILURE" });
      }
      expect(prisma.$transaction).toHaveBeenCalledTimes(5);
    } finally { vi.useRealTimers(); }
  });

  it("does nothing for a submission that is graded already, without a claim", async () => {
    const { service, prisma, engine } = createService({ profile: { status: "PASSED" } });
    await service.grade(submissionId, async () => undefined);
    expect(prisma.submission.updateMany).not.toHaveBeenCalled();
    expect(prisma.submissionGradingCase.findMany).not.toHaveBeenCalled();
    expect(engine.run).not.toHaveBeenCalled();
  });
});

describeBoth("GradingService.grade — one more try after a fault of ours", () => {
  const broken = async () => { throw new Error("launcher went away"); };

  it.each([["weighted", eliceProfile], ["legacy", {}]])("queues a %s submission again after its first engine failure", async (_, profile) => {
    const { service, prisma, tx } = createService({ profile: { ...profile, executionAttempt: 1 },
      ...(profile === eliceProfile ? { cases: weightedCases() } : {}), run: broken });

    await expect(service.grade(submissionId, vi.fn().mockResolvedValue(undefined))).rejects.toBeInstanceOf(GradingRetry);

    const [claim, again] = vi.mocked(prisma.submission.updateMany).mock.calls.map(([input]) => input!);
    expect(claim).toMatchObject({ where: { status: "QUEUED" }, data: { status: "RUNNING", executionAttempt: { increment: 1 } } });
    expect(again).toEqual({ where: { id: submissionId, status: "RUNNING", executionId: claim!.data.executionId }, data: { status: "QUEUED", executionId: null } });
    // Nothing about this run is kept: no verdict, no cases, no attempt.
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.submissionCase.createMany).not.toHaveBeenCalled();
  });

  it("gives up after the second failure", async () => {
    const { service, prisma, tx } = createService({ profile: { ...eliceProfile, executionAttempt: 2 }, cases: weightedCases(), run: broken });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(prisma.submission.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "ERRORED", failureReason: "ENGINE_FAILURE" }) }));
  });

  it("writes nothing when another worker holds the submission by now", async () => {
    const { service, prisma, tx } = createService({ profile: { ...eliceProfile, executionAttempt: 1 }, cases: weightedCases(), run: answers([1, 2, 3]) });
    tx.submission.updateMany.mockResolvedValue({ count: 0 });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    const claimed = vi.mocked(prisma.submission.updateMany).mock.calls[0]![0]!.data.executionId;
    expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: submissionId, status: "RUNNING", executionId: claimed } }));
    expect(tx.submissionCase.createMany).not.toHaveBeenCalled();
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ["a wrong answer", answers([1])],
    ["a timeout", async (): Promise<ExecutionResult> => ({ stdout: "", stderr: "", outcome: "TIME_LIMIT", runtimeMs: 1_000 })],
    ["a crash of the program", async (): Promise<ExecutionResult> => ({ stdout: "", stderr: "boom", outcome: "RUNTIME_ERROR", runtimeMs: 5 })],
  ])("never repeats %s", async (_, run) => {
    const { service, prisma, tx } = createService({ profile: { ...eliceProfile, executionAttempt: 1 }, cases: weightedCases(), run });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(prisma.submission.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "FAILED" }) }));
  });
});

describe("GradingService.grade — recorded runtimes", () => {
  const refused = expect.objectContaining({
    data: expect.objectContaining({
      status: "ERRORED",
      failureReason: "RUNTIME_VERSION_MISMATCH",
    }),
  });

  it("refuses to grade on a runner other than the one recorded", async () => {
    // The finding: an upgraded runtime would have re-judged queued work by
    // different Python, silently.
    const { service, prisma, engine } = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: answers([1, 2, 3]),
      engineVersion: "pyodide-0.28.0",
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(engine.run).not.toHaveBeenCalled();
    expect(prisma.submission.updateMany).toHaveBeenLastCalledWith(refused);
  });

  it("refuses to grade with a comparator other than the one recorded", async () => {
    const { service, prisma, engine } = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: answers([1, 2, 3]),
      comparatorVersion: "pyodide-0.28.0",
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(engine.run).not.toHaveBeenCalled();
    expect(prisma.submission.updateMany).toHaveBeenLastCalledWith(refused);
  });

  it("refuses when the comparator cannot say what it is", async () => {
    const { service, prisma } = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: answers([1, 2, 3]),
      comparatorVersion: null,
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(prisma.submission.updateMany).toHaveBeenLastCalledWith(refused);
  });

  it("grades when the recorded runtimes are the ones running", async () => {
    const { service, tx } = createService({
      profile: eliceProfile,
      cases: weightedCases(),
      run: answers([1, 2, 3]),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "PASSED", score: 100 }) }),
    );
  });
});

describeBoth("GradingService.grade — a run given up on is still waited for", () => {
  it("does not finish a submission while its abandoned engine request is still running", async () => {
    // The shared evaluator's side of issue 1: official grading must not end,
    // and free its job, while the engine is still executing its code.
    let engineSettled = false;
    const { service, tx } = createService({
      profile: { ...eliceProfile, totalTimeLimitMs: 1_000 },
      cases: weightedCases(),
      run: () =>
        new Promise((resolve) =>
          setTimeout(() => {
            engineSettled = true;
            resolve({ stdout: "", stderr: "", outcome: "TIME_LIMIT", runtimeMs: 1_000 });
          }, 6_300),
        ),
    });

    await service.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    expect(tx.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ gradingAbortReason: "TOTAL_DEADLINE" }) }),
    );
    expect(engineSettled).toBe(true);
  }, 15_000);
});


describe("native quiz grading", () => {
  const quizSnapshot = { version: 1, title: "Question", description: "Choose", definition: {
    choices: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correctChoiceId: "b", explanation: "Because B",
  } };
  it.each([["a", "FAILED", 0], ["b", "PASSED", 100]])("grades choice %s without invoking Python", async (code, status, score) => {
    const { service, tx, engine, comparator, points } = createService({ cases: [], profile: { quizSnapshot, code, classId: "class" } });
    await service.grade(submissionId, async () => undefined);
    expect(engine.run).not.toHaveBeenCalled();
    expect(comparator.compare).not.toHaveBeenCalled();
    expect(tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status, score }) }));
    expect(tx.studentExerciseProgress.upsert).toHaveBeenCalled();
    expect(points.awardSolve).toHaveBeenCalledTimes(score === 100 ? 1 : 0);
  });
  it("fails closed on an invalid snapshot without recording an attempt", async () => {
    const { service, tx, engine, prisma } = createService({ cases: [], profile: { quizSnapshot: { ...quizSnapshot, version: 2 }, code: "b" } });
    await service.grade(submissionId, async () => undefined);
    expect(prisma.submission.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "ERRORED" }) }));
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
    expect(engine.run).not.toHaveBeenCalled();
  });
});
