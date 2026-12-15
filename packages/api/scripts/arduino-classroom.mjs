// From the repository root, run the entire disposable suite with a load test:
// ARDUINO_SLOTS=3 pnpm test:arduino:local --classroom 4 50
// Measures service-to-worker turnaround. Browser rendering, HTTP and physical boards are outside this test.
import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { arduinoProject, starterBundleFor } from '@cove/shared';
import { ArduinoService, startSchema } from '../dist/src/arduino/service.js';
import {
  active,
  objectPath,
  queueName,
  queueDeadline,
  profile,
  sha,
  validHex,
} from '../dist/src/arduino/runtime.js';
import { arduinoFingerprint } from '../dist/src/content/exercise-project.js';
import { AcademyAccessService } from '../dist/src/authorization/academy-access.service.js';
import { SupportGrantResolver } from '../dist/src/authorization/support-grant.resolver.js';
import { LearningClassContextService } from '../dist/src/learn/learning-class-context.service.js';
import { PrismaService } from '../dist/src/database/prisma.service.js';

const [campuses, perCampus] = process.argv.slice(2, 4).map(Number);
const workload = process.argv[4] ?? 'unique';
if (
  process.argv.length > 5 ||
  !['unique', 'starter', 'mixed', 'lcd'].includes(workload) ||
  !Number.isInteger(campuses) ||
  campuses < 1 ||
  campuses > 4 ||
  !Number.isInteger(perCampus) ||
  perCampus < 1 ||
  perCampus > 50
)
  throw Error(
    'Usage: node packages/api/scripts/arduino-classroom.mjs <campuses 1-4> <students per campus 1-50> [unique|starter|mixed|lcd]',
  );

const env = process.env;
const fixture = env.COVE_NATIVE_FIXTURE_ID;
const directory = env.COVE_ARDUINO_FIXTURE_DIR;
const pg = new URL(env.DATABASE_URL);
const redis = new URL(env.REDIS_URL);
if (
  !directory ||
  !isAbsolute(directory) ||
  !/^native-arduino-[a-zA-Z0-9-]+$/.test(fixture ?? '') ||
  env.DOTENV_CONFIG_PATH !== '/dev/null' ||
  env.NODE_ENV === 'production' ||
  env.COVE_INTEGRATION_DATABASE_URL !== env.DATABASE_URL ||
  env.DIRECT_URL !== env.DATABASE_URL ||
  env.REDIS_URL !== env.COVE_INTEGRATION_REDIS_URL ||
  pg.protocol !== 'postgresql:' ||
  pg.pathname !== '/cove_native_test' ||
  redis.protocol !== 'redis:' ||
  [pg, redis].some((u) => u.hostname !== '127.0.0.1' || !u.port || u.search || u.hash)
)
  throw Error('Explicit disposable Arduino database and Redis required');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 5000 }).trim();
if (
  !docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}').startsWith('unix:///') ||
  docker('port', fixture + '-pg', '5432/tcp') !== pg.host ||
  docker('port', fixture + '-redis', '6379/tcp') !== redis.host ||
  docker('inspect', '--format', '{{index .Config.Labels "cove.native.qualification"}}', fixture + '-pg') !==
    fixture
)
  throw Error('The loopback ports must belong to the disposable Docker fixture');

