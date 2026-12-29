import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import type { PrismaService } from "../database/prisma.service.js";
import { RuntimeRecovery } from "./runtime-recovery.js";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NativeAdmission, frozenNativeDescriptor, loadNativeManifest } from "./native-admission.js";
import { NativeJobGate, nativeBackgroundCapable } from "./native-job-gate.js";
import { nativeWorkerEnvironmentSchema } from "./native-worker.js";
import { gradingPolicySnapshotSchema, gradingSnapshotFor, runtimeMismatch } from "./grading-profile.js";
import { practiceSnapshotSchema } from "./practice-snapshot.js";
import { JudgeQueue, RuntimeOfflineBeforeClaim, runtimeQueueName } from "./judge.queue.js";
import { sampleSnapshotFor } from "./sample-check-snapshot.js";
import { gcc, java, manifest as fixture } from "../../../grading-runtime/test/fixtures.js";
import { legacyCaseGrading, nativeReleaseManifestSchema } from "@cove/shared";
import { nativeRuntimeVersion } from "@cove/grading-runtime";

const id = "10000000-0000-4000-8000-000000000001";
const exercise = { gradingMode: "ELICE_STDIO" as const, gradingSemanticVersion: "elice-v1", inputPromptPolicy: "INCLUDE" as const,
  totalTimeLimitMs: 60_000, comparatorTimeLimitMs: 100, continuationPolicy: "CONTINUE_WITHIN_BUDGET" as const,
  exitStatusPolicy: "FAIL_ON_RUNTIME_ERROR" as const, materialMaximumHundredths: 10000, materialScorePolicy: "PROPORTIONAL" as const,
  memoryLimitMb: 128, timeLimitMs: 1000, testCases: [{ ...legacyCaseGrading, visibility: "SAMPLE" as const, input: "", expectedOutput: "ok", label: null }] };
const context = { academyId: id, materialId: id, gradingRevision: 1, context: "live" as const, kind: "official" as const };
let directory: string, path: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "cove-native-contract-")); path = join(directory, "manifest.json");
  await writeFile(path, JSON.stringify({ ...fixture, eligibility: [{ ...context, organizationId: id, kinds: ["official", "staff-practice", "sample", "regrade"], memoryLimitMb: 128, timeLimitMs: 1000, kind: undefined }] }));
});
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

