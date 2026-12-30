import { java as javaFixture } from "../../../grading-runtime/test/fixtures.js";
import { nativeRuntimeVersion } from "@cove/grading-runtime";
import { encodeFileBundle, type NativeGccDescriptor } from "@cove/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PrismaService } from "../database/prisma.service.js";
import type { PointAwardService } from "../points/point-award.service.js";
import type { OutputComparator } from "./comparator-pool.js";
import type { CompileRequest, CompileResult, ExecutionEngine, ExecutionResult } from "./execution-engine.js";
import { GradingRetry, GradingService } from "./grading.service.js";

const submissionId = "50000000-0000-4000-8000-000000000002";
const digest = `sha256:${"1".repeat(64)}`;
const artifact = `sha256:${"a".repeat(64)}`;
const lease = "60000000-0000-4000-8000-000000000001";

const gcc: NativeGccDescriptor = {
  schemaVersion: 1,
  engine: "native-gcc",
  gccVersion: "12.2.0",
  architecture: "arm64",
  toolchainRootfsDigest: digest,
  runRootfsDigest: digest,
  packageManifestDigest: digest,
  compile: { C: { argv: ["/usr/bin/gcc-12"] }, CPP: { argv: ["/usr/bin/g++-12"], pchDigest: digest } },
  nsjailRevision: "d8415bc8eea43cdd413daba25af63127019a1189",
  nsjailBinaryDigest: digest,
  sandboxPolicyVersion: "nsjail-gcc-v1",
  compilePolicyDigest: digest,
  runPolicyDigest: digest,
  execGateDigest: digest,
  comparator: { engine: "pyodide", version: "0.27.5", packageDigest: digest, semanticsVersion: "cove-python-comparator-v1" },
};

const profile = {
  language: "C",
  inputPromptPolicy: "INCLUDE",
  gradingMode: "ELICE_STDIO",
  gradingSemanticVersion: "elice-v1",
  totalTimeLimitMs: 60_000,
  comparatorTimeLimitMs: 100,
  continuationPolicy: "CONTINUE_WITHIN_BUDGET",
  exitStatusPolicy: "FAIL_ON_RUNTIME_ERROR",
  materialMaximumHundredths: 10_000,
  materialScorePolicy: "PROPORTIONAL",
  regradeRunId: null,
  classId: null,
  executionRuntimeSnapshot: gcc,
  gradingPolicySnapshot: {
    version: 5,
    language: "C",
    inputPromptPolicy: "INCLUDE",
    semanticVersion: "elice-v1",
    runtime: gcc,
    comparator: { runtime: "pyodide-cpython", engineVersion: "0.27.5", budgetMs: 100 },
    ceilings: { totalTimeLimitMs: 60_000, caseTimeLimitMs: 1_000, memoryLimitMb: 256, outputBytes: 262_144 },
  },
};

const cases = [30, 30, 40].map((weight, index) => ({
  position: index + 1,
  isSample: index === 0,
  input: `case-${index + 1}`,
  expectedOutput: `answer-${index + 1}`,
  comparator: "STDOUT",
  weight,
  timeLimitMsOverride: null,
  softTimeLimitMs: null,
  softPenalty: null,
  label: null,
  effectiveTimeLimitMs: 1_000,
}));

