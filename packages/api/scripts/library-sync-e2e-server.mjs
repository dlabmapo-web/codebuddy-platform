// Isolated browser acceptance. Production never imports this identity provider.
import "reflect-metadata";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { nextAuthFixture } from "../../../deploy/native/next-auth-fixture.mjs";
import { loopbackApplication } from "../../../deploy/native/loopback-application.mjs";

const directory = process.env.COVE_LIBRARY_SYNC_BUILD_DIR;
const academyCopy = process.env.COVE_LIBRARY_SYNC_SCENARIO === "academy-copy";
const legacySetup = process.env.COVE_LIBRARY_SYNC_SCENARIO === "legacy-setup";
const tenProblems = process.env.COVE_LIBRARY_SYNC_SCENARIO === "ten-problems";
const caseReview = process.env.COVE_LIBRARY_SYNC_SCENARIO === "test-case-review";
const visibility = process.env.COVE_LIBRARY_SYNC_SCENARIO === "visibility";
const courseTrash = process.env.COVE_LIBRARY_SYNC_SCENARIO === "course-trash";
const fixtureCases = [
  { label: "Small numbers", input: "1", expectedOutput: "2", visibility: "SAMPLE" },
  { label: "Long batch input", ...batchValues(36), visibility: "HIDDEN" },
  { label: "Negative balance", input: "-5", expectedOutput: "-10", visibility: "SAMPLE" },
  { label: "Range boundary", input: "100 100", expectedOutput: "200", visibility: "HIDDEN" },
];
function batchValues(dayTen) {
  const days = Array.from({ length: 24 }, (_, index) => index + 1);
  return {
    input: [24, ...days.map(day => `${day} ${day === 10 || day % 2 ? 101 : 202} ${day === 10 ? dayTen : 8 + day * 4}`)].join("\n"),
    expectedOutput: days.map(day => `day ${String(day).padStart(2, "0")} total ${day === 10 ? dayTen * 2 : day * 12}`).join("\n"),
  };
}
const database = new URL(process.env.DATABASE_URL ?? "http://invalid");
if (
  !directory ||
  process.env.DOTENV_CONFIG_PATH !== "/dev/null" ||
  database.hostname !== "127.0.0.1" ||
  database.pathname !== "/cove_library_sync"
)
  throw Error("Explicit disposable sync database required");
const studio = "http://127.0.0.1:3342",
  providerOrigin = "http://127.0.0.1:4343";
Object.assign(process.env, {
  NODE_ENV: "test",
  PORT: "4342",
  WEB_ORIGIN: studio,
  SUPABASE_URL: "https://sync-fixture.invalid",
  SUPABASE_SECRET_KEY: "local-sync-secret",
  BFF_SHARED_SECRET: "local-library-sync-browser-only-never-production",
  MONITORING_REDIS_URL: process.env.REDIS_URL,
  LIBRARY_SYNC_ENABLED: "true",
  DLAB_SSO_ENABLED: "false",
  GUI_ENABLED: "false",
  VIDEO_LESSONS_ENABLED: "false",
  MULTIPLE_CHOICE_ENABLED: "true",
});
const provider = nextAuthFixture(studio);
const server = createServer((req, res) => {
  const url = new URL(req.url, providerOrigin);
  void provider
    .handle(req, res, url)
    .then((found) => {
      if (!found) res.writeHead(404).end();
    })
    .catch(() => res.writeHead(500).end());
});
await new Promise((r) => server.listen(4343, "127.0.0.1", r));
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(
    typeof input === "string" ? input : (input.url ?? input.toString()),
  );
  return realFetch(
    url.origin === "https://sync-fixture.invalid"
      ? providerOrigin + url.pathname + url.search
      : input,
    init,
  );
};
const load = (path) =>
  import(pathToFileURL(resolve(directory, "src", path)).href);
