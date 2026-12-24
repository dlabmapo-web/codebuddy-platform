import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { lessonVideoHtml, type LessonVideoScope } from "@cove/shared";

import { AuditService } from "../academies/audit.service.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { SupportGrantResolver } from "../authorization/support-grant.resolver.js";
import { assertLessonVideos, syncLessonVideos } from "../content/lesson-videos.js";
import { courseCopyInclude, copyCourseTree } from "../content/library/course-tree-copy.js";
import type { PrismaService } from "../database/prisma.service.js";
import { ExamService } from "../exam/exam.service.js";
import { ExplanationService } from "../explanations/explanation.service.js";
import { PrismaClient } from "../generated/prisma/client.js";
import { CurriculumOutlineService } from "../learn/curriculum-outline.service.js";
import { captureTree } from "../library-sync/release.js";
import { ManualService } from "../manual/manual.service.js";
import { LessonVideoService } from "./lesson-video.service.js";

const url = process.env.COVE_INTEGRATION_DATABASE_URL;
const show = (...ids: string[]) => ids.map((assetId) => `<p>Watch</p>${lessonVideoHtml({ kind: "upload", assetId })}`).join("");

describe.skipIf(!url)("videos in lesson text on disposable PostgreSQL", () => {
  let statements = 0;
  const createClient = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: [{ emit: "event", level: "query" }] });
  let client: ReturnType<typeof createClient>;
  let db: PrismaService;
  let videos: LessonVideoService;
  let explanations: ExplanationService;
  const academyId = randomUUID(), foreignAcademyId = randomUUID(), courseId = randomUUID(), foreignCourseId = randomUUID();
  const lectureId = randomUUID(), foreignLectureId = randomUUID(), testLectureId = randomUUID(), classId = randomUUID();
  const people = Object.fromEntries(["manager", "student", "classmate", "outsider", "foreigner"].map((name) => [name, { id: randomUUID(), authUserId: randomUUID() }])) as Record<"manager" | "student" | "classmate" | "outsider" | "foreigner", { id: string; authUserId: string }>;
  const as = (name: keyof typeof people) => ({ authUserId: people[name].authUserId }) as SupabaseIdentity;
  const asset = { code: randomUUID(), quiz: randomUUID(), answer: randomUUID(), exam: randomUUID(), examAnswer: randomUUID(), hidden: randomUUID(), old: randomUUID(), preparing: randomUUID(), foreign: randomUUID(), option: randomUUID() };
  const material = { code: randomUUID(), quiz: randomUUID(), exam: randomUUID(), hidden: randomUUID() };
  const attemptId = randomUUID(), submissionId = randomUUID();
  const at = (id: string): LessonVideoScope => ({ kind: "material", academyId, id });
  const ids = async (who: keyof typeof people, scope: LessonVideoScope, wanted: string[]) => (await videos.read(as(who), scope, wanted)).map((v) => v.id).sort();
  const choice = (problemDescription: string, explanation: string) => ({
    version: 1 as const, question: "Q", problemDescription, selectionMode: "SINGLE" as const, shuffleOptions: false,
    explanationEnabled: true, explanation, options: [{ id: asset.option, content: "<p>a</p>" }, { id: randomUUID(), content: "<p>b</p>" }], correctOptionIds: [asset.option],
  });

  beforeAll(async () => {
    if (!["127.0.0.1", "localhost"].includes(new URL(url!).hostname)) throw new Error("Use a disposable loopback database");
    vi.stubEnv("EMBEDDED_VIDEOS_ENABLED", "true");
    vi.stubEnv("YOUTUBE_VIDEO_LESSONS_ENABLED", "true");
    client = createClient();
    client.$on("query", () => { statements += 1; });
    db = client as unknown as PrismaService;
    const access = new AcademyAccessService(db, new SupportGrantResolver(db));
    const none = {} as never;
    videos = new LessonVideoService(db, access,
      new ManualService(db, access, new AuditService(), none, none, none, none, none),
      new ExamService(db, access, new AuditService(), none, none, none));
    explanations = new ExplanationService(db, access, { copyRemoteImages: async (_a: string, _c: string, html: string) => ({ html }) } as never, new AuditService(), new CurriculumOutlineService(db), { revokeMaterial: vi.fn() } as never);

    const org = await client.organization.create({ data: { name: "Text videos", slug: `tv-${academyId}` } });
    await client.academy.createMany({ data: [academyId, foreignAcademyId].map((id) => ({ id, organizationId: org.id, name: "Text videos", slug: `tv-${id}`, status: "ACTIVE" as const })) });
    await client.user.createMany({ data: Object.values(people).map((p) => ({ ...p, status: "ACTIVE" as const })) });
    await client.academyMembership.create({ data: { academyId, userId: people.manager.id, role: "MANAGER", status: "ACTIVE" } });
    await client.academyMembership.create({ data: { academyId: foreignAcademyId, userId: people.foreigner.id, role: "MANAGER", status: "ACTIVE" } });
    const [student, classmate] = await Promise.all((["student", "classmate", "outsider"] as const).map((name) =>
      client.academyMembership.create({ data: { academyId, userId: people[name].id, role: "STUDENT", status: "ACTIVE" } })));
    for (const [id, academy, lecture] of [[courseId, academyId, lectureId], [foreignCourseId, foreignAcademyId, foreignLectureId]] as const) {
      await client.course.create({ data: { id, academyId: academy, createdByUserId: people.manager.id, title: "C", isVisible: true } });
      const module = await client.courseModule.create({ data: { courseId: id, externalKey: randomUUID(), title: "M", position: 1, isVisible: true } });
      await client.lecture.create({ data: { id: lecture, courseModuleId: module.id, externalKey: randomUUID(), title: "L", position: 1, isVisible: true } });
      if (id === courseId) await client.lecture.create({ data: { id: testLectureId, courseModuleId: module.id, externalKey: randomUUID(), title: "Test", position: 2, isVisible: true, kind: "TEST", test: { create: { timeLimitMinutes: 50 } } } });
    }
    await client.class.create({ data: { id: classId, academyId, createdByUserId: people.manager.id, name: "K", courseAssignments: { create: { courseId, assignedByUserId: people.manager.id } } } });
    await client.classEnrollment.createMany({ data: [student!, classmate!].map((m) => ({ classId, membershipId: m.id, enrolledByUserId: people.manager.id })) });
    await client.videoAsset.createMany({ data: Object.entries(asset).filter(([name]) => name !== "option").map(([name, id]) => ({
      id, requestKey: randomUUID(), objectKey: `${id}/original`, uploaderUserId: people.manager.id, filename: `private-${name}.mp4`, byteSize: 5n, durationMs: 9000,
      academyId: name === "foreign" ? foreignAcademyId : academyId, courseId: name === "foreign" ? foreignCourseId : courseId, lectureId: name === "foreign" ? foreignLectureId : lectureId,
      state: name === "preparing" ? "PROCESSING" : "READY", outputs: name === "preparing" ? [] : ["ready/master.m3u8", "ready/playback.mp4", "ready/poster.jpg"],
    })) });
    const add = (id: string, lecture: string, position: number, type: "PROGRAMMING_EXERCISE" | "MULTIPLE_CHOICE", isVisible = true) =>
      client.material.create({ data: { id, lectureId: lecture, type, position, title: "m", isVisible } });
    await add(material.code, lectureId, 1, "PROGRAMMING_EXERCISE");
    await add(material.quiz, lectureId, 2, "MULTIPLE_CHOICE");
    await add(material.hidden, lectureId, 3, "PROGRAMMING_EXERCISE", false);
    await add(material.exam, testLectureId, 1, "MULTIPLE_CHOICE");
    await client.programmingExercise.createMany({ data: ([[material.code, show(asset.code, asset.old, asset.preparing)], [material.hidden, show(asset.hidden)]] as const)
      .map(([materialId, description]) => ({ materialId, description, externalKey: randomUUID(), difficulty: "EASY" as const, starterCode: "" })) });
    await client.manualMaterial.createMany({ data: [
      { materialId: material.quiz, multipleChoice: choice(show(asset.quiz), show(asset.answer)) },
      { materialId: material.exam, multipleChoice: choice(show(asset.exam), show(asset.examAnswer)) },
    ] });
    await client.$transaction((tx) => syncLessonVideos(tx, Object.values(material), { created: true }));
    await client.testAttempt.create({ data: { id: attemptId, lectureId: testLectureId, classId, userId: people.student.id, attemptNo: 1, consentedAt: new Date(), itemsSnapshot: [{ materialId: material.exam, pointsHundredths: 100, position: 1 }] } });
  });
  afterEach(() => { vi.stubEnv("EMBEDDED_VIDEOS_ENABLED", "true"); });
  afterAll(async () => { vi.unstubAllEnvs(); await client?.$disconnect(); });

  it("lets only this material's learners play it, whatever id they ask for", async () => {
    const all = Object.values(asset);
    const code = [asset.code, asset.old, asset.preparing].sort();
    expect(await ids("student", at(material.code), all)).toEqual(code);
    expect(await ids("manager", at(material.code), all)).toEqual(code);
    expect(await ids("outsider", at(material.code), all)).toEqual([]);
    await expect(ids("foreigner", at(material.code), all)).rejects.toBeDefined();
    expect(await ids("foreigner", { kind: "material", academyId: foreignAcademyId, id: material.code }, all)).toEqual([]);
    expect(await ids("student", at(material.hidden), all)).toEqual([]);
    expect(await ids("manager", at(material.hidden), all)).toEqual([asset.hidden]);
  });

  it("tells a student nothing about the file beyond what plays it", async () => {
    const read = await videos.read(as("student"), at(material.code), [asset.code, asset.preparing]);
    expect(read.find((v) => v.id === asset.code)).toMatchObject({ state: "READY", mp4Path: "ready/playback.mp4" });
    expect(read.find((v) => v.id === asset.preparing)?.state).toBe("PREPARING");
    expect(JSON.stringify(read)).not.toMatch(/private-|filename|byteSize|failureCode/);
  });

  it("serves only published files of a video that is ready", async () => {
    await expect(videos.mediaKey(as("student"), at(material.code), asset.code, "ready/playback.mp4")).resolves.toEqual({ bucket: "course-videos", key: `${academyId}/${asset.code}/ready/playback.mp4` });
    for (const [id, path] of [[asset.code, "original"], [asset.preparing, "ready/playback.mp4"], [asset.quiz, "ready/playback.mp4"], [asset.foreign, "ready/playback.mp4"]] as const)
      await expect(videos.mediaKey(as("student"), at(material.code), id, path)).rejects.toMatchObject({ status: 404 });
  });

  it("keeps an explanation's video private until the answer is completed", async () => {
    const both = [asset.quiz, asset.answer];
    expect(await ids("student", at(material.quiz), both)).toEqual([asset.quiz]);
    expect(await ids("manager", at(material.quiz), both)).toEqual([...both].sort());
    const definition = choice(show(asset.quiz), show(asset.answer));
    const wrongId = randomUUID();
    for (const [id, completed] of [[submissionId, true], [wrongId, false]] as const)
      await client.manualSubmission.create({ data: { id, materialId: material.quiz, userId: people.student.id, classId, files: [], profile: {}, revision: 1, maximumHundredths: 100, includeInScore: false, requestKey: randomUUID(),
      multipleChoiceAssessment: { create: { definition, selectedOptionIds: [asset.option], displayOrder: [asset.option], verdict: completed ? "CORRECT" : "INCORRECT", scoreHundredths: completed ? 100 : 0, completed } } } });
    const own = { kind: "submission", academyId, id: material.quiz, classId, extra: submissionId } as const;
    expect(await ids("student", own, both)).toEqual([...both].sort());
    expect(await ids("manager", own, both)).toEqual([...both].sort());
    await expect(ids("classmate", own, both)).rejects.toMatchObject({ status: 404 });
    expect(await ids("student", { ...own, extra: wrongId }, both)).toEqual([asset.quiz]);
  });

  it("opens a test's videos only inside the student's own attempt", async () => {
    const both = [asset.exam, asset.examAnswer];
    const scope = { kind: "attempt", academyId, id: material.exam, extra: attemptId } as const;
    expect(await ids("student", at(material.exam), both)).toEqual([]);
    expect(await ids("student", scope, both)).toEqual([asset.exam]);
    await expect(ids("classmate", scope, both)).rejects.toBeDefined();
    await expect(ids("student", { ...scope, id: material.quiz }, [asset.quiz])).rejects.toBeDefined();
  });

  it("gives the editing scope to staff, for this course's uploads only", async () => {
    const scope = { kind: "course", academyId, id: courseId } as const;
    expect(await ids("manager", scope, [asset.hidden, asset.foreign])).toEqual([asset.hidden]);
    await expect(ids("student", scope, [asset.hidden])).rejects.toBeDefined();
  });

  it("keeps a removed video for a past quiz answer, and only for its owner", async () => {
    const saved = { userId: people.student.id, materialId: material.code, sourceMaterialId: material.code, courseId, classId, gradingRevision: 1, language: "PYTHON" as const, timeLimitMs: 1000, memoryLimitMb: 128, code: "", totalCount: 1, engineVersion: "fixture",
      problemTitle: "p", courseTitle: "c", moduleTitle: "m", lectureTitle: "l", modulePosition: 1, lecturePosition: 1, problemPosition: 1, quizSnapshot: { description: show(asset.old) } };
    await client.submission.create({ data: saved });
    await client.programmingExercise.update({ where: { materialId: material.code }, data: { description: show(asset.code, asset.preparing) } });
    await client.$transaction((tx) => syncLessonVideos(tx, [material.code]));
    expect(await client.materialVideo.findFirst({ where: { materialId: material.code, assetId: asset.old } })).toMatchObject({ isCurrent: false });
    expect(await ids("student", at(material.code), [asset.old])).toEqual([asset.old]);
    expect(await ids("classmate", at(material.code), [asset.old])).toEqual([]);
  });

  it("checks new videos on save and leaves existing ones alone", async () => {
    const save = (html: string, previousHtml: string[] = []) => client.$transaction((tx) => assertLessonVideos(tx, { academyId, courseId, html: [html], previousHtml }));
    await expect(save(show(asset.code))).resolves.toBeUndefined();
    await expect(save(show(asset.foreign))).rejects.toMatchObject({ code: "CONTENT_VALIDATION_FAILED" });
    await expect(save(show(asset.foreign), [show(asset.foreign)])).resolves.toBeUndefined();
    await expect(save(show(...Array(11).fill(asset.code)))).rejects.toMatchObject({ code: "CONTENT_VALIDATION_FAILED" });
    vi.stubEnv("EMBEDDED_VIDEOS_ENABLED", "false");
    await expect(save(show(asset.code))).rejects.toMatchObject({ code: "CONTENT_VALIDATION_FAILED" });
    await expect(save(show(asset.code), [show(asset.code)])).resolves.toBeUndefined();
  });

  it("saves an explanation's videos in both panes and drops them when they leave the text", async () => {
    const input = { academyId, courseId, lectureId, title: "Lesson", body: show(asset.code), sideBody: show(asset.hidden), isVisible: true };
    const { materialId, revision } = await explanations.save(as("manager"), input as never);
    expect(await ids("student", at(materialId), [asset.code, asset.hidden])).toEqual([asset.code, asset.hidden].sort());
    await explanations.save(as("manager"), { ...input, materialId, expectedRevision: revision, body: "<p>Text</p>", sideBody: null } as never);
    expect(await client.materialVideo.count({ where: { materialId } })).toBe(0);
    await expect(explanations.save(as("manager"), { ...input, body: show(asset.foreign) } as never)).rejects.toMatchObject({ code: "CONTENT_VALIDATION_FAILED" });
  });

  it("copies text videos to a new course without copying files, and names them in a release", async () => {
    const copyCourse = async (tx: Parameters<typeof copyCourseTree>[0]) => {
      const source = await tx.course.findUniqueOrThrow({ where: { id: courseId }, include: courseCopyInclude });
      const copy = await tx.course.create({ data: { academyId, title: "Copy", createdByUserId: people.manager.id } });
      await copyCourseTree(tx, source, copy.id, "PRESERVE_VISIBILITY");
      return copy;
    };
    // Like a video lesson, a text video must finish processing before its course is copied.
    await expect(client.$transaction(copyCourse)).rejects.toMatchObject({ code: "LIBRARY_IMPORT_CONTENT_INVALID" });
    await client.videoAsset.update({ where: { id: asset.preparing }, data: { state: "READY", outputs: ["ready/playback.mp4"] } });
    await client.$transaction(async (tx) => {
      const copy = await copyCourse(tx);
      const rows = await tx.materialVideo.findMany({ where: { material: { lecture: { courseModule: { courseId: copy.id } } } }, select: { assetId: true, audience: true } });
      expect(rows).toEqual(expect.arrayContaining([{ assetId: asset.code, audience: "PUBLIC" }, { assetId: asset.answer, audience: "PRIVATE" }]));
      expect(await tx.videoAsset.count({ where: { courseId: copy.id } })).toBe(0);
      const tree = await captureTree(tx, courseId);
      expect(JSON.stringify(tree)).toContain(asset.code);
    });
  });

  it("costs the same few statements for one video and for ten", async () => {
    const count = async (run: () => Promise<unknown>) => { statements = 0; await run(); return statements; };
    const one = await count(() => videos.read(as("student"), at(material.code), [asset.code]));
    const two = await count(() => videos.read(as("student"), at(material.code), [asset.code, asset.preparing]));
    const media = await count(() => videos.mediaKey(as("student"), at(material.code), asset.code, "ready/playback.mp4"));
    const attempt = await count(() => videos.read(as("student"), { kind: "attempt", academyId, id: material.exam, extra: attemptId }, [asset.exam]));
    console.info("Text video SQL statement counts", { one, two, media, attempt });
    expect(two).toBe(one);
    expect(one).toBeLessThanOrEqual(5);
    expect(media).toBe(one);
  });
});
