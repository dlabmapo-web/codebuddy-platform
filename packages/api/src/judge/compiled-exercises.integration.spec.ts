import { RegradeService } from "../platform/regrade.service.js";
import { java as javaFixture } from "../../../grading-runtime/test/fixtures.js";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { nativeRuntimeVersion } from "@cove/grading-runtime";
import {
  createProgrammingExerciseSchema,
  encodeFileBundle,
  starterBundleFor,
  updateProgrammingExerciseSchema,
  defaultEliceGradingProfile,
  legacyGradingProfile,
  type ExerciseProject,
  type NativeGccDescriptor,
  type NativeRuntimeDescriptor,
} from "@cove/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AuditService } from "../academies/audit.service.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { SupportGrantResolver } from "../authorization/support-grant.resolver.js";
import { CourseService } from "../content/course.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { PrismaClient } from "../generated/prisma/client.js";
import { LearningClassContextService } from "../learn/learning-class-context.service.js";
import { SampleCheckService } from "../learn/sample-check.service.js";
import { SubmissionService } from "../learn/submission.service.js";
import type { MonitoringRevocationService } from "../monitoring/monitoring-revocation.service.js";
import type { PointAwardService } from "../points/point-award.service.js";
import type { OutputComparator } from "./comparator-pool.js";
import { ExecutionCapacity } from "./execution-capacity.js";
import type { CompileRequest, CompileResult, ExecutionEngine, ExecutionResult } from "./execution-engine.js";
import { GradingService } from "./grading.service.js";
import { learnerProjectView } from "../content/exercise-project.js";
import { JudgeQueue, type RegradeJob } from "./judge.queue.js";
import { RegradeRunner } from "./regrade.runner.js";
import { NATIVE_READINESS_HEARTBEAT, nativeReadinessKey } from "./native-admission.js";
import { SampleCheckRunner, terminalStreams } from "./sample-check.runner.js";
import { SampleCheckStore } from "./sample-check.store.js";

/**
 * C and C++ exercises end to end, short of the kernel: a real PostgreSQL with
 * every migration, a real Redis, the real admission, snapshot, grading,
 * persistence and student projection, with a scripted GCC engine standing in
 * for the native node (whose jails `deploy/native/gcc-qualification.mjs`
 * qualifies on Linux). Opt-in, like the other judge integration specs:
 *
 *   COVE_INTEGRATION_DATABASE_URL=postgresql://… \
 *   COVE_INTEGRATION_REDIS_URL=redis://… \
 *   pnpm --filter @cove/api exec vitest run src/judge/compiled-exercises.integration.spec.ts
 */
const databaseUrl = process.env.COVE_INTEGRATION_DATABASE_URL;
const redisUrl = process.env.COVE_INTEGRATION_REDIS_URL;

const digest = `sha256:${"1".repeat(64)}`;
const comparatorIdentity = { engine: "pyodide" as const, version: "0.27.5", packageDigest: digest, semanticsVersion: "cove-python-comparator-v1" };
const cpython: NativeRuntimeDescriptor = {
  schemaVersion: 1, engine: "native-cpython", pythonVersion: "3.12.12", architecture: "arm64",
  rootfsDigest: digest, packageManifestDigest: digest, nsjailRevision: "d8415bc8eea43cdd413daba25af63127019a1189",
  nsjailBinaryDigest: digest, sandboxPolicyVersion: "nsjail-cpython-v1", sandboxPolicyDigest: digest,
  guestBootstrapDigest: digest, comparator: comparatorIdentity,
};
const gcc: NativeGccDescriptor = {
  schemaVersion: 1, engine: "native-gcc", gccVersion: "12.2.0", architecture: "arm64",
  toolchainRootfsDigest: digest, runRootfsDigest: digest, packageManifestDigest: digest,
  compile: { C: { argv: ["/usr/bin/gcc-12"] }, CPP: { argv: ["/usr/bin/g++-12"], pchDigest: digest } },
  nsjailRevision: "d8415bc8eea43cdd413daba25af63127019a1189", nsjailBinaryDigest: digest,
  sandboxPolicyVersion: "nsjail-gcc-v1", compilePolicyDigest: digest, runPolicyDigest: digest,
  execGateDigest: digest, comparator: comparatorIdentity,
};
const java = { ...javaFixture, comparator: comparatorIdentity };
const artifact = `sha256:${"a".repeat(64)}`;
/** A client that reports every statement, as navigation-performance's does. */
const countingClient = (connectionString: string) =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString }), log: [{ emit: "event", level: "query" }] });

