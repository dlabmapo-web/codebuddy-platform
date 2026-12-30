import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ConfigService } from "@nestjs/config";
import { NativeExecutionClient, NativeExecutionService, nativeRuntimeVersion, type NativeExecutionResult } from "@cove/grading-runtime";
import { defaultEliceGradingProfile, isTerminalStatus, submissionResultEventSchema, submissionResultSchema, type NativeReleaseManifest } from "@cove/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { PrismaService } from "../database/prisma.service.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { SupportGrantResolver } from "../authorization/support-grant.resolver.js";
import { PlatformAccessService } from "../authorization/platform-access.service.js";
import { AuditService } from "../academies/audit.service.js";
import { LearningClassContextService } from "../learn/learning-class-context.service.js";
import { LearnService } from "../learn/learn.service.js";
import { SubmissionService } from "../learn/submission.service.js";
import { StaffPracticeService } from "../learn/staff-practice.service.js";
import { SampleCheckService } from "../learn/sample-check.service.js";
import { SubmissionController } from "../learn/submission.controller.js";
import { PracticeSubmissionController } from "../learn/practice-submission.controller.js";
import { RegradeService } from "../platform/regrade.service.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { PointAwardService } from "../points/point-award.service.js";
import { JudgeQueue, runtimeQueueName } from "./judge.queue.js";
import { bootstrapNativeWorker } from "./native-worker.js";
import { actualComparatorIdentity } from "./comparator-identity.js";
import { NativeAdmission, nativeReadinessKey } from "./native-admission.js";
import { RuntimeRecovery } from "./runtime-recovery.js";
import { ComparatorPool } from "./comparator-pool.js";
import { GradingService } from "./grading.service.js";
import { gradingSnapshotFor } from "./grading-profile.js";
import { RegradeRunner } from "./regrade.runner.js";
import { SampleCheckStore } from "./sample-check.store.js";
import { examplesSnapshotFor } from "./sample-check-snapshot.js";
import { readLibraryExercise } from "../ai-assistant/library/library-read.js";