const db = new PrismaService(new ConfigService({ DATABASE_URL: pg.href, DATABASE_POOL_MAX: 10 }));
const run = randomUUID();
const started = new Map();
let api, subscriber;
try {
  const ownership = await db.$queryRawUnsafe('SELECT fixture_id FROM native_qualification_fixture');
  if (ownership.length !== 1 || ownership[0].fixture_id !== fixture)
    throw Error('Database fixture ownership mismatch');
  Object.assign(env, {
    NODE_ENV: 'test',
    ARDUINO_COMPILE_ACADEMIES: '*',
    ARDUINO_AUTHORING_ACADEMIES: '*',
    ARDUINO_UPLOAD_ACADEMIES: '*',
  });
  subscriber = new Redis(redis.href, { maxRetriesPerRequest: 1 });
  if (!(await subscriber.exists(queueName + '-online')))
    throw Error('Start the disposable Arduino worker first');
  // The worker sends a lease notification at claim, and another at completion.
  subscriber.on('message', (_, id) => {
    if (!started.has(id)) started.set(id, Date.now());
  });
  await subscriber.subscribe(queueName);
  api = new ArduinoService(
    db,
    new AcademyAccessService(db, new SupportGrantResolver(db)),
    new LearningClassContextService(db),
    new ConfigService({ REDIS_URL: redis.href }),
  );

  const actor = () => ({ id: randomUUID(), auth: randomUUID(), membership: randomUUID() });
  const groups = Array.from({ length: campuses }, (_, i) => ({
    n: i + 1,
    academy: randomUUID(),
    course: randomUUID(),
    module: randomUUID(),
    lecture: randomUUID(),
    material: randomUUID(),
    classId: randomUUID(),
    manager: actor(),
    students: Array.from({ length: perCampus }, actor),
  }));
  const project = arduinoProject(
    workload === 'lcd'
      ? '#include <Wire.h>\n#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x27,16,2);\n' +
          'void setup(){lcd.init();lcd.backlight();lcd.print("Cove 100");}\nvoid loop(){}\n'
      : 'void setup(){ pinMode(LED_BUILTIN,OUTPUT); }\n' +
          'void loop(){ digitalWrite(LED_BUILTIN,HIGH); delay(100); digitalWrite(LED_BUILTIN,LOW); delay(100); }\n',
  );
  const code = starterBundleFor(project);
  const projectFingerprint = arduinoFingerprint(project);
  // Bulk setup is outside the measurement window.
  await db.$transaction(
    async (tx) => {
      const org = await tx.organization.create({ data: { name: 'Arduino load test', slug: 'load-' + run } });
      await tx.academy.createMany({
        data: groups.map((g) => ({
          id: g.academy,
          organizationId: org.id,
          slug: 'load-' + g.academy,
          name: 'Campus ' + g.n,
          status: 'ACTIVE',
        })),
      });
      await tx.user.createMany({
        data: groups.flatMap((g) =>
          [g.manager, ...g.students].map((p) => ({
            id: p.id,
            authUserId: p.auth,
            displayName: 'Local ' + p.id.slice(0, 6),
            status: 'ACTIVE',
          })),
        ),
      });
      await tx.academyMembership.createMany({
        data: groups.flatMap((g) =>
          [g.manager, ...g.students].map((p) => ({
            id: p.membership,
            academyId: g.academy,
            userId: p.id,
            status: 'ACTIVE',
            role: p === g.manager ? 'MANAGER' : 'STUDENT',
          })),
        ),
      });
      await tx.course.createMany({
        data: groups.map((g) => ({
          id: g.course,
          academyId: g.academy,
          createdByUserId: g.manager.id,
          title: 'Arduino',
          language: 'ARDUINO',
          isVisible: true,
        })),
      });
      const position = { externalKey: 'blink', title: 'Blink', position: 1, isVisible: true };
      await tx.courseModule.createMany({
        data: groups.map((g) => ({ id: g.module, courseId: g.course, ...position })),
      });
      await tx.lecture.createMany({
        data: groups.map((g) => ({ id: g.lecture, courseModuleId: g.module, ...position })),
      });
      await tx.material.createMany({
        data: groups.map((g) => ({
          id: g.material,
          lectureId: g.lecture,
          type: 'PROGRAMMING_EXERCISE',
          title: 'Blink',
          position: 1,
          isVisible: true,
        })),
      });
      await tx.programmingExercise.createMany({
        data: groups.map((g) => ({
          materialId: g.material,
          externalKey: 'blink-' + g.n,
          language: 'ARDUINO',
          difficulty: 'EASY',
          sourceProject: project,
          starterCode: code,
          submissionPolicy: 'MANUAL_REVIEW',
        })),
      });
      await tx.class.createMany({
        data: groups.map((g) => ({
          id: g.classId,
          academyId: g.academy,
          name: 'Local test',
          createdByUserId: g.manager.id,
        })),
      });
      await tx.classCourse.createMany({
        data: groups.map((g) => ({
          classId: g.classId,
          courseId: g.course,
          assignedByUserId: g.manager.id,
        })),
      });
      await tx.classEnrollment.createMany({
        data: groups.flatMap((g) =>
          g.students.map((p) => ({
            classId: g.classId,
            membershipId: p.membership,
            enrolledByUserId: g.manager.id,
          })),
        ),
      });
    },
    { timeout: 30000 },
  );

  // Interleave campuses to avoid favoring the first campus in the client-side DB connection pool.
  const jobs = Array.from({ length: perCampus }, (_, i) =>
    groups.map((g) => ({
      campus: g.n,
      auth: g.students[i].auth,
      input: startSchema.parse({
        academyId: g.academy,
        classId: g.classId,
        materialId: g.material,
        projectFingerprint,
        // Different firmware, not just a comment that disappears during preprocessing.
        code:
          workload === 'starter' || (workload === 'mixed' && i % 2 === 0)
            ? code
            : code.replaceAll('100', String(100 + i * campuses + g.n)),
        requestId: randomUUID(),
      }),
    })),
  ).flat();
  const beginning = Date.now();
  const outcomes = await Promise.all(
    jobs.map(async (job) => {
      const start = Date.now();
      try {
        const row = await api.start(job.auth, job.input);
        return { campus: job.campus, start, id: row.id, admissionMs: Date.now() - start };
      } catch (error) {
        return { campus: job.campus, start, rejected: String(error.code ?? error.status ?? error.name) };
      }
    }),
  );
  const accepted = outcomes.filter((r) => r.id);
  const ids = accepted.map((r) => r.id);
  console.error('Admitted ' + ids.length + '/' + jobs.length + ' in ' + (Date.now() - beginning) + ' ms');
  // One scoped query every 15 seconds, regardless of the number of students.
  const deadline = Date.now() + queueDeadline + 75000;
  let rows = [];
  if (ids.length) {
    do {
      await sleep(15000);
      rows = await db.arduinoBuild.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          lease: true,
          createdAt: true,
          finishedAt: true,
          status: true,
          error: true,
          targets: true,
        },
      });
      const complete = rows.filter((r) => !active.includes(r.status)).length;
      console.error(
        'Terminal ' +
          complete +
          '/' +
          ids.length +
          ' after ' +
          Math.round((Date.now() - beginning) / 1000) +
          ' s',
      );
      if (complete === ids.length) break;
    } while (Date.now() < deadline);
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  const hashes = { uno: new Set(), mega: new Set() };
  const results = await Promise.all(
    outcomes.map(async (o) => {
      const r = byId.get(o.id);
      if (!r) return { campus: o.campus, status: o.rejected ? 'rejected-' + o.rejected : 'missing' };
      const dual =
        r.status === 'succeeded' &&
        r.lease &&
        (
          await Promise.all(
            ['uno', 'mega'].map(async (board) => {
              const t = r.targets.find((t) => t.board === board && t.ok);
              const file = await readFile(objectPath(r.id, r.lease, board)).catch(() => null);
              if (
                !file ||
                !t ||
                file.length !== t.size ||
                sha(file) !== t.sha256 ||
                !validHex(file.toString(), board)
              )
                return false;
              hashes[board].add(t.sha256);
              return true;
            }),
          )
        ).every(Boolean);
      const status = r.status === 'succeeded' && !dual ? 'invalid-result' : r.status;
      const claim = started.get(r.id);
      const finished = r.finishedAt?.getTime();
      return {
        campus: o.campus,
        status,
        compileMs: r.targets.reduce((sum, t) => sum + t.durationMs, 0),
        admissionMs: o.admissionMs,
        // A queued timeout emits a terminal notification but was never claimed.
        queueMs:
          claim && !r.error && r.targets.length ? Math.max(0, claim - r.createdAt.getTime()) : undefined,
        turnaroundMs: finished ? Math.max(0, finished - o.start) : undefined,
      };
    }),
  );
  const stats = (values) => {
    const data = values.filter(Number.isFinite).sort((a, b) => a - b);
    const pct = (n) => data[Math.ceil(data.length * n) - 1] ?? null;
    return { n: data.length, p50: pct(0.5), p95: pct(0.95), max: pct(1) };
  };
  function summarize(sample) {
    const counts = {};
    for (const row of sample) counts[row.status] = (counts[row.status] ?? 0) + 1;
    return {
      requested: sample.length,
      succeeded: counts.succeeded ?? 0,
      failedOrIncomplete: sample.length - (counts.succeeded ?? 0),
      counts,
      admissionMs: stats(sample.map((r) => r.admissionMs)),
      queueMs: stats(sample.map((r) => r.queueMs)),
      compileMs: stats(sample.filter((r) => r.status === 'succeeded').map((r) => r.compileMs)),
      terminalMs: stats(sample.map((r) => r.turnaroundMs)),
      successfulTurnaroundMs: stats(
        sample.filter((r) => r.status === 'succeeded').map((r) => r.turnaroundMs),
      ),
    };
  }
  const uniquePrograms = new Set(jobs.map((j) => j.input.code)).size;
  const uniqueFirmware = { uno: hashes.uno.size, mega: hashes.mega.size };
  const firmwareMatches = Object.values(uniqueFirmware).every((n) => n === uniquePrograms);
  const report = {
    run,
    workload,
    image: env.ARDUINO_IMAGE,
    slots: Number(env.ARDUINO_SLOTS ?? 1),
    standby: Number(env.ARDUINO_STANDBY ?? 0),
    uniquePrograms,
    uniqueFirmware,
    firmwareMatches,
    profile,
    startedAt: new Date(beginning).toISOString(),
    campuses,
    perCampus,
    measurement:
      'Local service start to persisted terminal state. Queue time approximated via worker claim notifications. No browser or USB.',
    all: summarize(results),
    byCampus: groups.map((g) => ({ campus: g.n, ...summarize(results.filter((r) => r.campus === g.n)) })),
  };
  const file = join(directory, 'classroom-' + campuses + 'x' + perCampus + '-' + run + '.json');
  await writeFile(file, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  console.error('Evidence: ' + file);
  console.log(JSON.stringify(report, null, 2));
  if (report.all.failedOrIncomplete || !firmwareMatches) process.exitCode = 1;
} finally {
  subscriber?.disconnect();
  await api?.onModuleDestroy();
  await db.$disconnect();
}