function createService(options: {
  compile?: (request: CompileRequest) => Promise<CompileResult>;
  run?: (stdin: string) => Promise<ExecutionResult>;
  profile?: Record<string, unknown>;
  engineVersion?: string;
  compiles?: boolean;
  cases?: typeof cases;
} = {}) {
  const submission = {
    id: submissionId,
    status: "QUEUED",
    userId: "10000000-0000-4000-8000-000000000001",
    materialId: "20000000-0000-4000-8000-000000000001",
    courseId: "30000000-0000-4000-8000-000000000001",
    gradingRevision: 1,
    timeLimitMs: 1_000,
    memoryLimitMb: 256,
    code: '#include <stdio.h>\nint main(void) { return 0; }\n',
    ...profile,
    ...(options.profile ?? {}),
    gradingCases: options.cases ?? cases,
    material: { programmingExercise: { gradingRevision: 1 } },
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ grading_revision: 1 }]),
    submission: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    submissionCase: { createMany: vi.fn().mockResolvedValue({ count: 3 }) },
    studentExerciseProgress: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn().mockResolvedValue({}) },
  };
  const { gradingCases, ...row } = submission;
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    submission: {
      updateMany,
      updateManyAndReturn: vi.fn(async (input: unknown) => (await updateMany(input)).count
        ? [{ executionAttempt: (options.profile?.executionAttempt as number | undefined) ?? 2 }] : []),
      findUnique: vi.fn().mockResolvedValue(row),
    },
    // The first read asks for whole tests in order, a read after a pause does not.
    submissionGradingCase: { findMany: vi.fn(async (input: { orderBy?: unknown }) => input.orderBy ? gradingCases : []) },
    $transaction: vi.fn(async (input: unknown) => (typeof input === "function" ? input(tx) : [])),
  } as unknown as PrismaService;
  const compile = vi.fn(options.compile ?? (async (_request: CompileRequest): Promise<CompileResult> =>
    ({ status: "COMPILED", artifact, lease, diagnostics: "", compileMs: 40, cached: false })));
  const run = vi.fn(async (request: { stdin: string }) =>
    options.run ? options.run(request.stdin) : { stdout: `answer-${request.stdin.split("-")[1]}\n`, stderr: "", outcome: "PASSED" as const, runtimeMs: 2 });
  const release = vi.fn().mockResolvedValue(undefined);
  const engine = {
    version: options.engineVersion ?? nativeRuntimeVersion(gcc),
    run,
    ...(options.compiles === false ? {} : { compile, release }),
    dispose: vi.fn(),
  } as unknown as ExecutionEngine;
  const comparator = {
    version: "pyodide-0.27.5",
    compare: vi.fn(async (request: { actual: string; expected: string }) =>
      request.actual.trimEnd() === request.expected ? { kind: "match" as const } : { kind: "no-match" as const }),
  } satisfies OutputComparator;
  const points = { awardSolve: vi.fn() } as unknown as PointAwardService;
  return { prisma, tx, engine, compile, run, release, points, service: new GradingService(prisma, engine, points, comparator) };
}