function admission(settings: Record<string, unknown> = {}, ready = 1) {
  const redis = { eval: vi.fn().mockResolvedValue(ready) };
  const config = new ConfigService({ NATIVE_GRADING_ENABLED: true, NATIVE_GRADING_BRIDGE_ACK: "filtered-compatibility-workers-v1", NATIVE_GRADING_MANIFEST: path, ...settings });
  return { config, redis, admission: new NativeAdmission(config, { academy: { findUnique: async () => ({ organizationId: id }) } } as never, { redis: async () => redis } as never) };
}
describe("native admission and immutable contracts", () => {
  it("defaults off and requires bridge acknowledgement and verified lane readiness", async () => {
    expect(await admission({ NATIVE_GRADING_ENABLED: undefined }).admission.select(context, exercise)).toBeNull();
    await expect(admission({ NATIVE_GRADING_BRIDGE_ACK: undefined }).admission.select(context, exercise)).rejects.toThrow("rollout");
    expect(await admission({}, 0).admission.select(context, exercise)).toBeNull();
    expect(await admission().admission.select(context, exercise)).toEqual(fixture.descriptor);
  });
  it.each([
    ["revision", { ...context, gradingRevision: 2 }, exercise],
    ["academy", { ...context, academyId: "20000000-0000-4000-8000-000000000001" }, exercise],
    ["preview", { ...context, context: "preview" as const }, exercise],
    ["memory", context, { ...exercise, memoryLimitMb: 256 }],
    ["higher class", context, { ...exercise, memoryLimitMb: 1024 }],
    ["case override", context, { ...exercise, testCases: [{ ...exercise.testCases[0]!, timeLimitMsOverride: 2000 }] }],
    ["case count", context, { ...exercise, testCases: Array.from({ length: 11 }, () => exercise.testCases[0]!) }],
  ])("keeps uncertified %s on compatibility admission", async (_, candidate, authored) => {
    expect(await admission().admission.select(candidate, authored)).toBeNull();
  });
  it("admits every exercise of a scope within the node's limits, across edits and large tests", async () => {
    const scopePath = join(directory, "scope-manifest.json");
    const academyScope = { organizationId: id, academyId: id, contexts: ["live"], kinds: ["official", "sample"], maxCaseTimeLimitMs: 5000 };
    await writeFile(scopePath, JSON.stringify({ ...fixture, eligibility: [academyScope] }));
    const scoped = admission({ NATIVE_GRADING_MANIFEST: scopePath }).admission;
    const large = { ...exercise, memoryLimitMb: 512, timeLimitMs: 3000,
      testCases: Array.from({ length: 40 }, () => ({ ...exercise.testCases[0]!, input: "1 ".repeat(50_000) })) };
    const anotherMaterial = { ...context, materialId: "30000000-0000-4000-8000-000000000001", gradingRevision: 7 };
    expect(await scoped.select(anotherMaterial, large)).toEqual(fixture.descriptor);
    expect(await scoped.select({ ...anotherMaterial, kind: "sample" }, exercise)).toEqual(fixture.descriptor);
    expect(await scoped.retain(fixture.descriptor, anotherMaterial, large)).toEqual(fixture.descriptor);
    for (const [candidate, authored] of [
      [{ ...anotherMaterial, academyId: "20000000-0000-4000-8000-000000000001" }, exercise],
      [{ ...anotherMaterial, context: "preview" as const }, exercise],
      [{ ...anotherMaterial, kind: "regrade" as const }, exercise],
      [anotherMaterial, { ...exercise, memoryLimitMb: 1024 }],
      [anotherMaterial, { ...exercise, testCases: [{ ...exercise.testCases[0]!, timeLimitMsOverride: 5001 }] }],
      [anotherMaterial, { ...exercise, testCases: [] }],
    ] as const) expect(await scoped.select(candidate, authored)).toBeNull();
    // Without an academy the scope is the organization: any of its academies qualifies.
    const { academyId: _, ...organizationScope } = academyScope;
    await writeFile(scopePath, JSON.stringify({ ...fixture, eligibility: [organizationScope] }));
    const organization = admission({ NATIVE_GRADING_MANIFEST: scopePath }).admission;
    expect(await organization.select({ ...anotherMaterial, academyId: "20000000-0000-4000-8000-000000000001" }, exercise)).toEqual(fixture.descriptor);
    expect(nativeReleaseManifestSchema.safeParse({ ...fixture, eligibility: [{ ...academyScope, contexts: [] }] }).success).toBe(false);
    expect(nativeReleaseManifestSchema.safeParse({ ...fixture, eligibility: [{ ...academyScope, materialId: id }] }).success).toBe(false);
  });
  it("admits every academy of the platform, follows a replaced manifest and falls back while it is missing", async () => {
    const livePath = join(directory, "live-manifest.json");
    const platform = { contexts: ["live", "preview"], kinds: ["official", "staff-practice", "sample", "regrade"], maxCaseTimeLimitMs: 60_000 };
    const live = admission({ NATIVE_GRADING_MANIFEST: livePath }).admission;
    // Before the node has published its manifest, new work stays on compatibility grading.
    expect(await live.select(context, exercise)).toBeNull();
    await writeFile(livePath, JSON.stringify({ ...fixture, eligibility: [platform] }));
    const elsewhere = { ...context, academyId: "20000000-0000-4000-8000-000000000001", materialId: "30000000-0000-4000-8000-000000000001" };
    expect(await live.select(elsewhere, exercise)).toEqual(fixture.descriptor);
    // A node release rewrites the manifest; admission follows its new runtime.
    const next = { ...fixture.descriptor, pythonVersion: "3.12.13" };
    await writeFile(livePath, JSON.stringify({ ...fixture, descriptor: next, eligibility: [platform] }));
    expect(await live.select(elsewhere, exercise)).toEqual(next);
    await rm(livePath);
    expect(await live.select(elsewhere, exercise)).toBeNull();
    expect(nativeReleaseManifestSchema.safeParse({ ...fixture, eligibility: [{ ...platform, academyId: id }] }).success).toBe(false);
  });
  it("loads one immutable bounded manifest and refuses malformed explicit identities", async () => {
    const loaded = await loadNativeManifest(path); expect(Object.isFrozen(loaded.descriptor.comparator)).toBe(true);
    expect(frozenNativeDescriptor(null)).toBeNull(); expect(() => frozenNativeDescriptor({ engine: "pyodide" })).toThrow();
    const overflow = join(directory, "overflow.json"); await writeFile(overflow, " ".repeat(4 * 1024 * 1024 + 1));
    await expect(loadNativeManifest(overflow)).rejects.toThrow("limit");
  });
  it("certifies authored per-case timeouts separately from the unchanged exercise default", async () => {
    const overridePath = join(directory, "case-timeout-manifest.json");
    const manifest = JSON.parse(await readFile(path, "utf8"));
    manifest.eligibility[0].maxCaseTimeLimitMs = 2000;
    await writeFile(overridePath, JSON.stringify(manifest));
    const authored = { ...exercise, testCases: [{ ...exercise.testCases[0]!, timeLimitMsOverride: 2000 }] };
    const certified = admission({ NATIVE_GRADING_MANIFEST: overridePath });
    expect(await certified.admission.select(context, authored)).toEqual(fixture.descriptor);
    expect(gradingSnapshotFor(authored, { engineVersion: "0.27.5", descriptor: fixture.descriptor }).cases[0]!.timeLimitMsOverride).toBe(2000);
    expect(authored.timeLimitMs).toBe(1000);
    expect(await certified.admission.select(context, { ...authored, testCases: [{ ...authored.testCases[0]!, timeLimitMsOverride: 2001 }] })).toBeNull();
    expect(await admission().admission.select(context, authored)).toBeNull();
    expect(await certified.admission.retain(fixture.descriptor, context, authored)).toEqual(fixture.descriptor);
    manifest.eligibility[0].maxCaseTimeLimitMs = 999;
    expect(nativeReleaseManifestSchema.safeParse(manifest).success).toBe(false);
  });
  it("preserves historical v1/v2/v3 and explicit v4 native identity, including legacy practice/sample", () => {
    const historical = gradingSnapshotFor(exercise, { engineVersion: "0.27.5" }).submission.gradingPolicySnapshot!;
    for (const version of [1, 2, 3]) {
      const policy = { ...historical, version, ...(version === 3 ? { semanticVersion: "elice-v2", inputPromptPolicy: "IGNORE" } : {}) };
      expect(gradingPolicySnapshotSchema.safeParse(policy).success).toBe(true);
    }
    const native = gradingSnapshotFor(exercise, { engineVersion: "0.27.5", descriptor: fixture.descriptor });
    expect(native.submission.gradingPolicySnapshot?.version).toBe(4);
    expect(runtimeMismatch(native.submission.gradingPolicySnapshot!, { engine: nativeRuntimeVersion(fixture.descriptor), comparator: `pyodide-${fixture.descriptor.comparator.version}` })).toBeNull();
    const legacy = { ...exercise, gradingMode: "LEGACY_STDIO" as const, gradingSemanticVersion: "legacy-v1", continuationPolicy: "LEGACY_STOP_ON_RESOURCE" as const,
      totalTimeLimitMs: null, comparatorTimeLimitMs: null, materialMaximumHundredths: null, materialScorePolicy: null };
    const snapshot = gradingSnapshotFor(legacy, { engineVersion: "0.27.5", descriptor: fixture.descriptor });
    expect(snapshot.submission.executionRuntimeSnapshot).toEqual(fixture.descriptor);
    expect(practiceSnapshotSchema.parse({ version: 1, gradingRevision: 1, timeLimitMs: 1000, memoryLimitMb: 128, quizSnapshot: null,
      ...snapshot.submission, gradingCases: snapshot.cases }).executionRuntimeSnapshot).toEqual(fixture.descriptor);
    expect(sampleSnapshotFor(legacy, legacy.testCases[0]!, "", "0.27.5", fixture.descriptor)?.executionRuntimeSnapshot).toEqual(fixture.descriptor);
  });
  it("separates every queue and the complete release fingerprint", () => {
    const changed = { ...fixture.descriptor, comparator: { ...fixture.descriptor.comparator, semanticsVersion: "changed" } };
    for (const kind of ["official", "practice", "sample", "regrade"] as const) {
      expect(runtimeQueueName(kind, fixture.descriptor)).toMatch(/-native-v1-[a-f0-9]{64}$/);
      expect(runtimeQueueName(kind, fixture.descriptor)).not.toBe(runtimeQueueName(kind, changed));
      expect(runtimeQueueName(kind)).not.toBe(runtimeQueueName(kind, fixture.descriptor));
    }
  });
});
describe("native node bounds", () => {
  it("reserves official slots while background work waits, without changing authored memory", async () => {
    const gate = new NativeJobGate(fixture.resources);
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
    let background2 = false, official = false;
    const first = gate.run({ memoryMb: 128, lane: "background", engine: "native-java" }, () => held);
    const second = gate.run({ memoryMb: 512, lane: "background", engine: "native-cpython" }, async () => { background2 = true; });
    await gate.run({ memoryMb: 512, lane: "official", engine: "native-cpython" }, async () => { official = true; });
    expect(official).toBe(true); expect(background2).toBe(false);
    release(); await Promise.all([first, second]); expect(background2).toBe(true);
    await expect(gate.run({ memoryMb: 1024, lane: "official", engine: "native-java" }, async () => undefined)).rejects.toThrow("capacity");
    await expect(gate.run({ memoryMb: NaN, lane: "official", engine: "native-cpython" }, async () => undefined)).rejects.toThrow("capacity");
  });
  it("gives a waiting Run the next free slot ahead of newer submissions", async () => {
    const gate = new NativeJobGate(fixture.resources);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const order: string[] = [];
    const first = gate.run({ memoryMb: 512, lane: "official", engine: "native-cpython" }, () => held);
    const second = gate.run({ memoryMb: 512, lane: "official", engine: "native-cpython" }, async () => {});
    const run = gate.run({ memoryMb: 512, lane: "background", engine: "native-java" }, async () => { order.push("run"); });
    const later = gate.run({ memoryMb: 512, lane: "official", engine: "native-cpython" }, async () => { order.push("submit"); });
    await second;
    release();
    await Promise.all([first, run, later]);
    expect(order).toEqual(["run", "submit"]);
  });
  it("rejects waiting jobs on shutdown and lets active jobs finish", async () => {
    const gate = new NativeJobGate(fixture.resources);
    const active = gate.run({ memoryMb: 512, lane: "background", engine: "native-cpython" }, async () => 1);
    const waiting = gate.run({ memoryMb: 512, lane: "background", engine: "native-cpython" }, async () => 2);
    gate.stop();
    await expect(waiting).rejects.toThrow("draining");
    await expect(active).resolves.toBe(1);
    await expect(gate.run({ memoryMb: 512, lane: "official", engine: "native-cpython" }, async () => 3)).rejects.toThrow("draining");
  });
  it("does not consume background work when a node cannot support the maximum classroom class", () => {
    expect(nativeBackgroundCapable(fixture.resources)).toBe(true);
    expect(nativeBackgroundCapable({ ...fixture.resources, officialReservedSlots: 2 })).toBe(false);
    expect(() => new NativeJobGate({ ...fixture.resources, maxCaseMemoryMb: 128 })).toThrow("512");
  });
  it("validates focused worker secrets and fleet pool arithmetic", () => {
    const env = { JUDGE_RUNTIME_FAMILY: "native", NATIVE_GRADING_MANIFEST: "/manifest.json", NATIVE_GRADING_SOCKET: "/launcher.sock",
      DATABASE_URL: "postgresql://fixture@127.0.0.1/fixture", REDIS_URL: "redis://127.0.0.1", DATABASE_CONNECTION_BUDGET: 10,
      DATABASE_API_POOL_BUDGET: 4, DATABASE_OPERATIONAL_RESERVE: 2, JUDGE_FLEET_WORKER_COUNT: 2 };
    expect(nativeWorkerEnvironmentSchema.safeParse(env).success).toBe(true);
    expect(nativeWorkerEnvironmentSchema.safeParse({ ...env, DATABASE_POOL_MAX: 3 }).success).toBe(false);
    expect(nativeWorkerEnvironmentSchema.safeParse({ ...env, JUDGE_RUNTIME_FAMILY: "pyodide" }).success).toBe(false);
  });
});

