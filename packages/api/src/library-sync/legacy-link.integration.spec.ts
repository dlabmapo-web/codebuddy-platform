import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { PrismaClient } from "../generated/prisma/client.js";
import type { PrismaService } from "../database/prisma.service.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { PlatformAccessService } from "../authorization/platform-access.service.js";
import { SupportGrantResolver } from "../authorization/support-grant.resolver.js";
import { PlatformLibraryService } from "../platform/platform-library.service.js";
import { AuditService } from "../academies/audit.service.js";
import { AcademyLibraryService } from "../content/library/academy-library.service.js";
import {
  copyCourseTree,
  courseCopyInclude,
} from "../content/library/course-tree-copy.js";
import { AcademyLibrarySyncService } from "./academy-sync.service.js";
import { LegacyLibraryLinkService } from "./legacy-link.service.js";
import { LibrarySyncJobService } from "./sync-job.service.js";
import { LibraryReleaseService } from "./library-release.service.js";
import { lockCourseRow } from "./release.js";
import { publishRelease } from "./release-access.js";
import { deleteSyncFixture } from "./sync-fixture-cleanup.js";

const createClient = (connectionString: string) =>
  new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
    log: [{ emit: "event", level: "query" }],
  });
const url = process.env.COVE_INTEGRATION_DATABASE_URL;
describe.skipIf(!url)(
  "released previews and conservative legacy linking",
  () => {
    let db: ReturnType<typeof createClient>;
    let api: PrismaService;
    let library: AcademyLibraryService;
    let legacy: LegacyLibraryLinkService;
    let decisions: AcademyLibrarySyncService;
    let jobs: LibrarySyncJobService;
    let releases: LibraryReleaseService;
    const audit = new AuditService();
    const org = randomUUID(),
      lib = randomUUID(),
      academy = randomUUID(),
      admin = randomUUID(),
      lead = randomUUID(),
      auth = randomUUID(),
      adminAuth = randomUUID();
    const master = randomUUID(),
      copy = randomUUID(),
      module = randomUUID(),
      lecture = randomUUID(),
      explanation = randomUUID(),
      exercise = randomUUID();
    const identity = { authUserId: auth } as SupabaseIdentity,
      operator = { authUserId: adminAuth } as SupabaseIdentity;
    let copyModule: string,
      copyLecture: string,
      copyExplanation: string,
      copyExercise: string;
    let queries = 0;
    const publish = () =>
      db.$transaction(async (tx) => {
        await lockCourseRow(tx, master);
        return publishRelease(tx, audit, {
          libraryCourseId: master,
          note: "Release",
          actorUserId: admin,
          requireChanges: false,
        });
      });
    const match = async (nodeKey: string, localId: string | null) => {
      const report = await legacy.unmatched(identity, {
        academyId: academy,
        courseId: copy,
      });
      const decision = {
        academyId: academy,
        courseId: copy,
        nodeKey,
        localId,
        expectedHash: report.hash,
      };
      await legacy.resolveLink(identity, decision);
      await jobs.drain();
      // A transport retry returns the recorded result, even after the worker ran.
      await legacy.resolveLink(identity, decision);
    };
    beforeAll(async () => {
      db = createClient(url!);
      db.$on("query", () => queries++);
      api = db as unknown as PrismaService;
      const access = new AcademyAccessService(
        api,
        new SupportGrantResolver(api),
      );
      const platform = new PlatformAccessService(api);
      jobs = new LibrarySyncJobService(
        api,
        new ConfigService({
          LIBRARY_SYNC_ENABLED: true,
          LIBRARY_SYNC_CONCURRENCY: 1,
        }) as never,
        audit,
        { revokeClass: vi.fn() } as never,
      );
      library = new AcademyLibraryService(api, access, audit);
      releases = new LibraryReleaseService(api, platform, audit, jobs);
      legacy = new LegacyLibraryLinkService(api, platform, access, audit, jobs);
      vi.spyOn(jobs, "requestDrain").mockImplementation(() => {});
      decisions = new AcademyLibrarySyncService(api, access, audit, {
        revokeClass: vi.fn(),
      } as never);
      await db.organization.create({
        data: { id: org, name: "Legacy", slug: "legacy-" + org },
      });
      await db.user.createMany({
        data: [
          {
            id: admin,
            authUserId: adminAuth,
            status: "ACTIVE",
            platformRole: "ADMIN",
          },
          {
            id: lead,
            authUserId: auth,
            status: "ACTIVE",
            platformRole: "USER",
          },
        ],
      });
      await db.academy.createMany({
        data: [
          {
            id: lib,
            organizationId: org,
            kind: "LIBRARY",
            name: "Library",
            slug: "lib-" + lib,
          },
          {
            id: academy,
            organizationId: org,
            kind: "ACADEMY",
            name: "Academy",
            slug: "academy-" + academy,
          },
        ],
      });
      await db.academyMembership.create({
        data: {
          academyId: academy,
          userId: lead,
          role: "TEAM_LEAD",
          status: "ACTIVE",
        },
      });
      await db.academyFeatureFlag.create({
        data: {
          academyId: academy,
          feature: "LIBRARY_COURSE_SYNC",
          isEnabled: true,
        },
      });
      await db.course.create({
        data: {
          id: master,
          academyId: lib,
          title: "Published title",
          description: "Original",
          createdByUserId: admin,
          isVisible: true,
        },
      });
      await db.courseModule.create({
        data: {
          id: module,
          courseId: master,
          externalKey: "m",
          title: "Module",
          position: 1,
          isVisible: true,
        },
      });
      await db.lecture.create({
        data: {
          id: lecture,
          courseModuleId: module,
          externalKey: "l",
          title: "Lecture",
          position: 1,
          isVisible: true,
        },
      });
      await db.material.create({
        data: {
          id: explanation,
          lectureId: lecture,
          type: "EXPLANATION",
          title: "Explanation",
          position: 1,
          isVisible: true,
          explanationMaterial: { create: { body: "<p>Original</p>" } },
        },
      });
      await db.material.create({
        data: {
          id: exercise,
          lectureId: lecture,
          type: "PROGRAMMING_EXERCISE",
          title: "Problem",
          position: 2,
          isVisible: true,
          programmingExercise: {
            create: {
              externalKey: "p",
              difficulty: "EASY",
              description: "<p>Library instructions</p>",
              testCases: {
                create: [
                  {
                    position: 1,
                    input: "1",
                    expectedOutput: "2",
                    visibility: "SAMPLE",
                  },
                ],
              },
            },
          },
        },
      });
      const source = await db.course.findUniqueOrThrow({
        where: { id: master },
        include: courseCopyInclude,
      });
      await db.$transaction(async (tx) => {
        await tx.course.create({
          data: {
            id: copy,
            academyId: academy,
            title: "Our title",
            description: source.description,
            createdByUserId: lead,
            isVisible: true,
            sourceCourseId: master,
            sourceContentRevision: source.contentRevision,
            baselineRevision: 1,
          },
        });
        await copyCourseTree(tx, source, copy, "ACADEMY_ADOPTION");
        await audit.write(tx, {
          actorUserId: lead,
          academyId: academy,
          action: "content.course.adopted_from_library",
          targetType: "Course",
          targetId: copy,
          after: { sourceCourseId: master },
        });
      });
      const local = await db.course.findUniqueOrThrow({
        where: { id: copy },
        include: courseCopyInclude,
      });
      copyModule = local.modules[0]!.id;
      copyLecture = local.modules[0]!.lectures[0]!.id;
      copyExplanation = local.modules[0]!.lectures[0]!.materials.find(
        (m) => m.type === "EXPLANATION",
      )!.id;
      copyExercise = local.modules[0]!.lectures[0]!.materials.find(
        (m) => m.type === "PROGRAMMING_EXERCISE",
      )!.id;
      await db.programmingExercise.update({
        where: { materialId: copyExercise },
        data: { description: "<p>Academy instructions</p>" },
      });
      // The historical copier predated sync keys: equal positions did not
      // establish correspondence. Give the local case an independent key.
      await db.exerciseTestCase.updateMany({
        where: { exerciseMaterialId: copyExercise },
        data: { syncKey: randomUUID() },
      });
      await db.exerciseTestCase.updateMany({
        where: { exerciseMaterialId: exercise },
        data: { expectedOutput: "3" },
      });
      await db.course.update({
        where: { id: master },
        data: { contentRevision: { increment: 1 } },
      });
      await publish();
    });
    afterAll(async () => {
      if (db) {
        await deleteSyncFixture(db, {
          organizationId: org,
          userIds: [admin, lead],
        });
        await db.$disconnect();
      }
    });

    it("records actual adoption timestamp behavior without assuming equality", async () => {
      const [c, m, a] = await Promise.all([
        db.course.findUniqueOrThrow({ where: { id: copy } }),
        db.courseModule.findUniqueOrThrow({ where: { id: copyModule } }),
        db.auditLog.findFirstOrThrow({
          where: {
            targetId: copy,
            action: "content.course.adopted_from_library",
          },
        }),
      ]);
      expect(m.createdAt.getTime()).toBeGreaterThanOrEqual(
        c.createdAt.getTime(),
      );
      process.stdout.write(
        `legacy timestamp experiment: course=${c.createdAt.toISOString()} module=${m.createdAt.toISOString()} audit=${a.createdAt.toISOString()} (not used as identity proof)\n`,
      );
    });
    it("lists and previews the published release without reading working-tree edits or private definitions", async () => {
      await db.course.update({
        where: { id: master },
        data: {
          title: "Unpublished title",
          description: "Unpublished description",
          contentRevision: { increment: 1 },
        },
      });
      await db.material.create({
        data: {
          lectureId: lecture,
          type: "EXPLANATION",
          title: "Unpublished material",
          position: 3,
          explanationMaterial: { create: { body: "<p>Secret draft</p>" } },
        },
      });
      let before = queries;
      const list = await library.available(identity, { academyId: academy });
      const used = queries - before;
      expect(list.courses[0]).toMatchObject({
        title: "Published title",
        description: "Original",
        exerciseCount: 1,
      });
      const tree = await library.preview(identity, {
        academyId: academy,
        libraryCourseId: master,
      });
      expect(tree.course.title).toBe("Published title");
      expect(tree.modules[0]!.lectures[0]!.materials).toHaveLength(2);
      expect(JSON.stringify(tree)).not.toContain("expectedOutput");
      expect(JSON.stringify(tree)).not.toContain("Secret draft");
      expect(used).toBeLessThanOrEqual(4);
      process.stdout.write(`released library list statements: ${used}\n`);
      const releaseStart = queries;
      const history = await releases.releases(operator, { courseId: master });
      const releaseReads = queries - releaseStart;
      process.stdout.write(`release history statements: ${releaseReads}\n`);
      expect(releaseReads).toBeLessThanOrEqual(6);
      expect(history.releases[0]!.number).toBe(1);
    });
    it("enforces platform authority and refuses a stale migration report", async () => {
      await expect(
        legacy.report(identity, { courseId: master }),
      ).rejects.toBeDefined();
      await expect(
        legacy.link(operator, {
          courseId: master,
          copyCourseId: copy,
          expectedHash: "stale",
        }),
      ).rejects.toMatchObject({ code: "CONTENT_EDIT_CONFLICT" });
      const before = queries;
      const preview = await legacy.preview(operator, { copyCourseId: copy });
      const used = queries - before;
      process.stdout.write(`legacy linking preview statements: ${used}\n`);
      expect(used).toBeLessThanOrEqual(7);
      expect(preview.nodeCount).toBe(4);
      const report = await legacy.report(operator, { courseId: master });
      expect(JSON.stringify(report)).not.toContain("Academy instructions");
      await legacy.link(operator, {
        courseId: master,
        copyCourseId: copy,
        expectedHash: preview.hash,
      });
      await jobs.drain();
      expect(
        await db.material.count({ where: { lectureId: copyLecture } }),
      ).toBe(2);
      expect(
        (
          await legacy.unmatched(identity, {
            academyId: academy,
            courseId: copy,
          })
        ).nodes,
      ).toHaveLength(4);
    });
    it("keeps ambiguous nodes quarantined across unrelated releases and rejects stale manual identity decisions", async () => {
      const before = await legacy.unmatched(identity, {
        academyId: academy,
        courseId: copy,
      });
      await db.material.update({
        where: { id: copyExplanation },
        data: { title: "Local rename" },
      });
      await expect(
        legacy.resolveLink(identity, {
          academyId: academy,
          courseId: copy,
          nodeKey: explanation,
          localId: copyExplanation,
          expectedHash: before.hash,
        }),
      ).rejects.toMatchObject({ code: "CONTENT_EDIT_CONFLICT" });
      await match(module, copyModule);
      await match(lecture, copyLecture);
      await match(explanation, copyExplanation);
      await match(exercise, copyExercise);
      expect(
        (
          await legacy.unmatched(identity, {
            academyId: academy,
            courseId: copy,
          })
        ).nodes,
      ).toHaveLength(0);
      expect(
        (
          await db.programmingExercise.findUniqueOrThrow({
            where: { materialId: copyExercise },
          })
        ).description,
      ).toContain("Academy instructions");
      expect(
        await db.material.count({ where: { lectureId: copyLecture } }),
      ).toBe(2);
    });
    it("reviews unknown test-case lineage as one group, then future corrections sync automatically", async () => {
      const conflict = await db.librarySyncConflict.findFirstOrThrow({
        where: {
          copyCourseId: copy,
          unitKey: { startsWith: "exercise.testCase:" },
          status: "OPEN",
        },
      });
      const detail = await decisions.conflict(identity, {
        academyId: academy,
        conflictId: conflict.id,
      });
      expect(detail.members.length).toBeGreaterThan(0);
      expect(detail.actions).not.toContain("MANUAL");
      expect(
        detail.members.every(
          (member) => member.base && member.ours && member.theirs,
        ),
      ).toBe(true);
      await decisions.resolve(identity, {
        academyId: academy,
        conflictId: conflict.id,
        action: "ACCEPT_LIBRARY",
        expectedOursHash: detail.expectedOursHash,
        expectedTheirsHash: detail.expectedTheirsHash,
        requestKey: randomUUID(),
      });
      let rows = await db.exerciseTestCase.findMany({
        where: { exerciseMaterialId: copyExercise },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.expectedOutput).toBe("3");
      await db.exerciseTestCase.updateMany({
        where: { exerciseMaterialId: exercise },
        data: { expectedOutput: "4" },
      });
      await publish();
      await jobs.drain();
      rows = await db.exerciseTestCase.findMany({
        where: { exerciseMaterialId: copyExercise },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.expectedOutput).toBe("4");
      expect(
        (
          await db.programmingExercise.findUniqueOrThrow({
            where: { materialId: copyExercise },
          })
        ).description,
      ).toContain("Academy instructions");
    });

    it("keeps an explicitly excluded legacy subtree deleted across later releases", async () => {
      const otherCopy = randomUUID();
      await db.course.create({
        data: {
          id: otherCopy,
          academyId: academy,
          title: "Excluded copy",
          description: "",
          sourceCourseId: master,
          createdByUserId: lead,
        },
      });
      const preview = await legacy.preview(operator, {
        copyCourseId: otherCopy,
      });
      await legacy.link(operator, {
        courseId: master,
        copyCourseId: otherCopy,
        expectedHash: preview.hash,
      });
      const report = await legacy.unmatched(identity, {
        academyId: academy,
        courseId: otherCopy,
      });
      await legacy.resolveLink(identity, {
        academyId: academy,
        courseId: otherCopy,
        nodeKey: module,
        localId: null,
        action: "KEEP_DELETED",
        expectedHash: report.hash,
      });
      await jobs.drain();
      expect(
        await db.courseModule.count({ where: { courseId: otherCopy } }),
      ).toBe(0);
      expect(
        (
          await legacy.unmatched(identity, {
            academyId: academy,
            courseId: otherCopy,
          })
        ).nodes,
      ).toHaveLength(0);
      await db.course.update({
        where: { id: master },
        data: { description: "Unrelated correction" },
      });
      await publish();
      await jobs.drain();
      expect(
        await db.courseModule.count({ where: { courseId: otherCopy } }),
      ).toBe(0);
      expect(
        await db.librarySyncConflict.findMany({
          where: {
            copyCourseId: otherCopy,
            status: "OPEN",
            unitKey: "@presence",
          },
          select: { nodeKey: true, kind: true, detail: true },
        }),
      ).toEqual([]);
    });

    it("adds explicitly approved legacy nodes without guessing or duplicating their descendants", async () => {
      const otherCopy = randomUUID();
      await db.course.create({
        data: {
          id: otherCopy,
          academyId: academy,
          title: "Add copy",
          description: "",
          sourceCourseId: master,
          createdByUserId: lead,
        },
      });
      const preview = await legacy.preview(operator, {
        copyCourseId: otherCopy,
      });
      await legacy.link(operator, {
        courseId: master,
        copyCourseId: otherCopy,
        expectedHash: preview.hash,
      });
      await jobs.drain();
      const initial = await legacy.unmatched(identity, {
        academyId: academy,
        courseId: otherCopy,
      });
      for (const nodeKey of initial.nodes.map((node) => node.nodeKey)) {
        const report = await legacy.unmatched(identity, {
          academyId: academy,
          courseId: otherCopy,
        });
        await legacy.resolveLink(identity, {
          academyId: academy,
          courseId: otherCopy,
          nodeKey,
          localId: null,
          action: "ADD",
          expectedHash: report.hash,
        });
        await jobs.drain();
      }
      expect(
        await db.courseModule.count({ where: { courseId: otherCopy } }),
      ).toBe(1);
      expect(
        await db.material.count({
          where: { lecture: { courseModule: { courseId: otherCopy } } },
        }),
      ).toBe(3);
      expect(
        (
          await legacy.unmatched(identity, {
            academyId: academy,
            courseId: otherCopy,
          })
        ).nodes,
      ).toHaveLength(0);
      expect(await jobs.drain()).toBe(0);
    });
    it("maps legacy choice options by unique content, preserves their local IDs and applies future corrections", async () => {
      const choice = randomUUID(),
        otherCopy = randomUUID();
      const optionIds = [randomUUID(), randomUUID()];
      const definition = {
        version: 1,
        question: "Pick one",
        problemDescription: "",
        selectionMode: "SINGLE",
        options: optionIds.map((id, index) => ({
          id,
          content: `Choice ${index}`,
        })),
        correctOptionIds: [optionIds[0]!],
        shuffleOptions: false,
        explanationEnabled: false,
        explanation: "",
      };
      await db.material.create({
        data: {
          id: choice,
          lectureId: lecture,
          type: "MULTIPLE_CHOICE",
          title: "Choice",
          position: 4,
          manualMaterial: { create: { files: {}, multipleChoice: definition } },
        },
      });
      const source = await db.course.findUniqueOrThrow({
        where: { id: master },
        include: courseCopyInclude,
      });
      await db.$transaction(async (tx) => {
        await tx.course.create({
          data: {
            id: otherCopy,
            academyId: academy,
            title: "Old choice copy",
            description: "",
            sourceCourseId: master,
            createdByUserId: lead,
          },
        });
        await copyCourseTree(tx, source, otherCopy, "ACADEMY_ADOPTION");
      });
      const copied = await db.course.findUniqueOrThrow({
        where: { id: otherCopy },
        include: courseCopyInclude,
      });
      const localModule = copied.modules[0]!,
        localLecture = localModule.lectures[0]!;
      const localChoice = localLecture.materials.find(
        (m) => m.type === "MULTIPLE_CHOICE",
      )!;
      const original = localChoice.manualMaterial!.multipleChoice as {
        options: Array<{ id: string; content: string }>;
        correctOptionIds: string[];
      };
      expect(original.options.map((o) => o.id)).not.toEqual(optionIds);
      await db.manualMaterial.update({
        where: { materialId: choice },
        data: {
          multipleChoice: { ...definition, correctOptionIds: [optionIds[1]!] },
        },
      });
      await publish();
      const preview = await legacy.preview(operator, {
        copyCourseId: otherCopy,
      });
      await legacy.link(operator, {
        courseId: master,
        copyCourseId: otherCopy,
        expectedHash: preview.hash,
      });
      const mapping = new Map<string, string>([
        [module, localModule.id],
        [lecture, localLecture.id],
        ...source.modules[0]!.lectures[0]!.materials.map(
          (m): [string, string] => [
            m.id,
            localLecture.materials.find((c) => c.position === m.position)!.id,
          ],
        ),
      ]);
      const initial = await legacy.unmatched(identity, {
        academyId: academy,
        courseId: otherCopy,
      });
      for (const node of initial.nodes) {
        const report = await legacy.unmatched(identity, {
          academyId: academy,
          courseId: otherCopy,
        });
        await legacy.resolveLink(identity, {
          academyId: academy,
          courseId: otherCopy,
          nodeKey: node.nodeKey,
          localId: mapping.get(node.nodeKey)!,
          expectedHash: report.hash,
        });
        await jobs.drain();
      }
      const conflict = await db.librarySyncConflict.findFirstOrThrow({
        where: {
          copyCourseId: otherCopy,
          nodeKey: choice,
          unitKey: "mc.structure",
          status: "OPEN",
        },
      });
      const comparisonStart = queries;
      const detail = await decisions.conflict(identity, {
        academyId: academy,
        conflictId: conflict.id,
      });
      const comparisonReads = queries - comparisonStart;
      process.stdout.write(
        `choice comparison statements: ${comparisonReads}\n`,
      );
      expect(comparisonReads).toBeLessThanOrEqual(10);
      expect(detail.theirs.value).toMatchObject({
        options: [
          { content: "Choice 0", correct: false },
          { content: "Choice 1", correct: true },
        ],
      });
      await decisions.resolve(identity, {
        academyId: academy,
        conflictId: conflict.id,
        action: "ACCEPT_LIBRARY",
        expectedOursHash: detail.expectedOursHash,
        expectedTheirsHash: detail.expectedTheirsHash,
        requestKey: randomUUID(),
      });
      let saved = (
        await db.manualMaterial.findUniqueOrThrow({
          where: { materialId: localChoice.id },
        })
      ).multipleChoice as typeof original;
      expect(saved.options.map((o) => o.id)).toEqual(
        original.options.map((o) => o.id),
      );
      expect(saved.correctOptionIds).toEqual([original.options[1]!.id]);
      await db.manualMaterial.update({
        where: { materialId: choice },
        data: {
          multipleChoice: {
            ...definition,
            correctOptionIds: [optionIds[1]!],
            options: [
              { id: optionIds[0]!, content: "Corrected choice" },
              definition.options[1]!,
            ],
          },
        },
      });
      await publish();
      await jobs.drain();
      saved = (
        await db.manualMaterial.findUniqueOrThrow({
          where: { materialId: localChoice.id },
        })
      ).multipleChoice as typeof original;
      expect(saved.options[0]).toEqual({
        id: original.options[0]!.id,
        content: "Corrected choice",
      });
      expect(
        await db.librarySyncConflict.count({
          where: { copyCourseId: otherCopy, nodeKey: choice, status: "OPEN" },
        }),
      ).toBe(0);
    });
    it("enrolls eight older copies alongside six adopters, preserving grading decisions and student records", async () => {
      const sourceId = randomUUID(),
        mod = randomUUID(),
        lesson = randomUUID(),
        problem = randomUUID();
      await db.course.create({
        data: {
          id: sourceId,
          academyId: lib,
          title: "Pilot grading",
          createdByUserId: admin,
          isVisible: true,
          modules: {
            create: {
              id: mod,
              title: "Python",
              externalKey: "module",
              position: 1,
              isVisible: true,
              lectures: {
                create: {
                  id: lesson,
                  title: "First lesson",
                  externalKey: "lesson",
                  position: 1,
                  isVisible: true,
                  materials: {
                    create: {
                      id: problem,
                      title: "First program",
                      type: "PROGRAMMING_EXERCISE",
                      position: 1,
                      isVisible: true,
                      programmingExercise: {
                        create: {
                          externalKey: "first",
                          description: "Original",
                          difficulty: "EASY",
                          testCases: {
                            create: {
                              input: "",
                              expectedOutput: "3",
                              position: 1,
                              visibility: "SAMPLE",
                            },
                          },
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
      const release = () =>
        db.$transaction((tx) =>
          publishRelease(tx, audit, {
            libraryCourseId: sourceId,
            note: "Grading",
            actorUserId: admin,
            requireChanges: false,
          }),
        );
      await release();
      const tree = await db.course.findUniqueOrThrow({
        where: { id: sourceId },
        include: courseCopyInclude,
      });
      const additional = Array.from({ length: 12 }, () => randomUUID());
      await db.academy.createMany({
        data: additional.map((id, i) => ({
          id,
          organizationId: org,
          name: "Campus " + i,
          slug: id,
        })),
      });
      await db.academyMembership.createMany({
        data: additional.map((academyId) => ({
          academyId,
          userId: lead,
          role: "TEAM_LEAD",
          status: "ACTIVE",
        })),
      });
      await db.academyFeatureFlag.createMany({
        data: additional.map((academyId) => ({
          academyId,
          feature: "LIBRARY_COURSE_SYNC",
          isEnabled: true,
        })),
      });
      const old = [academy, academy, ...additional.slice(0, 6)].map(
        (academyId, i) => ({
          academyId,
          courseId: randomUUID(),
          title: i === 0 ? "Mapo pilot" : "Campus copy " + i,
        }),
      );
      const directory = new PlatformLibraryService(
        api,
        new PlatformAccessService(api),
        audit,
        new ConfigService() as never,
        {} as never,
      );
      async function measuredList() {
        let start = queries;
        const report = await legacy.report(operator, { courseId: sourceId });
        const reportCost = queries - start;
        start = queries;
        const list = await directory.courses(operator, {
          page: 1,
          search: "Pilot grading",
        });
        return {
          report,
          list: list.courses[0]!,
          reportCost,
          listCost: queries - start,
        };
      }
      let single: Awaited<ReturnType<typeof measuredList>> | undefined;
      for (const [i, dest] of old.entries()) {
        await db.$transaction(async (tx) => {
          await tx.course.create({
            data: {
              id: dest.courseId,
              academyId: dest.academyId,
              title: dest.title,
              sourceCourseId: sourceId,
              isVisible: true,
              sourceContentRevision: i === 1 ? 1 : 128,
              baselineRevision: 1,
              createdByUserId: lead,
            },
          });
          await copyCourseTree(tx, tree, dest.courseId, "ACADEMY_ADOPTION");
        });
        if (i === 0) single = await measuredList();
      }
      const setPolicy = (
        materialId: string,
        submissionPolicy: "AUTOMATIC" | "MANUAL_REVIEW" | "PRACTICE_ONLY",
      ) =>
        db.programmingExercise.update({
          where: { materialId },
          data: { submissionPolicy },
        });
      await setPolicy(problem, "MANUAL_REVIEW");
      await release();
      for (const academyId of additional.slice(6))
        await library.adopt(identity, {
          academyId,
          libraryCourseId: sourceId,
          title: "Connected copy",
        });
      await db.course.update({
        where: { id: sourceId },
        data: { description: "Draft only", contentRevision: { increment: 1 } },
      });
      const full = await measuredList();
      expect(full.report.copies.filter((c) => !c.linked)).toHaveLength(8);
      expect(
        full.report.copies.filter((c) => c.academyId === academy),
      ).toHaveLength(2);
      expect(
        full.report.copies.filter((c) => c.linked && c.processed === 2),
      ).toHaveLength(6);
      const policyCount = (
        submissionPolicy: "AUTOMATIC" | "MANUAL_REVIEW" | "PRACTICE_ONLY",
      ) =>
        db.programmingExercise.count({
          where: {
            submissionPolicy,
            material: {
              lecture: {
                courseModule: { course: { sourceCourseId: sourceId } },
              },
            },
          },
        });
      expect(await policyCount("MANUAL_REVIEW")).toBe(6);
      expect(await policyCount("AUTOMATIC")).toBe(8);
      expect(full.list).toMatchObject({
        copyCount: 14,
        unconnectedCount: 8,
        behindCount: 0,
      });
      expect([full.reportCost, full.listCost]).toEqual([
        single!.reportCost,
        single!.listCost,
      ]);
      process.stdout.write(
        `usage report / course list (1 and 14 copies): ${full.reportCost} / ${full.listCost} statements\n`,
      );

      const readPolicy = async (materialId: string) =>
        (
          await db.programmingExercise.findUniqueOrThrow({
            where: { materialId },
          })
        ).submissionPolicy;
      const locals = await db.material.findMany({
        where: {
          lecture: {
            courseModule: { courseId: { in: old.map((c) => c.courseId) } },
          },
        },
        select: {
          id: true,
          lecture: { select: { courseModule: { select: { courseId: true } } } },
        },
      });
      const ids = new Map(
        locals.map((n) => [n.lecture.courseModule.courseId, n.id]),
      );
      const pilotId = ids.get(old[0]!.courseId)!;
      const progress = await db.studentExerciseProgress.create({
        data: {
          userId: lead,
          materialId: pilotId,
          status: "SOLVED",
          gradingRevision: 1,
          attemptCount: 1,
          bestPassed: 1,
          bestScore: 100,
          firstSolvedAt: new Date(),
        },
      });
      const membership = await db.academyMembership.findFirstOrThrow({
        where: { userId: lead, academyId: academy },
      });
      const award = await db.pointAward.create({
        data: {
          academyId: academy,
          membershipId: membership.id,
          reason: "EXERCISE_SOLVED",
          amount: 10,
          dedupeKey: randomUUID(),
          materialId: pilotId,
          subjectLabel: "First program",
        },
      });
      const past = await db.submission.create({
        data: {
          userId: lead,
          courseId: old[0]!.courseId,
          materialId: pilotId,
          sourceMaterialId: pilotId,
          gradingRevision: 1,
          language: "PYTHON",
          timeLimitMs: 1000,
          memoryLimitMb: 128,
          totalCount: 1,
          passedCount: 1,
          code: "print(3)",
          score: 100,
          status: "PASSED",
          engineVersion: "fixture",
          problemTitle: "First program",
          courseTitle: "Mapo pilot",
          moduleTitle: "Python",
          lectureTitle: "First lesson",
          modulePosition: 1,
          lecturePosition: 1,
          problemPosition: 1,
        },
      });
      const choose = async (
        dest: (typeof old)[number],
        action: "ACCEPT_LIBRARY" | "KEEP_ACADEMY",
      ) => {
        const conflict = await db.librarySyncConflict.findFirstOrThrow({
          where: {
            copyCourseId: dest.courseId,
            nodeKey: problem,
            unitKey: "exercise.submissionPolicy",
            status: "OPEN",
          },
        });
        const detail = await decisions.conflict(identity, {
          academyId: dest.academyId,
          conflictId: conflict.id,
        });
        await decisions.resolve(identity, {
          academyId: dest.academyId,
          conflictId: conflict.id,
          action,
          expectedOursHash: detail.expectedOursHash,
          expectedTheirsHash: detail.expectedTheirsHash,
          requestKey: randomUUID(),
        });
      };
      for (const [i, dest] of old.entries()) {
        const { academyId, courseId } = dest;
        const setup = await legacy.preview(operator, {
          copyCourseId: courseId,
        });
        const request = {
          courseId: sourceId,
          copyCourseId: courseId,
          expectedHash: setup.hash,
        };
        await legacy.link(operator, request);
        await legacy.link(operator, request);
        if (i === 0) {
          await jobs.drain();
          await releases.pause(operator, { copyCourseId: courseId });
        }
        for (const nodeKey of [mod, lesson, problem]) {
          const report = await legacy.unmatched(identity, {
            academyId,
            courseId,
          });
          const localId = report.nodes.find(
            (n) => n.nodeKey === nodeKey,
          )!.suggestedLocalId!;
          expect(localId).toBeTruthy();
          const batch = {
            academyId,
            courseId,
            expectedHash: report.hash,
            matches: [{ nodeKey, localId }],
          };
          if (i === 0 && nodeKey === mod) {
            expect(
              report.nodes.find((n) => n.nodeKey === problem)?.suggestedLocalId,
            ).toBeNull();
            await expect(
              legacy.resolveMatches(identity, {
                ...batch,
                academyId: additional[0]!,
              }),
            ).rejects.toBeDefined();
            await expect(
              legacy.resolveMatches(identity, {
                ...batch,
                matches: [
                  ...batch.matches,
                  { nodeKey: problem, localId: pilotId },
                ],
              }),
            ).rejects.toBeDefined();
            await db.course.update({
              where: { id: courseId },
              data: { contentRevision: { increment: 1 } },
            });
            await expect(
              legacy.resolveMatches(identity, batch),
            ).rejects.toBeDefined();
            batch.expectedHash = (
              await legacy.unmatched(identity, { academyId, courseId })
            ).hash;
          }
          await legacy.resolveMatches(identity, batch);
          await legacy.resolveMatches(identity, batch);
        }
        await jobs.drain();
        if (i === 0) {
          expect(
            (await legacy.report(operator, { courseId: sourceId })).copies.find(
              (c) => c.courseId === courseId,
            )?.status,
          ).toBe("PAUSED");
          await releases.resume(operator, { copyCourseId: courseId });
          await jobs.drain();
        }
        expect(await readPolicy(ids.get(courseId)!)).toBe("AUTOMATIC");
        await choose(dest, "ACCEPT_LIBRARY");
        expect(await readPolicy(ids.get(courseId)!)).toBe("MANUAL_REVIEW");
        if (i === 0)
          expect(await readPolicy(ids.get(old[1]!.courseId)!)).toBe(
            "AUTOMATIC",
          );
      }
      await db.programmingExercise.update({
        where: { materialId: pilotId },
        data: { description: "Local description" },
      });
      const conflictCopy = old[1]!,
        conflictId = ids.get(conflictCopy.courseId)!;
      await setPolicy(conflictId, "PRACTICE_ONLY");
      await setPolicy(problem, "AUTOMATIC");
      expect(await readPolicy(pilotId)).toBe("MANUAL_REVIEW");
      await release();
      await jobs.drain();
      expect(
        await db.programmingExercise.findUniqueOrThrow({
          where: { materialId: pilotId },
        }),
      ).toMatchObject({
        description: "Local description",
        submissionPolicy: "AUTOMATIC",
      });
      expect(await readPolicy(conflictId)).toBe("PRACTICE_ONLY");
      await choose(conflictCopy, "KEEP_ACADEMY");
      await db.course.update({
        where: { id: sourceId },
        data: { description: "Another publish" },
      });
      await release();
      await jobs.drain();
      expect(await readPolicy(conflictId)).toBe("PRACTICE_ONLY");
      expect(await policyCount("AUTOMATIC")).toBe(13);
      expect(await policyCount("PRACTICE_ONLY")).toBe(1);
      const inventory = await measuredList();
      expect(inventory.list).toMatchObject({
        copyCount: 14,
        unconnectedCount: 0,
        behindCount: 0,
      });
      expect(
        inventory.report.copies.find((c) => c.courseId === old[0]!.courseId)
          ?.copiedRevision,
      ).toBe(128);
      expect(
        inventory.report.copies.find((c) => c.courseId === old[1]!.courseId)
          ?.copiedRevision,
      ).toBe(1);
      expect(
        await db.librarySyncConflict.count({
          where: {
            copyCourseId: conflictCopy.courseId,
            unitKey: "exercise.submissionPolicy",
            status: "OPEN",
          },
        }),
      ).toBe(0);
      await setPolicy(problem, "MANUAL_REVIEW");
      await release();
      await jobs.drain();
      expect(await readPolicy(conflictId)).toBe("PRACTICE_ONLY");
      expect(
        await db.librarySyncConflict.count({
          where: {
            copyCourseId: conflictCopy.courseId,
            unitKey: "exercise.submissionPolicy",
            status: "OPEN",
          },
        }),
      ).toBe(1);

      expect(
        await db.submission.findUnique({ where: { id: past.id } }),
      ).toEqual(past);
      expect(
        await db.studentExerciseProgress.findUnique({
          where: { id: progress.id },
        }),
      ).toEqual({
        ...progress,
        gradingRevision: (
          await db.programmingExercise.findUniqueOrThrow({
            where: { materialId: pilotId },
          })
        ).gradingRevision,
      });
      expect(
        await db.pointAward.findUnique({ where: { id: award.id } }),
      ).toEqual(award);
    }, 90_000);
    it("keeps preview and commit cost bounded and leaves duplicate and renamed items for manual review", async () => {
      const measure = async (size: number) => {
        const sourceId = randomUUID(),
          dest = randomUUID();
        await db.course.create({
          data: {
            id: sourceId,
            academyId: lib,
            title: "Large " + size,
            createdByUserId: admin,
            isVisible: true,
          },
        });
        await db.course.create({
          data: {
            id: dest,
            academyId: academy,
            title: "Local " + size,
            sourceCourseId: sourceId,
            createdByUserId: lead,
          },
        });
        const modules = Array.from({ length: size + 3 }, (_, i) => ({
          title: "Module " + i,
          externalKey: "mod-" + i,
          position: i + 1,
        }));
        modules[size]!.title = modules[size + 1]!.title = "Repeated";
        await db.courseModule.createMany({
          data: modules.map((m) => ({ ...m, courseId: sourceId })),
        });
        await db.courseModule.createMany({
          data: modules.map((m, i) => ({
            ...m,
            courseId: dest,
            title: i === size + 2 ? m.title.toLowerCase() : m.title,
          })),
        });
        await db.$transaction((tx) =>
          publishRelease(tx, audit, {
            libraryCourseId: sourceId,
            note: "Large tree",
            actorUserId: admin,
            requireChanges: false,
          }),
        );
        let start = queries;
        const setup = await legacy.preview(operator, { copyCourseId: dest });
        const previewCost = queries - start;
        await legacy.link(operator, {
          courseId: sourceId,
          copyCourseId: dest,
          expectedHash: setup.hash,
        });
        start = queries;
        const report = await legacy.unmatched(identity, {
          academyId: academy,
          courseId: dest,
        });
        const readCost = queries - start;
        const matches = report.nodes.flatMap((node) =>
          node.suggestedLocalId
            ? [{ nodeKey: node.nodeKey, localId: node.suggestedLocalId }]
            : [],
        );
        expect(matches).toHaveLength(size);
        const batch = {
          academyId: academy,
          courseId: dest,
          expectedHash: report.hash,
          matches: matches.slice(0, 200),
        };
        vi.spyOn(audit, "write").mockRejectedValueOnce(
          new Error("audit interrupted"),
        );
        await expect(legacy.resolveMatches(identity, batch)).rejects.toThrow(
          "audit interrupted",
        );
        expect(
          (
            await legacy.unmatched(identity, {
              academyId: academy,
              courseId: dest,
            })
          ).hash,
        ).toBe(report.hash);
        start = queries;
        await legacy.resolveMatches(identity, batch);
        const batchCost = queries - start;
        await legacy.resolveMatches(identity, {
          ...batch,
          matches: [...batch.matches].reverse(),
        });
        expect(
          await db.librarySyncLink.count({
            where: { copyCourseId: dest, state: "LINKED", kind: "MODULE" },
          }),
        ).toBe(batch.matches.length);
        if (size === 1) {
          const pending = await legacy.unmatched(identity, {
            academyId: academy,
            courseId: dest,
          });
          await db.$transaction((tx) =>
            publishRelease(tx, audit, {
              libraryCourseId: sourceId,
              note: "Subsequent release",
              actorUserId: admin,
              requireChanges: false,
            }),
          );
          await expect(
            legacy.resolveLink(identity, {
              academyId: academy,
              courseId: dest,
              nodeKey: pending.nodes[0]!.nodeKey,
              action: "KEEP_DELETED",
              localId: null,
              expectedHash: pending.hash,
            }),
          ).rejects.toMatchObject({ code: "CONTENT_EDIT_CONFLICT" });
        }
        return { previewCost, readCost, batchCost };
      };
      const small = await measure(1),
        large = await measure(400);
      expect(large).toEqual(small);
      expect(small.previewCost).toBeLessThanOrEqual(7);
      expect(small.batchCost).toBeLessThanOrEqual(24);
      process.stdout.write(
        `legacy scale (4/403 nodes; 1/200 selected): preview ${small.previewCost}, match list ${small.readCost}, commit ${small.batchCost} statements\n`,
      );
    }, 90_000);
  },
);
