// Local, disposable identity provider and real Cove API. No shared database.
import 'reflect-metadata';
import { examDiagram, midterm, stageTeacherSlides } from './arduino-midterm.mjs';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { arduinoProject, starterBundleFor } from '@cove/shared';
import { nextAuthFixture } from '../../../deploy/native/next-auth-fixture.mjs';
import { loopbackApplication } from '../../../deploy/native/loopback-application.mjs';
import { PrismaService } from '../dist/src/database/prisma.service.js';

const directory = process.env.COVE_ARDUINO_FIXTURE_DIR;
const database = new URL(process.env.DATABASE_URL);
const redis = new URL(process.env.REDIS_URL);
if (
  !directory ||
  process.env.DOTENV_CONFIG_PATH !== '/dev/null' ||
  database.protocol !== 'postgresql:' ||
  database.hostname !== '127.0.0.1' ||
  database.pathname !== '/cove_native_test' ||
  redis.protocol !== 'redis:' ||
  redis.hostname !== '127.0.0.1' ||
  !redis.port
)
  throw Error('Explicit disposable local database and Redis required');
const studio = 'http://127.0.0.1:3317',
  providerOrigin = 'http://127.0.0.1:4327';
const db = new PrismaService(new ConfigService({ DATABASE_URL: database.href }));
const ownership = await db.$queryRawUnsafe('SELECT fixture_id FROM native_qualification_fixture');
if (ownership.length !== 1 || ownership[0].fixture_id !== process.env.COVE_NATIVE_FIXTURE_ID)
  throw Error('Disposable database ownership mismatch');