describe("a language without its runtime", () => {
  it("refuses a release that offers C or C++ without a compiler, or Java without its runtime", async () => {
    const scope = (languages: string[]) => ({ contexts: ["live"], kinds: ["official"], languages, maxCaseTimeLimitMs: 5000 });
    const load = async (value: object) => { const file = join(directory, "language.json"); await writeFile(file, JSON.stringify({ ...fixture, schemaVersion: 2, ...value })); return loadNativeManifest(file); };
    for (const languages of [["PYTHON", "C", "CPP"], ["C"], ["CPP"]]) {
      await expect(load({ eligibility: [scope(languages)] })).rejects.toThrow("C and C++ eligibility requires a GCC descriptor");
      expect((await load({ gcc, eligibility: [scope(languages)] })).gcc).toEqual(gcc);
    }
    await expect(load({ gcc, eligibility: [scope(["JAVA"])] })).rejects.toThrow("Java eligibility requires a Java descriptor");
    expect((await load({ eligibility: [scope(["PYTHON"])] })).gcc).toBeUndefined();
  });
});

describe("Java admission and recovery", () => {
  const project = { ...exercise, language: "JAVA" as const };
  const scope = { contexts: ["live"], kinds: ["official", "run", "sample"], languages: ["JAVA", "PYTHON"], maxCaseTimeLimitMs: 5000 };
  const release = { ...fixture, schemaVersion: 2, gcc, java, eligibility: [scope] };
  it("admits Java in multiple academies with an explicit global scope", async () => {
    const file = join(directory, "java-global.json");
    await writeFile(file, JSON.stringify(release));
    const live = admission({ NATIVE_GRADING_MANIFEST: file }).admission;
    for (const academyId of [id, "20000000-0000-4000-8000-000000000001"]) {
      for (const kind of ["official", "run", "sample"] as const) {
        expect(await live.select({ ...context, academyId, kind }, project)).toEqual(java);
      }
    }
  });
  it("restricts Java to the pilot while keeping the existing languages available", async () => {
    const file = join(directory, "java-pilot.json");
    const other = "20000000-0000-4000-8000-000000000001";
    const base = { ...scope, languages: ["PYTHON", "C", "CPP"] };
    const pilot = { ...scope, languages: ["JAVA"], organizationId: id, academyId: id };
    await writeFile(file, JSON.stringify({ ...release, eligibility: [base, pilot] }));
    const live = admission({ NATIVE_GRADING_MANIFEST: file }).admission;
    const outside = { ...context, academyId: other };
    for (const kind of ["official", "run", "sample"] as const) {
      expect(await live.select({ ...context, kind }, project)).toEqual(java);
      await expect(live.select({ ...outside, kind }, project)).rejects.toThrow("Java grading is unavailable");
    }
    for (const language of ["PYTHON", "C", "CPP"] as const) {
      expect(await live.select(outside, { ...exercise, language })).toEqual(language === "PYTHON" ? fixture.descriptor : gcc);
    }
    const wrongOrg = join(directory, "wrong-organization.json");
    await writeFile(wrongOrg, JSON.stringify({ ...release, eligibility: [{ ...pilot, organizationId: other }] }));
    await expect(admission({ NATIVE_GRADING_MANIFEST: wrongOrg }).admission.select(context, project))
      .rejects.toThrow("Java grading is unavailable");
  });
  it("requires explicit eligibility and matching node identity", async () => {
    await expect(admission().admission.select(context, project)).rejects.toThrow("Java grading is unavailable");
    for (const invalid of [{ java: undefined }, { gcc: undefined }, { java: { ...java, architecture: "amd64" } },
      { java: { ...java, release: 17 } }]) {
      expect(nativeReleaseManifestSchema.safeParse({ ...release, ...invalid }).success).toBe(false);
    }
    for (const kind of ["official", "practice", "sample", "regrade"] as const) {
      expect(runtimeQueueName(kind, java)).toMatch(/-native-java-v1-[a-f0-9]{64}$/);
      expect(runtimeQueueName(kind, gcc)).toMatch(/-native-gcc-v1-[a-f0-9]{64}$/);
    }
  });
  it("checks the requested lane and retains only compatible accepted jobs during an outage", async () => {
    const file = join(directory, "java.json");
    await writeFile(file, JSON.stringify(release));
    const { admission: live, redis } = admission({ NATIVE_GRADING_MANIFEST: file });
    expect(await live.select(context, project)).toEqual(java);
    expect(redis.eval.mock.lastCall?.[2]).toMatch(/native-java-v1-.*:official$/);
    expect(await live.select({ ...context, kind: "run" }, project)).toEqual(java);
    expect(redis.eval.mock.lastCall?.[2]).toMatch(/native-java-v1-.*:background$/);
    redis.eval.mockResolvedValueOnce(0);
    await expect(live.select(context, project)).rejects.toThrow("retry");
    expect(await live.retain(java, context, project)).toEqual(java);
    await expect(live.retain({ ...java, treeDigest: "sha256:" + "2".repeat(64) }, context, project)).rejects.toThrow("retained runtime");
    expect(redis.eval).toHaveBeenCalledTimes(3);
    redis.eval.mockRejectedValueOnce(new Error("lost readiness connection"));
    await expect(live.select(context, project)).rejects.toThrow("retry");
    expect(await live.select(context, exercise)).toEqual(fixture.descriptor);
  });
  it.runIf(process.env.COVE_INTEGRATION_REDIS_URL)("keeps a Java job waiting without spending retries until the worker recovers", async () => {
    const queue = new JudgeQueue(process.env.COVE_INTEGRATION_REDIS_URL!, java);
    const submissionId = crypto.randomUUID();
    let offline = true;
    const worker = queue.createWorker(async () => {
      if (offline) {
        await worker.pause(true);
        throw new RuntimeOfflineBeforeClaim();
      }
      return 42;
    }, 1);
    try {
      await worker.waitUntilReady();
      await queue.enqueue(submissionId);
      expect(worker.isRunning()).toBe(false);
      worker.resume();
      await vi.waitFor(async () => {
        expect(worker.isPaused()).toBe(true);
        const job = await queue.queue.getJob(submissionId);
        expect(await job?.getState()).toBe("waiting");
        expect(job?.attemptsMade).toBe(0);
      }, { timeout: 5000 });
      offline = false;
      worker.resume();
      await vi.waitFor(async () => {
        const job = await queue.queue.getJob(submissionId);
        expect(job?.returnvalue).toBe(42);
        expect(job?.attemptsMade).toBe(1);
      }, { timeout: 5000 });
    } finally {
      await worker.close();
      await queue.close();
    }
  }, 15000);
});