describe.each([["a jail for every test", false], ["one session", true]] as const)("a long submission that gives its slot to others (%s)", (_label, sessions) => {
  afterEach(() => { vi.useRealTimers(); });
  const secondLease = "60000000-0000-4000-8000-000000000002";

  /** Yields once, before the second case, and stays away for ten minutes. */
  function pausing(options: Parameters<typeof createService>[0] = {}) {
    vi.useFakeTimers({ toFake: ["Date"] });
    const order: string[] = [];
    const slot = {
      shouldYield: vi.fn().mockReturnValueOnce(true).mockReturnValue(false),
      yield: vi.fn(async () => { order.push("wait"); vi.setSystemTime(Date.now() + 600_000); return 600_000; }),
    };
    const s = createService(options);
    s.release.mockImplementation(async (held: string) => { order.push(`release ${held.at(-1)}`); });
    s.run.mockImplementation(async (request: { stdin: string; lease?: string }) => {
      order.push(`${request.stdin} on ${request.lease?.at(-1)}`);
      return { stdout: `answer-${request.stdin.split("-")[1]}\n`, stderr: "", outcome: "PASSED" as const, runtimeMs: 2 };
    });
    if (sessions) s.engine.openSession = async shared => {
      order.push("open");
      return { run: test => s.engine.run({ ...shared, ...test }), close: async () => { await Promise.resolve(); order.push("closed"); } };
    };
    return { ...s, slot, order, paused: s.service.withEngine(s.engine, slot) };
  }

  it("lets the program go while it waits, takes it again, and is not charged for the time", async () => {
    let compiles = 0;
    const s = pausing({ compile: async () => ({ status: "COMPILED", artifact, lease: compiles++ ? secondLease : lease, diagnostics: "", compileMs: 0, cached: compiles > 1 }) });

    await s.paused.grade(submissionId, vi.fn().mockResolvedValue(undefined));

    // A session's jail is gone before the slot is given up. After the last test nobody waits for it.
    expect(s.order).toEqual(sessions
      ? ["open", "case-1 on 1", "closed", "release 1", "wait", "open", "case-2 on 2", "case-3 on 2", "release 2", "closed"]
      : ["case-1 on 1", "release 1", "wait", "case-2 on 2", "case-3 on 2", "release 2"]);
    // Ten minutes away, against a budget of one: same result as without a pause.
    expect(s.tx.submission.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "PASSED", earnedWeight: 100, runtimeMs: 2 }) }));
    // The new lease covers what is left of the budget, not what the pause used.
    expect(s.compile.mock.calls[1]![0].leaseMs).toBeGreaterThan(60_000);
  });

  it.runIf(sessions)("keeps its slot, and tries once more, when its jail cannot be proven gone", async () => {
    const s = pausing({ profile: { executionAttempt: 1 } });
    s.engine.openSession = async shared => ({ run: test => s.engine.run({ ...shared, ...test }), close: async () => { throw new Error("Native execution INFRASTRUCTURE"); } });
    await expect(s.paused.grade(submissionId, vi.fn().mockResolvedValue(undefined))).rejects.toBeInstanceOf(GradingRetry);
    expect(s.slot.yield).not.toHaveBeenCalled();
    expect(s.order).toEqual(["case-1 on 1", "release 1"]);
  });

  // The fixture's engine and comparator read the part before the filler.
  const large = (chars: number, filler = "x") => cases.map(item => ({ ...item, input: `${item.input}-${filler.repeat(chars)}` }));
  const size = (tests: { input: string; expectedOutput: string }[]) => tests.reduce((total, item) => total + item.input.length + item.expectedOutput.length, 0);
  const readAgain = (s: ReturnType<typeof createService>) => vi.mocked(s.prisma.submissionGradingCase.findMany).mock.calls.filter(([input]) => !input?.orderBy);
  const passed = (s: ReturnType<typeof createService>) => expect(s.tx.submission.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "PASSED", earnedWeight: 100 }) }));

  it("reads large tests once, however often it pauses", async () => {
    const held = large(100_000), inputs = held.map(item => item.input), during: number[] = [];
    const s = pausing({ cases: held });
    s.slot.shouldYield.mockReset().mockReturnValue(true);
    s.slot.yield.mockImplementation(async () => { during.push(size(held)); return 1; });
    await s.paused.grade(submissionId, vi.fn().mockResolvedValue(undefined));
    expect(during).toEqual([0, 0]);
    expect(readAgain(s)).toEqual([]);
    expect(s.run.mock.calls.map(([request]) => request.stdin)).toEqual(inputs);
    passed(s);
  });

  it("keeps equal tests once for a whole class, and makes room again afterwards", async () => {
    const s = pausing();
    const greatest = (filler: string) => large(5_500_000, filler);
    /** All of them are away at the same time: each comes back when the last one has left. */
    const together = async (sets: ReturnType<typeof large>[]) => {
      let away = 0, back!: () => void; const everyone = new Promise<void>(resolve => { back = resolve; });
      const slot = () => ({ shouldYield: vi.fn().mockReturnValueOnce(true).mockReturnValue(false), yield: async () => { if (++away === sets.length) back(); await everyone; return 1; } });
      await Promise.all(sets.map(gradingCases => {
        vi.mocked(s.prisma.submissionGradingCase.findMany).mockResolvedValueOnce(gradingCases as never);
        return s.service.withEngine(s.engine, slot()).grade(submissionId, vi.fn().mockResolvedValue(undefined));
      }));
      expect(away).toBe(sets.length);
    };
    // Four copies would be twice what paused submissions may keep.
    await together([greatest("a"), greatest("a"), greatest("a"), greatest("a")]);
    await together([greatest("b"), greatest("c")]);
    expect(readAgain(s)).toEqual([]);
    expect(s.tx.submission.updateMany).toHaveBeenCalledTimes(6);
    passed(s);
  });

  it("reads tests again, all of them, when there is no room", async () => {
    const held = large(12_000_000), inputs = held.map(item => item.input);
    const s = pausing({ cases: held });
    s.slot.shouldYield.mockReset().mockReturnValue(true);
    vi.mocked(s.prisma.submissionGradingCase.findMany).mockResolvedValueOnce(held as never).mockImplementation((async () => large(12_000_000)) as never);
    await s.paused.grade(submissionId, vi.fn().mockResolvedValue(undefined));
    const again = [{ where: { submissionId }, select: { position: true, input: true, expectedOutput: true } }];
    expect(readAgain(s)).toEqual([again, again]);
    // Those that already ran too: they may be shared after the next pause.
    expect(held.every((item, index) => item.input === inputs[index])).toBe(true);
    passed(s);
  });

  it("keeps ordinary tests, and never judges against a test it could not read again", async () => {
    const small = pausing();
    let during = 0;
    small.slot.yield.mockImplementation(async () => { during = size(cases); return 1; });
    await small.paused.grade(submissionId, vi.fn().mockResolvedValue(undefined));
    expect(during).toBeGreaterThan(0);

    // More than all paused submissions together may keep.
    const lost = pausing({ profile: { executionAttempt: 1 }, cases: cases.map(item => ({ ...item, input: "x".repeat(12_000_000) })) });
    await expect(lost.paused.grade(submissionId, vi.fn().mockResolvedValue(undefined))).rejects.toBeInstanceOf(GradingRetry);
    expect(readAgain(lost)).toHaveLength(1);
    expect(lost.tx.submission.updateMany).not.toHaveBeenCalled();
  });

  it("asks only between two cases, never before the first or after the last", async () => {
    const s = createService();
    const slot = { shouldYield: vi.fn().mockReturnValue(false), yield: vi.fn() };
    await s.service.withEngine(s.engine, slot).grade(submissionId, vi.fn().mockResolvedValue(undefined));
    expect(slot.shouldYield).toHaveBeenCalledTimes(2);
    expect(slot.yield).not.toHaveBeenCalled();
    expect(s.compile).toHaveBeenCalledTimes(1);
  });

  it("treats a program that no longer compiles as our fault, and tries once more", async () => {
    let compiles = 0;
    const s = pausing({ profile: { executionAttempt: 1 }, compile: async () => compiles++
      ? { status: "COMPILE_ERROR", reason: "LIMITS", diagnostics: "", compileMs: 1, cached: false }
      : { status: "COMPILED", artifact, lease, diagnostics: "", compileMs: 0, cached: false } });
    await expect(s.paused.grade(submissionId, vi.fn().mockResolvedValue(undefined))).rejects.toBeInstanceOf(GradingRetry);
    expect(s.tx.submission.updateMany).not.toHaveBeenCalled();
    expect(s.order.filter(step => step.startsWith("release"))).toEqual(["release 1"]);
  });

  it("queues the submission again when the worker stops during the pause", async () => {
    const s = pausing({ profile: { executionAttempt: 1 } });
    s.slot.yield.mockRejectedValue(new Error("Native worker draining"));
    await expect(s.paused.grade(submissionId, vi.fn().mockResolvedValue(undefined))).rejects.toBeInstanceOf(GradingRetry);
    expect(s.prisma.submission.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { status: "QUEUED", executionId: null } }));
  });
});