const ids = Object.fromEntries(
  ['academy', 'course', 'module', 'lecture', 'class', 'blink', 'lcd', 'bad', 'empty', 'echo'].map((k) => [
    k,
    randomUUID(),
  ]),
);
const identities = Object.fromEntries(
  ['manager', 'teacher', 'student', 'peer'].map((role) => [
    role,
    { id: randomUUID(), authId: randomUUID(), membership: randomUUID() },
  ]),
);
const slug = 'arduino-lab-' + ids.academy.slice(0, 6);
await db.organization.create({
  data: {
    name: 'Local classroom',
    slug,
    academies: { create: { id: ids.academy, name: 'Cove Robotics', slug, status: 'ACTIVE' } },
  },
});
await db.academyFeatureFlag.create({
  data: { academyId: ids.academy, feature: 'TEACHER_LIVE_MONITORING', isEnabled: true },
});
await db.user.createMany({
  data: Object.entries(identities).map(([role, u]) => ({
    id: u.id,
    authUserId: u.authId,
    username: role + ids.academy.slice(0, 8),
    displayName: { student: 'Alex Kim', teacher: 'Mina Lee', manager: 'Jamie Park', peer: 'Sam Lee' }[role],
    status: 'ACTIVE',
  })),
});
await db.academyMembership.createMany({
  data: Object.entries(identities).map(([role, u]) => ({
    id: u.membership,
    academyId: ids.academy,
    userId: u.id,
    role: role === 'peer' ? 'STUDENT' : role.toUpperCase(),
    status: 'ACTIVE',
    joinedAt: new Date(),
  })),
});
const examples = [
  [
    'blink',
    'Blink the built-in LED',
    '<h2>Make the LED blink</h2><p>Control the small LED on your board. Make it turn on for half a second, then turn off for half a second.</p><h3>Try it</h3><ol><li>Compile the sketch for both boards.</li><li>Connect your Uno or Mega using USB.</li><li>Upload the sketch and watch the LED marked <strong>L</strong>.</li></ol><h3>Challenge</h3><p>Change <code>delay(500)</code> to <code>delay(200)</code>. How does the blinking pattern change?</p>',
    'void setup() {\n  pinMode(LED_BUILTIN, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(LED_BUILTIN, HIGH);\n  delay(500);\n  digitalWrite(LED_BUILTIN, LOW);\n  delay(500);\n}\n',
  ],
  [
    'lcd',
    'Display a message',
    '<h2>Your first LCD message</h2><p>Use a 16 × 2 I²C display to show a greeting. The LCD address and greeting are in <code>display.h</code>.</p><h3>Mission</h3><ol><li>Open the header and personalize the greeting.</li><li>Compile for Uno and Mega.</li><li>Upload and check the first row.</li></ol><p>Keep the greeting within 16 characters.</p>',
    '#include <Wire.h>\n#include <LiquidCrystal_I2C.h>\n#include "display.h"\n\nLiquidCrystal_I2C lcd(ADDRESS, 16, 2);\n\nvoid setup() {\n  lcd.init();\n  lcd.backlight();\n  lcd.setCursor(0, 0);\n  lcd.print(GREETING);\n}\n\nvoid loop() {}\n',
  ],
  [
    'bad',
    'Fix the syntax error',
    '<h2>Read the build log</h2><p>Find the missing semicolon. Use the compiler message to locate the error, fix the sketch and compile again.</p>',
    'void setup() {\n  Serial.begin(9600)\n}\n\nvoid loop() {}\n',
  ],
  ['empty', 'Write your own sketch', '<p>Start with setup and loop.</p>', ''],
  [
    'echo',
    'Serial echo',
    '<p>Open the Serial Monitor at 9600 baud. Send a message to your board.</p>',
    'void setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n  if (Serial.available()) Serial.write(Serial.read());\n}\n',
  ],
];
const materials = examples.map(([key, title, description, source], n) => {
  const project = arduinoProject(source);
  if (key === 'lcd') {
    project.files.push({
      path: 'display.h',
      content: '#define ADDRESS 0x27\n#define GREETING "Hello, Cove!"\n',
      hidden: false,
      readOnly: false,
      openByDefault: true,
    });
    project.fileTree = 'OPEN';
  }
  return {
    id: ids[key],
    type: 'PROGRAMMING_EXERCISE',
    title,
    position: n + 1,
    isVisible: true,
    programmingExercise: {
      create: {
        externalKey: key,
        language: 'ARDUINO',
        sourceProject: project,
        starterCode: starterBundleFor(project),
        description,
        difficulty: 'EASY',
        submissionPolicy: key === 'echo' ? 'PRACTICE_ONLY' : 'MANUAL_REVIEW',
        manualIncludeInScore: key !== 'echo',
      },
    },
  };
});
await db.course.create({
  data: {
    id: ids.course,
    academyId: ids.academy,
    createdByUserId: identities.manager.id,
    title: 'Arduino Foundations',
    language: 'ARDUINO',
    isVisible: true,
    modules: {
      create: {
        id: ids.module,
        externalKey: 'electronics',
        title: 'Physical computing',
        position: 1,
        isVisible: true,
        lectures: {
          create: {
            id: ids.lecture,
            externalKey: 'first',
            title: 'Your first Arduino project',
            position: 1,
            isVisible: true,
            materials: { create: materials },
          },
        },
      },
    },
  },
});
await db.class.create({
  data: {
    id: ids.class,
    academyId: ids.academy,
    name: 'Robotics 101',
    createdByUserId: identities.manager.id,
    teacherMembershipId: identities.teacher.membership,
    courseAssignments: { create: { courseId: ids.course, assignedByUserId: identities.manager.id } },
  },
});
await db.classEnrollment.createMany({
  data: [identities.student, identities.peer].map((u) => ({
    classId: ids.class,
    membershipId: u.membership,
    enrolledByUserId: identities.manager.id,
  })),
});
// An open two-question attempt for browser coverage of both new interactions.
ids.test = randomUUID();
ids.attempt = randomUUID();
const pictureId = randomUUID();
const diagram = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="510" height="76">
  <rect width="510" height="76" rx="12" fill="#edf6fd"/>
  <g font-family="sans-serif" font-size="16" font-weight="bold" text-anchor="middle" fill="#174566">
    <text x="70" y="44">Sketch</text><text x="255" y="44">Firmware</text><text x="437" y="44">Uno</text>
  </g>
  <path d="M132 38h44m-8 -8 8 8-8 8M329 38h44m-8 -8 8 8-8 8" fill="none" stroke-width="3" stroke="#0c877e"/>
