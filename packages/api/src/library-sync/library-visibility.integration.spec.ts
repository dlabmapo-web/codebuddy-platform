import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AuditService } from "../academies/audit.service.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { PlatformAccessService } from "../authorization/platform-access.service.js";
import { SupportGrantResolver } from "../authorization/support-grant.resolver.js";
import { CourseService } from "../content/course.service.js";
import { AcademyLibraryService } from "../content/library/academy-library.service.js";
import type { PrismaService } from "../database/prisma.service.js";
import { PrismaClient } from "../generated/prisma/client.js";
import { ExplanationService } from "../explanations/explanation.service.js";
import { readCurricula } from "../learn/curriculum-read.js";
import { effectivelyVisibleActivityWhere } from "../learn/curriculum-visibility.js";
import { LibraryReleaseService } from "./library-release.service.js";
import { deleteSyncFixture } from "./sync-fixture-cleanup.js";
import { LibrarySyncJobService } from "./sync-job.service.js";

const url = process.env.COVE_INTEGRATION_DATABASE_URL;
const createClient = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: [{ emit: "event", level: "query" }] });

describe.skipIf(!url)("published visibility on disposable PostgreSQL", () => {
  const org = randomUUID(), library = randomUUID(), gangnam = randomUUID(), mapo = randomUUID(), bundang = randomUUID();
  const admin = randomUUID(), lead = randomUUID(), learner = randomUUID();
  const asAdmin = { authUserId: randomUUID() } as SupabaseIdentity;
  const manager = { authUserId: randomUUID() } as SupabaseIdentity;
  const student = { authUserId: randomUUID() } as SupabaseIdentity;
  const campuses = [gangnam, mapo, bundang];
  let client: ReturnType<typeof createClient>;
  let courses: CourseService, copies: AcademyLibraryService, releases: LibraryReleaseService, jobs: LibrarySyncJobService;
  let statements = 0;

  beforeAll(async () => {
    if (!["127.0.0.1", "localhost"].includes(new URL(url!).hostname)) throw new Error("Disposable local PostgreSQL required");
    client = createClient();
    client.$on("query", () => { statements++; });
    const db = client as unknown as PrismaService;
    const audit = new AuditService();
    const access = new AcademyAccessService(db, new SupportGrantResolver(db));
    const revoke = { revokeClass: vi.fn() } as never;
    jobs = new LibrarySyncJobService(db, new ConfigService({ LIBRARY_SYNC_ENABLED: true }) as never, audit, revoke);
    // Control exactly when the worker drains so draft and pause boundaries are observable.
    releases = new LibraryReleaseService(db, new PlatformAccessService(db), audit, { requestDrain: vi.fn() } as never);
    courses = new CourseService(db, access, audit, revoke);
    copies = new AcademyLibraryService(db, access, audit);
    await client.organization.create({ data: { id: org, name: "Visibility", slug: org } });
    await client.user.createMany({ data: [
      { id: admin, authUserId: asAdmin.authUserId, platformRole: "ADMIN", status: "ACTIVE" },
      { id: lead, authUserId: manager.authUserId, status: "ACTIVE" },
      { id: learner, authUserId: student.authUserId, status: "ACTIVE" },
    ] });
    await client.academy.createMany({ data: [
      { id: library, name: "Library", organizationId: org, kind: "LIBRARY", slug: library },
      ...campuses.map((id, i) => ({ id, organizationId: org, slug: id, name: ["Gangnam", "Mapo", "Bundang"][i]! })),
    ] });
    await client.academyMembership.createMany({ data: [
      ...campuses.map(academyId => ({ academyId, userId: lead, role: "TEAM_LEAD" as const, status: "ACTIVE" as const })),
      { academyId: gangnam, userId: learner, role: "STUDENT", status: "ACTIVE" },
    ] });
    await client.academyFeatureFlag.createMany({ data: campuses.map(academyId => ({
      academyId, feature: "LIBRARY_COURSE_SYNC", isEnabled: true,
    })) });
  });
  afterAll(async () => {
    if (client) await deleteSyncFixture(client as never, { organizationId: org, userIds: [admin, lead, learner] });
    await client?.$disconnect();
  });

  async function master(size = 1, listed = true) {
    const id = randomUUID(), moduleId = randomUUID(), lectureId = randomUUID();
    const materials = Array.from({ length: size }, (_, i) => ({
      id: randomUUID(), lectureId, type: "EXPLANATION" as const, title: "Activity " + i, position: i + 1,
      isVisible: false, libraryDefaultVisible: i !== 1,
    }));
    await client.course.create({ data: { id, title: "Python " + id, academyId: library, isVisible: listed, createdByUserId: admin,
      modules: { create: { id: moduleId, title: "Week 2", externalKey: "m", position: 1, libraryDefaultVisible: false,
        lectures: { create: { id: lectureId, title: "Numbers", externalKey: "l", position: 1 } } } } } });
    await client.material.createMany({ data: materials });
    await client.explanationMaterial.createMany({ data: materials.map(row => ({ materialId: row.id, body: "<p>Two</p>" })) });
    return { id, moduleId, lectureId, materials };
  }
  const outline = (courseId: string, academyId: string = library) =>
    courses.getOutline(academyId === library ? asAdmin : manager, { academyId, courseId });
  const publish = async (courseId: string) => {
    const draft = await releases.draft(asAdmin, { courseId });
    return releases.publish(asAdmin, { courseId, expectedContentRevision: draft.contentRevision, note: "" });
  };
  const adopt = async (libraryCourseId: string, academyId = gangnam) =>
    (await copies.adopt(manager, { academyId, libraryCourseId, title: "Copy " + randomUUID() })).id;
  const toggle = async (courseId: string, academyId: string, ids: string[], isVisible: boolean, version?: string) =>
    courses.changeLibraryVisibility(academyId === library ? asAdmin : manager, { courseId, academyId, ids, isVisible,
      expectedVersion: version ?? (await outline(courseId, academyId)).visibility!.version });

  it("syncs Gangnam and Mapo automatically while Bundang independently opens Week 2", async () => {
    const { id, moduleId } = await master(2);
    await publish(id);
    const first = await adopt(id);
    const draft = await toggle(id, library, [moduleId], true);
    expect((await copies.preview(manager, { academyId: gangnam, libraryCourseId: id })).modules[0]!.isVisible).toBe(false);
    const second = await adopt(id, mapo), third = await adopt(id, bundang);
    const b = (await outline(second, mapo)).modules[0]!, c = (await outline(third, bundang)).modules[0]!;
    expect(b.isVisible).toBe(false);
    // A no-op write does not take ownership of Mapo's already hidden week.
    const unchanged = await toggle(second, mapo, [b.id], false);
    expect(unchanged.visibility!.rows[b.id]!.localOverride).toBe(false);
    await toggle(third, bundang, [c.id], true);
    const states = async () => {
      const rows = await client.courseModule.findMany({ where: { courseId: { in: [first, second, third] } } });
      return [first, second, third].map(copy => rows.find(r => r.courseId === copy)?.isVisible);
    };
    expect(await states()).toEqual([false, false, true]);
    const preview = await releases.draft(asAdmin, { courseId: id });
    expect(preview.visibility).toEqual({ changes: [{ path: "Week 2", visible: true }], preserved: 1, descendants: 2 });
    expect(draft.modules[0]!.isVisible).toBe(true);
    expect(preview.contentRevision).toBe(2);
    const stale = (await outline(first, gangnam)).visibility!.version;
    await publish(id);
    expect(await jobs.drain()).toBe(3);
    expect(await states()).toEqual([true, true, true]);
    const live = await outline(first, gangnam);
    await expect(toggle(first, gangnam, [live.modules[0]!.id], false, stale)).rejects.toMatchObject({ code: "CONTENT_EDIT_CONFLICT" });
    const curriculum = await readCurricula(client as never, [first, second, third], false);
    expect(curriculum.get(second)).toHaveLength(1);
    expect(curriculum.get(first)![0]!.lectures[0]!.materials).toHaveLength(1);
    const hiddenId = b.lectures[0]!.materials[0]!.id;
    const direct = () => client.material.findFirst({ where: { id: hiddenId, ...effectivelyVisibleActivityWhere(mapo) } });
    expect(await direct()).toBeTruthy();
    await toggle(id, library, [moduleId], false);
    await publish(id);
    expect(await jobs.drain()).toBe(3);
    expect(await states()).toEqual([false, false, true]);
    expect(await direct()).toBeNull();
  });

  it("publishes a new master only when first listed and keeps existing copies when delisted", async () => {
    const { id, moduleId, lectureId } = await master(1, false);
    await toggle(id, library, [moduleId], true);
    await toggle(id, library, [lectureId], false);
    expect(await client.libraryRelease.count({ where: { libraryCourseId: id } })).toBe(0);
    await courses.setVisibility(asAdmin, { academyId: library, courseId: id, isVisible: true });
    const preview = await copies.preview(manager, { academyId: gangnam, libraryCourseId: id });
    expect(preview.modules[0]!.isVisible).toBe(true);
    expect(preview.modules[0]!.lectures[0]!.isVisible).toBe(false);
    const copy = await adopt(id);
    await courses.setVisibility(asAdmin, { academyId: library, courseId: id, isVisible: false });
    await expect(adopt(id)).rejects.toBeDefined();
    const existing = await outline(copy, gangnam);
    expect(existing.visibility!.release).toBe(1);
    expect(existing.modules[0]!.lectures[0]!.isVisible).toBe(false);
  });

  it("captures the legacy baseline before the first draft and rejects stale edits, forged IDs and student writes", async () => {
    const { id, moduleId } = await master();
    const prior = await outline(id);
    await toggle(id, library, [moduleId], true, prior.visibility!.version);
    expect((await copies.preview(manager, { academyId: gangnam, libraryCourseId: id })).modules[0]!.isVisible).toBe(false);
    await expect(toggle(id, library, [moduleId], false, prior.visibility!.version)).rejects.toMatchObject({ code: "CONTENT_EDIT_CONFLICT" });
    await toggle(id, library, [moduleId], false);
    expect((await releases.draft(asAdmin, { courseId: id })).hasUnpublishedChanges).toBe(false);
    await expect(publish(id)).rejects.toMatchObject({ code: "CONTENT_VALIDATION_FAILED" });
    const copy = await adopt(id), local = await outline(copy, gangnam);
    await expect(toggle(copy, gangnam, [moduleId], true)).rejects.toMatchObject({ code: "CONTENT_EDIT_CONFLICT" });
    await expect(courses.changeLibraryVisibility(student, { academyId: gangnam, courseId: copy, ids: [local.modules[0]!.id],
      isVisible: true, expectedVersion: local.visibility!.version })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(toggle(copy, mapo, [local.modules[0]!.id], true, local.visibility!.version)).rejects.toBeDefined();
  });

  it("automatically upgrades untouched older adoptions and preserves edits and hidden additions", async () => {
    const { id, moduleId, lectureId } = await master(2);
    await publish(id);
    const a = await adopt(id), b = await adopt(id);
    const old = (await outline(a, gangnam)).modules[0]!;
    const lesson = old.lectures[0]!;
    const item = lesson.materials[0]!;
    // Simulate a pre-feature copy. One lesson differs from its base, and one
    // matching activity was explicitly changed by a manager in the past.
    await client.librarySyncLink.updateMany({ where: { copyCourseId: a }, data: { visibilityMode: null } });
    await client.lecture.update({ where: { id: lesson.id }, data: { isVisible: false } });
    await client.auditLog.create({ data: { academyId: gangnam, actorUserId: lead, targetId: item.id,
      targetType: "Material", action: "content.explanation.visibility", after: { isVisible: true } } });
    const migration = await readFile(new URL("../../prisma/migrations/20261228112500_automatic_library_visibility/migration.sql", import.meta.url), "utf8");
    await client.$executeRawUnsafe(migration);
    const upgraded = await outline(a, gangnam);
    expect(upgraded.modules[0]!.isVisible).toBe(false);
    expect(upgraded.visibility!.rows[old.id]!.localOverride).toBe(false);
    expect(upgraded.visibility!.rows[lesson.id]!.localOverride).toBe(true);
    expect(upgraded.visibility!.rows[item.id]!.localOverride).toBe(true);
    await toggle(id, library, [moduleId], true);
    await client.material.create({ data: { lectureId, position: 3, type: "EXPLANATION", title: "Later",
      libraryDefaultVisible: false, explanationMaterial: { create: { body: "<p>Later</p>" } } } });
    await publish(id);
    expect(await jobs.drain()).toBe(2);
    const legacy = await outline(a, gangnam);
    const chapter = legacy.modules[0]!, added = chapter.lectures[0]!.materials[2]!;
    expect(chapter.isVisible).toBe(true);
    expect(chapter.lectures[0]!.isVisible).toBe(false);
    expect(added.isVisible).toBe(false);
    expect(legacy.visibility!.rows[added.id]!.localOverride).toBe(false);
    expect((await outline(b, gangnam)).modules[0]!.lectures[0]!.isVisible).toBe(true);
  });

  it("only takes ownership of actually changed rows, including older bulk operations", async () => {
    const { id } = await master(2);
    await publish(id);
    const copy = await adopt(id);
    const scope = { courseId: copy, academyId: gangnam };
    const before = await client.course.findUniqueOrThrow({ where: { id: copy } });
    await courses.setContentVisibility(manager, { ...scope, isVisible: true });
    const tree = await outline(copy, gangnam);
    const mod = tree.modules[0]!, lecture = mod.lectures[0]!;
    const flags = tree.visibility!.rows;
    expect(flags[mod.id]!.localOverride).toBe(true);
    expect(flags[lecture.id]!.localOverride).toBe(false);
    expect(flags[lecture.materials[0]!.id]!.localOverride).toBe(false);
    expect(flags[lecture.materials[1]!.id]!.localOverride).toBe(true);
    expect((await client.course.findUniqueOrThrow({ where: { id: copy } })).contentRevision).toBe(before.contentRevision);
  });

  it("serializes concurrent overrides with the same preview and catches up after pause", async () => {
    const { id, moduleId } = await master();
    await publish(id);
    const copy = await adopt(id), tree = await outline(copy, gangnam);
    const key = tree.modules[0]!.lectures[0]!.id;
    const version = tree.visibility!.version;
    const race = await Promise.allSettled([toggle(copy, gangnam, [key], false, version), toggle(copy, gangnam, [key], false, version)]);
    expect(race.filter(r => r.status === "fulfilled")).toHaveLength(1);
    await releases.pause(asAdmin, { copyCourseId: copy });
    await toggle(id, library, [moduleId], true);
    await publish(id);
    expect(await jobs.drain()).toBe(0);
    expect((await outline(copy, gangnam)).modules[0]!.isVisible).toBe(false);
    await releases.resume(asAdmin, { copyCourseId: copy });
    expect(await jobs.drain()).toBe(1);
    expect((await outline(copy, gangnam)).modules[0]!.isVisible).toBe(true);
    expect(await jobs.drain()).toBe(0);
  });

  it("rejects stale editor visibility and preserves automatic sync on a text-only save", async () => {
    const { id, materials } = await master();
    await publish(id);
    const copy = await adopt(id);
    const lecture = (await outline(copy, gangnam)).modules[0]!.lectures[0]!;
    const materialId = lecture.materials[0]!.id;
    const db = client as unknown as PrismaService;
    const editor = new ExplanationService(db, new AcademyAccessService(db, new SupportGrantResolver(db)),
      { copyRemoteImages: async (_a: string, _c: string, html: string) => ({ html }) } as never,
      new AuditService(), {} as never, { revokeClass: vi.fn() } as never);
    const edit = { academyId: gangnam, courseId: copy, lectureId: lecture.id, materialId, title: "Activity 0",
      body: "<p>Local instructions</p>", isVisible: true, expectedVisibility: true, expectedRevision: 1 };
    await toggle(id, library, [materials[0]!.id], false);
    await publish(id);
    expect(await jobs.drain()).toBe(1);
    await expect(editor.save(manager, edit)).rejects.toMatchObject({ code: "CONTENT_EDIT_CONFLICT" });
    await editor.save(manager, { ...edit, isVisible: false, expectedVisibility: false });
    expect((await outline(copy, gangnam)).visibility!.rows[materialId]!.localOverride).toBe(false);
    await toggle(id, library, [materials[0]!.id], true);
    await publish(id);
    expect(await jobs.drain()).toBe(1);
    expect((await client.material.findUniqueOrThrow({ where: { id: materialId } })).isVisible).toBe(true);
    expect((await client.explanationMaterial.findUniqueOrThrow({ where: { materialId } })).body).toContain("Local instructions");
  });

  it("keeps an override atomic when it races a release and skips intermediate targets", async () => {
    const { id, moduleId } = await master();
    await publish(id);
    const copy = await adopt(id);
    const tree = await outline(copy, gangnam);
    const local = tree.modules[0]!.lectures[0]!.id;
    await toggle(id, library, [moduleId], true);
    await publish(id);
    await toggle(id, library, [moduleId], false);
    await publish(id);
    await toggle(id, library, [moduleId], true);
    await publish(id);
    const [result, run] = await Promise.allSettled([
      toggle(copy, gangnam, [local], false, tree.visibility!.version),
      jobs.drain(),
    ]);
    expect(run).toMatchObject({ status: "fulfilled", value: 1 });
    const after = await outline(copy, gangnam);
    expect(after.visibility!.release).toBe(4);
    if (result.status === "rejected") {
      expect(result.reason).toMatchObject({ code: "CONTENT_EDIT_CONFLICT" });
      expect(after.visibility!.rows[local]!.localOverride).toBe(false);
      expect(after.modules[0]!.isVisible).toBe(true);
    } else {
      expect(after.visibility!.rows[local]!.localOverride).toBe(true);
      expect(after.modules[0]!.isVisible).toBe(true);
      expect(after.modules[0]!.lectures[0]!.isVisible).toBe(false);
    }
  });

  it("uses the same SQL statement counts for one and one hundred activities", async () => {
    async function measure(size: number) {
      const { id, moduleId } = await master(size);
      await publish(id);
      statements = 0;
      await copies.preview(manager, { academyId: gangnam, libraryCourseId: id });
      const preview = statements;
      statements = 0;
      const copy = await adopt(id);
      const adoption = statements;
      statements = 0;
      const tree = await outline(copy, gangnam);
      const builder = statements;
      statements = 0;
      await toggle(copy, gangnam, tree.modules[0]!.lectures[0]!.materials.map(m => m.id), false, tree.visibility!.version);
      const bulk = statements;
      await toggle(id, library, [moduleId], true);
      statements = 0;
      await publish(id);
      const publication = statements;
      statements = 0;
      expect(await jobs.drain()).toBe(1);
      const sync = statements;
      return { preview, adoption, builder, bulk, publication, sync };
    }
    const small = await measure(1);
    const large = await measure(100);
    process.stdout.write("Visibility SQL statements " + JSON.stringify({ small, large }) + "\n");
    expect(large).toEqual(small);
  });
});