describe("GradingService with a compiled language", () => {
  it("compiles once, runs every case on the leased program and releases it after the last", async () => {
    const { service, tx, compile, run, release } = createService();
    await service.grade(submissionId, async () => undefined);

    expect(compile).toHaveBeenCalledTimes(1);
    expect(compile.mock.calls[0]![0]).toMatchObject({ language: "C", code: expect.stringContaining("main") });
    expect(run).toHaveBeenCalledTimes(3);
    for (const [request] of run.mock.calls) expect(request).toMatchObject({ artifact, lease });
    expect(release).toHaveBeenCalledExactlyOnceWith(lease);
    expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(run.mock.invocationCallOrder[2]!);
    expect(tx.submission.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "PASSED", score: 100 });
    expect(tx.submission.updateMany.mock.calls[0]![0].data).not.toHaveProperty("compileFailed");
  });

  it("records a compile error as a failed attempt worth 0, with GCC's messages and no case run", async () => {
    const diagnostics = "main.c:1:30: error: 'x' undeclared (first use in this function)\n";
    const { service, tx, run, release } = createService({
      compile: async () => ({ status: "COMPILE_ERROR", reason: "ERRORS", diagnostics, compileMs: 30, cached: false }),
    });
    await service.grade(submissionId, async () => undefined);

    expect(run).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    const data = tx.submission.updateMany.mock.calls[0]![0].data;
    expect(data).toMatchObject({ status: "FAILED", score: 0, passedCount: 0, earnedWeight: 0, compileFailed: true, compileDiagnostics: diagnostics });
    const rows = tx.submissionCase.createMany.mock.calls[0]![0].data;
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject({ outcome: "SKIPPED", executionState: "NOT_RUN", exitCode: null, exitSignal: null });
    // A learner's mistake counts as an attempt: progress is written like any verdict.
    expect(tx.studentExerciseProgress.upsert.mock.calls[0]![0].create).toMatchObject({ attemptCount: 1 });
  });

  it("keeps a crashed program's ending, and only for runtime errors", async () => {
    const { service, tx } = createService({
      run: async (stdin) => stdin === "case-1"
        ? { stdout: "", stderr: "", outcome: "RUNTIME_ERROR", runtimeMs: 1, termination: { signal: "SIGSEGV" } }
        : stdin === "case-2"
          ? { stdout: "", stderr: "", outcome: "RUNTIME_ERROR", runtimeMs: 1, termination: { exit: 3 } }
          : { stdout: "answer-3\n", stderr: "", outcome: "PASSED", runtimeMs: 1 },
    });
    await service.grade(submissionId, async () => undefined);
    const rows = tx.submissionCase.createMany.mock.calls[0]![0].data;
    expect(rows.map((row: { exitCode: number | null; exitSignal: string | null }) => [row.exitCode, row.exitSignal]))
      .toEqual([[null, "SIGSEGV"], [3, null], [null, null]]);
    expect(tx.submission.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "FAILED", earnedWeight: 40 });
  });

  it("treats a compiler infrastructure failure as a judge error that is not an attempt", async () => {
    const { service, tx, run, release } = createService({ compile: async () => { throw new Error("socket closed"); } });
    await service.grade(submissionId, async () => undefined);
    expect(run).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    expect(tx.submission.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "ERRORED", gradingAborted: true });
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
  });

  it("never grades C on an engine that runs source", async () => {
    const pyodide = createService({ engineVersion: "pyodide-0.27.5", compiles: false, profile: { executionRuntimeSnapshot: null } });
    await pyodide.service.grade(submissionId, async () => undefined);
    expect(pyodide.run).not.toHaveBeenCalled();
    expect(pyodide.prisma.submission.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "ERRORED", failureReason: "RUNTIME_VERSION_MISMATCH" }),
    }));
    // A Python submission recorded against the GCC family is refused the same way.
    const python = createService({ profile: { language: "PYTHON" } });
    await python.service.grade(submissionId, async () => undefined);
    expect(python.compile).not.toHaveBeenCalled();
    expect(python.run).not.toHaveBeenCalled();
  });

  describe("a multi-file project (policy version 6)", () => {
    const project = {
      version: 1,
      files: [
        { path: "main.c", content: '#include "sum.h"\nint main(void){return 0;}\n', readOnly: false, hidden: false, openByDefault: true },
        { path: "sum.c", content: "int sum(int a,int b){return 0;}\n", readOnly: false, hidden: false, openByDefault: true },
        { path: "sum.h", content: "int sum(int a,int b);\n", readOnly: true, hidden: false, openByDefault: true },
        { path: "secret.c", content: "int secret(void){return 7;}\n", readOnly: false, hidden: true, openByDefault: false },
      ],
      sources: ["main.c", "sum.c", "secret.c"],
      includeLearnerSources: false,
      fileTree: "CLOSED",
    };
    const v6 = { gradingPolicySnapshot: { ...profile.gradingPolicySnapshot, version: 6, project } };
    const bundle = encodeFileBundle([
      { path: "main.c", content: "MAIN" },
      { path: "sum.c", content: "int sum(int a,int b){return a+b;}" },
      { path: "sum.h", content: "tampered" },
      { path: "extra.c", content: "int extra;" },
    ]);

    it("compiles the composed files: the learner's editable text, the author's fixed and hidden files", async () => {
      const { service, compile, tx } = createService({ profile: { ...v6, code: bundle } });
      await service.grade(submissionId, async () => undefined);
      const request = compile.mock.calls[0]![0];
      expect(request.code).toBeUndefined();
      expect(request.sources).toEqual(["main.c", "sum.c", "secret.c"]);
      expect(Object.fromEntries(request.files!.map((file) => [file.path, file.content]))).toEqual({
        "main.c": "MAIN",
        "sum.c": "int sum(int a,int b){return a+b;}",
        "sum.h": "int sum(int a,int b);\n",
        "secret.c": "int secret(void){return 7;}\n",
        "extra.c": "int extra;",
      });
      expect(tx.submission.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "PASSED" });
    });

    it("removes a hidden file's quoted source from the diagnostics a learner sees", async () => {
      const diagnostics = "secret.c:1:5: error: conflicting types for 'secret'\n    1 | int secret(void){return 7;}\n      |     ^~~~~~\n";
      const { service, tx } = createService({
        profile: { ...v6, code: bundle },
        compile: async () => ({ status: "COMPILE_ERROR", reason: "ERRORS", diagnostics, compileMs: 30, cached: false }),
      });
      await service.grade(submissionId, async () => undefined);
      const stored = tx.submission.updateMany.mock.calls[0]![0].data.compileDiagnostics as string;
      expect(stored).toContain("secret.c:1:5: error: conflicting types");
      expect(stored).not.toContain("return 7");
    });

    it("explains a bundle that cannot be composed as the learner's compile error, compiling nothing", async () => {
      const { service, compile, tx } = createService({
        profile: { ...v6, code: encodeFileBundle([{ path: "-o.c", content: "" }]) },
      });
      await service.grade(submissionId, async () => undefined);
      expect(compile).not.toHaveBeenCalled();
      expect(tx.submission.updateMany.mock.calls[0]![0].data).toMatchObject({
        status: "FAILED", compileFailed: true, compileDiagnostics: expect.stringContaining("'-o.c' is not a valid file name"),
      });
    });
  });
});

