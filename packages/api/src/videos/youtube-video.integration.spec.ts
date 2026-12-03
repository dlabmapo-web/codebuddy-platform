import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditService } from "../academies/audit.service.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { SupportGrantResolver } from "../authorization/support-grant.resolver.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { courseCopyInclude, copyCourseTree } from "../content/library/course-tree-copy.js";
import type { PrismaService } from "../database/prisma.service.js";
import { PrismaClient } from "../generated/prisma/client.js";
import { CurriculumOutlineService } from "../learn/curriculum-outline.service.js";
import { readClassroomCurricula } from "../learn/curriculum-read.js";
import { captureTree, releaseBlockers } from "../library-sync/release.js";
import { VideoService } from "./video.service.js";

const url = process.env.COVE_INTEGRATION_DATABASE_URL;
const sample = "M7lc1UVf-VE";
const replacement = "jNQXAC9IVRw";

describe.skipIf(!url)("YouTube video sources on disposable PostgreSQL", () => {
  const queryLog: string[] = [];
  const createClient = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: [{ emit: "event", level: "query" }] });
  let client: ReturnType<typeof createClient>;
  let db: PrismaService;
  let lessons: VideoService;
  let outline: CurriculumOutlineService;
  const academyId = randomUUID(), courseId = randomUUID(), lectureId = randomUUID(), classId = randomUUID();
  const authorId = randomUUID(), studentId = randomUUID(), hosted = randomUUID();
  const author = { authUserId: randomUUID() } as SupabaseIdentity;
  const student = { authUserId: randomUUID() } as SupabaseIdentity;
  const target = { academyId, courseId, lectureId };

  beforeAll(async () => {
    if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url!).hostname)) throw new Error("Use a disposable loopback database");
    client = createClient();
    client.$on("query", (event) => queryLog.push(event.query));
    db = client as unknown as PrismaService;
    lessons = new VideoService(db, new AcademyAccessService(db, new SupportGrantResolver(db)), {} as never, new AuditService(), new ConfigService({ VIDEO_LESSONS_ENABLED: true, YOUTUBE_VIDEO_LESSONS_ENABLED: true }));
    outline = new CurriculumOutlineService(db);
    const org = await client.organization.create({ data: { name: "Video fixtures", slug: `video-${academyId}` } });
    await client.academy.create({ data: { id: academyId, organizationId: org.id, name: "Video fixtures", slug: `video-${academyId}` } });
    await client.user.createMany({ data: [{ id: authorId, authUserId: author.authUserId, status: "ACTIVE" }, { id: studentId, authUserId: student.authUserId, status: "ACTIVE" }] });
    await client.academyMembership.create({ data: { academyId, userId: authorId, role: "MANAGER", status: "ACTIVE" } });
    const enrollment = await client.academyMembership.create({ data: { academyId, userId: studentId, role: "STUDENT", status: "ACTIVE" } });
    await client.course.create({ data: { id: courseId, academyId, createdByUserId: authorId, title: "Video lab", language: "WEB", isVisible: true } });
    const module = await client.courseModule.create({ data: { courseId, externalKey: randomUUID(), title: "Video lab", position: 1, isVisible: true } });
    await client.lecture.create({ data: { id: lectureId, courseModuleId: module.id, externalKey: randomUUID(), title: "Video lab", position: 1, isVisible: true } });
    await client.class.create({ data: { id: classId, academyId, createdByUserId: authorId, name: "Video lab", courseAssignments: { create: { courseId, assignedByUserId: authorId } } } });
    await client.classEnrollment.create({ data: { classId, membershipId: enrollment.id, enrolledByUserId: authorId } });
    const asset = await client.videoAsset.create({ data: { ...target, requestKey: randomUUID(), uploaderUserId: authorId, filename: "fixture.mp4", objectKey: `fixture/${randomUUID()}`, byteSize: 123n, durationMs: 7000, state: "READY", outputs: ["ready/playback.mp4"] } });
    await client.material.create({ data: { id: hosted, lectureId, type: "VIDEO_LESSON", position: 1, title: "Hosted video", isVisible: true, videoLesson: { create: { assetId: asset.id, requestKey: randomUUID() } } } });
  });

  afterAll(async () => { await client?.$disconnect(); });

  it("authors, publishes, bounds reads, and keeps both sources separate through copying and snapshots", async () => {
    queryLog.length = 0;
    await outline.outlineForCourse(courseId, academyId, studentId);
    const outlineWithoutYouTube = queryLog.length;
    const payload = { ...target, source: "YOUTUBE" as const, requestKey: randomUUID(), title: "Embedded lesson", url: `https://youtu.be/${sample}`, revision: 1, placement: "MAIN" as const };
    await expect(lessons.saveYouTube(student, payload)).rejects.toBeDefined();
    const { materialId } = await lessons.saveYouTube(author, payload);
    expect(await lessons.saveYouTube(author, payload)).toEqual({ materialId });
    await expect(lessons.saveYouTube(author, { ...payload, url: `https://youtu.be/${replacement}` })).rejects.toMatchObject({ status: 409 });
    await expect(lessons.saveYouTube(author, { ...payload, materialId: hosted })).rejects.toMatchObject({ status: 409 });
    const read = { academyId, materialId, classId };
    await expect(lessons.read(student, read)).rejects.toMatchObject({ status: 404 });
    await expect(lessons.read(author, { academyId, materialId, preview: true })).resolves.toMatchObject({ source: "YOUTUBE", config: { youtubeVideoId: sample }, asset: null });
    await expect(lessons.read(student, { ...read, preview: true })).rejects.toBeDefined();
    await lessons.mutate(author, { ...target, materialId }, true);
    await expect(lessons.read(student, { ...read, classId: randomUUID() })).rejects.toMatchObject({ status: 404 });
    await expect(lessons.read(student, { ...read, academyId: randomUUID() })).rejects.toBeDefined();

    const counts = [];
    for (const added of [0, 52]) {
      if (added) {
        const extras = Array.from({ length: added }, (_, index) => ({ id: randomUUID(), lectureId, position: index + 10, type: "VIDEO_LESSON" as const, title: `Extra ${index}`, isRequired: false, isVisible: true }));
        await client.material.createMany({ data: extras });
        await client.videoLesson.createMany({ data: extras.map(({ id }) => ({ materialId: id, youtubeVideoId: sample, requestKey: randomUUID() })) });
      }
      queryLog.length = 0;
      await expect(lessons.read(student, read)).resolves.toMatchObject({ source: "YOUTUBE", progress: null, canTrack: false });
      const youtubeQueries = queryLog.length;
      expect(queryLog.some((sql) => sql.includes("video_watch_progress"))).toBe(false);
      queryLog.length = 0;
      await expect(lessons.read(student, { ...read, materialId: hosted })).resolves.toMatchObject({ asset: { byteSize: "123", mp4Path: "ready/playback.mp4" }, canTrack: true });
      const uploadedQueries = queryLog.length;
      queryLog.length = 0;
      const curriculum = await outline.outlineForCourse(courseId, academyId, studentId);
      const outlineQueries = queryLog.length;
      expect(curriculum?.modules[0]?.lectures[0]?.videos?.find((entry) => entry.materialId === materialId)?.video).toEqual({ source: "YOUTUBE", placement: "MAIN", revision: 1, includeInScore: false });
      expect(curriculum?.progress).toEqual({ total: 1, started: 0, solved: 0 });
      expect(JSON.stringify(curriculum)).not.toContain(sample);
      counts.push({ youtubeQueries, uploadedQueries, outlineQueries });
    }
    expect(counts[0]).toEqual(counts[1]);
    expect(outlineWithoutYouTube).toBe(7);
    expect(counts[0]).toMatchObject({ youtubeQueries: 5, uploadedQueries: 6, outlineQueries: outlineWithoutYouTube });
    console.info("Video read SQL statement counts", counts[0]);
    await expect(lessons.session(student, read)).rejects.toMatchObject({ status: 404 });
    await expect(client.videoWatchProgress.count({ where: { materialId } })).resolves.toBe(0);

    await lessons.saveYouTube(author, { ...payload, materialId, url: `https://youtu.be/${replacement}`, placement: "SUPPLEMENTARY" });
    await expect(lessons.saveYouTube(author, { ...payload, materialId })).rejects.toMatchObject({ status: 409 });
    await expect(lessons.read(student, read)).rejects.toMatchObject({ status: 404 });
    await expect(lessons.read(student, { ...read, resource: true })).resolves.toMatchObject({ config: { youtubeVideoId: replacement, revision: 2 } });
    expect(JSON.stringify(await readClassroomCurricula(db, academyId, classId))).not.toContain(materialId);
    await expect(lessons.resources(student, { academyId, materialId: hosted })).resolves.toContainEqual({ id: materialId, title: "Embedded lesson" });

    await client.$transaction(async (tx) => {
      const source = await tx.course.findUniqueOrThrow({ where: { id: courseId }, include: courseCopyInclude });
      const copy = await tx.course.create({ data: { academyId, title: "Copy", createdByUserId: authorId } });
      await copyCourseTree(tx, source, copy.id, "PRESERVE_VISIBILITY");
      const copied = await tx.videoLesson.findFirstOrThrow({ where: { youtubeVideoId: replacement, material: { lecture: { courseModule: { courseId: copy.id } } } } });
      expect(copied).toMatchObject({ assetId: null, placement: "SUPPLEMENTARY", revision: 1 });
      expect(await tx.videoAsset.count({ where: { courseId: copy.id } })).toBe(0);
      const tree = await captureTree(tx, courseId);
      expect(tree.nodes.find((node) => node.localId === materialId)?.units["video.media"]).toEqual({ youtubeVideoId: replacement });
      expect(await releaseBlockers(tx, tree, true)).toEqual([]);
    });
  });
});