const { PrismaService } = await load("database/prisma.service.js");
const { AuditService } = await load("academies/audit.service.js");
const { AcademyAccessService } = await load(
  "authorization/academy-access.service.js",
);
const { SupportGrantResolver } = await load(
  "authorization/support-grant.resolver.js",
);
const { AcademyLibraryService } = await load(
  "content/library/academy-library.service.js",
);
const { publishRelease } = await load("library-sync/release-access.js");
const ids = Object.fromEntries(
  [
    "org",
    "library",
    "academy",
    "admin",
    "manager",
    "student",
    "master",
    "module",
    "lecture",
    "explanation",
    "exercise",
    "choice",
    "classId",
  ].map((k) => [k, randomUUID()]),
);
const identities = Object.fromEntries(
  ["admin", "manager", "student"].map((k) => [
    k,
    { id: ids[k], authId: randomUUID() },
  ]),
);
const auth = Object.fromEntries(
  Object.entries(identities).map(([k, u]) => [
    k,
    provider.storageState(u, providerOrigin),
  ]),
);
const slug = academyCopy ? "cove" : tenProblems
  ? "cove-development"
  : "sync-browser-" + ids.academy.slice(0, 8);
let copyId, explanationId, exerciseId, visibilityCopies;
const create = NestFactory.create.bind(NestFactory);
NestFactory.create = async (...args) => {
  const app = await create(...args);
  const db = app.get(PrismaService);
  const audit = new AuditService();
  await db.organization.create({
    data: { id: ids.org, name: "Sync browser", slug },
  });
  await db.user.createMany({
    data: Object.entries(identities).map(([k, u]) => ({
      id: u.id,
      authUserId: u.authId,
      status: "ACTIVE",
      platformRole: k === "admin" ? "ADMIN" : "USER",
      username: k + u.id.slice(0, 8),
      displayName: k,
      email: k + "@fixture.invalid",
    })),
  });
  await db.academy.createMany({
    data: [
      {
        id: ids.library,
        organizationId: ids.org,
        kind: "LIBRARY",
        name: "Library",
        slug: "lib-" + slug,
      },
      {
        id: ids.academy,
        organizationId: ids.org,
        name: visibility ? "Gangnam Campus" : courseTrash ? "Mapo Demo Campus" : tenProblems ? "Cove Development" : "Sync academy",
        slug,
      },
    ],
  });
  await db.academyMembership.createMany({
    data: [
      {
        academyId: ids.academy,
        userId: ids.manager,
        role: academyCopy || caseReview || courseTrash || visibility ? "MANAGER" : "TEAM_LEAD",
        status: "ACTIVE",
      },
      {
        academyId: ids.academy,
        userId: ids.student,
        role: "STUDENT",
        status: "ACTIVE",
      },
    ],
  });
  await db.academyFeatureFlag.create({
    data: {
      academyId: ids.academy,
      feature: "LIBRARY_COURSE_SYNC",
      isEnabled: true,
    },
  });
  // The detailed scenario creates every course/material and makes every
  // authoring change through authenticated product APIs. Only identities,
  // organization, library and the academy are provisioned here.
  if (tenProblems)
    return loopbackApplication(app, async () => {
      await writeFile(
        resolve(directory, "browser.json"),
        JSON.stringify({ ids, slug, auth }),
        { mode: 0o600 },
      );
      console.log("Cove Development ten-problem scenario ready");
    });
  if (academyCopy) {
    for (const broken of [true, false]) {
      const title = broken ? "Copy fixture with hidden quiz" : "Copy fixture draft";
      const course = await db.course.create({
        data: { academyId: ids.academy, title, isVisible: true, createdByUserId: ids.manager },
      });
      const module = await db.courseModule.create({
        data: { courseId: course.id, externalKey: "copy-m", title: "Practice module", position: 1, isVisible: true },
      });
      const lecture = await db.lecture.create({
        data: { courseModuleId: module.id, externalKey: "copy-l", title: "Practice lesson", position: 1, isVisible: true },
      });
      if (broken) {
        await db.material.create({
          data: {
            lectureId: lecture.id, type: "MULTIPLE_CHOICE", title: "Hidden quiz", position: 1, isVisible: false,
            manualMaterial: { create: { multipleChoice: {
              question: "Choose a number", selectionMode: "SINGLE",
              options: ["One", "Two"].map((content) => ({ id: randomUUID(), content })),
              correctOptionIds: [randomUUID()],
            } } },
          },
        });
      } else {
        await db.material.create({
          data: {
            lectureId: lecture.id, title: "Draft exercise", position: 1, type: "PROGRAMMING_EXERCISE",
            programmingExercise: { create: { externalKey: "draft", difficulty: "EASY" } },
          },
        });
      }
    }
    const legacy = await db.course.create({
      data: {
        academyId: ids.library, title: "Published legacy course", isVisible: true, createdByUserId: ids.admin,
        modules: { create: { title: "Legacy module", externalKey: "legacy-module", position: 1 } },
      },
    });
    const released = await db.course.create({
      data: { academyId: ids.library, title: "Published course already copied", isVisible: true, createdByUserId: ids.admin },
    });
    await db.course.createMany({
      data: [
        { academyId: ids.library, title: "Library draft only", isVisible: false, createdByUserId: ids.admin },
        { academyId: ids.library, title: "Withdrawn library course", isVisible: true, retiredAt: new Date(), createdByUserId: ids.admin },
      ],
    });
    const access = new AcademyAccessService(db, new SupportGrantResolver(db));
    await new AcademyLibraryService(db, access, audit).adopt(
      { authUserId: identities.manager.authId },
      { academyId: ids.academy, libraryCourseId: released.id, title: "Existing copy in this academy" },
    );
    if (await db.libraryRelease.count({ where: { libraryCourseId: legacy.id } }))
      throw Error("Legacy catalog fixture must have no release");
    return loopbackApplication(app, async () => {
      await writeFile(resolve(directory, "browser.json"), JSON.stringify({ auth, slug }), { mode: 0o600 });
      console.log("Academy course copy acceptance ready");
    });
  }
  await db.course.create({
    data: {
      id: ids.master,
      academyId: ids.library,
      title: visibility ? "Python Foundations" : courseTrash ? "Python Track" : "Sync acceptance",
      description: visibility ? "Weekly lessons and programming practice" : courseTrash ? "Learn Python with short lessons and hands-on practice." : "Library browser acceptance",
      isVisible: true,
      createdByUserId: ids.admin,
    },
  });
  await db.courseModule.create({
    data: {
      id: ids.module,
      courseId: ids.master,
      externalKey: "m",
      ...(visibility ? { libraryDefaultVisible: false } : {}),
      title: visibility ? "Week 2 · Expressions" : courseTrash ? "Python basics" : "Module",
      position: 1,
      isVisible: true,
    },
  });
  await db.lecture.create({
    data: {
      id: ids.lecture,
      courseModuleId: ids.module,
      externalKey: "l",
      title: visibility ? "Working with numbers" : courseTrash ? "CH01 · Getting started" : "Lecture",
      position: 1,
      isVisible: true,
    },
  });
  await db.material.create({
    data: {
      id: ids.explanation,
      lectureId: ids.lecture,
      type: "EXPLANATION",
      title: visibility ? "Arithmetic operators" : courseTrash ? "Introduction to Python" : "Explanation",
      position: 1,
      isVisible: true,
      explanationMaterial: { create: { body: "<p>Original library text</p>" } },
    },
  });
  await db.material.create({
    data: {
      id: ids.exercise,
      lectureId: ids.lecture,
      type: "PROGRAMMING_EXERCISE",
      title: visibility ? "Double a number" : courseTrash ? "Print practice" : caseReview ? "Calculate batch totals" : "Solved problem",
      position: 2,
      isVisible: true,
      programmingExercise: {
        create: {
          externalKey: "p",
          difficulty: "EASY",
          description: courseTrash ? "<p>Write a program that reads an integer and prints twice its value.</p>" : "<p>Add</p>",
          ...(courseTrash ? { starterCode: "number = int(input())\n# Print twice the number." } : {}),
          ...(caseReview ? {
            gradingMode: "ELICE_STDIO", inputPromptPolicy: "INCLUDE", gradingSemanticVersion: "elice-v1",
            totalTimeLimitMs: 10000, comparatorTimeLimitMs: 1000, materialMaximumHundredths: 10000, materialScorePolicy: "PROPORTIONAL",
          } : {}),
          testCases: {
            create: caseReview ? fixtureCases.map((item, index) => ({ ...item, position: index + 1 })) : [
              {
                position: 1,
                input: "1",
                expectedOutput: "2",
                visibility: "SAMPLE",
              },
              ...(courseTrash ? [{ position: 2, input: "1001", expectedOutput: "2002", visibility: "HIDDEN" }] : []),
            ],
          },
        },
      },
    },
  });
  await db.material.create({
    data: {
      id: ids.choice, lectureId: ids.lecture, type: "MULTIPLE_CHOICE", title: visibility ? "Check your understanding" : courseTrash ? "Warm-up quiz" : "Quiz options", position: 3, isVisible: true,
      manualMaterial: { create: { files: {}, multipleChoice: {
        version: 1, question: "What is double 4?", selectionMode: "SINGLE", problemDescription: "",
        options: [4, 8, 16].map((value, index) => ({ id: `${ids.choice.slice(0, -1)}${index}`, content: `<p>${value}</p>` })),
        correctOptionIds: [`${ids.choice.slice(0, -1)}1`], shuffleOptions: false, explanationEnabled: false, explanation: "",
      } } },
    },
  });
  if (visibility) {
    await db.courseModule.update({ where: { id: ids.module }, data: { position: 2 } });
    await db.courseModule.create({ data: {
      courseId: ids.master, externalKey: "intro", title: "Week 1 · First steps", position: 1, isVisible: true,
      lectures: { create: { externalKey: "first", title: "Your first program", position: 1, isVisible: true,
        materials: { create: { type: "EXPLANATION", title: "Hello, Python", position: 1, isVisible: true,
          explanationMaterial: { create: { body: "<p>Use print() to display a greeting.</p>" } } } },
      } },
    } });
  }
  await db.$transaction((tx) =>
    publishRelease(tx, audit, {
      libraryCourseId: ids.master,
      note: "First",
      actorUserId: ids.admin,
      requireChanges: false,
    }),
  );
  const access = new AcademyAccessService(db, new SupportGrantResolver(db));
  if (legacySetup) {
    const { copyCourseTree, courseCopyInclude } = await load(
      "content/library/course-tree-copy.js",
    );
    const source = await db.course.findUniqueOrThrow({
      where: { id: ids.master },
      include: courseCopyInclude,
    });
    copyId = randomUUID();
    await db.$transaction(async (tx) => {
      await tx.course.create({
        data: {
          id: copyId,
          academyId: ids.academy,
          sourceCourseId: ids.master,
          sourceContentRevision: 1,
          title: "Mapo pilot",
          baselineRevision: 1,
          createdByUserId: ids.manager,
          isVisible: true,
        },
      });
      await copyCourseTree(tx, source, copyId, "ACADEMY_ADOPTION");
    });
    const local = await db.material.findMany({
      where: { lecture: { courseModule: { courseId: copyId } } },
    });
    exerciseId = local.find((n) => n.type === "PROGRAMMING_EXERCISE").id;
    explanationId = local.find((n) => n.type === "EXPLANATION").id;
  } else {
    copyId = (
      await new AcademyLibraryService(db, access, audit).adopt(
        { authUserId: identities.manager.authId },
        {
          academyId: ids.academy,
          libraryCourseId: ids.master,
          title: visibility ? "Python Foundations" : courseTrash ? "Python Track" : "Sync acceptance",
        },
      )
    ).id;
    const links = await db.librarySyncLink.findMany({
      where: { copyCourseId: copyId },
    });
    explanationId = links.find((l) => l.nodeKey === ids.explanation).localId;
    exerciseId = links.find((l) => l.nodeKey === ids.exercise).localId;
  }
  if (visibility) {
    const mapo = { id: randomUUID(), slug: "mapo-" + slug, name: "Mapo Campus" };
    const bundang = { id: randomUUID(), slug: "bundang-" + slug, name: "Bundang Campus" };
    const campuses = [mapo, bundang];
    await db.academy.createMany({ data: campuses.map(c => ({ ...c, organizationId: ids.org })) });
    await Promise.all([
      db.academyMembership.createMany({ data: campuses.map(c => ({
        academyId: c.id, userId: ids.manager, role: "MANAGER", status: "ACTIVE",
      })) }),
      db.academyFeatureFlag.createMany({ data: campuses.map(c => ({
        academyId: c.id, feature: "LIBRARY_COURSE_SYNC", isEnabled: true,
      })) }),
    ]);
    const library = new AcademyLibraryService(db, access, audit);
    const adopt = async c => ({
      slug: c.slug,
      copyId: (await library.adopt({ authUserId: identities.manager.authId },
        { academyId: c.id, libraryCourseId: ids.master, title: "Python Foundations" })).id,
    });
    const [second, third] = await Promise.all([adopt(mapo), adopt(bundang)]);
    visibilityCopies = { mapo: second, bundang: third };
  }
  if (caseReview) {
    const update = (label, data) => db.exerciseTestCase.updateMany({ where: { exerciseMaterialId: exerciseId, label }, data });
    await Promise.all([
      update("Small numbers", { input: "4", expectedOutput: "8" }),
      update("Long batch input", batchValues(42)),
      update("Negative balance", { weight: 2, timeLimitMsOverride: 1200 }),
      update("Range boundary", { input: "100 101", expectedOutput: "201" }),
    ]);
  } else if (!legacySetup)
    await db.exerciseTestCase.updateMany({
      where: { exerciseMaterialId: exerciseId },
      data: { input: "4", expectedOutput: "8" },
    });
  await db.explanationMaterial.update({
    where: { materialId: explanationId },
    data: { body: "<p>Academy custom text</p>", revision: { increment: 1 } },
  });
  await db.class.create({
    data: {
      id: ids.classId,
      academyId: ids.academy,
      name: "Sync class",
      createdByUserId: ids.manager,
    },
  });
  await db.classCourse.create({
    data: {
      classId: ids.classId,
      courseId: copyId,
      assignedByUserId: ids.manager,
    },
  });
  const membership = await db.academyMembership.findUniqueOrThrow({
    where: {
      academyId_userId: { academyId: ids.academy, userId: ids.student },
    },
  });
  await db.classEnrollment.create({
    data: {
      classId: ids.classId,
      membershipId: membership.id,
      enrolledByUserId: ids.manager,
    },
  });
  await db.studentExerciseProgress.create({
    data: {
      userId: ids.student,
      materialId: exerciseId,
      status: "SOLVED",
      gradingRevision: 1,
      attemptCount: 1,
      bestPassed: 1,
      bestScore: 100,
      firstSolvedAt: new Date(),
    },
  });
  if (legacySetup) {
    await db.programmingExercise.update({
      where: { materialId: ids.exercise },
      data: { submissionPolicy: "MANUAL_REVIEW" },
    });
    await db.course.update({
      where: { id: ids.master },
      data: { contentRevision: { increment: 1 } },
    });
    await db.$transaction((tx) =>
      publishRelease(tx, audit, {
        libraryCourseId: ids.master,
        note: "Teacher grading",
        actorUserId: ids.admin,
        requireChanges: true,
      }),
    );
    // Stage the next release. The browser publishes it after resolving the first difference.
    await db.programmingExercise.update({
      where: { materialId: ids.exercise },
      data: { submissionPolicy: "AUTOMATIC" },
    });
  } else if (!courseTrash && !visibility) {
    await db.explanationMaterial.update({
      where: { materialId: ids.explanation },
      data: {
        body: "<p>Corrected library text</p>",
        revision: { increment: 1 },
      },
    });
    if (caseReview) {
      const update = (label, data) => db.exerciseTestCase.updateMany({ where: { exerciseMaterialId: ids.exercise, label }, data });
      await Promise.all([
        update("Small numbers", { input: "6", expectedOutput: "12" }),
        update("Long batch input", batchValues(48)),
        update("Negative balance", { weight: 3, visibility: "HIDDEN", timeLimitMsOverride: 1500, softTimeLimitMs: 900, softPenalty: 1 }),
        db.exerciseTestCase.deleteMany({ where: { exerciseMaterialId: ids.exercise, label: "Range boundary" } }),
      ]);
    } else {
      await db.exerciseTestCase.updateMany({
        where: { exerciseMaterialId: ids.exercise },
        data: { input: "6", expectedOutput: "12" },
      });
    }
  }
  if (!courseTrash && !visibility) await db.course.update({
    where: { id: ids.master },
    data: { contentRevision: { increment: 1 } },
  });
  return loopbackApplication(app, async () => {
    await writeFile(
      resolve(directory, "browser.json"),
      JSON.stringify({ ids, slug, auth, copyId, explanationId, exerciseId, visibilityCopies }),
      { mode: 0o600 },
    );
    console.log("Library sync acceptance ready");
  });
};
process.chdir(directory);
await load("main.js");