describe("Java official grading", () => {
  const java = { ...javaFixture, comparator: gcc.comparator };
  const policy = { ...profile.gradingPolicySnapshot, language: "JAVA", version: 7, runtime: java };
  const program = "public class Main { public static void main(String[] args) {} }";
  const attempt = { language: "JAVA", code: program, executionRuntimeSnapshot: java, gradingPolicySnapshot: policy };
  const engineVersion = nativeRuntimeVersion(java);
  it("compiles once, reports live stages and releases the shared lease after every case", async () => {
    const { service, compile, run, release, tx } = createService({ profile: attempt, engineVersion });
    const report = vi.fn(async (_progress: unknown) => undefined);
    await service.grade(submissionId, report);
    expect(report.mock.calls.map(([p]) => p)).toMatchObject([
      { phase: "compiling" }, { phase: "running" }, { position: 1 }, { position: 2 }, { position: 3 },
    ]);
    expect(compile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ language: "JAVA", code: program }));
    for (const [request] of run.mock.calls) expect(request).toMatchObject({ artifact, lease, timeLimitMs: 1000 });
    expect(release).toHaveBeenCalledExactlyOnceWith(lease);
    expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(run.mock.invocationCallOrder[2]!);
    expect(tx.submission.updateMany.mock.calls[0]![0].data).toMatchObject({ score: 100, appliedScoreHundredths: 10000 });
  });
  it("records an exam score without awarding practice progress or points", async () => {
    const { service, tx, points } = createService({ profile: attempt, engineVersion });
    tx.$queryRaw.mockResolvedValue([{ grading_revision: 1, in_exam: true }]);
    await service.grade(submissionId, async () => undefined);
    expect(tx.submission.updateMany.mock.calls[0]![0].data).toMatchObject({ score: 100 });
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
    expect(points.awardSolve).not.toHaveBeenCalled();
  });
  it.each([
    { executionRuntimeSnapshot: gcc },
    { gradingPolicySnapshot: profile.gradingPolicySnapshot },
    { gradingPolicySnapshot: { ...policy, runtime: { ...java, javaVersion: "17.0.18" } } },
    { language: "CPP" },
  ])("rejects mismatched snapshots before compilation", async override => {
    const { service, compile, run, tx, prisma } = createService({ profile: { ...attempt, ...override }, engineVersion });
    await service.grade(submissionId, async () => undefined);
    expect(compile).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(prisma.submission.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "ERRORED" }) }));
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
  });
  it("releases a late compiler reply without counting an attempt", async () => {
    const clock = vi.spyOn(Date, "now");
    const future = Date.now() + 120000;
    const { service, release, run, tx } = createService({ profile: attempt, engineVersion, compile: async () => {
      clock.mockReturnValue(future);
      return { status: "COMPILED", artifact, lease, diagnostics: "", compileMs: 10, cached: false };
    } });
    try { await service.grade(submissionId, async () => undefined); } finally { clock.mockRestore(); }
    expect(release).toHaveBeenCalledExactlyOnceWith(lease);
    expect(run).not.toHaveBeenCalled();
    expect(tx.studentExerciseProgress.upsert).not.toHaveBeenCalled();
  });
});
