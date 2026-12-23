import { createHash, randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { saveManualSchema, libraryImportErrorDataSchema, starterBundleFor } from "@cove/shared";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AuditService } from "../academies/audit.service.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { PlatformAccessService } from "../authorization/platform-access.service.js";
import { SupportGrantResolver } from "../authorization/support-grant.resolver.js";
import { ManualService } from "../manual/manual.service.js";
import { ManualAssetsService } from "../manual/manual-assets.service.js";
import { CourseService } from "../content/course.service.js";
import { AcademyLibraryService } from "../content/library/academy-library.service.js";
import { courseCopyInclude } from "../content/library/course-tree-copy.js";
import { PrismaService } from "../database/prisma.service.js";
import {
  PrismaClient,
  type Course,
  type Academy,
  type User,
} from "../generated/prisma/client.js";
import { PlatformLibraryImportService } from "./platform-library-import.service.js";
import { PlatformLibraryService } from "./platform-library.service.js";
import { toORPCError } from "../orpc/error-mapping.js";

// Run only against an explicitly supplied disposable PostgreSQL with migrations applied.
const databaseUrl = process.env.COVE_INTEGRATION_DATABASE_URL;
describe.skipIf(!databaseUrl)(
  "academy course import into the library (PostgreSQL)",
  () => {
    let db: PrismaService,
      service: PlatformLibraryImportService,
      courses: CourseService;
    let libraries: PlatformLibraryService, adoption: AcademyLibraryService;
    let audit: AuditService, access: AcademyAccessService;
    let admin: User, member: User, academy: Academy, source: Course;
    let organizationId: string, organizationSlug: string;
    let statements = 0;
    let storage: ManualAssetsService;
    let pdfId: string, videoId: string, imageId: string, captionId: string;
    const identity = (user: User) =>
      ({ authUserId: user.authUserId }) as SupabaseIdentity;
    const input = (title = `Imported ${randomUUID()}`) => ({
      sourceAcademyId: academy.id,
      sourceCourseId: source.id,
      title,
      expectedSourceContentRevision: source.contentRevision,
      requestKey: randomUUID(),
    });
    it("keeps reference solutions inaccessible to direct Supabase clients", async () => {
      const permissions = await db.$queryRaw<Array<{ role: string; allowed: boolean; rls: boolean }>>`
        SELECT role, has_table_privilege(role, 'public.programming_exercise_solutions', 'SELECT') AS allowed,
          (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.programming_exercise_solutions'::regclass) AS rls
        FROM (VALUES ('anon'), ('authenticated')) AS roles(role)`;
      expect(permissions).toEqual([
        { role: "anon", allowed: false, rls: true },
        { role: "authenticated", allowed: false, rls: true },
      ]);
    });
    const tree = (id: string) =>
      db.course.findUniqueOrThrow({
        where: { id },
        include: courseCopyInclude,
      });

    beforeAll(() => {
      const client = new PrismaClient({
        adapter: new PrismaPg({ connectionString: databaseUrl }),
        log: [{ emit: "event", level: "query" }],
      });
      client.$on("query", () => { statements += 1; });
      db = client as unknown as PrismaService;
    });
    beforeEach(async () => {
      organizationSlug = `import-test-${randomUUID()}`;
      organizationId = (
        await db.organization.create({
          data: { name: "Import test", slug: organizationSlug },
        })
      ).id;
      admin = await db.user.create({
        data: {
          authUserId: randomUUID(),
          status: "ACTIVE",
          platformRole: "ADMIN",
        },
      });
      member = await db.user.create({
        data: {
          authUserId: randomUUID(),
          status: "ACTIVE",
          platformRole: "USER",
        },
      });
      academy = await db.academy.create({
        data: {
          organizationId,
          name: "Source academy",
          slug: `academy-${randomUUID()}`,
        },
      });
      await db.academyMembership.create({
        data: {
          academyId: academy.id,
          userId: member.id,
          role: "TEAM_LEAD",
          status: "ACTIVE",
        },
      });
      source = await db.course.create({
        data: {
          academyId: academy.id,
          title: "Source course",
          description: "Description",
          contentRevision: 7,
          isVisible: true,
          createdByUserId: member.id,
        },
      });
      const module = await db.courseModule.create({
        data: {
          courseId: source.id,
          externalKey: "module-key",
          title: "Hidden module",
          position: 1,
          isVisible: false,
        },
      });
      const lecture = await db.lecture.create({
        data: {
          courseModuleId: module.id,
          externalKey: "lecture-key",
          title: "Mixed lecture",
          position: 1,
          isVisible: true,
        },
      });
      imageId = (
        await db.manualAsset.create({
          data: {
            academyId: academy.id,
            courseId: source.id,
            name: "shape.png",
            byteSize: 10,
            mimeType: "image/png",
            sha256: "test",
            objectKey: `test/${randomUUID()}`,
          },
        })
      ).id;
      pdfId = (
        await db.pdfAsset.create({
          data: {
            academyId: academy.id,
            courseId: source.id,
            lectureId: lecture.id,
            uploaderUserId: member.id,
            originalFilename: "test.pdf",
            byteSize: 10,
            checksumSha256: "test",
            state: "READY",
            consumedAt: new Date(),
            objectKey: `test/${randomUUID()}`,
          },
        })
      ).id;
      videoId = (
        await db.videoAsset.create({
          data: {
            academyId: academy.id,
            courseId: source.id,
            lectureId: lecture.id,
            uploaderUserId: member.id,
            filename: "test.mp4",
            byteSize: 10,
            state: "READY",
            requestKey: randomUUID(),
            objectKey: `test/${randomUUID()}`,
            outputs: ["main.mp4"],
          },
        })
      ).id;
      captionId = randomUUID();
      await db.videoCaption.create({
        data: {
          id: captionId,
          assetId: videoId,
          uploaderUserId: member.id,
          language: "en",
          label: "English",
          objectKey: `${academy.id}/${videoId}/captions/${captionId}.vtt`,
        },
      });
      const image = { assetId: imageId, name: "shape.png", byteSize: 10 };
      const programming = await db.material.create({
        data: {
          lectureId: lecture.id,
          title: "Programming",
          type: "PROGRAMMING_EXERCISE",
          position: 1,
          isVisible: true,
          programmingExercise: {
            create: {
              externalKey: "problem-key",
              difficulty: "MEDIUM",
              solutionCode: "PRIVATE_SOLUTION",
              solutions: { create: [{ position: 0, title: "First", code: "PRIVATE_SOLUTION" }, { position: 1, title: "Second", code: "PRIVATE_ALTERNATIVE" }] },
              inputPromptPolicy: "IGNORE",
              gradingRevision: 9,
              gradingMode: "ELICE_STDIO",
              gradingSemanticVersion: "elice-v1",
              totalTimeLimitMs: 60000,
              comparatorTimeLimitMs: 100,
              materialMaximumHundredths: 10000,
              materialScorePolicy: "PROPORTIONAL",
              feedbackPolicy: { version: 1, passed: "PRIVATE_FEEDBACK" },
              testCases: {
                create: {
                  position: 1,
                  input: "PRIVATE_INPUT",
                  expectedOutput: "PRIVATE_OUTPUT",
                  visibility: "HIDDEN",
                  weight: 40,
                  comparator: "STDOUT",
                  label: "case",
                  softTimeLimitMs: 500,
                  softPenalty: 10,
                },
              },
              hints: {
                create: {
                  position: 1,
                  content: "Hint",
                  triggerExpression: "attempts >= 2",
                },
              },
            },
          },
        },
      });
      await db.exerciseDraft.create({
        data: {
          userId: member.id,
          courseId: source.id,
          materialId: programming.id,
          sourceMaterialId: programming.id,
          code: "STUDENT_DRAFT",
        },
      });
      await db.material.create({
        data: {
          lectureId: lecture.id,
          title: "PDF",
          type: "PDF_DOCUMENT",
          position: 2,
          isVisible: false,
          pdfDocument: {
            create: { assetId: pdfId, placement: "MAIN", revision: 4 },
          },
        },
      });
      const turtle = await db.material.create({
        data: {
          lectureId: lecture.id,
          title: "Turtle",
          type: "TURTLE_EXERCISE",
          position: 3,
          isVisible: true,
          manualMaterial: {
            create: {
              revision: 8,
              runtimeVersion: "approved-runtime",
              files: { "main.py": "import turtle" },
              solutionFiles: { "main.py": "PRIVATE_TURTLE" },
              assets: [image],
              solutionAssets: [image],
              modelAnswer: "PRIVATE_MODEL",
              hint: "Hint",
            },
          },
        },
      });
      await db.manualDraft.create({
        data: {
          userId: member.id,
          materialId: turtle.id,
          files: { "main.py": "STUDENT_TURTLE" },
        },
      });
      const classroom = await db.class.create({
        data: {
          academyId: academy.id,
          name: "Class",
          createdByUserId: member.id,
        },
      });
      await db.classCourse.create({
        data: {
          classId: classroom.id,
          courseId: source.id,
          assignedByUserId: member.id,
        },
      });
      await db.manualSubmission.create({
        data: {
          userId: member.id,
          classId: classroom.id,
          materialId: turtle.id,
          files: { "main.py": "STUDENT_SUBMISSION" },
          profile: {},
          revision: 8,
          maximumHundredths: 10000,
          includeInScore: false,
          requestKey: randomUUID(),
        },
      });
      await db.material.create({
        data: {
          lectureId: lecture.id,
          title: "Short answer",
          type: "WRITTEN_RESPONSE",
          position: 4,
          isVisible: false,
          manualMaterial: {
            create: {
              shortAnswer: {
                version: 1,
                question: "2 + 2?",
                gradingMode: "EXACT",
                expectedAnswer: "4",
                pattern: "",
                explanationEnabled: true,
                explanation: "PRIVATE_EXPLANATION",
              },
            },
          },
        },
      });
      const options = [
        { id: randomUUID(), content: "A" },
        { id: randomUUID(), content: "B" },
      ];
      await db.material.create({
        data: {
          lectureId: lecture.id,
          title: "Choice",
          type: "MULTIPLE_CHOICE",
          position: 5,
          isVisible: true,
          manualMaterial: {
            create: {
              multipleChoice: {
                version: 1,
                question: "Choose",
                problemDescription: "Text",
                selectionMode: "SINGLE",
                options,
                correctOptionIds: [options[1]!.id],
                shuffleOptions: true,
                explanationEnabled: true,
                explanation: "PRIVATE_CHOICE",
              },
            },
          },
        },
      });
      await db.material.create({
        data: {
          lectureId: lecture.id,
          title: "Video",
          type: "VIDEO_LESSON",
          position: 6,
          isVisible: true,
          isRequired: false,
          videoLesson: {
            create: {
              assetId: videoId,
              requestKey: randomUUID(),
              revision: 5,
              description: "Video instructions",
              placement: "BOTH",
              includeInScore: true,
              maximumHundredths: 20000,
              thresholdBasisPoints: 8000,
              assets: [image],
              captions: [
                {
                  id: captionId,
                  language: "en",
                  label: "English",
                  path: `captions/${captionId}.vtt`,
                },
              ],
            },
          },
        },
      });
      await db.material.create({
        data: {
          lectureId: lecture.id,
          title: "Explanation",
          type: "EXPLANATION",
          position: 7,
          explanationMaterial: {
            create: {
              body: `<p>Lesson</p><img src="cove-asset:${imageId}" alt="Diagram" onerror="remove()"/>`,
              sideBody: "<p>Notes</p>",
            },
          },
        },
      });
      const config = new ConfigService({
        PLATFORM_ORGANIZATION_SLUG: organizationSlug,
      });
      audit = new AuditService();
      access = new AcademyAccessService(db, new SupportGrantResolver(db));
      storage = new ManualAssetsService(new ConfigService({
        SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SECRET_KEY: "fixture",
      }), db);
      service = new PlatformLibraryImportService(
        db,
        new PlatformAccessService(db),
        access,
        audit,
        config as never,
        storage,
      );
      libraries = new PlatformLibraryService(
        db,
        new PlatformAccessService(db),
        audit,
        config as never,
        service,
      );
      adoption = new AcademyLibraryService(db, access, audit);
      courses = new CourseService(db, access, audit, {
        revokeClass: vi.fn(),
      } as never);
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      const academies = await db.academy.findMany({
        where: { organizationId },
        select: { id: true },
      });
      const academyIds = academies.map((item) => item.id);
      const courseScope = { academy: { organizationId } };
      const materialScope = {
        lecture: { courseModule: { course: courseScope } },
      };
      await db.auditLog.deleteMany({
        where: { actorUserId: { in: [admin.id, member.id] } },
      });
      await db.libraryCourseImport.deleteMany({
        where: { actorUserId: admin.id },
      });
      await db.manualSubmission.deleteMany({
        where: { material: materialScope },
      });
      await db.exerciseDraft.deleteMany({ where: { course: courseScope } });
      await db.class.deleteMany({ where: { academyId: { in: academyIds } } });
      await db.course.updateMany({
        where: courseScope,
        data: { sourceCourseId: null },
      });
      await db.course.deleteMany({ where: courseScope });
      await db.videoCaption.deleteMany({
        where: { asset: { academyId: { in: academyIds } } },
      });
      await db.videoAsset.deleteMany({
        where: { academyId: { in: academyIds } },
      });
      await db.pdfAsset.deleteMany({
        where: { academyId: { in: academyIds } },
      });
      await db.manualAsset.deleteMany({
        where: { academyId: { in: academyIds } },
      });
      await db.academyMembership.deleteMany({
        where: { academyId: { in: academyIds } },
      });
      await db.academy.deleteMany({ where: { organizationId } });
      await db.organization.delete({ where: { id: organizationId } });
      await db.user.deleteMany({
        where: { id: { in: [admin.id, member.id] } },
      });
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    it("previews all seven types and hidden descendants without private answers", async () => {
      const preview = await service.preview(identity(admin), input());
      expect(preview.materialCounts).toEqual({
        PROGRAMMING_EXERCISE: 1,
        EXPLANATION: 1,
        PDF_DOCUMENT: 1,
        VIDEO_LESSON: 1,
        TURTLE_EXERCISE: 1,
        WRITTEN_RESPONSE: 1,
        MULTIPLE_CHOICE: 1,
      });
      expect(preview.blockers).toEqual([]);
      expect(preview.modules[0]!.isVisible).toBe(false);
      expect(JSON.stringify(preview)).not.toMatch(/PRIVATE_|STUDENT_/);
    });

    it("copies complete authored configuration with fresh IDs and no student history", async () => {
      const before = await tree(source.id);
      const result = await service.importCourse(identity(admin), input());
      const listed = await libraries.courses(identity(admin), { page: 1 });
      expect(result.course).toEqual(listed.courses.find((course) => course.id === result.course.id));
      const copied = await tree(result.course.id);
      expect(copied).toMatchObject({
        isVisible: false,
        retiredAt: null,
        contentRevision: 1,
        sourceCourseId: null,
        sourceContentRevision: null,
        baselineRevision: null,
        description: source.description,
        createdByUserId: admin.id,
      });
      expect(copied.modules[0]).toMatchObject({
        externalKey: "module-key",
        isVisible: false,
      });
      const originalMaterials = before.modules[0]!.lectures[0]!.materials;
      const copiedMaterials = copied.modules[0]!.lectures[0]!.materials;
      expect(copiedMaterials.map((item) => item.isVisible)).toEqual(
        originalMaterials.map((item) => item.isVisible),
      );
      expect(copiedMaterials.map((item) => item.position)).toEqual([
        1, 2, 3, 4, 5, 6, 7,
      ]);
      for (const [index, material] of copiedMaterials.entries())
        expect(material.id).not.toBe(originalMaterials[index]!.id);
      expect(copiedMaterials[0]!.programmingExercise).toMatchObject({
        gradingRevision: 1,
        solutionCode: "PRIVATE_SOLUTION",
        inputPromptPolicy: "IGNORE",
        solutions: [{ title: "First", code: "PRIVATE_SOLUTION", position: 0 }, { title: "Second", code: "PRIVATE_ALTERNATIVE", position: 1 }],
        feedbackPolicy: { passed: "PRIVATE_FEEDBACK" },
        testCases: [
          { weight: 40, softPenalty: 10, expectedOutput: "PRIVATE_OUTPUT" },
        ],
        hints: [{ triggerExpression: "attempts >= 2" }],
      });
      expect(copiedMaterials[1]!.pdfDocument).toMatchObject({
        assetId: pdfId,
        revision: 1,
      });
      expect(copiedMaterials[2]!.manualMaterial).toMatchObject({
        revision: 1,
        runtimeVersion: "approved-runtime",
        modelAnswer: "PRIVATE_MODEL",
        solutionFiles: { "main.py": "PRIVATE_TURTLE" },
        assets: [{ assetId: imageId }],
      });
      expect(copiedMaterials[3]!.manualMaterial!.shortAnswer).toEqual(
        originalMaterials[3]!.manualMaterial!.shortAnswer,
      );
      const choice = copiedMaterials[4]!.manualMaterial!.multipleChoice as {
        options: { id: string }[];
        correctOptionIds: string[];
      };
      expect(choice.correctOptionIds).toEqual([choice.options[1]!.id]);
      expect(choice).not.toEqual(
        originalMaterials[4]!.manualMaterial!.multipleChoice,
      );
      expect(copiedMaterials[5]!.videoLesson).toMatchObject({
        revision: 1,
        assetId: videoId,
        thresholdBasisPoints: 8000,
        captions: [{ id: captionId }],
      });
      expect(copiedMaterials[5]!.videoLesson!.requestKey).not.toBe(
        originalMaterials[5]!.videoLesson!.requestKey,
      );
      expect(copiedMaterials[6]!.explanationMaterial).toMatchObject({
        body: expect.stringContaining(imageId),
        sideBody: "<p>Notes</p>",
        revision: 1,
      });
      expect(copiedMaterials[6]!.explanationMaterial!.body).not.toContain("onerror");
      expect(
        await db.exerciseDraft.count({ where: { courseId: copied.id } }),
      ).toBe(0);
      expect(
        await db.manualSubmission.count({
          where: {
            material: { lecture: { courseModule: { courseId: copied.id } } },
          },
        }),
      ).toBe(0);
      expect(
        await db.manualDraft.count({
          where: {
            material: { lecture: { courseModule: { courseId: copied.id } } },
          },
        }),
      ).toBe(0);
      expect(
        await db.classCourse.count({ where: { courseId: copied.id } }),
      ).toBe(0);
      expect(await tree(source.id)).toEqual(before);
      const builder = await courses.getTree(identity(admin), {
        academyId: result.academyId,
        courseId: copied.id,
      });
      expect(builder.course.libraryImportOrigin).toMatchObject({
        sourceAcademyName: academy.name,
        sourceCourseId: source.id,
        sourceContentRevision: 7,
      });
      expect(builder.course.provenance).toBeNull();
      expect(
        await adoption.available(identity(member), { academyId: academy.id }),
      ).toEqual({ courses: [] });
    });

    it("publishes and adopts the new master using existing policies and feedback settings", async () => {
      const result = await service.importCourse(identity(admin), input());
      await courses.setVisibility(identity(admin), {
        academyId: result.academyId,
        courseId: result.course.id,
        isVisible: true,
      });
      const adopted = await adoption.adopt(identity(member), {
        academyId: academy.id,
        libraryCourseId: result.course.id,
        title: "Adopted new master",
      });
      const copied = await tree(adopted.id);
      expect(copied.sourceCourseId).toBe(result.course.id);
      expect(copied.modules[0]!.isVisible).toBe(true);
      expect(copied.modules[0]!.lectures[0]!.materials[5]!.isVisible).toBe(
        false,
      );
      expect(
        copied.modules[0]!.lectures[0]!.materials[0]!.programmingExercise!
          .feedbackPolicy,
      ).toEqual({ version: 1, passed: "PRIVATE_FEEDBACK" });
      expect(
        (
          await courses.getTree(identity(member), {
            academyId: academy.id,
            courseId: copied.id,
          })
        ).course.libraryImportOrigin,
      ).toBeNull();
      const roundtrip = await service.importCourse(identity(admin), {
        ...input("Reimport adopted copy"),
        sourceCourseId: copied.id,
        expectedSourceContentRevision: copied.contentRevision,
      });
      expect((await tree(roundtrip.course.id)).sourceCourseId).toBeNull();
    });

    it("replays same-key requests without duplicating content or audit, even after source deletion", async () => {
      const request = input();
      const [a, b] = await Promise.all([
        service.importCourse(identity(admin), request),
        service.importCourse(identity(admin), request),
      ]);
      expect(a.course.id).toBe(b.course.id);
      expect(
        await db.auditLog.count({
          where: {
            targetId: a.course.id,
            action: "platform.library.course.imported_from_academy",
          },
        }),
      ).toBe(1);
      await db.exerciseDraft.deleteMany({ where: { courseId: source.id } });
      await db.manualSubmission.deleteMany({ where: { userId: member.id } });
      await db.classCourse.deleteMany({ where: { courseId: source.id } });
      await db.course.delete({ where: { id: source.id } });
      expect(
        (await service.importCourse(identity(admin), request)).course.id,
      ).toBe(a.course.id);
      expect(
        (await tree(a.course.id)).modules[0]!.lectures[0]!.materials[1]!
          .pdfDocument!.asset.state,
      ).toBe("READY");
      await expect(
        service.importCourse(identity(admin), {
          ...request,
          title: "Different",
        }),
      ).rejects.toMatchObject({ code: "LIBRARY_IMPORT_REQUEST_CONFLICT" });
    });

    it("serializes different-key draft title conflicts, including lazy library creation", async () => {
      const results = await Promise.allSettled([
        service.importCourse(identity(admin), input("Duplicate")),
        service.importCourse(identity(admin), input("duplicate")),
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      const failure = results.find(
        (result) => result.status === "rejected",
      ) as PromiseRejectedResult;
      expect(failure.reason).toMatchObject({ code: "COURSE_TITLE_CONFLICT" });
      expect(
        await db.academy.count({ where: { organizationId, kind: "LIBRARY" } }),
      ).toBe(1);
    });

    it("serializes copy against library create and rename", async () => {
      const existing = await libraries.create(identity(admin), {
        title: "Existing",
        description: "",
      });
      const library = await db.course.findUniqueOrThrow({
        where: { id: existing.id },
      });
      const rename = await Promise.allSettled([
        service.importCourse(identity(admin), input("Rename race")),
        courses.update(identity(admin), {
          academyId: library.academyId,
          courseId: existing.id,
          title: "Rename race",
        }),
      ]);
      expect(
        rename.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      const create = await Promise.allSettled([
        service.importCourse(identity(admin), input("Create race")),
        libraries.create(identity(admin), {
          title: "Create race",
          description: "",
        }),
      ]);
      expect(
        create.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
    });

    it("rejects a stale preview and rolls back a failed audit", async () => {
      await db.course.update({
        where: { id: source.id },
        data: { contentRevision: { increment: 1 } },
      });
      await expect(
        service.importCourse(identity(admin), input()),
      ).rejects.toMatchObject({ code: "LIBRARY_IMPORT_SOURCE_CHANGED" });
      source.contentRevision += 1;
      vi.spyOn(audit, "write").mockRejectedValue(
        new Error("injected audit failure"),
      );
      await expect(
        service.importCourse(identity(admin), input()),
      ).rejects.toThrow("injected audit failure");
      expect(
        await db.course.count({
          where: { academy: { organizationId, kind: "LIBRARY" } },
        }),
      ).toBe(0);
      expect(
        await db.libraryCourseImport.count({
          where: { actorUserId: admin.id },
        }),
      ).toBe(0);
    });

    it("blocks missing, malformed and non-READY content, including hidden materials", async () => {
      await db.pdfAsset.update({
        where: { id: pdfId },
        data: { state: "DELETING" },
      });
      expect(
        (await service.preview(identity(admin), input())).blockers,
      ).toContainEqual(
        expect.objectContaining({
          materialTitle: "PDF",
          reason: "ASSET_NOT_READY",
        }),
      );
      await expect(
        service.importCourse(identity(admin), input()),
      ).rejects.toMatchObject({ code: "LIBRARY_IMPORT_CONTENT_INVALID" });
      await db.pdfAsset.update({
        where: { id: pdfId },
        data: { state: "READY" },
      });
      await db.manualAsset.update({
        where: { id: imageId },
        data: { byteSize: 20 },
      });
      expect(
        (await service.preview(identity(admin), input())).blockers,
      ).toContainEqual(expect.objectContaining({ reason: "ASSET_MISSING" }));
      await db.manualAsset.update({
        where: { id: imageId },
        data: { byteSize: 10 },
      });
      await db.manualMaterial.updateMany({
        where: {
          material: {
            title: "Choice",
            lecture: { courseModule: { courseId: source.id } },
          },
        },
        data: { multipleChoice: { malformed: true } },
      });
      expect(
        (await service.preview(identity(admin), input())).blockers,
      ).toContainEqual(
        expect.objectContaining({ reason: "INVALID_DEFINITION" }),
      );
      expect(
        await db.libraryCourseImport.count({
          where: { actorUserId: admin.id },
        }),
      ).toBe(0);
    });

    it("requires platform authority even for academy leads and suspended admins", async () => {
      await expect(
        service.preview(identity(member), input()),
      ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
      await expect(
        service.importCourse(identity(member), input()),
      ).rejects.toMatchObject({ code: "PLATFORM_ACCESS_DENIED" });
      await db.user.update({
        where: { id: admin.id },
        data: { status: "SUSPENDED" },
      });
      await expect(
        service.importCourse(identity(admin), input()),
      ).rejects.toMatchObject({ code: "USER_SUSPENDED" });
    });

    it("rejects organization mismatches, library sources and wrong course/academy pairs", async () => {
      const config = new ConfigService({
        PLATFORM_ORGANIZATION_SLUG: "another-organization",
      });
      const other = new PlatformLibraryImportService(
        db,
        new PlatformAccessService(db),
        access,
        audit,
        config as never,
        storage,
      );
      await expect(
        other.importCourse(identity(admin), input()),
      ).rejects.toMatchObject({ code: "COURSE_NOT_FOUND" });
      const result = await service.importCourse(identity(admin), input());
      await expect(
        service.preview(identity(admin), {
          sourceAcademyId: result.academyId,
          sourceCourseId: result.course.id,
        }),
      ).rejects.toMatchObject({ code: "COURSE_NOT_FOUND" });
      await expect(
        service.importCourse(identity(admin), {
          ...input(),
          sourceCourseId: result.course.id,
        }),
      ).rejects.toMatchObject({ code: "COURSE_NOT_FOUND" });
    });

    it("rejects source edits racing its locked snapshot without mixing tree revisions", async () => {
      await libraries.create(identity(admin), {
        title: "Warm library",
        description: "",
      });
      let release!: () => void;
      let locked!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const ready = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const writer = db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM courses WHERE id = ${source.id}::uuid FOR UPDATE`;
          locked();
          await gate;
          await tx.programmingExercise.updateMany({
            where: {
              material: { lecture: { courseModule: { courseId: source.id } } },
            },
            data: { description: "Concurrent new content" },
          });
          await tx.course.update({
            where: { id: source.id },
            data: { contentRevision: { increment: 1 } },
          });
        },
        { timeout: 10_000 },
      );
      await ready;
      const result = service.importCourse(identity(admin), input());
      // Observe the actual database lock wait before releasing the writer.
      try {
        await vi.waitFor(
          async () => {
            const waiting = await db.$queryRaw<
              Array<{ count: bigint }>
            >`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%SELECT id FROM courses%'`;
            expect(Number(waiting[0]!.count)).toBeGreaterThan(0);
          },
          { timeout: 2_000, interval: 20 },
        );
      } finally {
        release();
      }
      await writer;
      await expect(result).rejects.toMatchObject({
        code: "LIBRARY_IMPORT_SOURCE_CHANGED",
      });
      expect(
        await db.libraryCourseImport.count({
          where: { actorUserId: admin.id },
        }),
      ).toBe(0);
    });

    it("rejects invalid caption references and request-key reuse by another admin", async () => {
      await db.videoCaption.update({
        where: { id: captionId },
        data: { label: "Changed caption" },
      });
      expect(
        (await service.preview(identity(admin), input())).blockers,
      ).toContainEqual(expect.objectContaining({ reason: "CAPTION_INVALID" }));
      await expect(
        service.importCourse(identity(admin), input()),
      ).rejects.toMatchObject({ code: "LIBRARY_IMPORT_CONTENT_INVALID" });
      await db.videoCaption.update({
        where: { id: captionId },
        data: { label: "English" },
      });
      const request = input();
      await service.importCourse(identity(admin), request);
      await db.user.update({
        where: { id: member.id },
        data: { platformRole: "ADMIN" },
      });
      await expect(
        service.importCourse(identity(member), request),
      ).rejects.toMatchObject({ code: "LIBRARY_IMPORT_REQUEST_CONFLICT" });
    });

    it("returns matching safe diagnostics for stored definitions and attached media", async () => {
      const [program, pdf, turtle, written, choice, video, explanation] = (await tree(source.id))
        .modules[0]!.lectures[0]!.materials;
      const choiceDefinition = choice!.manualMaterial!.multipleChoice as Record<string, string>;
      await Promise.all([
        db.manualMaterial.update({ where: { materialId: choice!.id }, data: {
          multipleChoice: { ...choiceDefinition, legacyUnknownField: "PRIVATE_LEGACY" },
        } }),
        db.manualMaterial.update({ where: { materialId: turtle!.id }, data: { entryPoint: "missing.py" } }),
        db.manualMaterial.update({ where: { materialId: written!.id }, data: {
          shortAnswer: { question: "What is two?", gradingMode: "EXACT", expectedAnswer: "" },
        } }),
        db.explanationMaterial.update({ where: { materialId: explanation!.id }, data: { sideBody: "<script>unusable</script>" } }),
        db.programmingExercise.update({ where: { materialId: program!.id }, data: { referencePdfMaterialId: pdf!.id } }),
        db.videoLesson.delete({ where: { materialId: video!.id } }),
        db.pdfDocument.create({ data: { materialId: explanation!.id, assetId: pdfId, placement: "SUPPLEMENTARY" } }),
      ]);
      await db.pdfAsset.update({ where: { id: pdfId }, data: { state: "DELETING" } });
      const preview = await service.preview(identity(admin), input());
      expect(preview.blockers).toEqual(expect.arrayContaining([
        expect.objectContaining({ materialId: program!.id, field: "pdf_reference", reason: "PDF_REFERENCE_INVALID" }),
        expect.objectContaining({ materialId: turtle!.id, field: "turtle_entry" }),
        expect.objectContaining({ materialId: written!.id, field: "short_answer_key" }),
        expect.objectContaining({ materialId: choice!.id, field: "choice" }),
        expect.objectContaining({ materialId: video!.id, reason: "SUBTYPE_MISSING" }),
        expect.objectContaining({ materialId: explanation!.id, field: "explanation_side" }),
        expect.objectContaining({ materialId: explanation!.id, field: "pdf", mediaState: "deleting" }),
      ]));
      const failure = await service.importCourse(identity(admin), input()).catch((error: unknown) => error);
      const errorData = libraryImportErrorDataSchema.parse(toORPCError(failure).data);
      expect(errorData.blockers).toEqual(preview.blockers);
      expect(JSON.stringify(errorData)).not.toMatch(/PRIVATE_|missing\.py|unusable/);
      expect(await db.libraryCourseImport.count({ where: { sourceCourseId: source.id } })).toBe(0);
      expect(await db.academy.count({ where: { organizationId, kind: "LIBRARY" } })).toBe(0);
    });

    it("preserves inline and version-defaulted quiz definitions after an answer-key repair", async () => {
      const [program, , , , choice] = (await tree(source.id)).modules[0]!.lectures[0]!.materials;
      const choices = [{ id: "wrong", text: "Wrong" }, { id: "right", text: "Right" }];
      const originalChoice = choice!.manualMaterial!.multipleChoice as { options: { id: string; content: string }[] };
      await db.exerciseTestCase.deleteMany({ where: { exerciseMaterialId: program!.id } });
      await db.programmingExerciseSolution.deleteMany({ where: { materialId: program!.id } });
      await db.programmingExercise.update({ where: { materialId: program!.id }, data: {
        gradingMode: "LEGACY_STDIO", gradingSemanticVersion: "legacy-v1", solutionCode: null,
        quiz: { choices, correctChoiceId: "invalid", explanation: "PRIVATE_INLINE_EXPLANATION" },
      } });
      await db.manualMaterial.update({ where: { materialId: choice!.id }, data: {
        multipleChoice: {
          question: "Version predates explicit defaults", selectionMode: "SINGLE",
          options: originalChoice.options, correctOptionIds: [originalChoice.options[0]!.id],
        },
      } });
      expect((await service.preview(identity(admin), input())).blockers).toEqual([
        expect.objectContaining({ materialId: program!.id, field: "quiz_answer" }),
      ]);
      await db.programmingExercise.update({ where: { materialId: program!.id }, data: {
        quiz: { choices, correctChoiceId: "right", explanation: "PRIVATE_INLINE_EXPLANATION" },
      } });
      const preview = await service.preview(identity(admin), input());
      expect(preview.blockers).toEqual([]);
      expect(JSON.stringify(preview)).not.toContain("PRIVATE_INLINE_EXPLANATION");
      const result = await service.importCourse(identity(admin), input());
      const copied = (await tree(result.course.id)).modules[0]!.lectures[0]!.materials;
      expect(copied[0]!.programmingExercise!.quiz).toMatchObject({ choices, correctChoiceId: "right" });
      expect(copied[4]!.manualMaterial!.multipleChoice).toMatchObject({ version: 1, shuffleOptions: false });
    });

    it("reports out-of-course PDF references without disclosing the target course", async () => {
      const [program, pdf] = (await tree(source.id)).modules[0]!.lectures[0]!.materials;
      const outside = await db.course.create({
        data: {
          academyId: academy.id, title: "PRIVATE_OTHER_COURSE", createdByUserId: admin.id,
          modules: { create: {
            title: "Other module", position: 1, externalKey: "other-module",
            lectures: { create: { title: "Other lecture", position: 1, externalKey: "other-lecture" } },
          } },
        },
        include: { modules: { include: { lectures: true } } },
      });
      await db.material.update({
        where: { id: pdf!.id },
        data: { lectureId: outside.modules[0]!.lectures[0]!.id, title: "PRIVATE_OTHER_PDF" },
      });
      await db.pdfDocument.update({ where: { materialId: pdf!.id }, data: { placement: "SUPPLEMENTARY" } });
      await db.programmingExercise.update({
        where: { materialId: program!.id }, data: { referencePdfMaterialId: pdf!.id },
      });
      const preview = await service.preview(identity(admin), input());
      expect(preview.blockers).toEqual([
        expect.objectContaining({ materialId: program!.id, reason: "PDF_REFERENCE_INVALID", field: "pdf_reference" }),
      ]);
      expect(JSON.stringify(preview)).not.toContain("PRIVATE_OTHER_");
      await expect(service.importCourse(identity(admin), input())).rejects.toMatchObject({
        code: "LIBRARY_IMPORT_CONTENT_INVALID",
      });
    });

    it("remaps attached references, preserves a legacy solution, and warns on incomplete or hidden dependencies", async () => {
      const [program, pdf, , , , , explanation] = (await tree(source.id)).modules[0]!.lectures[0]!.materials;
      const project = {
        version: 1 as const,
        files: [
          { path: "main.c", content: "int main() { return 0; }", readOnly: false, hidden: false, openByDefault: true },
          { path: "judge.c", content: "PRIVATE_HIDDEN", readOnly: false, hidden: true, openByDefault: false },
        ],
        sources: ["main.c", "judge.c"],
        includeLearnerSources: false,
        fileTree: "OPEN" as const,
      };
      // Use the canonical value from the source-project schema.
      await db.course.update({ where: { id: source.id }, data: { language: "C_CPP" } });
      await db.courseModule.updateMany({ where: { courseId: source.id }, data: { isVisible: true } });
      await db.lecture.update({ where: { id: program!.lectureId }, data: { isVisible: true } });
      await db.programmingExerciseSolution.deleteMany({ where: { materialId: program!.id } });
      await db.exerciseTestCase.deleteMany({ where: { exerciseMaterialId: program!.id } });
      await db.pdfDocument.create({
        data: { materialId: explanation!.id, assetId: pdfId, placement: "SUPPLEMENTARY" },
      });
      await db.programmingExercise.update({
        where: { materialId: program!.id },
        data: {
          language: "C", sourceProject: project, starterCode: starterBundleFor(project),
          referencePdfMaterialId: explanation!.id,
        },
      });
      const preview = await service.preview(identity(admin), input());
      expect(preview.blockers).toEqual([]);
      expect(preview.warnings?.map((warning) => warning.reason)).toEqual(["TESTS_MISSING", "PDF_REFERENCE_HIDDEN"]);
      expect(JSON.stringify(preview)).not.toContain("PRIVATE_HIDDEN");
      const result = await service.importCourse(identity(admin), input());
      const copied = (await tree(result.course.id)).modules[0]!.lectures[0]!.materials;
      expect(copied[0]!.programmingExercise).toMatchObject({
        referencePdfMaterialId: copied[6]!.id,
        starterCode: starterBundleFor(project),
        sourceProject: project,
        solutions: [{ title: null, code: "PRIVATE_SOLUTION" }],
      });
      expect(copied[1]!.id).not.toBe(pdf!.id);
      expect(copied[6]!.pdfDocument).toMatchObject({ assetId: pdfId, placement: "SUPPLEMENTARY" });
      expect(copied[6]!.isVisible).toBe(false);
      await expect(courses.setVisibility(identity(admin), {
        academyId: result.academyId, courseId: result.course.id, isVisible: true,
      })).rejects.toMatchObject({ code: "PDF_REFERENCE_NOT_READY" });
    });

    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const imageTag = (id: string) => `<img src="cove-asset:${id}">`;
    async function brokenActivities(total: number) {
      const lecture = (await tree(source.id)).modules[0]!.lectures[0]!;
      const assets = Array.from({ length: total + 1 }, (_, i) => ({
        id: randomUUID(), name: `picture-${i}.png`, objectKey: randomUUID(),
        academyId: academy.id, courseId: source.id, byteSize: png.length, mimeType: "image/png",
        sha256: createHash("sha256").update(png).digest("hex"),
      }));
      await db.manualAsset.createMany({ data: assets });
      const rows = Array.from({ length: total }, (_, i) => ({
        materialId: randomUUID(), description: imageTag(assets[i]!.id) +
          (i === 0 ? imageTag(assets[total]!.id) + imageTag(assets[i]!.id) : ""),
      }));
      await db.material.createMany({ data: rows.map((r, i) => ({
        id: r.materialId, type: "WRITTEN_RESPONSE" as const, title: `Activity ${i}`,
        lectureId: lecture.id, position: 10 + i, isVisible: i % 2 === 0,
      })) });
      await db.manualMaterial.createMany({ data: rows });
      const download = vi.fn().mockResolvedValue({ data: new Blob([new Uint8Array(png)]), error: null });
      Object.assign(storage, { client: { storage: { from: () => ({ download }) } } });
      return { rows, assets, download, lecture };
    }

    it.each([1, 4])("restores verified images for %i activities and copies the new revision", async total => {
      const { rows, assets, download } = await brokenActivities(total);
      const beforePreview = statements;
      const preview = await service.preview(identity(admin), input());
      expect(statements - beforePreview).toBe(18);
      expect(preview.imageRepairCandidates).toBe(total);
      expect(download).not.toHaveBeenCalled();
      expect(JSON.stringify(preview)).not.toContain(assets[0]!.id);
      const start = statements;
      const result = await service.restoreImages(identity(admin), input());
      const count = statements - start;
      expect(count).toBe(23);
      process.stdout.write(`Restore ${total} activities: ${count} statements\n`);
      expect(result.restoredActivities).toBe(total);
      expect(download).toHaveBeenCalledTimes(total + 1);
      const updated = await service.preview(identity(admin), input());
      expect(updated).toMatchObject({ sourceContentRevision: 8, blockers: [], imageRepairCandidates: 0 });
      const first = await db.manualMaterial.findUniqueOrThrow({ where: { materialId: rows[0]!.materialId } });
      expect(first).toMatchObject({ revision: 2, description: rows[0]!.description,
        assets: [{ assetId: assets[0]!.id }, { assetId: assets[total]!.id }] });
      expect(await db.auditLog.count({ where: { actorUserId: admin.id, targetId: source.id,
        action: "platform.library.source_images_restored" } })).toBe(1);
      await expect(service.restoreImages(identity(admin), input())).rejects.toMatchObject({ code: "LIBRARY_IMPORT_SOURCE_CHANGED" });
      const current = { ...input(), expectedSourceContentRevision: 8 };
      expect(await service.restoreImages(identity(admin), current)).toEqual({ restoredActivities: 0 });
      const copy = await service.importCourse(identity(admin), current);
      const copied = (await tree(copy.course.id)).modules[0]!.lectures[0]!.materials.find(m => m.title === "Activity 0");
      expect(copied?.manualMaterial?.assets).toEqual(first.assets);
    });

    it("preserves existing attachments and skips image-like text that is not an image", async () => {
      const { rows, assets } = await brokenActivities(2);
      const existing = { assetId: assets[0]!.id, name: assets[0]!.name, byteSize: png.length };
      await Promise.all([
        db.manualMaterial.update({ where: { materialId: rows[0]!.materialId }, data: { assets: [existing] } }),
        db.manualMaterial.update({ where: { materialId: rows[1]!.materialId },
          data: { description: `<!-- ${imageTag(assets[1]!.id)} -->` } }),
      ]);
      expect((await service.preview(identity(admin), input())).imageRepairCandidates).toBe(1);
      expect(await service.restoreImages(identity(admin), input())).toEqual({ restoredActivities: 1 });
      const first = await db.manualMaterial.findUniqueOrThrow({ where: { materialId: rows[0]!.materialId } });
      expect(first.assets).toEqual([existing, { assetId: assets[2]!.id, name: assets[2]!.name, byteSize: png.length }]);
    });

    it("does not offer restore for unavailable, foreign, private or conflicting attachments", async () => {
      const { rows, assets, download } = await brokenActivities(5);
      const privateImage = assets[3]!;
      await Promise.all([
        db.manualAsset.update({ where: { id: assets[5]!.id }, data: { name: assets[0]!.name } }),
        db.manualAsset.update({ where: { id: assets[1]!.id }, data: { courseId: randomUUID() } }),
        db.manualAsset.update({ where: { id: assets[2]!.id }, data: { mimeType: "text/plain" } }),
        db.manualMaterial.update({ where: { materialId: rows[0]!.materialId }, data: {
          solutionAssets: [{ assetId: privateImage.id, name: privateImage.name, byteSize: privateImage.byteSize }],
        } }),
        db.manualMaterial.update({ where: { materialId: rows[4]!.materialId }, data: { description: imageTag(randomUUID()) } }),
      ]);
      const preview = await service.preview(identity(admin), input());
      expect(preview.blockers).toHaveLength(5);
      expect(preview.imageRepairCandidates).toBe(0);
      expect(await service.restoreImages(identity(admin), input())).toEqual({ restoredActivities: 0 });
      expect(download).not.toHaveBeenCalled();
      expect((await service.preview(identity(admin), input())).sourceContentRevision).toBe(7);
    });

    it("skips private, foreign and damaged files, keeps unresolved activities blocked and never partially repairs an activity", async () => {
      const { rows, assets } = await brokenActivities(4);
      await db.manualAsset.update({ where: { id: assets[4]!.id }, data: { sha256: "damaged" } });
      await db.manualMaterial.update({ where: { materialId: rows[1]!.materialId }, data: { description: imageTag(imageId) } });
      await db.manualAsset.update({ where: { id: assets[2]!.id }, data: { courseId: randomUUID() } });
      expect(await service.restoreImages(identity(admin), input())).toEqual({ restoredActivities: 1 });
      const preview = await service.preview(identity(admin), input());
      expect(preview.blockers.map(b => b.materialId)).toEqual(rows.slice(0, 3).map(r => r.materialId));
      expect(await db.manualMaterial.count({ where: {
        materialId: { in: rows.slice(0, 3).map(r => r.materialId) }, assets: { equals: [] }, revision: 1,
      } })).toBe(3);
    });

    it("requires edit access and rejects an edit made during verification", async () => {
      const { download, rows } = await brokenActivities(1);
      await expect(service.restoreImages(identity(member), input())).rejects.toThrow();
      expect(download).not.toHaveBeenCalled();
      download.mockImplementationOnce(async () => {
        await db.course.update({ where: { id: source.id }, data: { contentRevision: { increment: 1 } } });
        return { data: new Blob([new Uint8Array(png)]), error: null };
      });
      await expect(service.restoreImages(identity(admin), input())).rejects.toMatchObject({ code: "LIBRARY_IMPORT_SOURCE_CHANGED" });
      expect((await db.manualMaterial.findUniqueOrThrow({ where: { materialId: rows[0]!.materialId } })).assets).toEqual([]);
    });

    it("keeps referenced images when an older editor sends empty lists, then copies without a restore", async () => {
      const { assets, rows, lecture } = await brokenActivities(1);
      const manual = new ManualService(db, access, audit, {} as never, storage, {} as never,
        { assertEnabled: vi.fn() } as never, {} as never);
      const [picture, answer] = assets.map(a => ({ assetId: a.id, name: a.name, byteSize: a.byteSize }));
      const edit = {
        academyId: academy.id, courseId: source.id, lectureId: lecture.id, type: "WRITTEN_RESPONSE",
        materialId: rows[0]!.materialId, files: {}, title: "Diagram", description: imageTag(picture!.assetId),
        shortAnswer: {
          version: 1, question: "Count", gradingMode: "EXACT", expectedAnswer: "4", pattern: "",
          explanationEnabled: true, explanation: imageTag(answer!.assetId),
        },
      };
      await db.manualMaterial.update({
        where: { materialId: edit.materialId },
        data: { description: edit.description, assets: [picture!], solutionAssets: [answer!], shortAnswer: edit.shortAnswer },
      });
      const start = statements;
      await manual.save(identity(member), saveManualSchema.parse({
        ...edit, revision: 1, description: "<p>Updated</p>" + edit.description, assets: [], solutionAssets: [],
      }));
      const saveCount = statements - start;
      expect(saveCount).toBe(12);
      await expect(manual.save(identity(member), saveManualSchema.parse({
        ...edit, revision: 1, description: imageTag(randomUUID()),
      }))).rejects.toThrow("Content changed");
      const updated = await service.preview(identity(admin), input());
      expect(updated).toMatchObject({ sourceContentRevision: 8, blockers: [], imageRepairCandidates: 0 });
      const copy = await service.importCourse(identity(admin), { ...input(), expectedSourceContentRevision: 8 });
      const copied = (await tree(copy.course.id)).modules[0]!.lectures[0]!.materials.find(m => m.title === edit.title);
      expect(copied?.manualMaterial).toMatchObject({
        description: "<p>Updated</p>" + edit.description, assets: [picture], solutionAssets: [answer],
      });
      await expect(manual.save(identity(member), saveManualSchema.parse({
        ...edit, revision: 2, description: imageTag(answer!.assetId), assets: [answer],
      }))).rejects.toThrow("Private answer images");
      await expect(manual.save(identity(member), saveManualSchema.parse({
        ...edit, revision: 2, description: imageTag(randomUUID()),
      }))).rejects.toThrow("missing its attachment");
      await expect(manual.save(identity(member), saveManualSchema.parse({
        ...edit, revision: 2, shortAnswer: { ...edit.shortAnswer, explanation: imageTag(randomUUID()) },
      }))).rejects.toThrow("missing its attachment");
      expect((await service.preview(identity(admin), input())).sourceContentRevision).toBe(8);
      await manual.save(identity(member), saveManualSchema.parse({ ...edit, revision: 2, description: "Text only" }));
      expect(await db.manualMaterial.findUnique({ where: { materialId: edit.materialId } })).toMatchObject({
        revision: 3, assets: [], solutionAssets: [answer],
      });
      process.stdout.write(`Edit with omitted attachment lists: ${saveCount} statements\n`);
    });

    it("keeps an inherited picture through publishing, academy adoption, editing and copying back", async () => {
      const { assets, rows, download } = await brokenActivities(1);
      const pictures = assets.map(a => ({ assetId: a.id, name: a.name, byteSize: a.byteSize }));
      await db.manualMaterial.update({ where: { materialId: rows[0]!.materialId }, data: { assets: pictures } });
      const master = await service.importCourse(identity(admin), input());
      await courses.setVisibility(identity(admin), {
        academyId: master.academyId, courseId: master.course.id, isVisible: true,
      });
      const adopted = await adoption.adopt(identity(member), {
        academyId: academy.id, libraryCourseId: master.course.id, title: "Campus edition",
      });
      const lecture = (await tree(adopted.id)).modules[0]!.lectures[0]!;
      const activity = lecture.materials.find(m => m.title === "Activity 0")!;
      const manual = new ManualService(db, access, audit, {} as never, storage, {} as never, {} as never, {} as never);
      const description = "<p>Campus instructions</p>" + rows[0]!.description;
      await manual.save(identity(member), saveManualSchema.parse({
        academyId: academy.id, courseId: adopted.id, lectureId: lecture.id, type: "WRITTEN_RESPONSE",
        materialId: activity.id, revision: activity.manualMaterial!.revision, title: activity.title,
        description, files: {}, assets: [], solutionAssets: [],
      }));
      const request = { ...input(), sourceCourseId: adopted.id };
      const preview = await service.preview(identity(admin), request);
      expect(preview).toMatchObject({ blockers: [], imageRepairCandidates: 0 });
      const result = await service.importCourse(identity(admin), {
        ...request, expectedSourceContentRevision: preview.sourceContentRevision,
      });
      const copy = (await tree(result.course.id)).modules[0]!.lectures[0]!.materials.find(m => m.title === activity.title);
      expect(copy?.manualMaterial).toMatchObject({ description, assets: pictures });
      expect(download).not.toHaveBeenCalled();
    });

    it("rejects new written instructions with an unattached, foreign or non-image file before creating a material", async () => {
      const { lecture, assets } = await brokenActivities(1);
      const manual = new ManualService(db, access, audit, {} as never, storage, {} as never, {} as never, {} as never);
      const file = assets[0]!;
      const save = (attached: boolean) => manual.save(identity(member), saveManualSchema.parse({
        academyId: academy.id, courseId: source.id, lectureId: lecture.id, title: "Invalid picture",
        type: "WRITTEN_RESPONSE", files: {}, description: imageTag(file.id),
        assets: attached ? [{ assetId: file.id, name: file.name, byteSize: file.byteSize }] : [],
      }));
      await expect(save(false)).rejects.toThrow("missing its attachment");
      await db.manualAsset.update({ where: { id: file.id }, data: { mimeType: "text/plain" } });
      await expect(save(true)).rejects.toThrow("non-image attachment");
      await db.manualAsset.update({ where: { id: file.id }, data: { mimeType: "image/png", courseId: randomUUID() } });
      await expect(save(true)).rejects.toThrow("does not belong");
      expect(await db.material.count({ where: { lectureId: lecture.id, title: "Invalid picture" } })).toBe(0);
    });

    it("checks saved written-response attachments in a single batch", async () => {
      const { assets, lecture } = await brokenActivities(4);
      const manual = new ManualService(db, access, audit, {} as never, storage, {} as never, {} as never, {} as never);
      const save = async (total: number) => {
        const selected = assets.slice(0, total);
        const start = statements;
        await manual.save(identity(member), saveManualSchema.parse({
          academyId: academy.id, courseId: source.id, lectureId: lecture.id, title: "Save " + total,
          type: "WRITTEN_RESPONSE", files: {}, description: selected.map(a => imageTag(a.id)).join(""),
          assets: selected.map(a => ({ assetId: a.id, name: a.name, byteSize: a.byteSize })),
        }));
        return statements - start;
      };
      const one = await save(1);
      expect(await save(5)).toBe(one);
      process.stdout.write(`Save 1 or 5 attachments: ${one} statements\n`);
    });

    it("keeps preview and copy statement counts constant as the course grows", async () => {
      const [program] = (await tree(source.id)).modules[0]!.lectures[0]!.materials;
      async function measure(title: string) {
        const start = statements;
        await service.preview(identity(admin), input());
        const preview = statements - start;
        const beforeCopy = statements;
        await service.importCourse(identity(admin), input(title));
        return { preview, copy: statements - beforeCopy };
      }
      // Measure the same existing-library path both times.
      await service.importCourse(identity(admin), input("Create the library"));
      const small = await measure("Small course copy");
      await db.exerciseTestCase.createMany({
        data: Array.from({ length: 2000 }, (_, index) => ({
          exerciseMaterialId: program!.id, position: index + 2, input: "", expectedOutput: "", visibility: "HIDDEN",
        })),
      });
      await db.material.createMany({
        data: Array.from({ length: 100 }, (_, index) => ({
          lectureId: program!.lectureId, type: "PDF_DOCUMENT", title: `Extra PDF ${index}`, position: index + 8,
        })),
      });
      const pdfMaterials = await db.material.findMany({
        where: { lectureId: program!.lectureId, position: { gte: 8 } },
        select: { id: true },
      });
      await db.pdfDocument.createMany({ data: pdfMaterials.map(({ id }) => ({ materialId: id, assetId: pdfId })) });
      const large = await measure("Large course copy");
      expect(large).toEqual(small);
      process.stdout.write(`Academy-to-library SQL small/large: preview ${small.preview}/${large.preview}, copy ${small.copy}/${large.copy}\n`);
    });

    it("copies thousands of rows using bulk writes within the transaction budget", async () => {
      const material = (await tree(source.id)).modules[0]!.lectures[0]!
        .materials[0]!;
      await db.exerciseTestCase.createMany({
        data: Array.from({ length: 2000 }, (_, index) => ({
          exerciseMaterialId: material.id,
          position: index + 2,
          input: String(index),
          expectedOutput: String(index),
          visibility: "HIDDEN" as const,
        })),
      });
      const start = Date.now();
      const result = await service.importCourse(identity(admin), input());
      const copiedMaterial = (await tree(result.course.id)).modules[0]!
        .lectures[0]!.materials[0]!;
      expect(copiedMaterial.programmingExercise!.testCases).toHaveLength(2001);
      expect(Date.now() - start).toBeLessThan(30_000);
    });
  },
);