describe.skipIf(!databaseUrl || !redisUrl)("C and C++ exercises, end to end", () => {
  let prisma: PrismaService;
  let counted: ReturnType<typeof countingClient>;
  let statements = 0;
  let courses: CourseService;
  let countedCourses: CourseService;
  let submissions: SubmissionService;
  let countedSubmissions: SubmissionService;
  let repairs: RegradeService;
  let checks: SampleCheckService;
  let countedChecks: SampleCheckService;
  let queue: JudgeQueue;
  let manifestDirectory = "";
  let materialId = "";
  let revision = 1;
  let courseId = "";
  let lectureId = "";

  const ids = {
    organization: randomUUID(), academy: randomUUID(), manager: randomUUID(), student: randomUUID(),
    studentMembership: randomUUID(), klass: randomUUID(),
  };
  const auth = { manager: randomUUID(), student: randomUUID() };
  const identity = (authUserId: string) => ({ authUserId, email: `${authUserId}@it.test` }) as SupabaseIdentity;
  const manager = identity(auth.manager);
  const student = identity(auth.student);
  const answer = (input: string, expectedOutput: string, weight: number, visibility: "SAMPLE" | "HIDDEN") => ({
    input, expectedOutput, weight, visibility, comparator: "STDOUT" as const,
    timeLimitMsOverride: null, softTimeLimitMs: null, softPenalty: null, label: null,
  });
  const doubling = '#include <stdio.h>\nint main(void) { int n; scanf("%d", &n); printf("%d\\n", 2 * n); return 0; }\n';
  const exerciseInput = (target: { courseId: string; lectureId: string } = { courseId, lectureId }, grading = defaultEliceGradingProfile) =>
    createProgrammingExerciseSchema.parse({
      academyId: ids.academy, ...target, title: "Double in C", difficulty: "EASY",
      description: "<p>Print twice the input.</p>", inputFormat: "", outputFormat: "", constraints: "",
      starterCode: "", solutions: [{ title: null, code: doubling }], aiFeedbackEnabled: false, isVisible: true,
      testCases: [answer("2\n", "4", 20, "SAMPLE"), answer("7\n", "14", 40, "HIDDEN"), answer("8\n", "16", 40, "HIDDEN")],
      grading, hints: [],
    });
  /** A course with one module and one lecture, in the given language. */
  const courseWithLecture = async (title: string, language: "PYTHON" | "C_CPP" | "JAVA") => {
    const course = await courses.create(manager, { academyId: ids.academy, title, description: "", language });
    await courses.createModule(manager, { academyId: ids.academy, courseId: course.id, title: "M", description: "" });
    const courseModule = await prisma.courseModule.findFirstOrThrow({ where: { courseId: course.id } });
    await courses.createLecture(manager, { academyId: ids.academy, courseId: course.id, moduleId: courseModule.id, title: "L", description: "" });
    const lecture = await prisma.lecture.findFirstOrThrow({ where: { courseModuleId: courseModule.id } });
    return { course, courseId: course.id, lectureId: lecture.id };
  };

  /** A scripted GCC engine: the native node's contract without its kernel. */
  const gccEngine = (script: {
    compile?: CompileResult;
    run?: (stdin: string) => ExecutionResult;
  }): ExecutionEngine & { compiled: number; sources: string[]; requests: CompileRequest[]; released: string[]; held: boolean[] } => {
    const engine = {
      version: nativeRuntimeVersion(gcc),
      compiled: 0,
      sources: [] as string[],
      requests: [] as CompileRequest[],
      released: [] as string[],
      held: [] as boolean[],
      compile: async (request: CompileRequest) => {
        engine.compiled += 1;
        engine.requests.push(request);
        engine.sources.push(request.code ?? (request.files ?? []).map((file) => `${file.path}:${file.content}`).join("\n"));
        return script.compile ?? { status: "COMPILED" as const, artifact, lease: randomUUID(), diagnostics: "", compileMs: 30, cached: false };
      },
      release: async (lease: string) => { engine.released.push(lease); },
      run: async (request: { stdin: string; holdStdin?: boolean }) => {
        engine.held.push(Boolean(request.holdStdin));
        return script.run?.(request.stdin) ?? { stdout: `${2 * Number(request.stdin)}\n`, stderr: "", outcome: "PASSED" as const, runtimeMs: 1 };
      },
      dispose: async () => undefined,
    };
    return engine;
  };
  const comparator: OutputComparator = {
    version: "pyodide-0.27.5",
    compare: async ({ actual, expected }) => (actual.trimEnd() === expected ? { kind: "match" } : { kind: "no-match" }),
  };
  const grade = async (submissionId: string, engine: ExecutionEngine) => {
    const points = { awardSolve: vi.fn() } as unknown as PointAwardService;
    await new GradingService(prisma, engine, points, comparator).grade(submissionId, async () => undefined);
  };
  const submit = (code: string) =>
    submissions.submit(student, { academyId: ids.academy, materialId, classId: ids.klass, code });
  /** Marks this node's GCC family ready on both lanes, as the native worker's heartbeat does. */
  const heartbeat = async () => {
    const redis = await queue.redis();
    for (const lane of ["official", "background"] as const)
      await redis.eval(NATIVE_READINESS_HEARTBEAT, 1, nativeReadinessKey(gcc, lane), "integration-node");
  };

  beforeAll(async () => {
    manifestDirectory = mkdtempSync(join(tmpdir(), "cove-gcc-manifest-"));
    const manifestPath = join(manifestDirectory, "manifest.json");
    writeFileSync(manifestPath, JSON.stringify({
      schemaVersion: 2, descriptor: cpython, gcc, java,
      resources: {
        physicalMemoryMb: 8192, envelopeMemoryMb: 4096, serviceOverheadMb: 1024, caseOverheadMb: 128, cpuSlots: 3,
        officialReservedSlots: 1, officialReservedMemoryMb: 656, maxCaseMemoryMb: 512, maxCasePids: 8, scratchMb: 16,
        maxCompilePids: 16, artifactStoreMb: 256,
      },
      eligibility: [{
        contexts: ["live", "preview"], kinds: ["official", "staff-practice", "sample", "regrade", "run"],
        maxCaseTimeLimitMs: 60_000, languages: ["PYTHON", "C", "CPP", "JAVA"],
      }],
    }));
    const config = new ConfigService({
      DATABASE_URL: databaseUrl, REDIS_URL: redisUrl,
      PYODIDE_VERSION: "0.27.5",
      SUBMISSION_RATE_LIMIT: 100,
      SAMPLE_CHECK_PER_MINUTE: 100,
      SAMPLE_CHECK_CONTINUATIONS_PER_MINUTE: 60,
      SAMPLE_CHECK_ACADEMY_OUTSTANDING: 50,
      NATIVE_GRADING_ENABLED: true,
      NATIVE_GRADING_BRIDGE_ACK: "filtered-compatibility-workers-v1",
      NATIVE_GRADING_MANIFEST: manifestPath,
    });
    prisma = new PrismaService(config as never);
    counted = countingClient(databaseUrl!);
    counted.$on("query", (event) => { statements += 1; if (process.env.LOG_STATEMENTS) console.log("SQL", event.query.slice(0, 140)); });
    const access = new AcademyAccessService(prisma, new SupportGrantResolver(prisma));
    courses = new CourseService(prisma, access, new AuditService(), { revokeClass: async () => undefined } as unknown as MonitoringRevocationService);
    repairs = new RegradeService(prisma, { requirePermission: async () => ({ userId: ids.manager }) } as never,
      access, new AuditService(), config as never);
    queue = new JudgeQueue(redisUrl!);
    await (await queue.redis()).flushdb();
    const classContext = new LearningClassContextService(prisma);
    submissions = new SubmissionService(prisma, access, config as never, classContext, queue);
    checks = new SampleCheckService(prisma, access, config as never, classContext, queue);
    const countedPrisma = counted as unknown as PrismaService;
    countedSubmissions = new SubmissionService(countedPrisma, new AcademyAccessService(countedPrisma,
      new SupportGrantResolver(countedPrisma)), config as never, new LearningClassContextService(countedPrisma), queue);
    countedCourses = new CourseService(
      countedPrisma, new AcademyAccessService(countedPrisma, new SupportGrantResolver(countedPrisma)),
      new AuditService(), { revokeClass: async () => undefined } as unknown as MonitoringRevocationService,
    );
    countedChecks = new SampleCheckService(
      countedPrisma, new AcademyAccessService(countedPrisma, new SupportGrantResolver(countedPrisma)),
      config as never, new LearningClassContextService(countedPrisma), queue,
    );

    await prisma.organization.create({ data: { id: ids.organization, name: "IT Org", slug: `it-${ids.organization.slice(0, 8)}` } });
    await prisma.academy.create({ data: { id: ids.academy, organizationId: ids.organization, name: "IT", slug: `it-${ids.academy.slice(0, 8)}`, status: "ACTIVE" } });
    for (const [id, authUserId, name] of [[ids.manager, auth.manager, "m"], [ids.student, auth.student, "s"]] as const)
      await prisma.user.create({ data: { id, authUserId, status: "ACTIVE", email: `${authUserId}@it.test`, username: `${name}${id.slice(0, 6)}` } });
    await prisma.academyMembership.create({ data: { academyId: ids.academy, userId: ids.manager, role: "MANAGER", status: "ACTIVE" } });
    await prisma.academyMembership.create({ data: { id: ids.studentMembership, academyId: ids.academy, userId: ids.student, role: "STUDENT", status: "ACTIVE" } });
    // A C course, in an academy with no feature switched on: every academy
    // offers Python, C and C++.
    ({ courseId, lectureId } = await courseWithLecture("C track", "C_CPP"));
    await prisma.class.create({ data: { id: ids.klass, academyId: ids.academy, name: "Cohort", createdByUserId: ids.manager } });
    await prisma.classCourse.create({ data: { classId: ids.klass, courseId, assignedByUserId: ids.manager } });
    await prisma.classEnrollment.create({ data: { classId: ids.klass, membershipId: ids.studentMembership, enrolledByUserId: ids.manager } });
  }, 180_000);

  afterAll(async () => {
    for (const q of [queue?.forRuntime(gcc)]) await q?.queue.obliterate({ force: true }).catch(() => undefined);
    await repairs?.onModuleDestroy();
    await queue?.close();
    await prisma?.$disconnect();
    await counted?.$disconnect();
    if (manifestDirectory) rmSync(manifestDirectory, { recursive: true, force: true });
  });

  it("writes every coding exercise in its course's language, with weighted grading", async () => {
    expect(await prisma.academyFeatureFlag.count({ where: { academyId: ids.academy } })).toBe(0);
    expect((await prisma.course.findUniqueOrThrow({ where: { id: courseId } })).language).toBe("C_CPP");
    // C keeps every printed byte and grades by weight: a legacy profile is refused.
    await expect(courses.createExercise(manager, exerciseInput(undefined, { ...defaultEliceGradingProfile, inputPromptPolicy: "IGNORE" })))
      .rejects.toMatchObject({ code: "EXERCISE_VALIDATION_FAILED" });
    expect(await prisma.programmingExercise.count({ where: { material: { lecture: { id: lectureId } } } })).toBe(0);

    const created = await courses.createExercise(manager, exerciseInput());
    materialId = created.material!.id;
    expect(created.course.language).toBe("C_CPP");
    revision = created.material!.programmingExercise!.gradingRevision;
    const stored = await prisma.programmingExercise.findUniqueOrThrow({ where: { materialId } });
    expect(stored).toMatchObject({ language: "C", gradingMode: "ELICE_STDIO", inputPromptPolicy: "INCLUDE" });
    await courses.setExerciseVisibility(manager, { academyId: ids.academy, courseId, lectureId, materialId, isVisible: true });
    await prisma.courseModule.updateMany({ where: { courseId }, data: { isVisible: true } });
    await prisma.lecture.updateMany({ where: { id: lectureId }, data: { isVisible: true } });
    await courses.setVisibility(manager, { academyId: ids.academy, courseId, isVisible: true });
  });

  it("fixes a course's language once it holds a problem, and not before", async () => {
    // The C track holds the exercise written above.
    await expect(courses.update(manager, { academyId: ids.academy, courseId, language: "PYTHON" }))
      .rejects.toMatchObject({ code: "CONTENT_VALIDATION_FAILED" });
    expect((await prisma.course.findUniqueOrThrow({ where: { id: courseId } })).language).toBe("C_CPP");

    // An empty course can still change its language.
    const spare = await courseWithLecture("Spare", "PYTHON");
    statements = 0;
    const changed = await countedCourses.update(manager, { academyId: ids.academy, courseId: spare.courseId, language: "C_CPP" });
    const changeStatements = statements;
    expect(changed.language).toBe("C_CPP");

    // A C/C++ course mixes the two, each problem choosing; Python is not one of them.
    const target = { courseId: spare.courseId, lectureId: spare.lectureId };
    await expect(courses.createExercise(manager, { ...exerciseInput(target), language: "PYTHON" }))
      .rejects.toMatchObject({ code: "EXERCISE_VALIDATION_FAILED" });
    statements = 0;
    const cpp = await countedCourses.createExercise(manager, { ...exerciseInput(target), language: "CPP" });
    const createStatements = statements;
    expect((await prisma.programmingExercise.findUniqueOrThrow({ where: { materialId: cpp.material!.id } })).language).toBe("CPP");
    const c = await courses.createExercise(manager, exerciseInput(target));
    expect((await prisma.programmingExercise.findUniqueOrThrow({ where: { materialId: c.material!.id } })).language).toBe("C");
    statements = 0;
    await countedCourses.update(manager, { academyId: ids.academy, courseId: spare.courseId, title: "Spare course" });
    const renameStatements = statements;
    // A language change costs the course lock and one count over a plain
    // update; a rename's title check costs one. Both return the course's
    // summary, including sync state and archived library links. The v2
    // baseline includes both. Exercise creation reads the language from
    // the lock it already takes: no statement of its own.
    expect({ changeStatements, renameStatements, createStatements }).toEqual({ changeStatements: 16, renameStatements: 15, createStatements: 23 });

    // A quiz-style problem has no code and is stored as Python, but it is a
    // problem: a course holding only one is fixed too.
    const quizzes = await courseWithLecture("Quizzes", "C_CPP");
    const quiz = await courses.createExercise(manager, createProgrammingExerciseSchema.parse({
      academyId: ids.academy, courseId: quizzes.courseId, lectureId: quizzes.lectureId, title: "Pick one", difficulty: "EASY",
      description: "<p>Which?</p>", inputFormat: "", outputFormat: "", constraints: "", starterCode: "", solutions: [],
      aiFeedbackEnabled: false, isVisible: true, testCases: [], grading: legacyGradingProfile, hints: [],
      submissionPolicy: "AUTOMATIC",
      quiz: { choices: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correctChoiceId: "a", explanation: "" },
    }));
    expect((await prisma.programmingExercise.findUniqueOrThrow({ where: { materialId: quiz.material!.id } })).language).toBe("PYTHON");
    await expect(courses.update(manager, { academyId: ids.academy, courseId: quizzes.courseId, language: "PYTHON" }))
      .rejects.toMatchObject({ code: "CONTENT_VALIDATION_FAILED" });
    // The course list counts that problem, which is what locks its form.
    const listed = (await courses.list(manager, ids.academy)).courses.find((course) => course.id === quizzes.courseId);
    expect(listed).toMatchObject({ language: "C_CPP", content: { problems: 1 } });
  });

  it("authorizes and locks Java courses and keeps project reads constant", async () => {
    const { courseId: javaCourse, lectureId: javaLecture } = await courseWithLecture("Java", "JAVA");
    const target = { courseId: javaCourse, lectureId: javaLecture };
    const input = exerciseInput(target);
    await expect(courses.createExercise(student, input)).rejects.toThrow();
    await expect(courses.createExercise(manager, { ...input, language: "CPP" })).rejects.toMatchObject({ code: "EXERCISE_VALIDATION_FAILED" });
    await expect(courses.createExercise(manager, { ...exerciseInput(), language: "JAVA" })).rejects.toMatchObject({ code: "EXERCISE_VALIDATION_FAILED" });
    await expect(courses.createExercise(manager, exerciseInput(target, { ...defaultEliceGradingProfile, inputPromptPolicy: "IGNORE" })))
      .rejects.toMatchObject({ code: "EXERCISE_VALIDATION_FAILED" });
    const create = async (size: number) => {
      const files = Array.from({ length: size }, (_, i) => ({
        path: i ? `Helper${i}.java` : "Main.java", content: i ? `class Helper${i} {}` : "class Main { public static void main(String[] args) {} }",
        readOnly: i === 1, openByDefault: i === 0, hidden: i > 1,
      }));
      const project: ExerciseProject = { version: 1, files, includeLearnerSources: false, sources: files.map(f => f.path), fileTree: "OPEN" };
      const bundle = starterBundleFor(project);
      statements = 0;
      const result = await countedCourses.createExercise(manager, createProgrammingExerciseSchema.parse({
        ...input, title: `Java project ${size}`, sourceProject: project, solutions: [{ title: null, code: bundle }],
      }));
      const count = statements;
      expect(result.material!.programmingExercise).toMatchObject({ language: "JAVA", starterCode: bundle, sourceProject: project });
      expect(bundle).not.toContain("Helper2");
      return count;
    };
    expect(await create(2)).toBe(23);
    expect(await create(10)).toBe(23);
    await expect(courses.update(manager, { academyId: ids.academy, courseId: javaCourse, language: "C_CPP" }))
      .rejects.toMatchObject({ code: "CONTENT_VALIDATION_FAILED" });
  });

  it("refuses a C submission while no GCC runtime is ready, recording nothing", async () => {
    await expect(submit(doubling)).rejects.toMatchObject({ code: "GRADING_UNAVAILABLE" });
    expect(await prisma.submission.count({ where: { userId: ids.student } })).toBe(0);
  });

  it("admits C to the GCC family with a version 5 policy and grades it on the leased program", async () => {
    await heartbeat();
    const { submissionId } = await submit(doubling);
    const row = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } });
    expect(row.language).toBe("C");
    expect(row.engineVersion).toBe(nativeRuntimeVersion(gcc));
    expect(row.executionQueue).toContain("-native-gcc-v1-");
    expect(row.executionRuntimeSnapshot).toEqual(gcc);
    expect(row.gradingPolicySnapshot).toMatchObject({ version: 5, language: "C", inputPromptPolicy: "INCLUDE" });

    const engine = gccEngine({});
    await grade(submissionId, engine);
    expect(engine.compiled).toBe(1);
    expect(engine.released).toHaveLength(1);
    const result = await submissions.get(student, { academyId: ids.academy, submissionId });
    expect(result).toMatchObject({ status: "PASSED", score: 100, compileFailed: false, compileDiagnostics: null });
  });

  it("withholds a hidden case's ending from the student (getchar and signal-choice probes)", async () => {
    // The program's own exit code is the first input byte: `return getchar();`.
    const exitProbe = await submit('#include <stdio.h>\nint main(void) { return getchar(); }\n');
    await grade(exitProbe.submissionId, gccEngine({
      run: (stdin) => ({ stdout: "", stderr: "", outcome: "RUNTIME_ERROR", runtimeMs: 1, termination: { exit: stdin.charCodeAt(0) } }),
    }));
    const stored = await prisma.submissionCase.findMany({ where: { submissionId: exitProbe.submissionId }, orderBy: { position: "asc" } });
    expect(stored.map((item) => item.exitCode)).toEqual([50, 55, 56]);
    const exitView = await submissions.get(student, { academyId: ids.academy, submissionId: exitProbe.submissionId });
    expect(exitView.cases.map((item) => [item.isSample, item.exitCode, item.exitSignal])).toEqual([
      [true, 50, null],
      [false, null, null],
      [false, null, null],
    ]);
    // Nowhere in what the student receives, not only not in the case field.
    expect(JSON.stringify(exitView)).not.toMatch(/"exitCode":5[56]\b/);

    // Choosing a signal by input parity is a bit per hidden case: also withheld.
    const signalProbe = await submit('#include <signal.h>\n#include <stdio.h>\nint main(void) { raise(getchar() & 1 ? SIGSEGV : SIGFPE); }\n');
    await grade(signalProbe.submissionId, gccEngine({
      run: (stdin) => ({ stdout: "", stderr: "", outcome: "RUNTIME_ERROR", runtimeMs: 1,
        termination: { signal: stdin.charCodeAt(0) & 1 ? "SIGSEGV" : "SIGFPE" } }),
    }));
    const signalView = await submissions.get(student, { academyId: ids.academy, submissionId: signalProbe.submissionId });
    expect(signalView.cases.map((item) => item.exitSignal)).toEqual(["SIGFPE", null, null]);
    expect(signalView.cases.every((item) => item.isSample || item.exitCode === null)).toBe(true);
  });

  it("records a compile error as a counted attempt worth 0, with GCC's messages and no case run", async () => {
    const before = await prisma.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId } } });
    const diagnostics = "main.c:1:30: error: 'x' undeclared (first use in this function)\n";
    const { submissionId } = await submit("int main(void) { return x; }\n");
    await grade(submissionId, gccEngine({ compile: { status: "COMPILE_ERROR", reason: "ERRORS", diagnostics, compileMs: 20, cached: false } }));

    const row = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } });
    expect(row).toMatchObject({ status: "FAILED", score: 0, compileFailed: true, compileDiagnostics: diagnostics });
    const cases = await prisma.submissionCase.findMany({ where: { submissionId } });
    expect(cases).toHaveLength(3);
    expect(cases.every((item) => item.outcome === "SKIPPED" && item.executionState === "NOT_RUN")).toBe(true);
    const after = await prisma.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId } } });
    expect(after.attemptCount).toBe(before.attemptCount + 1);
    const view = await submissions.get(student, { academyId: ids.academy, submissionId });
    expect(view).toMatchObject({ compileFailed: true, compileDiagnostics: diagnostics });
    const list = await submissions.list(student, { academyId: ids.academy, materialId });
    expect(list.submissions.find((item) => item.submissionId === submissionId)?.compileFailed).toBe(true);
  });

  it("keeps compile and exit fields consistent at the database", async () => {
    const { submissionId } = await submit(doubling);
    await expect(prisma.submission.update({ where: { id: submissionId }, data: { compileFailed: true } })).rejects.toThrow();
    await expect(prisma.submissionCase.create({
      data: { submissionId, position: 99, isSample: false, outcome: "PASSED", exitCode: 3 },
    })).rejects.toThrow();
    await expect(prisma.submissionCase.create({
      data: { submissionId, position: 98, isSample: false, outcome: "RUNTIME_ERROR", exitCode: 3, exitSignal: "SIGSEGV" },
    })).rejects.toThrow();
  });

  it("admits a Run on the student's input in a bounded number of statements and runs it without comparing", async () => {
    const submitted = await prisma.submission.count({ where: { userId: ids.student } });
    statements = 0;
    const accepted = await countedChecks.startRun(student, {
      academyId: ids.academy, classId: ids.klass, materialId, code: doubling, stdin: "21\n",
      workspaceRevision: revision, clientRequestId: randomUUID(),
    });
    // Exactly a Test's admission: the material read in its snapshot transaction
    // (begin, material, exercise, lecture, test cases, module, commit), the
    // class context (membership, enrollment and class in one query) and the
    // academy for native admission. Nothing grows with the number of cases.
    expect(statements).toBe(9);
    expect(accepted).toMatchObject({ kind: "run", status: "QUEUED", position: null });

    const engine = gccEngine({ run: (stdin) => ({ stdout: `${2 * Number(stdin)}\nanything at all\n`, stderr: "", outcome: "PASSED", runtimeMs: 1 }) });
    await new SampleCheckRunner(new SampleCheckStore(() => queue.redis()), engine, comparator, new ExecutionCapacity(2)).run(accepted.checkId);
    const view = await checks.get(student, { academyId: ids.academy, checkId: accepted.checkId });
    expect(view).toMatchObject({ kind: "run", status: "COMPLETED", position: null });
    expect(view.result).toMatchObject({ outcome: "PASSED", outputMatched: null, stdout: "42\nanything at all\n", rule: null, compileDiagnostics: "" });
    expect(engine.compiled).toBe(1);
    // A Run's streams are line-buffered, as a terminal's are, by a few lines
    // after the student's own, so GCC's line numbers stay theirs.
    expect(engine.sources).toEqual([`${doubling}${terminalStreams}`]);
    expect(engine.released).toHaveLength(1);
    // Practice only: never a submission.
    expect(await prisma.submission.count({ where: { userId: ids.student } })).toBe(submitted);
  });

  it("runs a staff member's own C/C++ practice with no class, and reads it back to them only", async () => {
    statements = 0;
    const accepted = await countedChecks.startPractice(manager, {
      academyId: ids.academy, materialId, code: doubling, stdin: "21\n",
      workspaceRevision: revision, clientRequestId: randomUUID(),
    });
    // The student Run's 11 less its class context (membership, enrollment,
    // class): the snapshot transaction's material read and the academy for
    // native admission. Nothing grows with the number of cases.
    expect(statements).toBe(8);
    expect(accepted).toMatchObject({ kind: "run", status: "QUEUED", position: null });
    const engine = gccEngine({});
    await new SampleCheckRunner(new SampleCheckStore(() => queue.redis()), engine, comparator, new ExecutionCapacity(2)).run(accepted.checkId);
    expect(await checks.get(manager, { academyId: ids.academy, checkId: accepted.checkId }))
      .toMatchObject({ kind: "run", status: "COMPLETED", result: { stdout: "42\n" } });
    // Holding the id grants nothing to anyone else.
    expect(await checks.get(student, { academyId: ids.academy, checkId: accepted.checkId })).toMatchObject({ status: "EXPIRED" });

    const sample = await checks.startPractice(manager, {
      academyId: ids.academy, materialId, code: doubling, position: 1,
      workspaceRevision: revision, clientRequestId: randomUUID(),
    });
    expect(sample).toMatchObject({ kind: "sample", position: 1, status: "QUEUED" });
    // A student has no staff practice.
    await expect(checks.startPractice(student, {
      academyId: ids.academy, materialId, code: doubling, stdin: "",
      workspaceRevision: revision, clientRequestId: randomUUID(),
    })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("keeps a Run's input open, and reports a program waiting for more as waiting", async () => {
    const accepted = await checks.startRun(student, {
      academyId: ids.academy, classId: ids.klass, materialId, code: doubling, stdin: "",
      workspaceRevision: revision, clientRequestId: randomUUID(),
    });
    const engine = gccEngine({ run: () => ({ stdout: "n? ", stderr: "", outcome: "PASSED", runtimeMs: 150, awaitingInput: true }) });
    await new SampleCheckRunner(new SampleCheckStore(() => queue.redis()), engine, comparator, new ExecutionCapacity(2)).run(accepted.checkId);
    expect(engine.held).toEqual([true]);
    const view = await checks.get(student, { academyId: ids.academy, checkId: accepted.checkId });
    expect(view).toMatchObject({ status: "COMPLETED", result: { outcome: "PASSED", stdout: "n? ", awaitingInput: true } });

    // A Test compares a public case: its input is complete, never held.
    const test = await checks.start(student, {
      academyId: ids.academy, classId: ids.klass, materialId, code: doubling, position: 1,
      workspaceRevision: revision, clientRequestId: randomUUID(),
    });
    const tester = gccEngine({});
    await new SampleCheckRunner(new SampleCheckStore(() => queue.redis()), tester, comparator, new ExecutionCapacity(2)).run(test.checkId);
    expect(tester.held).toEqual([false]);
    // and compiles exactly what Submit will.
    expect(tester.sources).toEqual([doubling]);
  });

  it("continues a waiting Run on its next line in the same statements, charged to its own budget", async () => {
    const store = new SampleCheckStore(() => queue.redis());
    const redis = await queue.redis();
    const waiting = gccEngine({ run: () => ({ stdout: "n? ", stderr: "", outcome: "PASSED", runtimeMs: 150, awaitingInput: true }) });
    const first = await checks.startRun(student, {
      academyId: ids.academy, classId: ids.klass, materialId, code: doubling, stdin: "",
      workspaceRevision: revision, clientRequestId: randomUUID(),
    });
    await new SampleCheckRunner(store, waiting, comparator, new ExecutionCapacity(2)).run(first.checkId);
    const userId = (await store.get(first.checkId))!.userId;
    const tokens = async () => redis.hget(`cove:sample-check:rate:${userId}`, "tokens");
    const before = await tokens();

    // The next line: a request of its own, naming the Run it continues. The
    // claim is checked in Redis, so admission reads what a new Run does.
    statements = 0;
    const next = await countedChecks.startRun(student, {
      academyId: ids.academy, classId: ids.klass, materialId, code: doubling, stdin: "21\n",
      workspaceRevision: revision, clientRequestId: randomUUID(), continues: first.checkId,
    });
    expect(statements).toBe(9);
    expect(next).toMatchObject({ kind: "run", status: "QUEUED" });
    expect(await tokens()).toBe(before);
    expect(await redis.exists(`cove:sample-check:rate:continue:${userId}`)).toBe(1);
    await new SampleCheckRunner(store, gccEngine({}), comparator, new ExecutionCapacity(2)).run(next.checkId);

    // A claim that does not hold — other code — is a new Run, charged as one.
    const forged = await checks.startRun(student, {
      academyId: ids.academy, classId: ids.klass, materialId, code: `${doubling}\n`, stdin: "21\n",
      workspaceRevision: revision, clientRequestId: randomUUID(), continues: first.checkId,
    });
    expect(Number(await tokens())).toBeLessThan(Number(before));
    await new SampleCheckRunner(store, gccEngine({}), comparator, new ExecutionCapacity(2)).run(forged.checkId);
  });

  it("reports a Run that did not compile with GCC's messages", async () => {
    const accepted = await checks.startRun(student, {
      academyId: ids.academy, classId: ids.klass, materialId, code: "int main(void) { return x; }\n", stdin: "",
      workspaceRevision: revision, clientRequestId: randomUUID(),
    });
    const diagnostics = "main.c:1:25: error: 'x' undeclared\n";
    await new SampleCheckRunner(new SampleCheckStore(() => queue.redis()),
      gccEngine({ compile: { status: "COMPILE_ERROR", reason: "ERRORS", diagnostics, compileMs: 10, cached: false } }),
      comparator, new ExecutionCapacity(2)).run(accepted.checkId);
    const view = await checks.get(student, { academyId: ids.academy, checkId: accepted.checkId });
    expect(view.result).toMatchObject({ outcome: "COMPILE_ERROR", compileDiagnostics: diagnostics, stdout: "" });
  });

  describe("a multi-file C project", () => {
    const project = {
      version: 1 as const,
      files: [
        { path: "main.c", content: '#include <stdio.h>\n#include "sum.h"\nint main(void) { int a, b; scanf("%d %d", &a, &b); printf("%d\\n", sum(a, b)); return 0; }\n', readOnly: false, hidden: false, openByDefault: true },
        { path: "sum.c", content: '#include "sum.h"\nint sum(int a, int b) { return 0; }\n', readOnly: false, hidden: false, openByDefault: true },
        { path: "sum.h", content: "int sum(int a, int b);\n", readOnly: true, hidden: false, openByDefault: true },
        { path: "probe.c", content: "int author_probe(void) { return 42; }\n", readOnly: false, hidden: true, openByDefault: false },
      ],
      sources: ["main.c", "sum.c", "probe.c"],
      includeLearnerSources: false,
      fileTree: "CLOSED" as const,
    };
    let projectMaterial = "";
    let projectRevision = 1;
    // Its own state: an earlier Run left outstanding would hold this student busy.
    beforeAll(async () => {
      await (await queue.redis()).flushdb();
      await heartbeat();
    });
    const learnerFiles = (sum: string, header = "int sum(int a, int b);\n") => encodeFileBundle([
      { path: "main.c", content: project.files[0]!.content },
      { path: "sum.c", content: sum },
      { path: "sum.h", content: header },
      { path: "extra.c", content: "this is not C" },
    ]);

    it("stores the project and gives learners only its visible files", async () => {
      const created = await courses.createExercise(manager, createProgrammingExerciseSchema.parse({
        ...exerciseInput(), title: "Sum in three files", sourceProject: project,
        testCases: [answer("4 6\n", "10", 50, "SAMPLE"), answer("3 5\n", "8", 50, "HIDDEN")],
      }));
      projectMaterial = created.material!.id;
      projectRevision = created.material!.programmingExercise!.gradingRevision;
      expect(created.material!.programmingExercise!.sourceProject).toEqual(project);
      const stored = await prisma.programmingExercise.findUniqueOrThrow({ where: { materialId: projectMaterial } });
      expect(stored.starterCode).toBe(starterBundleFor(project));
      expect(stored.starterCode).not.toContain("author_probe");
      expect(learnerProjectView(stored.sourceProject)!.files.map((file) => file.path)).toEqual(["main.c", "sum.c", "sum.h"]);

      // A project belongs to C and C++ only, and must be valid for its language.
      expect(createProgrammingExerciseSchema.safeParse({
        ...exerciseInput(), language: "C", sourceProject: { ...project, sources: ["sum.h"] },
      }).success).toBe(false);
      await expect(courses.createExercise(manager, {
        ...exerciseInput(), language: "C", sourceProject: { ...project, sources: ["sum.h"] },
      })).rejects.toMatchObject({ code: "EXERCISE_VALIDATION_FAILED" });
    });

    it("freezes the project in a version 6 policy and compiles the composed files", async () => {
      await heartbeat();
      const { submissionId } = await submissions.submit(student, {
        academyId: ids.academy, materialId: projectMaterial, classId: ids.klass,
        code: learnerFiles('#include "sum.h"\nint sum(int a, int b) { return a + b; }\n', "tampered"),
      });
      const row = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } });
      expect(row.gradingPolicySnapshot).toMatchObject({ version: 6, language: "C", project });

      const engine = gccEngine({ run: (stdin) => {
        const [a, b] = stdin.trim().split(" ").map(Number);
        return { stdout: `${a! + b!}\n`, stderr: "", outcome: "PASSED", runtimeMs: 1 };
      } });
      await grade(submissionId, engine);
      expect(engine.compiled).toBe(1);
      const request = engine.requests[0]!;
      expect(request.code).toBeUndefined();
      expect(request.sources).toEqual(["main.c", "sum.c", "probe.c"]);
      const files = Object.fromEntries(request.files!.map((file) => [file.path, file.content]));
      // The read-only header is the author's, whatever the learner sent; the
      // hidden file is present; the learner's own file travels but is not compiled.
      expect(files["sum.h"]).toBe("int sum(int a, int b);\n");
      expect(files["probe.c"]).toBe("int author_probe(void) { return 42; }\n");
      expect(files["extra.c"]).toBe("this is not C");
      const result = await submissions.get(student, { academyId: ids.academy, submissionId });
      expect(result).toMatchObject({ status: "PASSED", score: 100 });
    });

    it("runs on typed input with the terminal prelude after every compiled source, in the same statements", async () => {
      // A Run of one file's text against the same problem, admitted and finished first.
      statements = 0;
      const single = await countedChecks.startRun(student, {
        academyId: ids.academy, classId: ids.klass, materialId: projectMaterial, code: "int main(void) { return 0; }\n",
        stdin: "", workspaceRevision: projectRevision, clientRequestId: randomUUID(),
      });
      const singleStatements = statements;
      await new SampleCheckRunner(new SampleCheckStore(() => queue.redis()), gccEngine({}), comparator, new ExecutionCapacity(2)).run(single.checkId);
      statements = 0;
      const accepted = await countedChecks.startRun(student, {
        academyId: ids.academy, classId: ids.klass, materialId: projectMaterial, code: learnerFiles("int sum(int a, int b) { return a + b; }\n"),
        stdin: "40 2\n", workspaceRevision: projectRevision, clientRequestId: randomUUID(),
      });
      // Files add no statement: the project is a column of the row already read.
      expect(statements).toBe(singleStatements);
      const engine = gccEngine({ run: () => ({ stdout: "42\n", stderr: "", outcome: "PASSED", runtimeMs: 1 }) });
      await new SampleCheckRunner(new SampleCheckStore(() => queue.redis()), engine, comparator, new ExecutionCapacity(2)).run(accepted.checkId);
      const files = Object.fromEntries(engine.requests[0]!.files!.map((file) => [file.path, file.content]));
      for (const source of ["main.c", "sum.c", "probe.c"]) expect(files[source]!.endsWith(terminalStreams)).toBe(true);
      expect(files["sum.h"]).toBe("int sum(int a, int b);\n");
      expect(files["extra.c"]).toBe("this is not C");
    });

    it("explains a file set that cannot be composed as a compile error", async () => {
      const accepted = await checks.startRun(student, {
        academyId: ids.academy, classId: ids.klass, materialId: projectMaterial,
        code: encodeFileBundle([{ path: "probe.c", content: "int x;" }]),
        stdin: "", workspaceRevision: projectRevision, clientRequestId: randomUUID(),
      });
      const engine = gccEngine({});
      await new SampleCheckRunner(new SampleCheckStore(() => queue.redis()), engine, comparator, new ExecutionCapacity(2)).run(accepted.checkId);
      expect(engine.compiled).toBe(0);
      const view = await checks.get(student, { academyId: ids.academy, checkId: accepted.checkId });
      expect(view.result).toMatchObject({ outcome: "COMPILE_ERROR", compileDiagnostics: expect.stringContaining("'probe.c' uses a name this problem reserves") });
    });

    it("starts a new grading revision only when what is compiled changes", async () => {
      const current = await prisma.programmingExercise.findUniqueOrThrow({ where: { materialId: projectMaterial } });
      const update = (sourceProject: typeof project, expectedUpdatedAt: string) => courses.updateExercise(manager, updateProgrammingExerciseSchema.parse({
        ...exerciseInput(), title: "Sum in three files", materialId: projectMaterial, expectedUpdatedAt, sourceProject,
        testCases: [answer("4 6\n", "10", 50, "SAMPLE"), answer("3 5\n", "8", 50, "HIDDEN")],
      }));
      const editable = { ...project, files: project.files.map((file) => file.path === "sum.c" ? { ...file, content: "/* start here */\n" } : file) };
      const first = await update(editable, current.updatedAt.toISOString());
      expect(first.material!.programmingExercise!.gradingRevision).toBe(projectRevision);
      const hidden = { ...editable, files: editable.files.map((file) => file.path === "probe.c" ? { ...file, content: "int author_probe(void) { return 7; }\n" } : file) };
      const second = await update(hidden, first.material!.programmingExercise!.updatedAt);
      expect(second.material!.programmingExercise!.gradingRevision).toBe(projectRevision + 1);
      const single = await update(null as never, second.material!.programmingExercise!.updatedAt);
      expect(single.material!.programmingExercise!.sourceProject).toBeNull();
      expect(single.material!.programmingExercise!.gradingRevision).toBe(projectRevision + 2);
    });
  });

  it("admits Java once per request, freezes hidden cases and uses the same statements as C", async () => {
    const control = await courses.createExercise(manager, { ...exerciseInput(), title: "C admission control" });
    const controlId = control.material!.id;
    await courses.setExerciseVisibility(manager, { academyId: ids.academy, courseId, lectureId, materialId: controlId, isVisible: true });
    const target = await courseWithLecture("Java submissions", "JAVA");
    const code = "class Main { public static void main(String[] args) {} }";
    const created = await courses.createExercise(manager, { ...exerciseInput({ courseId: target.courseId, lectureId: target.lectureId }), title: "Double in Java",
      language: "JAVA", starterCode: code, solutions: [{ title: null, code }] });
    const id = created.material!.id;
    const javaId = target.courseId;
    await courses.setExerciseVisibility(manager, { academyId: ids.academy, courseId: javaId, lectureId: target.lectureId, materialId: id, isVisible: true });
    await prisma.courseModule.updateMany({ where: { courseId: javaId }, data: { isVisible: true } });
    await prisma.lecture.update({ where: { id: target.lectureId }, data: { isVisible: true } });
    await courses.setVisibility(manager, { academyId: ids.academy, courseId: javaId, isVisible: true });
    await prisma.classCourse.create({ data: { classId: ids.klass, courseId: javaId, assignedByUserId: ids.manager } });
    const request = { academyId: ids.academy, classId: ids.klass, materialId: id, code, requestId: randomUUID() };
    await expect(submissions.submit(student, request)).rejects.toThrow("Java grading is unavailable");
    expect(await prisma.submission.count({ where: { materialId: id } })).toBe(0);
    await heartbeat();
    await (await queue.redis()).eval(NATIVE_READINESS_HEARTBEAT, 1, nativeReadinessKey(java, "official"), "integration-node");
    statements = 0;
    await countedSubmissions.submit(student, { ...request, materialId: controlId, code: doubling, requestId: randomUUID() });
    const baseline = statements;
    statements = 0;
    const accepted = await countedSubmissions.submit(student, request);
    expect(baseline).toBe(11);
    expect(statements).toBe(baseline);
    const { submissionId } = accepted;
    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } });
    expect(stored.gradingPolicySnapshot).toMatchObject({ version: 7, language: "JAVA", runtime: java });
    expect(stored.executionQueue).toContain("-native-java-v1-");
    const engine = { ...gccEngine({}), version: nativeRuntimeVersion(java) };
    await grade(submissionId, engine);
    expect(await submissions.submit(student, request)).toMatchObject({ submissionId });
    expect(await prisma.submission.count({ where: { materialId: id } })).toBe(1);
    const result = await submissions.get(student, { academyId: ids.academy, submissionId });
    expect(result).toMatchObject({ status: "PASSED", score: 100, attemptCount: 1 });
    expect(result.cases.filter(c => !c.isSample)).toEqual(Array(2).fill(expect.objectContaining({
      input: null, expectedOutput: null, actualOutput: null,
    })));

    await prisma.programmingExercise.update({ where: { materialId: id }, data: { gradingRevision: { increment: 1 } } });
    const plan = await repairs.planRegrade(manager, { academyId: ids.academy, materialId: id }, { requestId: randomUUID() });
    const dispatched: RegradeJob[] = [];
    await repairs.startRegrade(manager, { runId: plan.runId }, async (job, descriptor) => {
      expect(descriptor).toEqual(java);
      dispatched.push(job);
    });
    expect(dispatched).toHaveLength(1);
    const job = dispatched[0]!;
    // Only the regrade worker may take this submission, with its own run id.
    await grade(job.submissionId, engine);
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: job.submissionId } }))
      .toMatchObject({ status: "QUEUED", executionAttempt: 0 });
    const points = { awardSolve: vi.fn() } as unknown as PointAwardService;
    await new RegradeRunner(prisma, new GradingService(prisma, engine, points, comparator)).run(job);
    expect(await prisma.platformOperationRun.findUniqueOrThrow({ where: { id: plan.runId } }))
      .toMatchObject({ status: "COMPLETED", completedCount: 1 });
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: job.submissionId } })).toMatchObject({
      language: "JAVA", score: 100, regradeRunId: plan.runId, gradingRevision: stored.gradingRevision + 1,
    });
    expect(await prisma.studentExerciseProgress.findUniqueOrThrow({
      where: { userId_materialId: { userId: ids.student, materialId: id } },
    })).toMatchObject({ attemptCount: 1, bestScore: 100, gradingRevision: stored.gradingRevision + 1 });
  });
});
