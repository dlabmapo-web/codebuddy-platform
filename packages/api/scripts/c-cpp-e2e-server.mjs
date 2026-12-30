// Local browser acceptance: real API/database/worker; only identity is synthetic.
// Invoked by test-c-cpp-local.sh, never by application boot.
import 'reflect-metadata';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { nextAuthFixture } from '../../../deploy/native/next-auth-fixture.mjs';
import { loopbackApplication } from '../../../deploy/native/loopback-application.mjs';
import { PrismaService } from '../dist/src/database/prisma.service.js';
import { sampleCheckViewSchema } from '@cove/shared';
import { SampleCheckService } from '../dist/src/learn/sample-check.service.js';

const directory = process.env.COVE_CPP_FIXTURE_DIR;
const database = new URL(process.env.DATABASE_URL ?? 'http://invalid');
const redis = new URL(process.env.REDIS_URL ?? 'http://invalid');
if (!directory || process.env.DOTENV_CONFIG_PATH !== '/dev/null' ||
    database.protocol !== 'postgresql:' || database.hostname !== '127.0.0.1' || database.pathname !== '/cove_native_test' ||
    redis.protocol !== 'redis:' || redis.hostname !== '127.0.0.1' || !redis.port)
  throw Error('Explicit disposable local database and Redis required');