</svg>`)).png().toBuffer();
await db.manualAsset.create({ data: {
  id: pictureId, academyId: ids.academy, courseId: ids.course, objectKey: pictureId,
  name: 'order.png', mimeType: 'image/png', byteSize: diagram.length,
  sha256: createHash('sha256').update(diagram).digest('hex'),
} });
const practical = randomUUID(), ordering = randomUUID(), first = randomUUID(), second = randomUUID();
await db.academyFeatureFlag.create({ data: { academyId: ids.academy, feature: 'EXAMS', isEnabled: true } });
await db.lecture.create({ data: {
  id: ids.test, courseModuleId: ids.module, externalKey: 'midterm', title: 'Arduino midterm',
  kind: 'TEST', position: 2, isVisible: true, test: { create: { timeLimitMinutes: 50 } },
  materials: { create: [
    { ...materials[1], id: practical, position: 1, programmingExercise: {
      create: { ...materials[1].programmingExercise.create, externalKey: 'exam-lcd' },
    } },
    { id: ordering, position: 2, title: 'Order the steps', isVisible: true, type: 'MULTIPLE_CHOICE',
      manualMaterial: { create: { multipleChoice: {
        problemDescription: '<p><img src="cove-asset:' + pictureId + '" alt="Sketch to firmware to Uno"></p>',
        version: 1, question: 'Which comes first?', selectionMode: 'ORDERED', shuffleOptions: true,
        options: [{ id: first, content: 'Compile' }, { id: second, content: 'Upload' }],
        correctOptionIds: [first, second],
      } } } },
  ] },
} });
await db.testAttempt.create({ data: {
  id: ids.attempt, classId: ids.class, lectureId: ids.test, userId: identities.student.id,
  attemptNo: 1, consentedAt: new Date(), deadlineAt: new Date(Date.now() + 3000000),
  itemsSnapshot: [{ materialId: practical, position: 0, pointsHundredths: 2000 },
    { materialId: ordering, position: 1, pointsHundredths: 500 }],
} });
ids.rehearsal = randomUUID();
const boardId = randomUUID();
const board = await examDiagram();
await db.manualAsset.create({
  data: {
    id: boardId,
    academyId: ids.academy,
    courseId: ids.course,
    objectKey: boardId,
    name: 'components.png',
    mimeType: 'image/png',
    byteSize: board.length,
    sha256: createHash('sha256').update(board).digest('hex'),
  },
});
await db.lecture.create({ data: { id: ids.rehearsal, courseModuleId: ids.module, ...midterm(boardId) } });
if (process.env.COVE_PRIVATE_MIDTERM) {
  await stageTeacherSlides(db, ids.module);
}
await db.$disconnect();
const provider = nextAuthFixture(studio);
const auth = Object.fromEntries(
  Object.entries(identities).map(([role, u]) => [role, provider.storageState(u, providerOrigin)]),
);
// Keep uploaded teaching documents inside this disposable classroom. The API
// still validates the PDF, stores the reference and authorizes each signed read.
const documents = new Map();
const signedReads = new Map();
const server = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url, providerOrigin);
  const upload = '/storage/v1/object/course-documents/';
  const sign = '/storage/v1/object/sign/course-documents/';
  if (request.method === 'POST' && pathname.startsWith(upload)) {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      documents.set(pathname.slice(upload.length), Buffer.concat(chunks));
      response.writeHead(200).end('{}');
    });
    return;
  }
  if (pathname.startsWith(sign)) {
    const key = pathname.slice(sign.length);
    if (!documents.has(key)) return response.writeHead(404).end();
    if (request.method === 'POST') {
      const token = randomUUID();
      signedReads.set(token, key);
      return response.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ signedURL: pathname.slice('/storage/v1'.length) + '?token=' + token }));
    }
    if (signedReads.get(searchParams.get('token')) !== key) return response.writeHead(403).end();
    return response.writeHead(200, { 'Content-Type': 'application/pdf', 'Access-Control-Allow-Origin': studio }).end(documents.get(key));
  }
  if (request.url.split('?')[0] === '/storage/v1/object/turtle-assets/' + boardId) {
    response.writeHead(200, { 'Content-Type': 'image/png' }).end(board);
    return;
  }
  if (request.url.split('?')[0] === '/storage/v1/object/turtle-assets/' + pictureId) {
    response.writeHead(200, { 'Content-Type': 'image/png' }).end(diagram);
    return;
  }
  provider
    .handle(request, response, new URL(request.url, providerOrigin))
    .then((handled) => {
      if (!handled) response.writeHead(404).end();
    })
    .catch(() => response.writeHead(500).end());
});
await new Promise((resolve) => server.listen(4327, '127.0.0.1', resolve));
Object.assign(process.env, {
  NODE_ENV: 'test',
  SHORT_ANSWER_ENABLED: 'true',
  MULTIPLE_CHOICE_ENABLED: 'true',
  PORT: '4317',
  WEB_ORIGIN: studio,
  DIRECT_URL: database.href,
  SUPABASE_URL: 'https://arduino-fixture.invalid',
  SUPABASE_SECRET_KEY: 'local-arduino-fixture-private-key',
  BFF_SHARED_SECRET: 'local-arduino-bff-secret-only-never-production',
  MONITORING_REDIS_URL: redis.href,
  DLAB_SSO_ENABLED: 'false',
  GUI_ENABLED: 'false',
  VIDEO_LESSONS_ENABLED: 'false',
  NATIVE_GRADING_ENABLED: 'false',
});
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : (input.url ?? input.toString()));
  return realFetch(
    url.origin === 'https://arduino-fixture.invalid' ? providerOrigin + url.pathname + url.search : input,
    init,
  );
};
const create = NestFactory.create.bind(NestFactory);
NestFactory.create = async (...args) =>
  loopbackApplication(await create(...args), async () => {
    await writeFile(
      resolve(directory, 'browser.json'),
      JSON.stringify({ ids, slug, auth, studentMembership: identities.student.membership }),
      { mode: 0o600 },
    );
    console.log('Arduino fixture ready');
  });
process.chdir(directory);
await import(new URL('../dist/src/main.js', import.meta.url));