it.runIf(process.env.COVE_INTEGRATION_DATABASE_URL && process.env.COVE_INTEGRATION_REDIS_URL && process.env.COVE_NATIVE_FIXTURE_ID)(
  "uses four recovery reads for Python, GCC and Java together", async () => {
    const client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.COVE_INTEGRATION_DATABASE_URL! }),
      log: [{ emit: "event", level: "query" }],
    });
    let statements = 0;
    client.$on("query", () => { statements++; });
    const queue = new JudgeQueue(process.env.COVE_INTEGRATION_REDIS_URL!, fixture.descriptor);
    try {
      const families = [queue, queue.forRuntime(gcc), queue.forRuntime(java)];
      await new RuntimeRecovery(client as unknown as PrismaService, queue, families).sweep();
      expect(statements).toBe(4);
    } finally {
      await queue.close();
      await client.$disconnect();
    }
  },
);

it("re-enqueues lost Java dispatch only when the recorded queue matches the snapshot", async () => {
  const row = { id, status: "QUEUED", executionQueue: runtimeQueueName("official", java), executionRuntimeSnapshot: java };
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    submission: { findMany: vi.fn().mockResolvedValueOnce([row, { ...row, id: "wrong", executionRuntimeSnapshot: gcc }]).mockResolvedValue([]) },
    staffPracticeAttempt: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const queues = [fixture.descriptor, gcc, java].map(descriptor => ({
    descriptor, enqueue: vi.fn(), queue: { getJob: vi.fn() },
  }));
  const families = queues as unknown as JudgeQueue[];
  await new RuntimeRecovery(db as unknown as PrismaService, families[0]!, families).sweep();
  expect(queues[2]!.enqueue).toHaveBeenCalledExactlyOnceWith(id);
  expect(queues[0]!.enqueue).not.toHaveBeenCalled();
  expect(queues[1]!.enqueue).not.toHaveBeenCalled();
});