const studio = 'http://127.0.0.1:3317', providerOrigin = 'http://127.0.0.1:4327';
const playground = process.env.COVE_CPP_PLAYGROUND === '1';
let apiReady = false;
const manifestPath = resolve(directory, 'shared/manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
if (!manifest.gcc) throw Error('Real GCC manifest required');
const db = new PrismaService(new ConfigService({ DATABASE_URL: database.href }));
const ownership = await db.$queryRawUnsafe('SELECT fixture_id FROM native_qualification_fixture');
if (ownership.length !== 1 || ownership[0].fixture_id !== process.env.COVE_NATIVE_FIXTURE_ID)
  throw Error('Disposable database ownership mismatch');
const ids = Object.fromEntries(['organization', 'academy', 'manager', 'teacher', 'student', 'course', 'module', 'lecture', 'courseCpp', 'moduleCpp', 'lectureCpp', 'coursePy', 'modulePy', 'lecturePy', 'PYTHON', 'courseJava', 'moduleJava', 'lectureJava', 'JAVA', 'JAVA_IO', 'JAVA_DRIVER', 'JAVA_LOAD', 'class', 'C', 'CPP', 'CPP10', 'MULTI'].map(k => [k, randomUUID()]));
// The isolated pilot binds these IDs before starting the native worker.
if (process.env.COVE_CPP_PILOT_ACADEMY) {
  ids.organization = process.env.COVE_CPP_PILOT_ORGANIZATION;
  ids.academy = process.env.COVE_CPP_PILOT_ACADEMY;
  const grants = manifest.eligibility.filter(entry => entry.languages?.includes('JAVA'));
  if (!manifest.java || grants.length !== 1 || grants[0].organizationId !== ids.organization ||
      grants[0].academyId !== ids.academy || process.env.JAVA_AUTHORING_ACADEMIES !== ids.academy)
    throw Error('Unexpected Java pilot eligibility');
}
const identities = Object.fromEntries(['manager', 'teacher', 'student'].map(role => [role, { id: ids[role], authId: randomUUID() }]));
const slug = 'cpp-local-' + ids.academy.slice(0, 8);
await db.organization.create({ data: { id: ids.organization, name: 'Disposable C/C++ acceptance', slug } });
await db.academy.create({ data: { id: ids.academy, organizationId: ids.organization, name: playground ? 'Local C/C++ Practice' : 'C/C++ acceptance', slug, status: 'ACTIVE' } });
await db.user.createMany({ data: Object.entries(identities).map(([role, user]) => ({ id: user.id, authUserId: user.authId, username: role + ids.academy.slice(0, 8), displayName: 'Local ' + role, email: role + '@fixture.invalid', status: 'ACTIVE' })) });
for (const [role, user] of Object.entries(identities)) {
  const membership = await db.academyMembership.create({ data: { academyId: ids.academy, userId: user.id, role: role.toUpperCase(), status: 'ACTIVE', joinedAt: new Date() } });
  ids[role + 'Membership'] = membership.id;
}
await db.academyFeatureFlag.createMany({ data: [{ academyId: ids.academy, feature: 'TEACHER_LIVE_MONITORING', isEnabled: true }, { academyId: ids.academy, feature: 'STUDENT_POINTS', isEnabled: true }, { academyId: ids.academy, feature: 'EXAMS', isEnabled: true }] });
// Two C/C++ courses: one holding the C problem, one the C++ ones. A C/C++
// course may mix both; each problem below chooses C or C++.
for (const [course, module, lecture, title] of [
  [ids.course, ids.module, ids.lecture, playground ? 'C Practice' : 'C browser acceptance'],
  [ids.coursePy, ids.modulePy, ids.lecturePy, 'Python Fundamentals'],
  [ids.courseJava, ids.moduleJava, ids.lectureJava, 'Java Fundamentals'],
  [ids.courseCpp, ids.moduleCpp, ids.lectureCpp, playground ? 'C++ Practice' : 'C++ browser acceptance'],
]) {
  await db.course.create({ data: { id: course, academyId: ids.academy, createdByUserId: ids.manager, title, language: course === ids.courseJava ? 'JAVA' : course === ids.coursePy ? 'PYTHON' : 'C_CPP', isVisible: true } });
  await db.courseModule.create({ data: { id: module, courseId: course, externalKey: randomUUID(), title: 'Native languages', position: 1, isVisible: true } });
  await db.lecture.create({ data: { id: lecture, courseModuleId: module, externalKey: randomUUID(), title: 'Addition', position: 1, isVisible: true } });
}
await db.class.create({ data: { id: ids.class, academyId: ids.academy, createdByUserId: ids.manager, teacherMembershipId: ids.teacherMembership, name: 'Local C/C++ class' } });
await db.classCourse.createMany({ data: [ids.course, ids.courseCpp, ids.courseJava, ids.coursePy].map(courseId => ({ classId: ids.class, courseId, assignedByUserId: ids.manager })) });
await db.classEnrollment.create({ data: { classId: ids.class, membershipId: ids.studentMembership, enrolledByUserId: ids.manager } });
const sources = {
  PYTHON: 'a,b = map(int, input().split())\nprint(a+b)\n',
  C: '#include <stdio.h>\nint main(void) { int a, b; if (scanf("%d %d", &a, &b) != 2) return 1; printf("%d\\n", a+b); return 0; }\n',
  CPP: '#include <bits/stdc++.h>\nusing namespace std;\nint main() { int a,b; if (!(cin >> a >> b)) return 1; cout << a+b << "\\n"; return 0; }\n',
};
for (const [index, [key, language, count]] of [['C', 'C', 2], ['CPP', 'CPP', 2], ['CPP10', 'CPP', 10], ['PYTHON', 'PYTHON', 2]].entries()) {
  await db.material.create({ data: { id: ids[key], lectureId: language === 'C' ? ids.lecture : language === 'PYTHON' ? ids.lecturePy : ids.lectureCpp, title: key + ' addition', type: 'PROGRAMMING_EXERCISE', position: index + 1, isVisible: true,
    programmingExercise: { create: { externalKey: randomUUID(), language, difficulty: 'EASY', description: '<p>Read two integers and print their sum.</p>', starterCode: sources[language], solutionCode: sources[language],
      timeLimitMs: 1000, memoryLimitMb: 512, gradingMode: 'ELICE_STDIO', gradingSemanticVersion: 'elice-v1', continuationPolicy: 'CONTINUE_WITHIN_BUDGET', exitStatusPolicy: 'FAIL_ON_RUNTIME_ERROR', totalTimeLimitMs: 60000, comparatorTimeLimitMs: 100,
      materialMaximumHundredths: 10000, materialScorePolicy: 'PROPORTIONAL', solutions: { create: { position: 1, code: sources[language] } },
      testCases: { create: Array.from({ length: count }, (_, i) => ({
        position: i + 1, input: i === 0 ? '2 3\n' : `${i} ${i + 1}\n`, expectedOutput: i === 0 ? '5' : String(2 * i + 1), visibility: i === 0 ? 'SAMPLE' : 'HIDDEN', weight: 1,
      })) } } },
  } });
}
// Elice's DC-C-1 Week 9 practice: main.cpp with sum.c (compiled as C++) and
// a read-only sum.h; a hidden file the learner never sees is compiled too.
const multiFiles = [
  { path: 'main.cpp', content: '#include <cstdio>\n#include "sum.h"\n\nint main() {\n    int a, b;\n    if (scanf("%d %d", &a, &b) != 2) return 1;\n    printf("%d\\n", sum(a, b));\n    return 0;\n}\n', readOnly: false, hidden: false, openByDefault: true },
  { path: 'sum.c', content: '#include "sum.h"\n\nint sum(int a, int b) {\n    /* Write your code here. */\n    return 0;\n}\n', readOnly: false, hidden: false, openByDefault: true },
  { path: 'sum.h', content: '#ifndef SUM_H\n#define SUM_H\nint sum(int a, int b);\n#endif\n', readOnly: true, hidden: false, openByDefault: true },
  { path: 'checks.c', content: 'int cove_hidden_marker(void) { return 0; }\n', readOnly: false, hidden: true, openByDefault: false },
];
const multiProject = { version: 1, files: multiFiles, sources: ['main.cpp', 'sum.c', 'checks.c'], includeLearnerSources: false, fileTree: 'OPEN' };
const bundle = files => files.map(file => `//@cove-file ${file.path}\n${file.content}`).join('\n');
const multiStarter = bundle(multiFiles.filter(file => !file.hidden));
sources.MULTI = bundle(multiFiles.filter(file => !file.hidden).map(file => file.path === 'sum.c' ? { ...file, content: '#include "sum.h"\n\nint sum(int a, int b) {\n    return a + b;\n}\n' } : file));
await db.material.create({ data: { id: ids.MULTI, lectureId: ids.lectureCpp, title: 'Sum in three files', type: 'PROGRAMMING_EXERCISE', position: 4, isVisible: true,
  programmingExercise: { create: { externalKey: randomUUID(), language: 'CPP', difficulty: 'EASY', description: '<p>Write <code>sum</code> in <code>sum.c</code>. <code>main.cpp</code> reads two integers and prints their sum.</p>',
    starterCode: multiStarter, sourceProject: multiProject, solutionCode: sources.MULTI,
    timeLimitMs: 1000, memoryLimitMb: 512, gradingMode: 'ELICE_STDIO', gradingSemanticVersion: 'elice-v1', continuationPolicy: 'CONTINUE_WITHIN_BUDGET', exitStatusPolicy: 'FAIL_ON_RUNTIME_ERROR', totalTimeLimitMs: 60000, comparatorTimeLimitMs: 100,
    materialMaximumHundredths: 10000, materialScorePolicy: 'PROPORTIONAL', solutions: { create: { position: 1, code: sources.MULTI } },
    testCases: { create: [
      { position: 1, input: '4 6\n', expectedOutput: '10', visibility: 'SAMPLE', weight: 1 },
      { position: 2, input: '3 5\n', expectedOutput: '8', visibility: 'HIDDEN', weight: 1 },
    ] } } },
} });
const javaFiles = [
  { path: 'Main.java', content: 'import java.util.Scanner;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner input = new Scanner(System.in);\n        int a = input.nextInt();\n        int b = input.nextInt();\n        System.out.println(Calculator.add(a, b));\n    }\n}\n', readOnly: true, hidden: false, openByDefault: true },
  { path: 'Calculator.java', content: 'public class Calculator {\n    public static int add(int a, int b) {\n        return a + b;\n    }\n}\n', readOnly: false, hidden: false, openByDefault: true },
  { path: 'Notes.java', content: '// This file is excluded from compilation.\n', readOnly: false, hidden: false, openByDefault: false },
];
const javaProject = { version: 1, files: javaFiles, sources: ['Main.java', 'Calculator.java'], includeLearnerSources: false, fileTree: 'OPEN' };
await db.material.create({ data: { id: ids.JAVA, lectureId: ids.lectureJava, title: 'Add two integers', type: 'PROGRAMMING_EXERCISE', position: 1, isVisible: true,
  programmingExercise: { create: { externalKey: randomUUID(), language: 'JAVA', difficulty: 'EASY',
    description: '<p>Implement <code>Calculator.add</code> in <code>Calculator.java</code>. The main method reads two integers and prints their sum.</p>',
    starterCode: bundle(javaFiles), sourceProject: javaProject, solutionCode: bundle(javaFiles),
    timeLimitMs: 1000, memoryLimitMb: 512, gradingMode: 'ELICE_STDIO', gradingSemanticVersion: 'elice-v1', continuationPolicy: 'CONTINUE_WITHIN_BUDGET', exitStatusPolicy: 'FAIL_ON_RUNTIME_ERROR', totalTimeLimitMs: 60000, comparatorTimeLimitMs: 100,
    materialMaximumHundredths: 10000, materialScorePolicy: 'PROPORTIONAL', solutions: { create: { position: 1, code: bundle(javaFiles) } },
    testCases: { create: [
      { position: 1, input: '19 23\n', expectedOutput: '42', visibility: 'SAMPLE', weight: 2 },
      { position: 2, input: '-31817 702\n', expectedOutput: '-31115', visibility: 'HIDDEN', weight: 1 },
      { position: 3, input: '16379 413\n', expectedOutput: '16792', visibility: 'HIDDEN', weight: 1 },
    ] },
  } },
} });
const javaReader = `import java.io.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in));
        System.out.print("Enter numbers: ");
        int sum = 0;
        String line;
        while ((line = input.readLine()) != null) sum += Integer.parseInt(line);
        System.out.println("Sum = " + sum);
    }
}
`;
await db.material.create({ data: { id: ids.JAVA_IO, lectureId: ids.lectureJava, title: 'Read until EOF', type: 'PROGRAMMING_EXERCISE', position: 2, isVisible: true,
  programmingExercise: { create: { externalKey: randomUUID(), language: 'JAVA', difficulty: 'EASY',
    description: '<p>Read one integer per line until the input ends. Print the sum.</p>',
    starterCode: javaReader, solutionCode: javaReader, solutions: { create: { position: 1, code: javaReader } },
    timeLimitMs: 2000, memoryLimitMb: 256, gradingMode: 'ELICE_STDIO', gradingSemanticVersion: 'elice-v1',
    continuationPolicy: 'CONTINUE_WITHIN_BUDGET', exitStatusPolicy: 'FAIL_ON_RUNTIME_ERROR', totalTimeLimitMs: 60000, comparatorTimeLimitMs: 100,
    materialMaximumHundredths: 10000, materialScorePolicy: 'PROPORTIONAL',
    testCases: { create: [{ position: 1, input: '10\n32\n', expectedOutput: 'Enter numbers: Sum = 42', visibility: 'SAMPLE', weight: 1 }] },
  } },
} });
// Dedicated learners keep concurrent attempts independent of the browser tests.
const peers = Array.from({ length: process.env.COVE_CLASSROOM_DAY === "1" ? 320 : 50 }, (_, i) => ({
  id: randomUUID(), authId: randomUUID(), membership: randomUUID(), name: 'peer' + i,
}));
await db.user.createMany({ data: peers.map(p => ({ id: p.id, authUserId: p.authId, username: p.name + ids.academy.slice(0, 8), displayName: p.name, email: p.name + '@fixture.invalid', status: 'ACTIVE' })) });
await db.academyMembership.createMany({ data: peers.map(p => ({ id: p.membership, academyId: ids.academy, userId: p.id, role: 'STUDENT', status: 'ACTIVE', joinedAt: new Date() })) });
await db.classEnrollment.createMany({ data: peers.map(p => ({ classId: ids.class, membershipId: p.membership, enrolledByUserId: ids.manager })) });
for (const peer of peers) identities[peer.name] = peer;
const driverFiles = [
  { ...javaFiles[0], content: '// private_driver_marker\n' + javaFiles[0].content, hidden: true, openByDefault: false, readOnly: false },
  javaFiles[1],
];
const driverCode = bundle(driverFiles.filter(file => !file.hidden));
const driverProject = { ...javaProject, files: driverFiles, includeLearnerSources: true };
const simpleJava = 'public class Main { public static void main(String[] args) { System.out.println(new java.util.Scanner(System.in).nextInt() + 1); } }';
const javaExercises = [
  [ids.JAVA_DRIVER, 3, 'Build an addition helper', driverCode, driverProject, [['19 23', '42'], ['12 8', '20']]],
  ...[10, 1, 5, 20].map((count, index) => {
    const key = count === 10 ? 'JAVA_LOAD' : 'JAVA_LOAD_' + count;
    ids[key] ??= randomUUID();
    return [ids[key], index + 4, 'Increment an integer (' + count + ' cases)', simpleJava, undefined,
      Array.from({ length: count }, (_, i) => [String(i), String(i + 1)])];
  }),
].map(([id, position, title, code, sourceProject, cases]) => ({
    id, title, type: 'PROGRAMMING_EXERCISE', position, isVisible: true,
    programmingExercise: { create: { externalKey: randomUUID(), language: 'JAVA', difficulty: 'EASY',
      description: position === 3 ? '<p>Implement Calculator.add using a helper file. The teacher supplies the driver.</p>' : '<p>Print the next integer.</p>',
      starterCode: code, sourceProject, solutionCode: code, solutions: { create: { position: 1, code } },
      timeLimitMs: 1000, memoryLimitMb: 512, gradingMode: 'ELICE_STDIO', gradingSemanticVersion: 'elice-v1',
      continuationPolicy: 'CONTINUE_WITHIN_BUDGET', exitStatusPolicy: 'FAIL_ON_RUNTIME_ERROR', totalTimeLimitMs: 60000, comparatorTimeLimitMs: 100,
      materialMaximumHundredths: 10000, materialScorePolicy: 'PROPORTIONAL',
      testCases: { create: cases.map(([input, expectedOutput], i) => ({ position: i + 1, input: input + '\n', expectedOutput, visibility: i ? 'HIDDEN' : 'SAMPLE', weight: 1 })) },
    } },
}));
await db.lecture.update({ where: { id: ids.lectureJava }, data: { materials: { create: javaExercises } } });
// A separate timed assessment with the same ten cases as the practice load.
const examTemplate = javaExercises.find(exercise => exercise.id === ids.JAVA_LOAD);
if (!examTemplate) throw new Error('Missing ten-case Java exercise');
ids.javaExam = randomUUID();
ids.javaExamItem = randomUUID();
await db.lecture.create({ data: {
  id: ids.javaExam, courseModuleId: ids.moduleJava, externalKey: randomUUID(),
  title: 'Java classroom exam', kind: 'TEST', position: 2, isVisible: true,
  test: { create: { timeLimitMinutes: 50, showScoreOnFinish: true, points: { [ids.javaExamItem]: 10000 } } },
  materials: { create: { ...examTemplate, id: ids.javaExamItem, position: 1,
    programmingExercise: { create: { ...examTemplate.programmingExercise.create, externalKey: randomUUID() } },
  } },
} });
await db.$disconnect();
const provider = nextAuthFixture(studio);
const auth = Object.fromEntries(Object.entries(identities).map(([role, user]) => [role, provider.storageState(user, providerOrigin)]));
async function handlePlayground(request, response, url) {
  if (!playground || request.method !== 'GET' || !['/', '/playground/login'].includes(url.pathname)) return false;
  if (request.headers.host !== '127.0.0.1:4327' || (url.pathname === '/playground/login' && request.headers['sec-fetch-site'] === 'cross-site')) {
    response.writeHead(403).end('Local playground only'); return true;
  }
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  if (!apiReady) { response.writeHead(503, { 'Retry-After': '1' }).end('The practice app is starting. Refresh shortly.'); return true; }
  if (url.pathname === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Local C and C++ Practice</title>
<body style="font:17px/1.6 system-ui;max-width:760px;margin:60px auto;padding:0 24px;color:#172033;background:#f5f7fb">
<h1>C and C++ Practice</h1><p>Your local Cove course is ready. Choose a problem to sign in as the student. No password is needed.</p>
<ul><li><a href="/playground/login?role=student&problem=C">C — Add two numbers</a></li><li><a href="/playground/login?role=student&problem=CPP">C++ — Add two numbers</a></li><li><a href="/playground/login?role=student&problem=CPP10">C++ — Ten test cases</a></li><li><a href="/playground/login?role=student&problem=MULTI">C++ — Sum in three files (main.cpp, sum.c, sum.h)</a></li></ul>
<p>The starter code already works. Enter <code>40 2</code> in <strong>Program input</strong>, click <strong>Run</strong>, and expect <code>42</code>. Then try <strong>Test run</strong> and <strong>Submit</strong>.</p>
<p>To try a compiler error, remove a semicolon. To try a runtime error, replace the code with <code>int main(void) { return 3; }</code>. Reset restores the working starter code.</p>
<p><a href="/playground/login?role=teacher">Open the teacher's class</a> · <a href="/playground/login?role=manager">Open course authoring as manager</a></p>
<p>Switching roles changes the account in this browser. Use a separate browser or private window to keep two roles open.</p>
<p style="font-size:14px;color:#5c6474">This is a disposable local database. Stopping the playground removes its course and submissions. Restart with <code>pnpm dev:c-cpp</code>; stop with <code>pnpm dev:c-cpp:stop</code>.</p></body></html>`);
    return true;
  }
  const role = url.searchParams.get('role');
  if (!['student', 'teacher', 'manager'].includes(role)) { response.writeHead(400).end('Choose a local role'); return true; }
  const state = provider.storageState(identities[role], providerOrigin);
  response.setHeader('Set-Cookie', state.cookies.map(cookie => `${cookie.name}=${cookie.value}; Path=/; SameSite=Lax; Max-Age=3600`));
  const problem = ['C', 'CPP', 'CPP10', 'MULTI'].includes(url.searchParams.get('problem')) ? url.searchParams.get('problem') : 'C';
  const target = role === 'student' ? `/academy/${slug}/learn/exercises/${ids[problem]}?classId=${ids.class}`
    : role === 'teacher' ? `/academy/${slug}/teach/classes/${ids.class}/progress`
    : `/academy/${slug}/content/courses/${ids.course}`;
  response.writeHead(302, { Location: studio + target }).end();
  return true;
}
const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url, providerOrigin);
    if (await handlePlayground(request, response, url)) return;
    if (!(await provider.handle(request, response, url))) response.writeHead(404).end();
  })().catch(() => response.writeHead(500).end('Local sign-in failed; check the playground API log.'));
});
await new Promise(r => server.listen(4327, '127.0.0.1', r));
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: '4317', WEB_ORIGIN: studio, DIRECT_URL: database.href,
  SUPABASE_URL: 'https://cpp-fixture-provider.invalid', SUPABASE_SECRET_KEY: 'local-cpp-fixture-private-key',
  BFF_SHARED_SECRET: 'local-cpp-bff-secret-only-never-production', MONITORING_REDIS_URL: redis.href,
  NATIVE_GRADING_ENABLED: 'true', NATIVE_GRADING_BRIDGE_ACK: 'filtered-compatibility-workers-v1', NATIVE_GRADING_MANIFEST: manifestPath,
  SUBMISSION_RATE_LIMIT: '100', SAMPLE_CHECK_PER_MINUTE: '60',
  DLAB_SSO_ENABLED: 'false', GUI_ENABLED: 'false', VIDEO_LESSONS_ENABLED: 'false',
});
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input.toString());
  return realFetch(url.origin === 'https://cpp-fixture-provider.invalid' ? providerOrigin + url.pathname + url.search : input, init);
};
const create = NestFactory.create.bind(NestFactory);
// Keep contract failures diagnosable without logging source or case input.
const getCheck = SampleCheckService.prototype.get;
SampleCheckService.prototype.get = async function (...args) {
  const view = await getCheck.apply(this, args);
  const validated = sampleCheckViewSchema.safeParse(view);
  if (!validated.success) console.error('Invalid local sample-check response', JSON.stringify({ issues: validated.error.issues, timings: view.timings }));
  return view;
};
NestFactory.create = async (...args) => loopbackApplication(await create(...args), async () => {
  // Earlier exercises can exhaust the shared student's daily points.
  const javaLearner = { name: peers[0].name, userId: peers[0].id, membershipId: peers[0].membership };
  await writeFile(resolve(directory, 'browser.json'), JSON.stringify({ ids, slug, sources, auth, javaLearner }), { mode: 0o600 });
  apiReady = true;
  console.log('Local C/C++ acceptance API ready');
});
// ConfigModule cannot load the checkout's .env after entering the owned fixture.
process.chdir(directory);
await import(new URL('../dist/src/main.js', import.meta.url));
