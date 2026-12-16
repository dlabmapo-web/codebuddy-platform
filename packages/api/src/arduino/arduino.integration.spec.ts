import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { arduinoProject, starterBundleFor } from '@cove/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../database/prisma.service.js';
import { AcademyAccessService } from '../authorization/academy-access.service.js';
import { SupportGrantResolver } from '../authorization/support-grant.resolver.js';
import { LearningClassContextService } from '../learn/learning-class-context.service.js';
import { arduinoFingerprint } from '../content/exercise-project.js';
import { objectPath, sha } from './runtime.js';
import { AuditService } from '../academies/audit.service.js';
import { ExamService } from '../exam/exam.service.js';
import { SubmissionService } from '../learn/submission.service.js';
import type { SupabaseIdentity } from '../auth/auth.types.js';
import { ArduinoService, scopeSchema, startSchema } from './service.js';

// A worker sharing the disposable DB must never reconcile these simulated jobs.
vi.mock('./runtime.js', async (original) => ({
  ...(await original<typeof import('./runtime.js')>()),
  profile: 'test-only-arduino-integration',
}));

const url = process.env.COVE_INTEGRATION_DATABASE_URL;
describe.skipIf(!url)('Arduino build access and cost on disposable PostgreSQL', () => {
  const academyId = randomUUID(),
    courseId = randomUUID(),
    classId = randomUUID(),
    materialId = randomUUID();
  const person = () => ({ id: randomUUID(), auth: randomUUID(), membership: randomUUID() });
  const owner = person(),
    peer = person(),
    teacher = person();
  const people = [owner, peer, teacher];
  const project = arduinoProject('void setup() {}\nvoid loop() {}');
  const scope = scopeSchema.parse({ academyId, materialId, classId });
  const request = () =>
    startSchema.parse({
      ...scope,
      requestId: randomUUID(),
      code: starterBundleFor(project),
      projectFingerprint: arduinoFingerprint(project),
    });
  const makeClient = () =>
    new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
      log: [{ emit: 'event', level: 'query' }],
    });
  let db: ReturnType<typeof makeClient>;
  let api: ArduinoService;
  let storage: string;
  let sql = 0;
  const queue = { add: vi.fn().mockResolvedValue({}) };
  const pub = { exists: vi.fn().mockResolvedValue(1), publish: vi.fn().mockResolvedValue(0) };

  beforeAll(async () => {
    if (!['127.0.0.1', 'localhost'].includes(new URL(url!).hostname))
      throw Error('Disposable local PostgreSQL required');
    storage = await mkdtemp(join(tmpdir(), 'cove-arduino-service-'));
    vi.stubEnv('ARDUINO_COMPILE_ACADEMIES', academyId);
    vi.stubEnv('ARDUINO_UPLOAD_ACADEMIES', academyId);
    vi.stubEnv('ARDUINO_STORE', storage);
    db = makeClient();
    db.$on('query', () => {
      sql++;
    });
    const prisma = db as unknown as PrismaService;
    api = new ArduinoService(
      prisma,
      new AcademyAccessService(prisma, new SupportGrantResolver(prisma)),
      new LearningClassContextService(prisma),
      new ConfigService(),
    );
    vi.spyOn(api as unknown as { connect(): unknown }, 'connect').mockReturnValue({ queue, pub });
    const org = await db.organization.create({ data: { name: 'Arduino QA', slug: 'sketch-' + academyId } });
    await db.academy.create({
      data: {
        id: academyId,
        organizationId: org.id,
        name: 'Mixed class',
        slug: 'sketch-' + academyId,
        status: 'ACTIVE',
      },
    });
    await db.user.createMany({
      data: people.map((p) => ({
        id: p.id,
        authUserId: p.auth,
        displayName: p.id,
        status: 'ACTIVE' as const,
      })),
    });
    await db.academyMembership.createMany({
      data: people.map((p) => ({
        id: p.membership,
        userId: p.id,
        academyId,
        status: 'ACTIVE' as const,
        role: p === teacher ? ('MANAGER' as const) : ('STUDENT' as const),
      })),
    });
    await db.course.create({
      data: {
        id: courseId,
        academyId,
        language: 'ARDUINO',
        title: 'Sketches',
        isVisible: true,
        createdByUserId: teacher.id,
        modules: {
          create: {
            externalKey: 'module',
            title: 'Module',
            position: 1,
            isVisible: true,
            lectures: {
              create: {
                externalKey: 'lecture',
                title: 'Lecture',
                position: 1,
                isVisible: true,
                materials: {
                  create: {
                    id: materialId,
                    type: 'PROGRAMMING_EXERCISE',
                    title: 'Practice',
                    position: 1,
                    isVisible: true,
                    programmingExercise: {
                      create: {
                        externalKey: 'practice',
                        difficulty: 'EASY',
                        language: 'ARDUINO',
                        submissionPolicy: 'PRACTICE_ONLY',
                        sourceProject: project,
                        starterCode: starterBundleFor(project),
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    await db.class.create({
      data: {
        id: classId,
        academyId,
        name: 'Learners',
        createdByUserId: teacher.id,
        courseAssignments: { create: { courseId, assignedByUserId: teacher.id } },
        enrollments: {
          create: [owner, peer].map((p) => ({ membershipId: p.membership, enrolledByUserId: teacher.id })),
        },
      },
    });
  }, 30000);

  afterEach(async () => {
    // History and rate-limit receipts must belong to this case alone.
    if (db) await db.arduinoBuild.deleteMany({ where: { academyId } });
    queue.add.mockClear();
    pub.exists.mockReset().mockResolvedValue(1);
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
    if (storage) await rm(storage, { recursive: true, force: true });
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('binds builds and manual answers to a live exam and counts only new compiles', async () => {
    const item = randomUUID();
    const module = await db.courseModule.findFirstOrThrow({ where: { courseId } });
    const lecture = await db.lecture.create({ data: {
      courseModuleId: module.id, title: 'Midterm', kind: 'TEST', position: 2, isVisible: true,
      externalKey: randomUUID(), test: { create: { timeLimitMinutes: 50 } },
      materials: { create: { id: item, title: 'Clap counter', position: 1, isVisible: true,
        type: 'PROGRAMMING_EXERCISE', programmingExercise: { create: {
          language: 'ARDUINO', externalKey: randomUUID(), difficulty: 'EASY', submissionPolicy: 'MANUAL_REVIEW',
          sourceProject: project, starterCode: 'stale', solutionCode: 'PRIVATE',
        } } } },
    } });
    await db.academyFeatureFlag.create({ data: { academyId, feature: 'EXAMS', isEnabled: true } });
    const attempt = await db.testAttempt.create({ data: {
      classId, lectureId: lecture.id, userId: owner.id, attemptNo: 1, consentedAt: new Date(),
      itemsSnapshot: [{ materialId: item, position: 1, pointsHundredths: 2000 }],
    } });
    const attemptId = attempt.id;
    const input = { ...request(), materialId: item, attemptId };
    const history = { ...scope, materialId: item, attemptId };
    await expect(api.start(owner.auth, { ...input, attemptId: undefined })).rejects.toThrow();
    await expect(api.start(peer.auth, input)).rejects.toThrow();
    await expect(api.start(owner.auth, { ...input, attemptId: randomUUID() })).rejects.toThrow();
    await expect(api.list(owner.auth, { ...scope, attemptId })).rejects.toThrow();
    sql = 0;
    const first = await api.start(owner.auth, input);
    expect(sql).toBe(4);
    expect(await api.start(owner.auth, input)).toEqual(first);
    expect((await db.testAttempt.findUniqueOrThrow({ where: { id: attemptId } })).runCounts).toEqual({ [item]: 1 });
    sql = 0;
    expect((await api.list(owner.auth, history)).builds[0]?.id).toBe(first.id);
    expect(sql).toBe(4);
    sql = 0;
    expect((await api.owned(owner.auth, first.id)).row.attemptId).toBe(attemptId);
    expect(sql).toBe(4);
    await expect(api.owned(peer.auth, first.id)).rejects.toThrow();
    expect(await db.submission.count({ where: { testAttemptId: attemptId } })).toBe(0);

    const prisma = db as unknown as PrismaService;
    const access = new AcademyAccessService(prisma, new SupportGrantResolver(prisma));
    const submissions = new SubmissionService(prisma, access, new ConfigService({ SUBMISSION_RATE_LIMIT: 1000 }),
      new LearningClassContextService(prisma), { consumeSubmissionToken: async () => true } as never);
    const exams = new ExamService(prisma, access, new AuditService(), submissions, {} as never, {} as never);
    const identity = { authUserId: owner.auth } as SupabaseIdentity;
    const params = { academyId, attemptId, materialId: item };
    sql = 0;
    const content = await exams.item(identity, params);
    expect(sql).toBe(7);
    expect(content).toMatchObject({ type: 'CODE', starterCode: input.code, arduino: {
      userId: owner.id, project: { fingerprint: input.projectFingerprint },
    } });
    expect(JSON.stringify(content)).not.toContain('PRIVATE');
    await expect(submissions.submit(identity, { ...input, classId, manualAssessmentVersion: 1 })).rejects.toMatchObject({ code: 'EXAM_NOT_STARTED' });
    const answer = { kind: 'code' as const, code: input.code + ' // solution', projectFingerprint: input.projectFingerprint };
    const handIn = { ...params, answer, requestKey: randomUUID() };
    await exams.submit(identity, handIn);
    await exams.submit(identity, handIn);
    expect(await db.submission.count({ where: { testAttemptId: attemptId } })).toBe(1);
    expect(await exams.item(identity, params)).toMatchObject({ lastAnswer: answer.code });
    await db.testAttempt.update({ where: { id: attemptId }, data: { deadlineAt: new Date(Date.now() - 60000) } });
    await expect(api.list(owner.auth, history)).rejects.toThrow();
    await expect(api.owned(owner.auth, first.id)).rejects.toThrow();
    await expect(api.firmware(owner.auth, first.id, 'uno')).rejects.toMatchObject({ status: 404 });
    await expect(api.start(owner.auth, input)).rejects.toThrow();
    await expect(exams.submit(identity, handIn)).rejects.toMatchObject({ code: 'EXAM_ENDED' });
    await db.testAttempt.update({ where: { id: attemptId }, data: { deadlineAt: null, endedAt: new Date(), endReason: 'STAFF' } });
    await expect(api.start(owner.auth, input)).rejects.toThrow();
  });

  it('deduplicates concurrent clicks and never sends code to Redis', async () => {
    const input = request();
    const [a, b] = await Promise.all([api.start(owner.auth, input), api.start(owner.auth, input)]);
    expect(a.id).toBe(b.id);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith('compile', { id: a.id }, expect.objectContaining({ jobId: a.id }));
    await expect(api.start(owner.auth, { ...input, code: input.code + ' ' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(api.start(owner.auth, request())).rejects.toMatchObject({ status: 429 });
    expect((await api.cancel(owner.auth, a.id)).status).toBe('canceled');
    expect((await api.cancel(owner.auth, a.id)).status).toBe('canceled');
    expect(await db.submission.count({ where: { materialId } })).toBe(0);
    expect(await db.exerciseDraft.count({ where: { materialId } })).toBe(0);
  });

  it('classifies starters on the server and preserves receipts during an outage', async () => {
    const input = request();
    const a = await api.start(owner.auth, input);
    const b = await api.start(peer.auth, { ...request(), code: input.code + ' // edit' });
    const staff = await api.start(teacher.auth, { ...request(), practice: true, classId: null });
    const rows = await db.arduinoBuild.findMany({
      where: { id: { in: [a.id, b.id, staff.id] } },
      select: { id: true, isStarter: true },
    });
    expect(rows.filter((row) => row.isStarter).map((row) => row.id)).toEqual([a.id]);
    expect(() => startSchema.parse({ ...input, isStarter: true })).toThrow();
    pub.exists.mockResolvedValueOnce(0);
    expect(await api.start(owner.auth, input)).toEqual(a);
    await Promise.all([
      api.cancel(owner.auth, a.id),
      api.cancel(peer.auth, b.id),
      api.cancel(teacher.auth, staff.id),
    ]);
    pub.exists.mockResolvedValueOnce(0);
    await expect(api.start(peer.auth, request())).rejects.toMatchObject({ status: 503 });
  });

  it('keeps the last academy slot atomic across requests and retains the per-user rate limit', async () => {
    const students = Array.from({ length: 49 }, person);
    await db.user.createMany({
      data: students.map((p) => ({
        id: p.id,
        authUserId: p.auth,
        displayName: p.id,
        status: 'ACTIVE' as const,
      })),
    });
    const { id } = await api.start(owner.auth, request());
    const example = await db.arduinoBuild.findUniqueOrThrow({ where: { id } });
    await api.cancel(owner.auth, id);
    const fixture = {
      ...example,
      targets: [],
      status: 'queued',
      finishedAt: null,
      createdAt: new Date(),
    };
    const userIds = students.map((p) => p.id);
    await db.arduinoBuild.createMany({
      data: userIds.map((userId) => ({ ...fixture, id: randomUUID(), userId, requestId: randomUUID() })),
    });
    try {
      const attempts = await Promise.allSettled([
        api.start(owner.auth, request()),
        api.start(peer.auth, request()),
      ]);
      expect(attempts.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
      expect(attempts.find((t) => t.status === 'rejected')).toMatchObject({ reason: { status: 429 } });
      expect(await db.arduinoBuild.count({ where: { academyId, status: 'queued' } })).toBe(50);
    } finally {
      await db.arduinoBuild.deleteMany({ where: { academyId, status: 'queued' } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    }
    const rateIds = Array.from({ length: 12 }, () => randomUUID());
    await db.arduinoBuild.createMany({
      data: rateIds.map((id) => ({
        ...fixture,
        id,
        userId: peer.id,
        status: 'failed',
        requestId: randomUUID(),
      })),
    });
    try {
      await expect(api.start(peer.auth, request())).rejects.toMatchObject({ status: 429 });
    } finally {
      await db.arduinoBuild.deleteMany({ where: { id: { in: rateIds } } });
    }
  });

  it('keeps admission, owner and list statement counts flat through 32 files and 40 old Runs', async () => {
    async function measure() {
      sql = 0;
      const first = await api.start(owner.auth, request());
      const start = sql;
      sql = 0;
      const page = await api.list(owner.auth, scope);
      const list = sql;
      expect(page.builds[0]?.id).toBe(first.id);
      expect(page.builds[0]).not.toHaveProperty('code');
      sql = 0;
      const { row } = await api.owned(owner.auth, first.id);
      const owned = sql;
      await api.cancel(owner.auth, row.id);
      return { row, page, counts: { start, list, owned } };
    }
    const small = await measure();
    await db.arduinoBuild.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({
        ...small.row,
        id: randomUUID(),
        requestId: randomUUID(),
        targets: [],
        status: 'failed',
        createdAt: new Date(Date.now() - 120000 - i),
      })),
    });
    project.files.push(
      ...Array.from({ length: 31 }, (_, i) => ({
        ...project.files[0]!,
        path: 'lib' + i + '.h',
        content: '// use pin',
        readOnly: true,
      })),
    );
    await db.programmingExercise.update({
      where: { materialId },
      data: { sourceProject: project, starterCode: starterBundleFor(project) },
    });
    const large = await measure();
    expect(large.counts).toEqual(small.counts);
    expect(small.counts).toEqual({ start: 4, list: 4, owned: 4 });
    expect(large.page.builds).toHaveLength(25);
    const second = await api.list(owner.auth, scope, large.page.next!);
    expect(second.builds.length).toBeGreaterThan(0);
    const ids = new Set(large.page.builds.map((b) => b.id));
    expect(second.builds.some((b) => ids.has(b.id))).toBe(false);
  });

  it('rejects stale or incomplete files and private learner work in another identity', async () => {
    await expect(
      api.start(peer.auth, { ...request(), projectFingerprint: 'a'.repeat(64) }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(api.start(peer.auth, { ...request(), code: 'plain' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(api.start(peer.auth, { ...request(), classId: randomUUID() })).rejects.toThrow();
    await expect(api.start(peer.auth, { ...request(), practice: true, classId: null })).rejects.toThrow();
    await expect(api.start(peer.auth, { ...request(), preview: true })).rejects.toThrow();
    const staff = await api.start(teacher.auth, {
      ...request(),
      practice: true,
      preview: true,
      classId: null,
    });
    await expect(api.owned(owner.auth, staff.id)).rejects.toThrow();
    await api.cancel(teacher.auth, staff.id);
    const current = await api.start(owner.auth, request());
    await expect(api.owned(peer.auth, current.id)).rejects.toMatchObject({ status: 404 });
    await expect(api.cancel(peer.auth, current.id)).rejects.toThrow();
    await expect(api.firmware(peer.auth, current.id, 'uno')).rejects.toThrow();
    expect((await api.list(peer.auth, scope)).builds).toHaveLength(0);
    await api.cancel(owner.auth, current.id);
  });

  it('releases a request that lost its worker without waiting for another worker to join', async () => {
    const { id } = await api.start(owner.auth, request());
    await db.arduinoBuild.update({ where: { id }, data: { createdAt: new Date(Date.now() - 150000) } });
    sql = 0;
    expect((await api.owned(owner.auth, id)).row.status).toBe('timed_out');
    expect(sql).toBe(6);
    const next = await api.start(owner.auth, request());
    await api.cancel(owner.auth, next.id);
  });

  it('validates artifact identity, expiration, project visibility and current enrollment on every read', async () => {
    const { id } = await api.start(peer.auth, request());
    const bytes = Buffer.from(':0100000001FE\n:00000001FF\n');
    const lease = randomUUID();
    await writeFile(objectPath(id, lease, 'uno'), bytes);
    await db.arduinoBuild.update({
      where: { id },
      data: {
        status: 'succeeded',
        lease,
        expiresAt: new Date(Date.now() + 60000),
        targets: ['uno', 'mega'].map((board) => ({
          board,
          diagnostics: '',
          ok: true,
          sha256: sha(bytes),
          size: bytes.length,
          durationMs: 5,
        })),
      },
    });
    expect(await api.firmware(peer.auth, id, 'uno')).toEqual(bytes);
    const { row } = await api.owned(peer.auth, id);
    await db.arduinoBuild.update({ where: { id }, data: { code: row.code + ' ' } });
    await expect(api.firmware(peer.auth, id, 'uno')).rejects.toMatchObject({ status: 409 });
    await db.arduinoBuild.update({ where: { id }, data: { code: row.code } });
    await expect(api.firmware(peer.auth, id, 'mega')).rejects.toThrow();
    await writeFile(objectPath(id, lease, 'uno'), Buffer.alloc(bytes.length));
    await expect(api.firmware(peer.auth, id, 'uno')).rejects.toMatchObject({ status: 410 });
    await db.arduinoBuild.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1) } });
    await expect(api.firmware(peer.auth, id, 'uno')).rejects.toMatchObject({ status: 410 });
    await db.material.update({ where: { id: materialId }, data: { isVisible: false } });
    await expect(api.owned(peer.auth, id)).rejects.toMatchObject({ status: 404 });
    await db.material.update({ where: { id: materialId }, data: { isVisible: true } });
    await db.classEnrollment.delete({
      where: { classId_membershipId: { classId, membershipId: peer.membership } },
    });
    await expect(api.owned(peer.auth, id)).rejects.toThrow();
    await expect(api.list(peer.auth, scope)).rejects.toThrow();
    await expect(api.start(peer.auth, request())).rejects.toThrow();
  });
});