const databaseUrl = process.env.COVE_INTEGRATION_DATABASE_URL;
const redisUrl = process.env.COVE_INTEGRATION_REDIS_URL;
function guard(value: string, protocol: string, database?: string) {
  const url = new URL(value);
  if (!process.env.COVE_NATIVE_FIXTURE_ID || process.env.DOTENV_CONFIG_PATH !== "/dev/null" || url.hostname !== "127.0.0.1" || url.protocol !== protocol || (database && url.pathname !== `/${database}`)) throw new Error("Explicit isolated loopback fixture required");
  return value;
}
/** Real authorization/Postgres/Redis/BullMQ/Unix framing and comparator; deterministic backend, NOT NsJail qualification. */
describe.skipIf(!databaseUrl || !redisUrl)("native application launcher-contract fixtures", { timeout: 30_000 }, () => {
  let db: PrismaService, queue: JudgeQueue, service: NativeExecutionService, worker: Awaited<ReturnType<typeof bootstrapNativeWorker>> | undefined;
  let config: ConfigService, submissions: SubmissionService, practice: StaffPracticeService, samples: SampleCheckService;
  let comparator: ComparatorPool, grading: GradingService, manifest: NativeReleaseManifest, directory: string, manifestPath: string, socketPath: string;
  const ids = { org: randomUUID(), academy: randomUUID(), manager: randomUUID(), student: randomUUID(), other: randomUUID(), course: randomUUID(), module: randomUUID(), lecture: randomUUID(), material: randomUUID(), class1: randomUUID(), class2: randomUUID() };
  const authIds = { manager: randomUUID(), student: randomUUID(), other: randomUUID() };
  const identity = (who: keyof typeof authIds) => ({ authUserId: authIds[who], email: `${who}@fixture.invalid` }) as SupabaseIdentity;
  /** Jails that sessions hold now, and all they ever opened. NATIVE_JAIL_SESSIONS=true makes the worker use them. */
  const sessions = { on: process.env.NATIVE_JAIL_SESSIONS === "true", opened: 0, jails: 0 };
  let calls = 0, blocked: ((stdin: string, code: string) => Promise<void> | undefined) | undefined;
  const settings: Record<string, unknown> = {};
  const boot = (more: Record<string, unknown> = {}, options?: Parameters<typeof bootstrapNativeWorker>[1]) => bootstrapNativeWorker({ JUDGE_RUNTIME_FAMILY: "native", NATIVE_GRADING_MANIFEST: manifestPath, NATIVE_GRADING_SOCKET: socketPath,
    DATABASE_URL: databaseUrl, REDIS_URL: redisUrl, DATABASE_POOL_MAX: 3, DATABASE_CONNECTION_BUDGET: 20,
    DATABASE_API_POOL_BUDGET: 6, DATABASE_OPERATIONAL_RESERVE: 2, JUDGE_FLEET_WORKER_COUNT: 2, NATIVE_JAIL_SESSIONS: sessions.on, ...more }, options);
  const input = (code = "fixture:correct", who: "student" | "other" = "student") => ({ academyId: ids.academy, materialId: ids.material, classId: who === "student" ? ids.class1 : ids.class2, code });
  const submit = (code = "fixture:correct", who: "student" | "other" = "student") => submissions.submit(identity(who), input(code, who));
  async function until<T>(read: () => Promise<T>, check: (value: T) => boolean, timeout = 15_000): Promise<T> {
    const end = Date.now() + timeout;
    while (true) { const value = await read(); if (check(value)) return value; if (Date.now() > end) throw new Error(`Fixture deadline: ${JSON.stringify(value)}`); await delay(25); }
  }
  const result = (id: string, who: "student" | "other" = "student") => submissions.get(identity(who), { academyId: ids.academy, submissionId: id });
  const terminal = (id: string, who: "student" | "other" = "student") => until(() => result(id, who), value => isTerminalStatus(value.status));
  async function rawAttempt(code: string, overrides: Record<string, unknown> = {}) {
    const exercise = await db.programmingExercise.findUniqueOrThrow({ where: { materialId: ids.material }, include: { testCases: true } });
    const snapshot = gradingSnapshotFor(exercise, { engineVersion: "0.27.5", descriptor: manifest.descriptor });
    return db.submission.create({ data: { userId: ids.student, materialId: ids.material, sourceMaterialId: ids.material, courseId: ids.course,
      classId: ids.class1, gradingRevision: exercise.gradingRevision, language: "PYTHON", timeLimitMs: 1000, memoryLimitMb: 128, code, totalCount: 2,
      ...snapshot.submission, executionQueue: runtimeQueueName("official", manifest.descriptor), engineVersion: nativeRuntimeVersion(manifest.descriptor),
      problemTitle: "Fixture", courseTitle: "Fixture", moduleTitle: "Fixture", lectureTitle: "Fixture", modulePosition: 1, lecturePosition: 1, problemPosition: 1,
      gradingCases: { create: snapshot.cases }, ...overrides } as never });
  }
  async function startService() {
    const execute = async (request: { stdin: string; code: string }): Promise<NativeExecutionResult> => {
      calls++; await blocked?.(request.stdin, request.code);
      if (request.code === "fixture:infra") throw new Error("deterministic fixture launcher fault");
      return { stdout: request.code === "fixture:wrong" && request.stdin === "hidden" ? "wrong" : request.code === "fixture:nul" ? "ok\u0000\u0000" : "ok\n", stderr: "", outcome: "PASSED", runtimeMs: 1 };
    };
    service = new NativeExecutionService({ socketPath, manifest, backend: { prepare: async () => undefined, execute, openSession: shared => {
      let jail = false;
      return {
        run: async test => { if (!jail) { jail = true; sessions.opened++; sessions.jails++; } return execute({ ...shared, ...test } as { stdin: string; code: string }); },
        close: async () => { if (jail) sessions.jails--; jail = false; },
      };
    } } });
    await service.listen();
  }
  beforeAll(async () => {
    db = new PrismaService(new ConfigService({ DATABASE_URL: guard(databaseUrl!, "postgresql:", "cove_native_test"), DATABASE_POOL_MAX: 6 }) as never);
    queue = new JudgeQueue(guard(redisUrl!, "redis:"));
    directory = await mkdtemp(join(tmpdir(), "cove-native-app-")); socketPath = join(directory, "launcher.sock"); manifestPath = join(directory, "manifest.json");
    const digest = `sha256:${"1".repeat(64)}`;
    manifest = { schemaVersion: 1, descriptor: { schemaVersion: 1, engine: "native-cpython", pythonVersion: "3.12.12", architecture: "arm64",
      rootfsDigest: digest, packageManifestDigest: digest, nsjailRevision: "d8415bc8eea43cdd413daba25af63127019a1189", nsjailBinaryDigest: digest,
      sandboxPolicyVersion: "nsjail-cpython-v1", sandboxPolicyDigest: digest, guestBootstrapDigest: digest,
      comparator: await actualComparatorIdentity() as NativeReleaseManifest["descriptor"]["comparator"] },
      resources: { physicalMemoryMb: 4096, envelopeMemoryMb: 2048, serviceOverheadMb: 256, caseOverheadMb: 128, cpuSlots: 2,
        officialReservedSlots: 1, officialReservedMemoryMb: 768, maxCaseMemoryMb: 512, maxCasePids: 8, scratchMb: 16, maxCompilePids: 16, artifactStoreMb: 192 },
      eligibility: [1, 2].flatMap(gradingRevision => ["live", "preview"].map(context => ({ organizationId: ids.org, academyId: ids.academy,
        materialId: ids.material, gradingRevision, context: context as "live" | "preview", kinds: ["official", "staff-practice", "sample", "regrade"] as const as unknown as Array<"official" | "staff-practice" | "sample" | "regrade">,
        memoryLimitMb: 128, timeLimitMs: 1000 }))) };
    await writeFile(manifestPath, JSON.stringify(manifest));
    await startService();
    await db.organization.create({ data: { id: ids.org, name: "Isolated fixture", slug: `nf-${ids.org}` } });
    await db.academy.create({ data: { id: ids.academy, organizationId: ids.org, name: "Fixture", slug: `nf-${ids.academy}`, status: "ACTIVE" } });
    for (const who of ["manager", "student", "other"] as const) {
      await db.user.create({ data: { id: ids[who], authUserId: authIds[who], username: `f${ids[who].slice(0, 7)}`, status: "ACTIVE" } });
      await db.academyMembership.create({ data: { academyId: ids.academy, userId: ids[who], role: who === "manager" ? "MANAGER" : "STUDENT", status: "ACTIVE" } });
    }
    await db.course.create({ data: { id: ids.course, academyId: ids.academy, createdByUserId: ids.manager, title: "Fixture", isVisible: true } });
    await db.courseModule.create({ data: { id: ids.module, courseId: ids.course, title: "Fixture", externalKey: "fixture", position: 1, isVisible: true } });
    await db.lecture.create({ data: { id: ids.lecture, courseModuleId: ids.module, title: "Fixture", externalKey: "fixture", position: 1, isVisible: true } });
    await db.material.create({ data: { id: ids.material, lectureId: ids.lecture, type: "PROGRAMMING_EXERCISE", title: "Fixture", position: 1, isVisible: true,
      programmingExercise: { create: { externalKey: randomUUID(), difficulty: "EASY", starterCode: "", memoryLimitMb: 128, timeLimitMs: 1000,
        gradingMode: "ELICE_STDIO", gradingSemanticVersion: "elice-v1", continuationPolicy: "CONTINUE_WITHIN_BUDGET", exitStatusPolicy: "FAIL_ON_RUNTIME_ERROR",
        totalTimeLimitMs: 60000, comparatorTimeLimitMs: 100, materialMaximumHundredths: 10000, materialScorePolicy: "PROPORTIONAL",
        testCases: { create: [{ position: 1, input: "sample", expectedOutput: "ok", visibility: "SAMPLE", weight: 30 },
          { position: 2, input: "hidden", expectedOutput: "(?P<word>ok)", comparator: "STDOUT_REGEX", visibility: "HIDDEN", weight: 70 }] } } } } });
    for (const [classId, who] of [[ids.class1, "student"], [ids.class2, "other"]] as const) {
      await db.class.create({ data: { id: classId, academyId: ids.academy, name: who, createdByUserId: ids.manager } });
      await db.classCourse.create({ data: { classId, courseId: ids.course, assignedByUserId: ids.manager } });
      const membership = await db.academyMembership.findFirstOrThrow({ where: { academyId: ids.academy, userId: ids[who] } });
      await db.classEnrollment.create({ data: { classId, membershipId: membership.id, enrolledByUserId: ids.manager } });
    }
    await db.academyFeatureFlag.createMany({ data: ["STUDENT_POINTS", "SERVER_SAMPLE_CHECKS"].map(feature => ({ academyId: ids.academy, feature: feature as "STUDENT_POINTS" | "SERVER_SAMPLE_CHECKS", isEnabled: true })) });
    Object.assign(settings, { NATIVE_GRADING_ENABLED: false, NATIVE_GRADING_BRIDGE_ACK: "filtered-compatibility-workers-v1", NATIVE_GRADING_MANIFEST: manifestPath,
      PYODIDE_VERSION: "0.27.5", SUBMISSION_RATE_LIMIT: 100, SAMPLE_CHECK_PER_MINUTE: 60, SAMPLE_CHECK_CONTINUATIONS_PER_MINUTE: 60, SAMPLE_CHECK_ACADEMY_OUTSTANDING: 50, REDIS_URL: redisUrl });
    config = new ConfigService(settings);
    const access = new AcademyAccessService(db, new SupportGrantResolver(db));
    submissions = new SubmissionService(db, access, config as never, new LearningClassContextService(db), queue);
    practice = new StaffPracticeService(db, access, config, queue);
    samples = new SampleCheckService(db, access, config as never, new LearningClassContextService(db), queue);
    comparator = new ComparatorPool(1); await comparator.warmUp();
    grading = new GradingService(db, new NativeExecutionClient({ socketPath, descriptor: manifest.descriptor, lane: "official" }), new PointAwardService(db), comparator);
  }, 60_000);
  afterAll(async () => { blocked = undefined; await worker?.close(); await comparator?.dispose(); await service?.close(); await queue?.close(); await db?.$disconnect(); if (directory) await rm(directory, { recursive: true, force: true }); });

  it("keeps historical/null work on exact compatibility queues", async () => {
    const accepted = await submit();
    const row = await db.submission.findUniqueOrThrow({ where: { id: accepted.submissionId } });
    expect(row.executionRuntimeSnapshot).toBeNull(); expect(row.executionQueue).toBeNull();
    expect(await queue.queue.getJob(row.id)).toBeTruthy();
    expect(runtimeQueueName("official")).toBe("cove-grading");
    const compat = grading.withEngine({ version: "pyodide-0.27.5", run: async () => ({ stdout: "wrong", stderr: "", outcome: "PASSED", runtimeMs: 1 }), dispose: async () => undefined });
    await compat.grade(row.id, async () => undefined); expect((await terminal(row.id)).status).toBe("FAILED");
  });
  it("runs native first/repeat solves, weighted hidden cases and class attribution after default flips", async () => {
    worker = await boot(); settings.NATIVE_GRADING_ENABLED = true;
    const first = await submit("fixture:wrong", "other"); const partial = await terminal(first.submissionId, "other");
    expect(partial.score).toBe(30); expect(partial.cases[1]).toMatchObject({ input: null, expectedOutput: null, actualOutput: null });
    const accepted = await submit(); settings.NATIVE_GRADING_ENABLED = false;
    expect((await terminal(accepted.submissionId)).status).toBe("PASSED");
    const stored = await db.submission.findUniqueOrThrow({ where: { id: accepted.submissionId } });
    expect(stored.executionQueue).toMatch(/^cove-grading-native-v1-[a-f0-9]{64}$/);
    expect(stored.executionRuntimeSnapshot).toEqual(manifest.descriptor);
    settings.NATIVE_GRADING_ENABLED = true;
    const repeat = await submit(); await terminal(repeat.submissionId);
    expect(await db.pointAward.count({ where: { membership: { userId: ids.student }, materialId: ids.material, reason: "EXERCISE_SOLVED" } })).toBe(1);
    expect((await db.pointAward.findFirstOrThrow({ where: { membership: { userId: ids.student }, reason: "EXERCISE_SOLVED" } })).classId).toBe(ids.class1);
    expect((await db.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId: ids.material } } })).attemptCount).toBe(3);
    await expect(submissions.submit(identity("student"), { ...input(), classId: ids.class2 })).rejects.toThrow();
    await expect(result(accepted.submissionId, "other")).rejects.toThrow();
  });
  it("delivers committed terminal state to buffered and reconnecting authorized SSE without enqueuing", async () => {
    const accepted = await submit(); await terminal(accepted.submissionId);
    const enqueue = vi.spyOn(queue, "enqueue");
    const controller = new SubmissionController(submissions, { verifyAccessToken: async () => identity("student") } as never, queue);
    for (let n = 0; n < 2; n++) {
      const stream = await controller.stream(accepted.submissionId, ids.academy, "Bearer fixture");
      await delay(20);
      const events: Array<{ type: string; data: string }> = [];
      const subscription = stream.subscribe(event => events.push(event));
      await until(async () => events, v => v.some(e => e.type === "result" && JSON.parse(e.data).status === "PASSED"));
      subscription.unsubscribe(); expect(JSON.stringify(events)).not.toContain("hidden");
      // One event, with what the page would otherwise ask for.
      expect(events).toHaveLength(1); expect(JSON.parse(events[0]!.data).submission).toEqual(await result(accepted.submissionId));
    }
    expect(enqueue).not.toHaveBeenCalled(); enqueue.mockRestore();
  });
  it("ends a stream with exactly what the page would ask for, in fewer statements", async () => {
    const statements: string[] = [];
    const counted = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl! }), log: [{ emit: "event", level: "query" }] });
    counted.$on("query", event => statements.push(event.query));
    const reads = counted as unknown as PrismaService, access = new AcademyAccessService(reads, new SupportGrantResolver(reads));
    const service = new SubmissionService(reads, access, config as never, new LearningClassContextService(reads), queue);
    const learn = new LearnService(reads, undefined as never, access, undefined as never, service, new LearningClassContextService(reads));
    const exam = randomUUID(), gradedAt = new Date();
    const quiz = { version: 1, title: "Quiz", description: "Question", definition: { choices: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correctChoiceId: "a", explanation: "Because A" } };
    const case1 = { position: 1, isSample: true, outcome: "PASSED" as const, runtimeMs: 3, actualOutput: "ok", awardedWeight: 30 }, case2 = { position: 2, isSample: false, outcome: "PASSED" as const, runtimeMs: 4, awardedWeight: 70 };
    const kinds: Record<string, Record<string, unknown>> = {
      passed: { status: "PASSED", passedCount: 2, score: 100, earnedWeight: 100, possibleWeight: 100, appliedScoreHundredths: 10_000, cases: { create: [case1, case2] } },
      failed: { status: "FAILED", passedCount: 1, score: 30, earnedWeight: 30, possibleWeight: 100, appliedScoreHundredths: 3_000, cases: { create: [case1, { ...case2, outcome: "WRONG_OUTPUT", awardedWeight: 0 }] } },
      compileError: { status: "FAILED", score: 0, compileFailed: true, compileDiagnostics: "main.c:1: error", cases: { create: [{ ...case1, outcome: "SKIPPED", actualOutput: null, awardedWeight: 0 }] } },
      judgeFault: { status: "ERRORED", failureReason: "ENGINE_FAILURE", gradingAborted: true },
      workerLost: { status: "ERRORED", failureReason: "WORKER_LOST" },
      quiz: { status: "PASSED", code: "a", totalCount: 1, passedCount: 1, score: 100, quizSnapshot: quiz, gradingCases: { create: [] } },
      exam: { status: "FAILED", score: 0, testAttemptId: exam },
      recorded: { status: "RECORDED", submissionPolicy: "MANUAL_REVIEW", score: null, totalCount: 0, gradedAt: null, executionQueue: null, executionRuntimeSnapshot: Prisma.DbNull, gradingCases: { create: [] }, manualAssessmentSnapshot: { version: 1, messageVersion: 1, maximumHundredths: 10_000, includeInScore: true } },
    };
    const examLecture = await db.lecture.create({ data: { courseModuleId: ids.module, title: "Exam", externalKey: "exam", position: 9, kind: "TEST", isVisible: true, test: { create: {} } } });
    await db.testAttempt.create({ data: { id: exam, lectureId: examLecture.id, classId: ids.class1, userId: ids.student, attemptNo: 1, consentedAt: gradedAt, itemsSnapshot: [] } });
    const text = (value: unknown) => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
    try {
      for (const [kind, data] of Object.entries(kinds)) {
        const row = await rawAttempt("fixture:shown", { gradedAt, ...data }), input = { academyId: ids.academy, submissionId: row.id };
        statements.length = 0;
        const asked = await service.get(identity("student"), input), latest = await learn.getLatestSubmission(identity("student"), { academyId: ids.academy, materialId: ids.material, classId: ids.class1, mode: "student" });
        const before = statements.length; statements.length = 0;
        const { state, result: shown, latest: summary } = await service.watch(authIds.student, { ...input, graded: true });
        const event = submissionResultEventSchema.parse(text({ status: state.status, submission: shown, latest: summary }));
        expect(event.submission, kind).toEqual(submissionResultSchema.parse(text(asked))); expect(event.latest, kind).toEqual(text(latest));
        expect(JSON.stringify(event), kind).not.toContain("hidden"); expect(JSON.stringify(event)).not.toContain("(?P<word>");
        expect([kind, statements.length, before > statements.length]).toEqual([kind, kind === "recorded" ? 2 : 5, true]);
      }
      // While it waits: access, and one row.
      const waiting = await rawAttempt("fixture:shown"); statements.length = 0;
      expect((await service.watch(authIds.student, { academyId: ids.academy, submissionId: waiting.id })).state.status).toBe("QUEUED");
      expect(statements).toHaveLength(2);
      // A silent or refused stream can also trigger the page's recovery read.
      statements.length = 0;
      expect((await service.get(identity("student"), { academyId: ids.academy, submissionId: waiting.id })).status).toBe("QUEUED");
      expect(statements).toHaveLength(5);
      await expect(service.watch(authIds.other, { academyId: ids.academy, submissionId: waiting.id })).rejects.toThrow();
      await expect(service.watch(authIds.other, { academyId: ids.academy, submissionId: waiting.id, graded: true })).rejects.toThrow();
      await db.submission.delete({ where: { id: waiting.id } });
    } finally { await db.submission.deleteMany({ where: { code: { in: ["fixture:shown", "a"] } } }); await counted.$disconnect(); }
  });
  it("executes idempotent staff practice and ephemeral public samples on their native queues", async () => {
    const studentRows = await db.submission.count(); const points = await db.pointAward.count();
    const request = { academyId: ids.academy, materialId: ids.material, code: "fixture:correct", requestId: randomUUID() };
    const accepted = await practice.submit(identity("manager"), request);
    const duplicate = await practice.submit(identity("manager"), request); expect(duplicate.submissionId).toBe(accepted.submissionId);
    await until(() => practice.get(identity("manager"), { academyId: ids.academy, submissionId: accepted.submissionId }), value => isTerminalStatus(value.status));
    const stored = await db.staffPracticeAttempt.findUniqueOrThrow({ where: { id: accepted.submissionId } }); expect(stored.executionQueue).toBe(runtimeQueueName("practice", manifest.descriptor));
    const preview = await practice.submit(identity("manager"), { ...request, requestId: randomUUID(), preview: true, gradingRevision: 1 });
    await until(() => practice.get(identity("manager"), { academyId: ids.academy, submissionId: preview.submissionId }), v => isTerminalStatus(v.status));
    expect((await db.staffPracticeAttempt.findUniqueOrThrow({ where: { id: preview.submissionId } })).executionQueue).toBe(runtimeQueueName("practice", manifest.descriptor));
    const controller = new PracticeSubmissionController(practice, { verifyAccessToken: async () => identity("manager") } as never, queue);
    const stream = await controller.stream(accepted.submissionId, ids.academy, "Bearer fixture");
    const events: Array<{ type: string; data: string }> = []; const sub = stream.subscribe(e => events.push(e));
    await until(async () => events, e => e.some(x => x.type === "result" && JSON.parse(x.data).status === "PASSED")); sub.unsubscribe();
    const checkInput = { ...input(), position: 1, workspaceRevision: 1, clientRequestId: randomUUID() };
    const check = await samples.start(identity("student"), checkInput);
    expect((await samples.start(identity("student"), checkInput)).checkId).toBe(check.checkId);
    const checked = await until(() => samples.get(identity("student"), { academyId: ids.academy, checkId: check.checkId }), v => v.status === "COMPLETED");
    expect(checked.result?.outcome).toBe("PASSED");
    expect((await new SampleCheckStore(() => queue.redis()).get(check.checkId))?.snapshot.executionRuntimeSnapshot).toEqual(manifest.descriptor);
    expect(await db.submission.count()).toBe(studentRows); expect(await db.pointAward.count()).toBe(points);
  });
  it("runs an AI help check of the examples on the native sample queue (the campus courses design, §6)", async () => {
    // Production v2.0.75: the native sample worker ended these jobs unread, and the student was told the AI teacher was busy.
    if (!worker) worker = await boot();
    const exercise = await readLibraryExercise(db, ids.material);
    const snapshot = examplesSnapshotFor(exercise!, ids.course, "0.27.5", manifest.descriptor);
    const check = await db.aiHelpCheck.create({ data: {
      userId: ids.student, academyId: ids.academy, classId: ids.class1, materialId: ids.material, gradingRevision: exercise!.gradingRevision, source: "RUN",
      code: "fixture:correct", codeHash: "fixture", snapshot: JSON.parse(JSON.stringify(snapshot)), executionQueue: runtimeQueueName("sample", manifest.descriptor),
    } });
    await queue.enqueueAiHelpCheck(check.id, manifest.descriptor);
    const done = await until(() => db.aiHelpCheck.findUniqueOrThrow({ where: { id: check.id } }), (row) => row.status !== "QUEUED" && row.status !== "RUNNING");
    expect(done.status).toBe("PASSED");
    // The examples only: the hidden case never runs for AI help.
    expect(done.results).toEqual([expect.objectContaining({ position: 1, outcome: "PASSED", actualOutput: "ok" })]);
    expect(done.fingerprint).toBe("P");
  });

  it("recovers durable native dispatch after stopped workers/lost enqueue acknowledgement and excludes older releases", async () => {
    // Staff snapshot/dispatch intent survives an acknowledged enqueue loss too.
    const drop = vi.spyOn(queue, "enqueuePractice").mockResolvedValueOnce(undefined);
    const staff = await practice.submit(identity("manager"), { academyId: ids.academy, materialId: ids.material, code: "fixture:correct", requestId: randomUUID() });
    drop.mockRestore();
    await db.staffPracticeAttempt.update({ where: { id: staff.submissionId }, data: { createdAt: new Date(Date.now() - 40_000) } });
    await worker!.close(); worker = undefined;
    const row = await rawAttempt("fixture:correct", { createdAt: new Date(Date.now() - 40_000) });
    const legacyRecovery = new RuntimeRecovery(db, queue); await legacyRecovery.sweep(); expect(await queue.queue.getJob(row.id)).toBeFalsy();
    const old = { ...manifest.descriptor, rootfsDigest: `sha256:${"2".repeat(64)}` };
    const oldQueue = new JudgeQueue(redisUrl!, old); await new RuntimeRecovery(db, oldQueue).sweep(); expect(await oldQueue.queue.getJob(row.id)).toBeFalsy(); await oldQueue.close();
    const nativeQueue = queue.forRuntime(manifest.descriptor); await new RuntimeRecovery(db, nativeQueue).sweep(); expect(await nativeQueue.queue.getJob(row.id)).toBeTruthy();
    settings.NATIVE_GRADING_ENABLED = false; worker = await boot(); expect((await terminal(row.id)).status).toBe("PASSED");
    await until(() => practice.get(identity("manager"), { academyId: ids.academy, submissionId: staff.submissionId }), v => isTerminalStatus(v.status));
    settings.NATIVE_GRADING_ENABLED = true;
  });
  it("rejects descriptor mismatch and launcher faults as infrastructure without points/progress", async () => {
    const progress = await db.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId: ids.material } } });
    const descriptor = { ...manifest.descriptor, guestBootstrapDigest: `sha256:${"3".repeat(64)}` };
    const row = await rawAttempt("fixture:correct", { executionRuntimeSnapshot: descriptor });
    const before = calls; await grading.grade(row.id, async () => undefined); expect((await result(row.id)).failureReason).toBe("RUNTIME_VERSION_MISMATCH"); expect(calls).toBe(before);
    const infra = await submit("fixture:infra");
    // The first fault puts the submission back in line, and says nothing to the student.
    const waiting = await until(() => db.submission.findUniqueOrThrow({ where: { id: infra.submissionId } }), row => row.executionAttempt === 1 && row.status === "QUEUED");
    expect(waiting).toMatchObject({ executionId: null, failureReason: null, gradedAt: null });
    expect(await db.submissionCase.count({ where: { submissionId: infra.submissionId } })).toBe(0);
    // The broken node starts nothing more. A clean one makes the second and last try.
    await worker!.close(); worker = undefined; await service.close(); await startService(); worker = await boot();
    expect((await terminal(infra.submissionId)).status).toBe("ERRORED");
    expect(await db.submission.findUniqueOrThrow({ where: { id: infra.submissionId } })).toMatchObject({ executionAttempt: 2, failureReason: "ENGINE_FAILURE" });
    expect((await db.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId: ids.material } } })).attemptCount).toBe(progress.attemptCount);
    await worker!.close(); worker = undefined; await service.close(); await startService(); worker = await boot();
  });
  it("pauses local consumers on launcher loss and leaves accepted work queued until health returns", async () => {
    await service.close();
    const redis = await queue.redis();
    await until(() => redis.zcard(nativeReadinessKey(manifest.descriptor, "official")), count => count === 0, 8_000);
    const row = await rawAttempt("fixture:correct"); const before = calls;
    await queue.enqueue(row.id, manifest.descriptor);
    await delay(100);
    expect((await db.submission.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("QUEUED"); expect(calls).toBe(before);
    await startService();
    expect((await terminal(row.id)).status).toBe("PASSED");
  });
  it("does not move progress when revision changes during execution", async () => {
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; }); blocked = () => held;
    const accepted = await submit(); await until(() => result(accepted.submissionId), v => v.status === "RUNNING");
    const before = await db.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId: ids.material } } });
    await db.programmingExercise.update({ where: { materialId: ids.material }, data: { gradingRevision: 2 } }); blocked = undefined; release();
    await expect(samples.start(identity("student"), { ...input(), position: 1, workspaceRevision: 1, clientRequestId: randomUUID() })).rejects.toMatchObject({ code: "SAMPLE_CHECK_STALE" });
    expect((await terminal(accepted.submissionId)).status).toBe("PASSED");
    expect(await db.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId: ids.material } } })).toMatchObject({ attemptCount: before.attemptCount, gradingRevision: 1 });
  });
  it("dispatches retained native repairs on a legal BullMQ id and counts duplicate delivery once", async () => {
    const access = new AcademyAccessService(db, new SupportGrantResolver(db));
    const regrades = new RegradeService(db, new PlatformAccessService(db), access, new AuditService(), config as never);
    try {
      const plan = await regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId: ids.material }, { requestId: randomUUID() });
      await regrades.startRegrade(identity("manager"), { runId: plan.runId }, (job, descriptor) => queue.enqueueRegrade(job, descriptor));
      const repairs = await db.submission.findMany({ where: { regradeRunId: plan.runId } });
      expect(repairs.length).toBe(2);
      for (const repair of repairs) {
        expect(repair.executionQueue).toBe(runtimeQueueName("regrade", manifest.descriptor));
        expect(repair.executionRuntimeSnapshot).toEqual(manifest.descriptor);
        await until(() => db.submission.findUniqueOrThrow({ where: { id: repair.id } }), value => isTerminalStatus(value.status));
      }
      const runner = new RegradeRunner(db, grading);
      await Promise.all(repairs.map(repair => runner.run({ runId: plan.runId, submissionId: repair.id, requestId: null })));
      const settled = await until(() => db.platformOperationRun.findUniqueOrThrow({ where: { id: plan.runId } }), r => r.completedCount === 2);
      expect(settled.failedCount).toBe(0);
    } finally { await regrades.onModuleDestroy(); }

  });
  it("fences overlapping repair/official admission and commits duplicate delivery only once", async () => {
    const before = await db.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId: ids.material } } });
    const repair = await rawAttempt("fixture:correct", { regradeRunId: (await db.platformOperationRun.findFirstOrThrow({ where: { academyId: ids.academy } })).id });
    await expect(rawAttempt("fixture:correct")).rejects.toMatchObject({ code: "P2002" });
    await Promise.all([grading.grade(repair.id, async () => undefined, repair.regradeRunId), grading.grade(repair.id, async () => undefined, repair.regradeRunId)]);
    expect(await db.submissionCase.count({ where: { submissionId: repair.id } })).toBe(2);
    const official = await rawAttempt("fixture:correct");
    await grading.grade(official.id, async () => undefined);
    const after = await db.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId: ids.material } } });
    expect(after.attemptCount).toBe(before.attemptCount + 1); expect(after.bestScore).toBe(100);
  });
  /** A worker that claimed a row and died: nobody holds its job any more. */
  const abandon = async (id: string) => {
    let letGo!: () => void; const held = new Promise<void>(resolve => { letGo = resolve; });
    const lost = grading.withEngine({ version: nativeRuntimeVersion(manifest.descriptor), dispose: async () => undefined,
      run: async () => { await held; return { stdout: "ok\n", stderr: "", outcome: "PASSED", runtimeMs: 1 }; } }).grade(id, async () => undefined);
    lost.catch(() => undefined);
    await until(() => db.submission.findUniqueOrThrow({ where: { id } }), row => row.status === "RUNNING");
    await db.submission.update({ where: { id }, data: { startedAt: new Date(Date.now() - 61_000) } });
    return { comeBack: async () => { letGo(); await lost; } };
  };
  it("grades a submission once more when its worker is lost, and ignores that worker afterwards", async () => {
    if (!worker) worker = await boot();
    const native = queue.forRuntime(manifest.descriptor), recovery = new RuntimeRecovery(db, native);
    const progress = () => db.studentExerciseProgress.findUniqueOrThrow({ where: { userId_materialId: { userId: ids.student, materialId: ids.material } } });
    const points = () => db.pointAward.count({ where: { membership: { userId: ids.student } } });
    const [before, awarded] = [await progress(), await points()];
    const row = await rawAttempt("fixture:correct"); const first = await abandon(row.id);
    await recovery.sweep();
    expect((await terminal(row.id)).status).toBe("PASSED");
    const graded = await db.submission.findUniqueOrThrow({ where: { id: row.id }, include: { cases: true } });
    expect(graded).toMatchObject({ executionAttempt: 2, passedCount: 2 }); expect(graded.cases).toHaveLength(2);
    // The first worker was only slow. It returns with an answer nobody wants.
    await first.comeBack();
    expect(await db.submission.findUniqueOrThrow({ where: { id: row.id }, include: { cases: true } })).toEqual(graded);
    expect((await progress()).attemptCount).toBe(before.attemptCount + 1); expect(await points()).toBe(awarded);

    // Lost twice: an error for the student, and no third run.
    const twice = await rawAttempt("fixture:correct", { executionAttempt: 1 }); const second = await abandon(twice.id);
    await recovery.sweep();
    expect(await db.submission.findUniqueOrThrow({ where: { id: twice.id } })).toMatchObject({ status: "ERRORED", failureReason: "WORKER_LOST", executionAttempt: 2 });
    expect(await native.queue.getJob(twice.id)).toBeFalsy();
    await second.comeBack();
    expect((await db.submission.findUniqueOrThrow({ where: { id: twice.id } })).status).toBe("ERRORED");
    expect((await progress()).attemptCount).toBe(before.attemptCount + 1);
  });
  it("finds a waiting submission whose job is gone or has already ended", async () => {
    if (!worker) worker = await boot();
    const native = queue.forRuntime(manifest.descriptor), recovery = new RuntimeRecovery(db, native);
    const old = { createdAt: new Date(Date.now() - 40_000), executionAttempt: 1 };
    // Stopped after the row went back in line, before its job was added.
    const gone = await rawAttempt("fixture:correct", old);
    await recovery.sweep();
    expect((await terminal(gone.id)).status).toBe("PASSED");
    // A completed job keeps its id for an hour. The row must not wait for that.
    await db.submission.update({ where: { id: gone.id }, data: { status: "QUEUED", executionId: null, executionAttempt: 1 } });
    await db.submissionCase.deleteMany({ where: { submissionId: gone.id } });
    await until(async () => (await native.queue.getJob(gone.id))?.getState(), state => state === "completed");
    await recovery.sweep();
    expect((await terminal(gone.id)).status).toBe("PASSED");
  });
  it("keeps every waiting submission when the worker stops, and grades them after it returns", async () => {
    if (!worker) worker = await boot();
    const people = Array.from({ length: 12 }, () => ({ id: randomUUID() }));
    await db.user.createMany({ data: people.map(({ id }) => ({ id, username: `w${id.replaceAll("-", "").slice(0, 12)}`, status: "ACTIVE" })) });
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; }); blocked = () => held;
    const rows = []; for (const { id: userId } of people) rows.push(await rawAttempt("fixture:correct", { userId }));
    const where = { id: { in: rows.map(row => row.id) } };
    const states = async () => (await db.submission.groupBy({ by: ["status"], where, _count: true })).map(group => [group.status, group._count]);
    try {
      await Promise.all(rows.map(row => queue.enqueue(row.id, manifest.descriptor)));
      // Two slots run. The gate holds the rest: fetched from Redis, not claimed.
      await until(async () => worker!.status().gate, gate => gate[0]?.waiting === 10);
      expect(worker!.status().gate).toEqual([{ engine: "native-cpython", lane: "official", waiting: 10, oldestWaitMs: expect.any(Number) }]);
      // A program is claimed right after it has got its slot.
      expect((await until(states, value => value.some(([status, count]) => status === "RUNNING" && count === 2))).sort()).toEqual([["QUEUED", 10], ["RUNNING", 2]]);
      // The launcher goes away under the fetched jobs: they wait for its return.
      // Its close waits for the two runs, so they are released while it closes.
      const gone = service.close(); blocked = undefined; release(); await gone;
      await until(states, value => value.length === 1 && value[0]![0] === "QUEUED");
      expect((await db.submission.findMany({ where, select: { executionAttempt: true } })).filter(row => row.executionAttempt > 0)).toHaveLength(2);
      await worker!.close(); worker = undefined;
      expect(await states()).toEqual([["QUEUED", 12]]);
      await startService(); worker = await boot();
      expect(await until(states, value => value.every(([status]) => isTerminalStatus(status as never)))).toEqual([["PASSED", 12]]);
      expect(await db.submissionCase.count({ where: { submissionId: where.id } })).toBe(24);
    } finally { blocked = undefined; release(); }
  });
  it("restarts itself after a minute without a ready launcher, and loses no submission", async () => {
    await worker?.close();
    const state = join(directory, "recovery.json"); await writeFile(state, "");
    const exit = vi.fn();
    worker = await boot({ NATIVE_RECOVERY_STATE: state }, { exit });
    const people = Array.from({ length: 4 }, () => ({ id: randomUUID() }));
    await db.user.createMany({ data: people.map(({ id }) => ({ id, username: `x${id.replaceAll("-", "").slice(0, 12)}`, status: "ACTIVE" })) });
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
    // Both programs are held in their last case: nothing more to ask the launcher.
    let last = 0; blocked = stdin => stdin === "hidden" ? (last++, held) : undefined;
    const rows = []; for (const { id: userId } of people) rows.push(await rawAttempt("fixture:correct", { userId }));
    const where = { id: { in: rows.map(row => row.id) } };
    const states = async () => Object.fromEntries((await db.submission.groupBy({ by: ["status"], where, _count: true })).map(group => [group.status, group._count]));
    const now = performance.now.bind(performance); const clock = vi.spyOn(performance, "now");
    try {
      await Promise.all(rows.map(row => queue.enqueue(row.id, manifest.descriptor)));
      await until(async () => last, value => value === 2);
      expect(await states()).toEqual({ RUNNING: 2, QUEUED: 2 });
      // The launcher still answers and still runs both programs, but takes no more work.
      const launcher = service as unknown as { ready: boolean }; launcher.ready = false;
      await until(async () => worker!.status().families[0]!.ready, ready => !ready);
      expect(exit).not.toHaveBeenCalled();
      clock.mockImplementation(() => now() + 60_000);
      await until(async () => JSON.parse(await readFile(state, "utf8") || "{}") as { exits?: number[] }, value => value.exits?.length === 1);
      // Running work gets its time; waiting work does not hold up the restart.
      await delay(500); expect(exit).not.toHaveBeenCalled();
      blocked = undefined; release();
      await until(async () => exit.mock.calls, calls => calls.length > 0);
      expect(exit.mock.calls).toEqual([[1]]);
      expect(await states()).toEqual({ PASSED: 2, QUEUED: 2 });
      clock.mockRestore();
      await service.close(); await startService(); worker = await boot();
      expect(await until(states, value => value.PASSED === 4)).toEqual({ PASSED: 4 });
      expect((await db.submission.findMany({ where, select: { executionAttempt: true } })).map(row => row.executionAttempt)).toEqual([1, 1, 1, 1]);
    } finally { clock.mockRestore(); blocked = undefined; release(); }
  });
  it("grades a short program while more slow ones than two classes hold are unfinished", async () => {
    if (!worker) worker = await boot();
    const people = Array.from({ length: 41 }, () => ({ id: randomUUID() }));
    await db.user.createMany({ data: people.map(({ id }) => ({ id, username: `q${id.replaceAll("-", "").slice(0, 12)}`, status: "ACTIVE" })) });
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
    const now = performance.now.bind(performance); let ahead = 0; const clock = vi.spyOn(performance, "now").mockImplementation(() => now() + ahead);
    let begin!: () => void; const together = new Promise<void>(resolve => { begin = resolve; });
    // The first test of a slow program takes four seconds of this clock; the second one does not end.
    blocked = async (stdin, code) => { if (code !== "fixture:slow") return; if (stdin === "hidden") return held; await together; ahead += 4_000; };
    const rows = []; for (const [index, { id: userId }] of people.entries()) rows.push(await rawAttempt(index < 40 ? "fixture:slow" : "fixture:correct", { userId }));
    const slow = { id: { in: rows.slice(0, 40).map(row => row.id) } }, short = rows[40]!.id;
    try {
      for (const row of rows.slice(0, 40)) await queue.enqueue(row.id, manifest.descriptor);
      // No first test ends before others wait: with real seconds it could not.
      await until(async () => worker!.status().gate[0]?.waiting ?? 0, value => value >= 10); begin();
      // All programs share this clock, so the short one starts when it has
      // stopped jumping. By then every slow one has run its first test.
      await until(async () => ahead, value => value === 160_000);
      await queue.enqueue(short, manifest.descriptor);
      await until(() => db.submission.findUniqueOrThrow({ where: { id: short } }), row => row.status === "PASSED");
      expect(await db.submission.count({ where: { ...slow, status: { in: ["QUEUED", "RUNNING"] } } })).toBe(40);
      // Forty have started and are paused, or run one of the two slots: a paused one holds no jail and no memory.
      expect(sessions.jails).toBeLessThanOrEqual(manifest.resources.cpuSlots);
      expect(service.bank.snapshot().memoryMb).toBeLessThanOrEqual(manifest.resources.cpuSlots * (128 + 128 + 16));
      expect(sessions.opened > 40).toBe(sessions.on);
      release();
      await until(() => db.submission.count({ where: { ...slow, status: "PASSED" } }), count => count === 40);
      expect(await db.submissionCase.count({ where: { submissionId: slow.id } })).toBe(80);
    } finally { begin(); release(); clock.mockRestore(); blocked = undefined; }
  });
  it("says it is not ready while Redis refuses its name, and returns by itself", async () => {
    if (!worker) worker = await boot();
    const redis = await queue.redis() as unknown as Record<"set" | "del" | "zcard", (...args: string[]) => Promise<unknown>>;
    const list = nativeReadinessKey(manifest.descriptor, "official"), listed = () => redis.zcard(list);
    await until(async () => worker!.status().ready, Boolean); expect(await listed()).toBe(1);
    try {
      // Redis answers, and refuses every entry: this key no longer holds a list.
      await redis.set(list, "damaged");
      await until(async () => worker!.status(), status => !status.ready, 12_000);
      expect(worker!.status()).toMatchObject({ redis: true, families: [{ engine: "native-cpython", ready: false, runtimeReady: true }] });
    } finally { await redis.del(list); }
    await until(async () => worker!.status(), status => status.ready, 12_000);
    expect(await listed()).toBe(1);
  });
  it("does not restart itself when Redis hangs: a new container would not cure that", async () => {
    await worker?.close();
    const state = join(directory, "redis-hangs.json"); await writeFile(state, "");
    const exit = vi.fn(); worker = await boot({ NATIVE_RECOVERY_STATE: state }, { exit });
    const container = process.env.COVE_NATIVE_TEST_REDIS_CONTAINER!;
    const docker = (...args: string[]) => promisify(execFile)("docker", ["--host", process.env.COVE_NATIVE_TEST_DOCKER_ENDPOINT!, ...args]);
    expect((await docker("inspect", "-f", '{{index .Config.Labels "cove.native.task2"}}', container)).stdout.trim()).toBe(process.env.COVE_NATIVE_FIXTURE_ID);
    const now = performance.now.bind(performance); const clock = vi.spyOn(performance, "now");
    await docker("pause", container);
    try {
      // Two minutes of a clock six times as fast. The launcher is still asked
      // every five real seconds, so it never looks silent for a whole minute.
      const start = now(); clock.mockImplementation(() => start + (now() - start) * 6);
      await until(async () => worker!.status().ready, ready => !ready, 15_000);
      await delay(22_000 - (now() - start));
      expect(await readFile(state, "utf8")).toBe(""); expect(exit).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); await docker("unpause", container); }
    await until(async () => worker!.status().ready, Boolean, 12_000);
  }, 60_000);
  /** Holds one lock in a transaction of its own until `release`, and names the sessions that wait for it. */
  const lock = async (statement: string) => {
    let release!: () => void, locked!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { locked = resolve; });
    const over = db.$transaction(async tx => { await tx.$executeRawUnsafe(statement); locked(); await held; }, { timeout: 20_000 });
    await Promise.race([ready, over]);
    return { release: async () => { release(); await over; },
      waiting: () => db.$queryRaw<Array<{ pid: number }>>`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'` };
  };
  const newStudents = async (count: number) => {
    const people = Array.from({ length: count }, () => ({ id: randomUUID() }));
    await db.user.createMany({ data: people.map(({ id }) => ({ id, username: `s${id.replaceAll("-", "").slice(0, 12)}`, status: "ACTIVE" })) });
    return people.map(({ id }) => id);
  };
  it("runs the next students while the results before them wait for a slow database", async () => {
    await worker?.close(); worker = await boot({ DATABASE_POOL_MAX: 7, JUDGE_FLEET_WORKER_COUNT: 1 });
    const rows = []; for (const userId of await newStudents(6)) rows.push(await rawAttempt("fixture:correct", { userId }));
    const where = { id: { in: rows.map(row => row.id) } }, before = calls;
    // Every save needs this row. The runner has two slots.
    const slow = await lock(`SELECT 1 FROM programming_exercises WHERE material_id = '${ids.material}' FOR UPDATE`);
    try {
      await Promise.all(rows.map(row => queue.enqueue(row.id, manifest.descriptor)));
      await until(slow.waiting, sessions => sessions.length === 6, 4_000);
      expect(calls - before).toBe(12);
      expect(await db.submission.count({ where: { ...where, status: "RUNNING" } })).toBe(6);
    } finally { await slow.release(); }
    await until(() => db.submission.count({ where: { ...where, status: "PASSED" } }), count => count === 6);
    expect(await db.submissionCase.count({ where: { submissionId: where.id } })).toBe(12);
    await worker.close(); worker = undefined;
  });
  it("saves again after a lost connection, and pays two exercises of one student one after the other", async () => {
    if (!worker) worker = await boot();
    const [userId] = await newStudents(1);
    const membership = await db.academyMembership.create({ data: { academyId: ids.academy, userId: userId!, role: "STUDENT", status: "ACTIVE" } });
    const lecture = await db.lecture.create({ data: { courseModuleId: ids.module, title: "Two exercises", externalKey: "two", position: 2, isVisible: true } });
    const materials: string[] = []; for (const position of [1, 2]) materials.push((await db.material.create({ data: { lectureId: lecture.id, type: "PROGRAMMING_EXERCISE", title: `Exercise ${position}`, position, isVisible: true,
      programmingExercise: { create: { externalKey: randomUUID(), difficulty: "EASY", starterCode: "", memoryLimitMb: 128, timeLimitMs: 1000 } } } })).id);
    await db.academyPointPolicy.create({ data: { academyId: ids.academy, solveEasy: 3, lectureCompleted: 4, studentDailyCap: 9 } });
    const awards = () => db.pointAward.findMany({ where: { membershipId: membership.id }, orderBy: { createdAt: "asc" }, select: { reason: true, amount: true } });
    // Both programs have run. Each save has read the points of the day and may not write them yet.
    const table = await lock("LOCK TABLE point_awards IN EXCLUSIVE MODE"), before = calls;
    const rows = []; for (const materialId of materials) rows.push(await rawAttempt("fixture:correct", { userId, materialId, sourceMaterialId: materialId, gradingRevision: 1 }));
    try {
      for (const row of rows) await queue.enqueue(row.id, manifest.descriptor);
      await until(async () => calls - before, count => count === 4, 5_000);
      const [session] = await until(table.waiting, sessions => sessions.length > 0, 5_000);
      await delay(200); expect(await table.waiting()).toHaveLength(1);
      await db.$executeRaw`SELECT pg_terminate_backend(${session!.pid}::int)`;
      await until(table.waiting, sessions => sessions.length === 1 && sessions[0]!.pid !== session!.pid, 5_000);
    } finally { await table.release(); }
    for (const row of rows) await until(() => db.submission.findUniqueOrThrow({ where: { id: row.id } }), value => value.status === "PASSED");
    // Saved again without a second run. The second save saw the first: it finished the lecture and stopped at the limit of the day.
    expect(await db.submission.findMany({ where: { userId }, select: { executionAttempt: true, _count: { select: { cases: true } } } })).toEqual(rows.map(() => ({ executionAttempt: 1, _count: { cases: 2 } })));
    expect(calls - before).toBe(4);
    expect(await awards()).toEqual([{ reason: "EXERCISE_SOLVED", amount: 3 }, { reason: "EXERCISE_SOLVED", amount: 3 }, { reason: "LECTURE_COMPLETED", amount: 3 }]);
    expect(await db.studentPointBalance.findUniqueOrThrow({ where: { membershipId: membership.id } })).toMatchObject({ earnedTotal: 9 });
    await db.academyPointPolicy.delete({ where: { academyId: ids.academy } });
  });
  it("saves a program's output that PostgreSQL text cannot hold", async () => {
    if (!worker) worker = await boot();
    const row = await rawAttempt("fixture:nul"); await queue.enqueue(row.id, manifest.descriptor);
    const graded = await terminal(row.id);
    expect(graded).toMatchObject({ status: "FAILED", passedCount: 1 });
    expect(graded.cases[0]).toMatchObject({ outcome: "WRONG_OUTPUT", actualOutput: "ok" });
  });
  it("grades a submission with the statements it needs, and no more for more tests", async () => {
    const statements: string[] = [];
    const counted = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl! }), log: [{ emit: "event", level: "query" }] });
    counted.$on("query", event => statements.push(event.query));
    const service = new GradingService(counted as unknown as PrismaService, new NativeExecutionClient({ socketPath, descriptor: manifest.descriptor, lane: "official" }), new PointAwardService(db), comparator);
    try {
      // The first solve is also paid. This counts the later ones.
      const [userId] = await newStudents(1);
      await service.grade((await rawAttempt("fixture:correct", { userId })).id, async () => undefined);
      for (const tests of [2, 9]) {
        const row = await rawAttempt("fixture:correct", { userId }), [first] = await db.submissionGradingCase.findMany({ where: { submissionId: row.id }, orderBy: { position: "asc" }, omit: { id: true } });
        await db.submissionGradingCase.deleteMany({ where: { submissionId: row.id } });
        await db.submissionGradingCase.createMany({ data: Array.from({ length: tests }, (_, index) => ({ ...first!, position: index + 1 })) });
        statements.length = 0; await service.grade(row.id, async () => undefined);
        expect((await db.submission.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PASSED");
        // The submission, its tests, the claim. Then the save: verdict, cases, revision, progress before and after.
        expect(statements.map(sql => sql.split(" ")[0]).filter(word => word !== "BEGIN" && word !== "COMMIT"))
          .toEqual(["SELECT", "SELECT", "UPDATE", "UPDATE", "INSERT", "SELECT", "SELECT", "INSERT"]);
      }
    } finally { await counted.$disconnect(); }
  });
  it("reads large tests once from the database, however often the submission pauses", async () => {
    const statements: string[] = [];
    const counted = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl! }), log: [{ emit: "event", level: "query" }] });
    counted.$on("query", event => statements.push(event.query));
    const row = await rawAttempt("fixture:correct"), [first] = await db.submissionGradingCase.findMany({ where: { submissionId: row.id }, orderBy: { position: "asc" }, omit: { id: true } });
    await db.submissionGradingCase.deleteMany({ where: { submissionId: row.id } });
    await db.submissionGradingCase.createMany({ data: Array.from({ length: 10 }, (_, index) => ({ ...first!, position: index + 1, weight: 10, input: `${index} ${"x".repeat(300_000)}` })) });
    try {
      const pausing = { shouldYield: () => true, yield: vi.fn(async () => 0) };
      await new GradingService(counted as unknown as PrismaService, new NativeExecutionClient({ socketPath, descriptor: manifest.descriptor, lane: "official" }), new PointAwardService(db), comparator, undefined, pausing).grade(row.id, async () => undefined);
      expect(pausing.yield).toHaveBeenCalledTimes(9);
      expect(statements.filter(sql => sql.startsWith("SELECT") && sql.includes('"submission_grading_cases"'))).toHaveLength(1);
      expect(await db.submission.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "PASSED", score: 100 });
    } finally { await counted.$disconnect(); }
  });
  it("closes what no grader reads after a switch, so that students and teachers can go on", async () => {
    // The statement that deploy/scripts/check-native-queues.sh runs inside the API container.
    const script = await readFile(new URL("../../../../deploy/scripts/check-native-queues.sh", import.meta.url), "utf8");
    const program = /node -e '\n([\s\S]+?)\n' "\$1"/.exec(script)![1]!;
    const run = async (action: string, ...queues: string[]) => Number((await promisify(execFile)(process.execPath, ["-e", program, action, ...queues], { cwd: new URL("../..", import.meta.url), env: { ...process.env, DATABASE_URL: databaseUrl } })).stdout);
    const left = { ...manifest.descriptor, rootfsDigest: `sha256:${"9".repeat(64)}` }, name = (kind: "official" | "practice" | "regrade") => runtimeQueueName(kind, left);
    const people = Array.from({ length: 4 }, () => ({ id: randomUUID() }));
    await db.user.createMany({ data: people.map(({ id }) => ({ id, username: `c${id.replaceAll("-", "").slice(0, 12)}`, status: "ACTIVE" })) });
    const attempt = (index: number, overrides: Record<string, unknown>) => rawAttempt("fixture:correct", { userId: people[index]!.id, ...overrides });
    const repair = await db.platformOperationRun.create({ data: { academyId: ids.academy, operation: "REGRADE_STALE_SUBMISSIONS", targetType: "material", targetId: randomUUID(), actorUserId: ids.manager, status: "RUNNING", startedAt: new Date(), plannedCount: 1, dispatchedCount: 1 } });
    const lost = [await attempt(0, { executionQueue: name("official") }), await attempt(1, { executionQueue: name("official"), status: "RUNNING", startedAt: new Date() }), await attempt(2, { executionQueue: name("regrade"), regradeRunId: repair.id })];
    const kept = await attempt(3, {}), compatibility = await rawAttempt("fixture:correct", { executionQueue: null });
    const readable = (["official", "practice", "regrade"] as const).map(kind => runtimeQueueName(kind, manifest.descriptor));
    try {
      expect(await run("count", ...readable, name("official"), name("regrade"))).toBe(0);
      expect(await run("count", ...readable)).toBe(3);
      expect(await db.submission.count({ where: { id: { in: lost.map(row => row.id) }, status: "ERRORED" } })).toBe(0);
      await expect(attempt(0, {})).rejects.toMatchObject({ code: "P2002" });
      expect(await run("close", ...readable)).toBe(3);
      // The repair ended too: its problem is free for the next one.
      expect(await db.platformOperationRun.findUniqueOrThrow({ where: { id: repair.id } })).toMatchObject({ status: "FAILED", failureReason: "RUN_LOST", finishedAt: expect.any(Date) });
      for (const row of await db.submission.findMany({ where: { id: { in: lost.map(item => item.id) } } })) expect(row).toMatchObject({ status: "ERRORED", failureReason: "WORKER_LOST", gradedAt: expect.any(Date) });
      expect(await db.submission.count({ where: { id: { in: [kept.id, compatibility.id] }, status: "QUEUED" } })).toBe(2);
      expect(await db.studentExerciseProgress.count({ where: { userId: { in: people.map(({ id }) => id) } } })).toBe(0);
      expect((await attempt(0, {})).status).toBe("QUEUED");
      // Without a native grader in the target, every native queue is left behind.
      expect(await run("count")).toBe(2);
    } finally { await db.submission.deleteMany({ where: { OR: [{ userId: { in: people.map(({ id }) => id) } }, { id: compatibility.id }] } }); }
  });
  it.each([[101, 2], [250, 3]])("reaches the last of %i waiting submissions within %i sweeps of four statements", async (count, sweeps) => {
    const statements: string[] = [];
    const counted = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl! }), log: [{ emit: "event", level: "query" }] });
    counted.$on("query", event => statements.push(event.query));
    // Another release's queue: this worker must leave the rows alone.
    const descriptor = { ...manifest.descriptor, rootfsDigest: `sha256:${String(count).padStart(64, "0")}` };
    const other = new JudgeQueue(redisUrl!, descriptor);
    const latecomer = { id: randomUUID() };
    const people = Array.from({ length: count }, () => ({ id: randomUUID() }));
    await db.user.createMany({ data: [...people, latecomer].map(({ id }) => ({ id, username: `p${id.replaceAll("-", "").slice(0, 12)}`, status: "ACTIVE" })) });
    const model = await rawAttempt("fixture:correct", { userId: people[0]!.id });
    const { id: _, quizSnapshot: _q, manualAssessmentSnapshot: _m, manualReviewResult: _r, feedbackPolicy: _f, executionRuntimeSnapshot: _e, gradingPolicySnapshot, ...shared } = await db.submission.findUniqueOrThrow({ where: { id: model.id } });
    await db.submission.delete({ where: { id: model.id } });
    const createdAt = new Date(Date.now() - 60_000);
    const rows = people.map(({ id: userId }) => ({ ...shared, id: randomUUID(), requestId: null, userId, gradingPolicySnapshot: gradingPolicySnapshot as never,
      executionRuntimeSnapshot: descriptor, executionQueue: runtimeQueueName("official", descriptor), createdAt }));
    await db.submission.createMany({ data: rows });
    // Joins the end of the line while the sweeps are on their way there.
    const late = { ...rows[0]!, id: randomUUID(), userId: latecomer.id, createdAt: new Date(createdAt.getTime() + 1_000) };
    // Every row shares one time. The id decides the order, as in the database.
    const order = await db.submission.findMany({ where: { id: { in: rows.map(row => row.id) } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });
    try {
      const last = order.at(-1)!.id;
      await other.queue.addBulk(order.slice(0, -1).map(({ id }) => ({ name: "grade", data: { submissionId: id }, opts: { jobId: id } })));
      const recovery = new RuntimeRecovery(counted as unknown as PrismaService, other);
      for (let sweep = 1; sweep <= sweeps; sweep++) {
        expect(await other.queue.getJob(last)).toBeFalsy();
        statements.length = 0;
        await recovery.sweep();
        expect(statements).toHaveLength(4);
        if (sweep === 1) await db.submission.create({ data: late });
      }
      expect(await other.queue.getJob(last)).toBeTruthy();
      expect(await other.queue.getJob(late.id)).toBeTruthy();
      // The next round starts from the top again.
      await other.queue.remove(order[0]!.id); await recovery.sweep();
      expect(await other.queue.getJob(order[0]!.id)).toBeTruthy();
    } finally {
      await db.submission.deleteMany({ where: { id: { in: [...rows.map(row => row.id), late.id] } } });
      await other.queue.obliterate({ force: true }); await other.close(); await counted.$disconnect();
    }
  });
  it("review regression: admits official and staff work with one connection under concurrent requests", async () => {
    if (!worker) worker = await boot();
    settings.NATIVE_GRADING_ENABLED = true;
    const limited = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl, DATABASE_POOL_MAX: 1 }) as never);
    try {
      const access = new AcademyAccessService(limited, new SupportGrantResolver(limited));
      const official = new SubmissionService(limited, access, config as never, new LearningClassContextService(limited), queue);
      const personal = new StaffPracticeService(limited, access, config, queue);
      const first = await official.submit(identity("student"), input());
      expect((await limited.submission.findUniqueOrThrow({ where: { id: first.submissionId } })).executionRuntimeSnapshot).toEqual(manifest.descriptor);
      await terminal(first.submissionId);
      const [student, other, staff] = await Promise.all([
        official.submit(identity("student"), input()),
        official.submit(identity("other"), input("fixture:correct", "other")),
        personal.submit(identity("manager"), { academyId: ids.academy, materialId: ids.material, code: "fixture:correct", requestId: randomUUID() }),
      ]);
      await Promise.all([terminal(student.submissionId), terminal(other.submissionId, "other"),
        until(() => personal.get(identity("manager"), { academyId: ids.academy, submissionId: staff.submissionId }), value => isTerminalStatus(value.status))]);
      for (const id of [student.submissionId, other.submissionId]) expect((await limited.submission.findUniqueOrThrow({ where: { id } })).executionQueue).toBe(runtimeQueueName("official", manifest.descriptor));
      expect((await limited.staffPracticeAttempt.findUniqueOrThrow({ where: { id: staff.submissionId } })).executionQueue).toBe(runtimeQueueName("practice", manifest.descriptor));
    } finally { await limited.$disconnect(); }
  });

  /** 101 students whose passing grade is one revision behind: two chunks of repairs. */
  async function classToRepair(title: string, position: number, count = 101) {
    const materialId = randomUUID();
    await db.material.create({ data: { id: materialId, lectureId: ids.lecture, type: "PROGRAMMING_EXERCISE", title, position, isVisible: true,
      programmingExercise: { create: { externalKey: randomUUID(), difficulty: "EASY", starterCode: "", memoryLimitMb: 128, timeLimitMs: 1000, gradingRevision: 2,
        gradingMode: "ELICE_STDIO", gradingSemanticVersion: "elice-v1", continuationPolicy: "CONTINUE_WITHIN_BUDGET", exitStatusPolicy: "FAIL_ON_RUNTIME_ERROR",
        totalTimeLimitMs: 60000, comparatorTimeLimitMs: 100, materialMaximumHundredths: 10000, materialScorePolicy: "PROPORTIONAL",
        testCases: { create: [{ position: 1, input: "sample", expectedOutput: "ok", visibility: "SAMPLE", weight: 30 },
          { position: 2, input: "hidden", expectedOutput: "(?P<word>ok)", comparator: "STDOUT_REGEX", visibility: "HIDDEN", weight: 70 }] } } } } });
    manifest.eligibility.push({ ...manifest.eligibility[0]!, materialId, gradingRevision: 2 });
    await writeFile(manifestPath, JSON.stringify(manifest));
    const people = Array.from({ length: count }, () => ({ id: randomUUID(), membershipId: randomUUID() }));
    await db.user.createMany({ data: people.map(({ id }) => ({ id, username: `r${id.replaceAll("-", "").slice(0, 12)}`, status: "ACTIVE" })) });
    await db.academyMembership.createMany({ data: people.map(({ id, membershipId }) => ({ id: membershipId, academyId: ids.academy, userId: id, role: "STUDENT", status: "ACTIVE" })) });
    await db.classEnrollment.createMany({ data: people.map(({ membershipId }) => ({ classId: ids.class1, membershipId, enrolledByUserId: ids.manager })) });
    const exercise = await db.programmingExercise.findUniqueOrThrow({ where: { materialId }, include: { testCases: true } });
    const frozen = gradingSnapshotFor(exercise, { engineVersion: "0.27.5", descriptor: manifest.descriptor });
    await db.submission.createMany({ data: people.map(({ id }) => ({ userId: id, materialId, sourceMaterialId: materialId, courseId: ids.course, classId: ids.class1,
      gradingRevision: 1, language: "PYTHON", timeLimitMs: 1000, memoryLimitMb: 128, code: "fixture:correct", totalCount: 2, passedCount: 2, score: 100, status: "PASSED", gradedAt: new Date(),
      ...frozen.submission, executionQueue: runtimeQueueName("official", manifest.descriptor), engineVersion: nativeRuntimeVersion(manifest.descriptor),
      problemTitle: "Fixture", courseTitle: "Fixture", moduleTitle: "Fixture", lectureTitle: "Fixture", modulePosition: 1, lecturePosition: 1, problemPosition: 2 })) as never });
    return materialId;
  }
  it("starts no repair for a grader that a deployment replaces, and starts it again afterwards", async () => {
    const materialId = await classToRepair("Repair during a deployment", 3);
    const regrades = new RegradeService(db, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), new AuditService(), config as never);
    const plan = () => regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
    const dispatch = vi.fn(async () => undefined), start = (runId: string) => regrades.startRegrade(identity("manager"), { runId }, dispatch);
    const saved = (regradeRunId: string) => db.submission.count({ where: { regradeRunId } });
    const run = (id: string) => db.platformOperationRun.findUniqueOrThrow({ where: { id } });
    // What check-native-queues.sh does before it stops the grader.
    const withdraw = () => rm(manifestPath), publish = () => writeFile(manifestPath, JSON.stringify(manifest));
    try {
      const { runId } = await plan();
      await withdraw();
      await expect(start(runId)).rejects.toMatchObject({ code: "GRADING_UNAVAILABLE" });
      expect(await saved(runId)).toBe(0); expect(dispatch).not.toHaveBeenCalled();
      // Not started, so the same confirmation works as soon as the new grader is there.
      expect(await run(runId)).toMatchObject({ status: "PLANNING", startedAt: null, failureReason: null });
      await publish();
      // The deployment comes between the first hundred repairs and the last one.
      const retain = NativeAdmission.prototype.retain; let asked = 0;
      const between = vi.spyOn(NativeAdmission.prototype, "retain").mockImplementation(async function (this: NativeAdmission, ...args) {
        if (++asked === 2) await withdraw();
        return retain.apply(this, args);
      });
      try { await start(runId); } finally { between.mockRestore(); }
      expect(await saved(runId)).toBe(100); expect(dispatch).toHaveBeenCalledTimes(100);
      expect(await run(runId)).toMatchObject({ status: "RUNNING", plannedCount: 100, studentCount: 100, dispatchedCount: 100 });
      // The run ends with what it has, and the last student is still offered.
      await publish();
      await db.submission.updateMany({ where: { regradeRunId: runId }, data: { status: "PASSED", gradedAt: new Date() } });
      const runner = new RegradeRunner(db);
      for (const { id } of await db.submission.findMany({ where: { regradeRunId: runId }, select: { id: true } })) await runner.account({ runId, submissionId: id, requestId: null });
      expect(await run(runId)).toMatchObject({ status: "COMPLETED", completedCount: 100, failedCount: 0 });
      expect((await plan()).plannedCount).toBe(1);
    } finally { await publish(); await regrades.onModuleDestroy(); }
  }, 60_000);
  it("starts a repair once: not twice, not half, and not for a student who is being graded", async () => {
    const materialId = await classToRepair("Repair confirmed twice", 4, 3), audit = new AuditService();
    const regrades = new RegradeService(db, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), audit, config as never);
    const plan = () => regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
    const dispatch = vi.fn(async () => undefined), start = (runId: string) => regrades.startRegrade(identity("manager"), { runId }, dispatch);
    const run = (id: string) => db.platformOperationRun.findUniqueOrThrow({ where: { id } });
    try {
      const { runId } = await plan();
      // The audit cannot be written: nothing has started, and nothing is held.
      const write = vi.spyOn(audit, "write").mockRejectedValueOnce(new Error("audit unavailable"));
      await expect(start(runId)).rejects.toThrow("audit unavailable"); write.mockRestore();
      expect(await run(runId)).toMatchObject({ status: "PLANNING", startedAt: null });
      expect(await db.submission.count({ where: { regradeRunId: runId } })).toBe(0);
      // Two people, or two clicks, in the same moment.
      const answers = await Promise.allSettled([start(runId), start(runId), start(runId)]);
      expect(answers.filter(answer => answer.status === "fulfilled")).toHaveLength(1);
      for (const answer of answers) if (answer.status === "rejected") expect(answer.reason).toMatchObject({ code: "OPERATION_RUN_NOT_PENDING" });
      expect(dispatch).toHaveBeenCalledTimes(3);
      expect(await run(runId)).toMatchObject({ status: "RUNNING", plannedCount: 3, dispatchedCount: 3 });
      expect(await db.auditLog.count({ where: { action: "platform.regrade.started", targetId: materialId } })).toBe(1);
      const runner = new RegradeRunner(db), repaired = await db.submission.findMany({ where: { regradeRunId: runId }, select: { id: true } });
      await db.submission.updateMany({ where: { regradeRunId: runId }, data: { status: "PASSED", gradedAt: new Date() } });
      for (const { id } of repaired) await runner.account({ runId, submissionId: id, requestId: null });
      expect(await run(runId)).toMatchObject({ status: "COMPLETED", completedCount: 3 });

      // One of them submits again before the next repair is confirmed.
      await db.programmingExercise.update({ where: { materialId }, data: { gradingRevision: 3 } });
      manifest.eligibility.push({ ...manifest.eligibility[0]!, materialId, gradingRevision: 3 }); await writeFile(manifestPath, JSON.stringify(manifest));
      const next = await plan(); expect(next.plannedCount).toBe(3);
      const { id: _, regradeRunId: __, regradeCountedAt: ___, gradedAt: ____, createdAt: _____, ...again } = await db.submission.findUniqueOrThrow({ where: { id: repaired[0]!.id } });
      await db.submission.create({ data: { ...again, status: "QUEUED", gradingRevision: 3 } as never });
      await start(next.runId);
      expect(await run(next.runId)).toMatchObject({ status: "RUNNING", plannedCount: 2, dispatchedCount: 2 });

      // Nobody can be repaired once the exercise has no tests: the run ends.
      await db.submission.updateMany({ where: { materialId, status: "QUEUED" }, data: { status: "PASSED", gradedAt: new Date() } });
      await db.platformOperationRun.update({ where: { id: next.runId }, data: { status: "COMPLETED" } });
      await db.programmingExercise.update({ where: { materialId }, data: { gradingRevision: 4, testCases: { deleteMany: {} } } });
      const empty = await plan(); await start(empty.runId);
      expect(await run(empty.runId)).toMatchObject({ status: "COMPLETED", plannedCount: 0, dispatchedCount: 0 });
    } finally { await regrades.onModuleDestroy(); }
  });
  it("repairs nobody who submits while the repair is being confirmed", async () => {
    const materialId = await classToRepair("Repair while a class submits", 5, 5), audit = new AuditService();
    const regrades = new RegradeService(db, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), audit, config as never);
    const run = (id: string) => db.platformOperationRun.findUniqueOrThrow({ where: { id } });
    const originals = await db.submission.findMany({ where: { materialId }, orderBy: { userId: "asc" } });
    // One of them is the student who can really sign in.
    await db.submission.update({ where: { id: originals[0]!.id }, data: { userId: ids.student } });
    const [, second, third] = originals.map(row => row.userId);
    // What SubmissionService does: hold the exercise, then save.
    const save = async (tx: Prisma.TransactionClient, userId: string, status: "QUEUED" | "PASSED") => {
      await tx.$queryRaw`SELECT id FROM materials WHERE id = ${materialId}::uuid FOR SHARE`;
      const { id: _, regradeRunId: __, regradeCountedAt: ___, createdAt: ____, ...row } = originals[0]!;
      await tx.submission.create({ data: { ...row, userId, code: "fixture:newer", gradingRevision: 2, status, gradedAt: status === "PASSED" ? new Date() : null } as never });
    };
    try {
      const { runId } = await regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
      // The second submits and is graded just after the list of students was read.
      const list = (regrades as unknown as { staleFor: (...args: unknown[]) => Promise<unknown> }).staleFor;
      vi.spyOn(regrades as unknown as { staleFor: typeof list }, "staleFor").mockImplementationOnce(async (...args) => {
        const rows = await list.apply(regrades, args); await db.$transaction(tx => save(tx, second!, "PASSED")); return rows;
      });
      // The third is being saved at that moment, and is not visible yet.
      let saved = () => {}, saving = () => {};
      const began = new Promise<void>(resolve => { saving = resolve; }), release = new Promise<void>(resolve => { saved = resolve; });
      const pending = db.$transaction(async tx => { await save(tx, third!, "QUEUED"); saving(); await release; });
      await began; setTimeout(saved, 400);
      // The first clicks Submit after the repair has begun.
      const write = audit.write.bind(audit); let late: Promise<unknown> | undefined;
      vi.spyOn(audit, "write").mockImplementationOnce(async (...args) => {
        late = submissions.submit(identity("student"), { academyId: ids.academy, materialId, classId: ids.class1, code: "fixture:newer" }).then(() => "saved", error => error.code);
        await Promise.race([late, delay(400)]); return write(...args);
      });
      await regrades.startRegrade(identity("manager"), { runId }, async () => undefined); await pending;
      const repairs = await db.submission.findMany({ where: { regradeRunId: runId } });
      expect(await late).toBe("SUBMISSION_IN_FLIGHT");
      expect(repairs.map(row => row.userId).sort()).toEqual([ids.student, ...originals.slice(3).map(row => row.userId)].sort());
      expect(repairs.every(row => row.code === "fixture:correct")).toBe(true);
      expect(await run(runId)).toMatchObject({ status: "RUNNING", plannedCount: 3, studentCount: 3, dispatchedCount: 3 });
    } finally { vi.restoreAllMocks(); await regrades.onModuleDestroy(); }
  });
  it("frees the exercise when the last write of a repair is lost", async () => {
    const materialId = await classToRepair("Repair with a lost write", 6, 2);
    // Every write outside a transaction is lost.
    const failing = new Proxy(db, { get: (target, key) => key !== "platformOperationRun" ? Reflect.get(target, key) : new Proxy(target.platformOperationRun, {
      get: (runs, name) => name === "update" ? async () => { throw new Error("connection lost"); } : Reflect.get(runs, name) }) });
    const services = [db, failing].map(client => new RegradeService(client, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), new AuditService(), config as never));
    const [regrades, broken] = services as [RegradeService, RegradeService], dispatch = vi.fn(async () => undefined);
    const plan = () => regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
    const run = (id: string) => db.platformOperationRun.findUniqueOrThrow({ where: { id } });
    const board = async () => (await regrades.staleProblems(identity("manager"), { academyId: ids.academy })).rows.find(row => row.materialId === materialId)?.inFlightRunId;
    const cases = await db.exerciseTestCase.findMany({ where: { exerciseMaterialId: materialId } });
    try {
      await db.exerciseTestCase.deleteMany({ where: { exerciseMaterialId: materialId } });
      const empty = await plan(); await broken.startRegrade(identity("manager"), { runId: empty.runId }, dispatch);
      expect(await run(empty.runId)).toMatchObject({ status: "COMPLETED", plannedCount: 0, dispatchedCount: 0 });
      await db.exerciseTestCase.createMany({ data: cases });

      // An API that stops halfway leaves a run that waits for repairs nobody will write.
      const { runId } = await plan(); await regrades.startRegrade(identity("manager"), { runId }, dispatch);
      await db.platformOperationRun.update({ where: { id: runId }, data: { plannedCount: 5, startedAt: new Date(Date.now() - 11 * 60_000) } });
      // Two repairs still wait, so it is alive.
      expect(await board()).toBe(runId);
      await expect(plan()).rejects.toMatchObject({ code: "OPERATION_PLAN_EMPTY" });
      await db.submission.updateMany({ where: { regradeRunId: runId }, data: { status: "PASSED", gradedAt: new Date() } });
      await db.programmingExercise.update({ where: { materialId }, data: { gradingRevision: 3 } });
      expect(await board()).toBeNull();
      expect((await plan()).plannedCount).toBe(2);
      expect(await run(runId)).toMatchObject({ status: "FAILED", failureReason: "RUN_LOST" });
    } finally { await Promise.all(services.map(service => service.onModuleDestroy())); }
  });
  it("costs the same few statements for one student as for a hundred", async () => {
    let statements = 0;
    const counted = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl! }), log: [{ emit: "event", level: "query" }] });
    counted.$on("query", () => { statements += 1; });
    const regrades = new RegradeService(counted as never, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), new AuditService(), config as never);
    const cost = async (students: number, position: number) => {
      const materialId = await classToRepair(`Repair of ${students}`, position, students);
      const { runId } = await regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
      statements = 0; const began = performance.now();
      await regrades.startRegrade(identity("manager"), { runId }, async () => undefined);
      console.log(`repair of ${students}: ${statements} statements, ${Math.round(performance.now() - began)} ms`);
      // Every repair has the whole test, field for field.
      const exercise = await db.programmingExercise.findUniqueOrThrow({ where: { materialId }, include: { testCases: { orderBy: { position: "asc" } } } });
      const expected = gradingSnapshotFor(exercise, { engineVersion: "0.27.5", descriptor: manifest.descriptor }).cases;
      const saved = await db.submission.findMany({ where: { regradeRunId: runId }, select: { gradingCases: { orderBy: { position: "asc" }, omit: { id: true, submissionId: true } } } });
      expect(saved).toHaveLength(students); for (const { gradingCases } of saved) expect(gradingCases).toEqual(expected);
      return statements;
    };
    try {
      const one = await cost(1, 7), hundred = await cost(100, 8);
      expect(hundred - one).toBeLessThanOrEqual(1); expect(hundred).toBeLessThanOrEqual(35);
    } finally { await regrades.onModuleDestroy(); await counted.$disconnect(); }
  });
  it("never repairs one class by two sets of rules, and says so when the exercise changes", async () => {
    const materialId = await classToRepair("Repair of a changing exercise", 10), runner = new RegradeRunner(db);
    const regrades = new RegradeService(db, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), new AuditService(), config as never);
    const plan = () => regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
    const dispatch = vi.fn(async () => undefined), start = (runId: string) => regrades.startRegrade(identity("manager"), { runId }, dispatch);
    const run = (id: string) => db.platformOperationRun.findUniqueOrThrow({ where: { id } });
    const edit = async () => {
      const { gradingRevision } = await db.programmingExercise.update({ where: { materialId }, data: { gradingRevision: { increment: 1 } } });
      manifest.eligibility.push({ ...manifest.eligibility[0]!, materialId, gradingRevision }); await writeFile(manifestPath, JSON.stringify(manifest));
    };
    const finish = async (runId: string) => {
      const repairs = await db.submission.findMany({ where: { regradeRunId: runId, status: "QUEUED" }, select: { id: true } });
      await db.submission.updateMany({ where: { regradeRunId: runId, status: "QUEUED" }, data: { status: "PASSED", gradedAt: new Date() } });
      for (const { id } of repairs) await runner.account({ runId, submissionId: id, requestId: null });
    };
    try {
      // An author saves between the first hundred repairs and the last one.
      const { runId } = await plan(), transact = db.$transaction.bind(db) as (...args: unknown[]) => Promise<unknown>; let parts = 0;
      const between = vi.spyOn(db, "$transaction").mockImplementation((async (...args: unknown[]) => { if (++parts === 2) await edit(); return transact(...args); }) as never);
      try { await expect(start(runId)).rejects.toMatchObject({ code: "SAMPLE_CHECK_STALE" }); } finally { between.mockRestore(); }
      expect(dispatch).not.toHaveBeenCalled();
      expect(await db.submission.groupBy({ by: ["status"], where: { regradeRunId: runId }, _count: true })).toEqual([{ status: "CANCELLED", _count: 100 }]);
      expect(await run(runId)).toMatchObject({ status: "FAILED", failureReason: "EXERCISE_CHANGED", completedCount: 0 });
      // Or just before the first one: nothing is written, and the exercise is free again.
      const early = await plan(); parts = 1;
      const before = vi.spyOn(db, "$transaction").mockImplementation((async (...args: unknown[]) => { if (++parts === 2) await edit(); return transact(...args); }) as never);
      try { await expect(start(early.runId)).rejects.toMatchObject({ code: "SAMPLE_CHECK_STALE" }); } finally { before.mockRestore(); }
      expect(await run(early.runId)).toMatchObject({ status: "FAILED", failureReason: "EXERCISE_CHANGED" });
      expect(await db.submission.count({ where: { regradeRunId: early.runId } })).toBe(0);
      // Everybody can be repaired again at once, all by the new rules.
      const again = await plan(); expect(again.plannedCount).toBe(101);
      await start(again.runId);
      expect(await db.submission.groupBy({ by: ["gradingRevision"], where: { regradeRunId: again.runId }, _count: true })).toEqual([{ gradingRevision: 4, _count: 101 }]);
      // The author saves once more while the repairs still wait for the grader.
      await edit(); await finish(again.runId);
      expect(await run(again.runId)).toMatchObject({ status: "FAILED", failureReason: "EXERCISE_CHANGED", completedCount: 101, failedCount: 0 });
      const last = await plan(); expect(last.plannedCount).toBe(101);
      await start(last.runId); await finish(last.runId);
      expect(await run(last.runId)).toMatchObject({ status: "COMPLETED", failureReason: null, completedCount: 101 });
    } finally { await regrades.onModuleDestroy(); }
  }, 60_000);
  it("rejects a different revision even if the number of students has not changed", async () => {
    const materialId = await classToRepair("Changed after preview", 11, 2);
    const regrades = new RegradeService(db, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), new AuditService(), config as never);
    const plan = () => regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
    const dispatch = vi.fn(async () => undefined);
    try {
      const { runId } = await plan();
      await db.programmingExercise.update({ where: { materialId }, data: { gradingRevision: 3 } });
      await expect(regrades.startRegrade(identity("manager"), { runId }, dispatch)).rejects.toMatchObject({ code: "SAMPLE_CHECK_STALE" });
      expect(await db.platformOperationRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
        status: "FAILED", failureReason: "EXERCISE_CHANGED", plannedRevision: 2, dispatchedCount: 0,
      });
      expect(await plan()).toMatchObject({ currentRevision: 3, studentCount: 2 });
      expect(dispatch).not.toHaveBeenCalled();
    } finally { await regrades.onModuleDestroy(); }
  });

  it.each([
    [101, 12, "OPERATION_PLAN_CHANGED"],
    [2001, 13, "OPERATION_PLAN_TOO_LARGE"],
  ] as const)("rechecks a one-student plan when %i students now need repairs", async (size, position, code) => {
    const materialId = await classToRepair("More students " + size, position, size);
    const regrades = new RegradeService(db, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), new AuditService(), config as never);
    const dispatch = vi.fn(async () => undefined);
    try {
      const first = await db.submission.findFirstOrThrow({ where: { materialId } });
      const others = { materialId, id: { not: first.id } };
      await db.submission.updateMany({ where: others, data: { status: "RUNNING" } });
      const preview = await regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
      expect(preview.studentCount).toBe(1);
      await db.submission.updateMany({ where: others, data: { status: "FAILED" } });
      await expect(regrades.startRegrade(identity("manager"), { runId: preview.runId }, dispatch)).rejects.toMatchObject({ code });
      expect(await db.submission.count({ where: { regradeRunId: preview.runId } })).toBe(0);
      expect(await db.platformOperationRun.findUniqueOrThrow({ where: { id: preview.runId } })).toMatchObject({ status: "FAILED", failureReason: code });
      expect(dispatch).not.toHaveBeenCalled();
    } finally { await regrades.onModuleDestroy(); }
  }, 60_000);

  it.each(["edit", "crash"])("holds incomplete repairs through a recovery sweep and releases the class after an API %s", async (fault) => {
    const materialId = await classToRepair("Incomplete preparation " + fault, fault === "edit" ? 14 : 15);
    const regrades = new RegradeService(db, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), new AuditService(), config as never);
    const plan = () => regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
    const dispatch = vi.fn(async () => undefined);
    const live = queue.forRuntime(manifest.descriptor);
    const native = new RuntimeRecovery(db, live), compatibility = new RuntimeRecovery(db, queue);
    const enqueue = vi.spyOn(live, "enqueueRegrade"), legacyEnqueue = vi.spyOn(queue, "enqueueRegrade");
    const transact = db.$transaction.bind(db) as (...args: unknown[]) => Promise<unknown>;
    try {
      // One run can include both native and historical Python submissions.
      await db.$executeRaw`UPDATE submissions SET execution_runtime_snapshot = NULL, engine_version = '0.27.5'
        WHERE id IN (SELECT id FROM submissions WHERE material_id = ${materialId}::uuid LIMIT 50)`;
      const { runId } = await plan();
      let parts = 0;
      const between = vi.spyOn(db, "$transaction").mockImplementation((async (...args: unknown[]) => {
        if (++parts === 2) {
          await db.submission.updateMany({ where: { regradeRunId: runId }, data: { createdAt: new Date(Date.now() - 61_000) } });
          await Promise.all([native.sweep(), compatibility.sweep()]);
          // Even an early delivery on either lane must fail to claim a row.
          const row = await db.submission.findFirstOrThrow({ where: { regradeRunId: runId, executionQueue: runtimeQueueName("regrade", manifest.descriptor) } });
          await new RegradeRunner(db, grading).run({ runId, submissionId: row.id, requestId: null });
          await grading.grade(row.id, async () => undefined);
          if (fault === "edit") {
            await db.programmingExercise.update({ where: { materialId }, data: { gradingRevision: 3 } });
          } else {
            // The API disappears. Two sweepers see the expired run, then the
            // original API comes back too late to commit its last batch.
            await db.platformOperationRun.update({ where: { id: runId }, data: { preparingUntil: new Date(0) } });
            await Promise.all([native.sweep(), compatibility.sweep()]);
          }
        }
        return transact(...args);
      }) as never);
      try {
        await expect(regrades.startRegrade(identity("manager"), { runId }, dispatch)).rejects.toMatchObject({
          code: fault === "edit" ? "SAMPLE_CHECK_STALE" : "OPERATION_RUN_NOT_PENDING",
        });
      } finally { between.mockRestore(); }
      expect(dispatch).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalledWith(expect.objectContaining({ runId }));
      expect(legacyEnqueue).not.toHaveBeenCalledWith(expect.objectContaining({ runId }));
      expect(await db.platformOperationRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
        status: "FAILED", preparingUntil: null, completedCount: 0, failureReason: fault === "edit" ? "EXERCISE_CHANGED" : "RUN_LOST",
      });
      expect(await db.submission.groupBy({ by: ["status", "executionAttempt"], where: { regradeRunId: runId }, _count: true }))
        .toEqual([{ status: "CANCELLED", executionAttempt: 0, _count: 100 }]);
      expect(await db.pointAward.count({ where: { materialId } })).toBe(0);
      expect(await db.studentExerciseProgress.count({ where: { materialId } })).toBe(0);
      expect((await plan()).studentCount).toBe(101);
    } finally { vi.restoreAllMocks(); await regrades.onModuleDestroy(); }
  }, 60_000);
  it("repairs a quiz, and only answers that are still a choice", async () => {
    const materialId = await classToRepair("Repair of a quiz", 9, 3);
    const quiz = { multiple: false, choices: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correctChoiceId: "b", explanation: "" };
    await db.programmingExercise.update({ where: { materialId }, data: { quiz, testCases: { deleteMany: {} } } });
    const originals = await db.submission.findMany({ where: { materialId }, orderBy: { userId: "asc" } });
    for (const [index, code] of ["a", "b", "gone"].entries())
      await db.$executeRaw`UPDATE submissions SET code = ${code}, execution_runtime_snapshot = NULL, engine_version = '0.27.5' WHERE id = ${originals[index]!.id}::uuid`;
    const regrades = new RegradeService(db, new PlatformAccessService(db), new AcademyAccessService(db, new SupportGrantResolver(db)), new AuditService(), config as never);
    try {
      const { runId } = await regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
      const jobs: string[] = [];
      await regrades.startRegrade(identity("manager"), { runId }, async job => { jobs.push(job.submissionId); });
      expect(jobs).toHaveLength(2);
      for (const submissionId of jobs) await new RegradeRunner(db, grading).run({ runId, submissionId, requestId: null });
      const repaired = await db.submission.findMany({ where: { regradeRunId: runId }, orderBy: { code: "asc" }, include: { gradingCases: true } });
      expect(repaired.map(row => [row.code, row.status, row.totalCount, row.gradingCases.length])).toEqual([["a", "FAILED", 1, 0], ["b", "PASSED", 1, 0]]);
      expect(repaired[0]!.quizSnapshot).toMatchObject({ title: "Repair of a quiz", definition: { correctChoiceId: "b" } });
      expect(await db.platformOperationRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ status: "COMPLETED", plannedCount: 2, completedCount: 2 });
    } finally { await regrades.onModuleDestroy(); }
  });
  it("review regression: persists all 101 native repairs during an owned Redis outage and recovers exactly once", async () => {
    if (!worker) worker = await boot();
    const materialId = await classToRepair("Repair outage fixture", 2);
    const limited = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl, DATABASE_POOL_MAX: 1 }) as never);
    const access = new AcademyAccessService(limited, new SupportGrantResolver(limited));
    const regrades = new RegradeService(limited, new PlatformAccessService(limited), access, new AuditService(), config as never);
    const endpoint = process.env.COVE_NATIVE_TEST_DOCKER_ENDPOINT;
    const container = process.env.COVE_NATIVE_TEST_REDIS_CONTAINER;
    const fixtureId = process.env.COVE_NATIVE_FIXTURE_ID;
    if (!endpoint?.startsWith("unix:///") || !fixtureId || container !== `cove-native-app-redis-${fixtureId}`) throw new Error("Owned local fixture Redis required");
    const docker = (args: string[]) => promisify(execFile)("docker", ["--host", endpoint, ...args]);
    expect((await docker(["inspect", "-f", '{{index .Config.Labels "cove.native.task2"}}', container])).stdout.trim()).toBe(fixtureId);
    let paused = false;
    try {
      const plan = await regrades.planRegrade(identity("manager"), { academyId: ids.academy, materialId }, { requestId: randomUUID() });
      expect(plan.plannedCount).toBe(101);
      await docker(["pause", container]); paused = true;
      const dispatch = vi.fn((job, descriptor) => queue.enqueueRegrade(job, descriptor));
      // No Redis responses are possible here, including readiness. The complete DB intent must still commit.
      await regrades.startRegrade(identity("manager"), { runId: plan.runId }, dispatch);
      const pending = await limited.submission.findMany({ where: { regradeRunId: plan.runId } });
      expect(pending.length).toBe(101); expect(new Set(pending.map(row => row.userId)).size).toBe(101);
      expect(pending.every(row => row.status === "QUEUED" && row.executionQueue === runtimeQueueName("regrade", manifest.descriptor))).toBe(true);
      expect(await limited.platformOperationRun.findUniqueOrThrow({ where: { id: plan.runId } })).toMatchObject({ status: "RUNNING", plannedCount: 101, dispatchedCount: 101, completedCount: 0, failedCount: 0 });
      expect(dispatch).toHaveBeenCalledTimes(1);
      await docker(["unpause", container]); paused = false;
      await db.submission.updateMany({ where: { regradeRunId: plan.runId }, data: { createdAt: new Date(Date.now() - 40_000) } });
      const recovery = new RuntimeRecovery(db, queue.forRuntime(manifest.descriptor));
      const settled = await until(async () => { await recovery.sweep(); return db.platformOperationRun.findUniqueOrThrow({ where: { id: plan.runId } }); }, run => run.status === "COMPLETED", 60_000);
      expect(settled).toMatchObject({ plannedCount: 101, dispatchedCount: 101, completedCount: 101, failedCount: 0 });
      await new RegradeRunner(db, grading).run({ runId: plan.runId, submissionId: pending[0]!.id, requestId: null });
      await recovery.sweep();
      expect((await db.platformOperationRun.findUniqueOrThrow({ where: { id: plan.runId } })).completedCount).toBe(101);
      expect(await db.submission.count({ where: { regradeRunId: plan.runId } })).toBe(101);
      expect(await db.pointAward.count({ where: { materialId, reason: "EXERCISE_SOLVED" } })).toBe(101);
      expect(await db.studentExerciseProgress.count({ where: { materialId, status: "SOLVED", attemptCount: 0 } })).toBe(101);
    } finally {
      if (paused) await docker(["unpause", container]);
      await regrades.onModuleDestroy(); await limited.$disconnect();
    }
  }, 90_000);

});
