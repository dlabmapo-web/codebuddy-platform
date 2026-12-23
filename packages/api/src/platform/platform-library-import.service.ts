import { requireLanguageAuthoring } from "../content/language-authoring.js";
import { HttpStatus, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import {
  importAcademyCourseSchema,
  libraryImportMaterialTypes,
  type AcademyCourseImportPreview,
  type ImportAcademyCourseInput,
  type PreviewAcademyCourseInput,
  type RestoreAcademyImagesInput,
} from "@cove/shared";
import { AuditService } from "../academies/audit.service.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { PlatformAccessService } from "../authorization/platform-access.service.js";
import { AppException } from "../common/app-exception.js";
import type { ApiEnvironment } from "../config/env.schema.js";
import {
  copyCourseTree,
  courseCopyInclude,
} from "../content/library/course-tree-copy.js";
import { invalidLibraryImport, validateLibraryImport } from "../content/library/library-import-validation.js";
import {
  assertLibraryTitleAvailable,
  lockLibraryTitles,
} from "../content/library/library-title-lock.js";
import { PrismaService } from "../database/prisma.service.js";
import {
  Prisma,
  type LibraryCourseImport,
} from "../generated/prisma/client.js";
import { resolveContentLibrary } from "./library-academy.js";
import { librarySelect, readCopyCounts, toLibraryCourse } from "./library-course-summary.js";
import { problemWithoutTests } from "./content-stat-predicates.js";
import { readCourseImportPreview } from "../content/library/course-import-preview.js";
import { imageRepairCandidates, verifiedImagePatches } from "../content/library/library-image-repair.js";
import { ManualAssetsService } from "../manual/manual-assets.service.js";
import { archivedRows } from "../content/archived-content.js";

type Reader = Pick<Prisma.TransactionClient, "course" | "libraryCourseImport" | "$queryRaw">;

/** Prisma's pg adapter wraps raw-query serialization failures in P2010. */
function isRetryableImportError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (["P2034", "P2002"].includes(error.code)) return true;
  if (error.code !== "P2010") return false;
  const adapter = error.meta?.driverAdapterError as
    | { cause?: { originalCode?: string; code?: string; kind?: string } }
    | undefined;
  return (
    adapter?.cause?.kind === "TransactionWriteConflict" ||
    ["40001", "40P01"].includes(
      String(
        adapter?.cause?.originalCode ??
          adapter?.cause?.code ??
          error.meta?.code,
      ),
    )
  );
}

@Injectable()
export class PlatformLibraryImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly platform: PlatformAccessService,
    private readonly academyAccess: AcademyAccessService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<ApiEnvironment, true>,
    private readonly assets: ManualAssetsService,
  ) {}

  private organizationSlug() {
    return this.config.get("PLATFORM_ORGANIZATION_SLUG", { infer: true });
  }

  private async authorize(identity: SupabaseIdentity) {
    return this.platform.requirePermissions(identity.authUserId, [
      "platform.library.manage",
      "platform.content.read",
      "platform.academies.inspect",
    ]);
  }

  private sourceWhere(input: PreviewAcademyCourseInput) {
    return {
      id: input.sourceCourseId,
      academyId: input.sourceAcademyId,
      academy: {
        kind: "ACADEMY" as const,
        organization: { slug: this.organizationSlug() },
      },
    };
  }

  async preview(
    identity: SupabaseIdentity,
    input: PreviewAcademyCourseInput,
  ): Promise<AcademyCourseImportPreview> {
    await this.authorize(identity);
    await this.academyAccess.requirePermission(
      identity.authUserId,
      input.sourceAcademyId,
      "curriculum.review",
    );
    const { source, blockers, warnings, candidates } = await this.readPreview(input);
    const materialCounts = Object.fromEntries(
      libraryImportMaterialTypes.map((type) => [type, 0]),
    ) as AcademyCourseImportPreview["materialCounts"];
    const modules = source.modules.map((module) => ({
      id: module.id,
      title: module.title,
      position: module.position,
      isVisible: module.isVisible,
      lectures: module.lectures.map((lecture) => ({
        id: lecture.id,
        title: lecture.title,
        position: lecture.position,
        isVisible: lecture.isVisible,
        materials: lecture.materials.map((material) => {
          materialCounts[material.type] += 1;
          return {
            id: material.id,
            title: material.title,
            type: material.type,
            isVisible: material.isVisible,
            isRequired: material.isRequired,
            position: material.position,
          };
        }),
      })),
    }));
    return {
      sourceAcademyId: source.academyId,
      sourceAcademyName: source.academy.name,
      sourceCourseId: source.id,
      sourceCourseTitle: source.title,
      sourceIsVisible: source.isVisible,
      sourceContentRevision: source.contentRevision,
      materialCounts,
      modules,
      imageRepairCandidates: candidates.length,
      blockers,
      warnings,
    };
  }

  private readPreview(input: PreviewAcademyCourseInput) {
    return this.prisma.$transaction(
      async (tx) => {
        const source = await readCourseImportPreview(tx, this.sourceWhere(input));
        if (!source)
          throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
        const validation = await validateLibraryImport(tx, source);
        return {
          source,
          blockers: validation.blockers,
          warnings: validation.warnings,
          candidates: imageRepairCandidates(source, validation),
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 30_000,
      },
    );
  }

  async restoreImages(identity: SupabaseIdentity, input: RestoreAcademyImagesInput) {
    const actor = await this.authorize(identity);
    await this.academyAccess.requirePermission(
      identity.authUserId, input.sourceAcademyId, "curriculum.manage",
    );
    const changed = () => new AppException("LIBRARY_IMPORT_SOURCE_CHANGED", HttpStatus.CONFLICT);
    const { source, candidates } = await this.readPreview(input);
    if (source.contentRevision !== input.expectedSourceContentRevision) throw changed();
    const patches = await verifiedImagePatches(this.assets, {
      academyId: source.academyId, courseId: source.id,
    }, candidates);
    if (!patches.length) return { restoredActivities: 0 };

    return this.prisma.$transaction(async tx => {
      // Acquire the course lock and reject edits made during file verification.
      const updated = await tx.course.updateMany({
        where: { ...this.sourceWhere(input), contentRevision: source.contentRevision },
        data: { contentRevision: { increment: 1 } },
      });
      if (updated.count !== 1) throw changed();
      const count = await tx.$executeRaw`
        UPDATE manual_materials AS m SET assets = p.assets, revision = m.revision + 1
        FROM jsonb_to_recordset(${JSON.stringify(patches)}::jsonb)
          AS p("materialId" uuid, revision integer, assets jsonb)
        WHERE m.material_id = p."materialId" AND m.revision = p.revision`;
      if (count !== patches.length) throw changed();
      await this.audit.write(tx, {
        academyId: source.academyId, actorUserId: actor.userId,
        action: "platform.library.source_images_restored",
        targetType: "Course", targetId: source.id,
        before: { revision: source.contentRevision },
        after: {
          revision: source.contentRevision + 1,
          materialIds: patches.map(p => p.materialId),
        },
      });
      return { restoredActivities: count };
    });
  }

  private async replay(
    db: Reader,
    receipt: LibraryCourseImport,
    input: ImportAcademyCourseInput,
    actorUserId: string,
  ) {
    if (
      receipt.actorUserId !== actorUserId ||
      receipt.sourceAcademyId !== input.sourceAcademyId ||
      receipt.sourceCourseId !== input.sourceCourseId ||
      receipt.sourceContentRevision !== input.expectedSourceContentRevision ||
      receipt.destinationTitle !== input.title
    )
      throw new AppException(
        "LIBRARY_IMPORT_REQUEST_CONFLICT",
        HttpStatus.CONFLICT,
      );
    const course = await db.course.findFirst({
      where: {
        id: receipt.libraryCourseId,
        academy: {
          kind: "LIBRARY",
          organization: { slug: this.organizationSlug() },
        },
      },
      select: { ...librarySelect, academyId: true },
    });
    if (!course)
      throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
    const counts = await readCopyCounts(db, [course.id]);
    return {
      academyId: course.academyId,
      course: toLibraryCourse(course, counts.get(course.id)),
    };
  }

  async importCourse(
    identity: SupabaseIdentity,
    rawInput: ImportAcademyCourseInput,
  ) {
    const actor = await this.authorize(identity);
    const input = importAcademyCourseSchema.parse(rawInput);
    const receipt = await this.prisma.libraryCourseImport.findUnique({
      where: { requestKey: input.requestKey },
    });
    if (receipt) return this.replay(this.prisma, receipt, input, actor.userId);
    await this.academyAccess.requirePermission(
      identity.authUserId,
      input.sourceAcademyId,
      "curriculum.review",
    );
    const deadline = Date.now() + 40_000;
    for (let attempt = 0; attempt < 3 && Date.now() < deadline; attempt++) {
      try {
        const remaining = deadline - Date.now();
        const maxWait = Math.min(5_000, Math.max(1, Math.floor(remaining / 4)));
        const timeout = Math.min(30_000, Math.max(1, remaining - maxWait));
        return await this.prisma.$transaction(
          async (tx) => {
            const library = await resolveContentLibrary(
              tx,
              this.organizationSlug(),
            );
            await lockLibraryTitles(tx, library.id);
            const completed = await tx.libraryCourseImport.findUnique({
              where: { requestKey: input.requestKey },
            });
            if (completed)
              return this.replay(tx, completed, input, actor.userId);
            await tx.$queryRaw`SELECT id FROM courses WHERE id = ${input.sourceCourseId}::uuid FOR UPDATE`;
            const source = await tx.course.findFirst({
              where: this.sourceWhere(input),
              include: {
                ...courseCopyInclude,
                academy: { select: { name: true } },
              },
            });
            if (!source)
              throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
            if (source.contentRevision !== input.expectedSourceContentRevision)
              throw new AppException(
                "LIBRARY_IMPORT_SOURCE_CHANGED",
                HttpStatus.CONFLICT,
              );
            if (source.sourceCourseId) {
              const archived = await archivedRows(tx, source.id);
              const modules = new Set(archived.modules);
              const lectures = new Set(archived.lectures);
              const materials = new Set(archived.materials);
              source.modules = source.modules.filter((module) => !modules.has(module.id)).map((module) => ({
                ...module,
                lectures: module.lectures.filter((lecture) => !lectures.has(lecture.id)).map((lecture) => ({
                  ...lecture, materials: lecture.materials.filter((material) => !materials.has(material.id)),
                })),
              }));
            }
            await assertLibraryTitleAvailable(tx, library.id, input.title);
            const { blockers, prepared } = await validateLibraryImport(tx, source);
            if (blockers.length) throw invalidLibraryImport(blockers);
            const courseId = randomUUID();
            requireLanguageAuthoring(library.id, source.language);
            const createdCourse = await tx.course.create({
              data: {
                id: courseId,
                academyId: library.id,
                title: input.title,
                description: source.description,
                language: source.language,
                isVisible: false,
                contentRevision: 1,
                createdByUserId: actor.userId,
              },
            });
            await copyCourseTree(tx, source, courseId, "PRESERVE_VISIBILITY", prepared);
            await tx.libraryCourseImport.create({
              data: {
                libraryCourseId: courseId,
                requestKey: input.requestKey,
                actorUserId: actor.userId,
                sourceAcademyId: source.academyId,
                sourceCourseId: source.id,
                sourceAcademyName: source.academy.name,
                sourceCourseTitle: source.title,
                sourceContentRevision: source.contentRevision,
                destinationTitle: input.title,
              },
            });
            if (library.created)
              await this.audit.write(tx, {
                actorUserId: actor.userId,
                academyId: null,
                action: "platform.library.created",
                targetType: "Academy",
                targetId: library.id,
              });
            const materialCounts = Object.fromEntries(
              libraryImportMaterialTypes.map((type) => [
                type,
                source.modules.reduce(
                  (total, module) =>
                    total +
                    module.lectures.reduce(
                      (sum, lecture) =>
                        sum +
                        lecture.materials.filter(
                          (material) => material.type === type,
                        ).length,
                      0,
                    ),
                  0,
                ),
              ]),
            );
            await this.audit.write(tx, {
              actorUserId: actor.userId,
              academyId: null,
              action: "platform.library.course.imported_from_academy",
              targetType: "Course",
              targetId: courseId,
              after: {
                sourceAcademyId: source.academyId,
                sourceCourseId: source.id,
                sourceContentRevision: source.contentRevision,
                title: input.title,
                requestKey: input.requestKey,
                materialCounts,
              },
            });
            // The transaction just copied this exact snapshot. Reuse its
            // counts instead of reading the new modules/lectures/materials
            // back over several database round trips. Keep the canonical SQL
            // predicate for ungradable exercises (including JSON-null rules).
            const problemsWithoutTests = await tx.material.count({
              where: {
                ...problemWithoutTests,
                lecture: { courseModule: { courseId } },
              },
            });
            const course = toLibraryCourse({
              ...createdCourse,
              modules: source.modules.map((module) => ({
                _count: { lectures: module.lectures.length },
                lectures: module.lectures.map((lecture) => ({
                  _count: { materials: lecture.materials.length },
                  materials: [],
                })),
              })),
            });
            return {
              academyId: library.id,
              course: { ...course, problemsWithoutTests },
            };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            maxWait,
            timeout,
          },
        );
      } catch (error) {
        if (!isRetryableImportError(error)) throw error;
        // Unique-index races include first-library creation and a concurrent request receipt.
        const completed = await this.prisma.libraryCourseImport.findUnique({
          where: { requestKey: input.requestKey },
        });
        if (completed)
          return this.replay(this.prisma, completed, input, actor.userId);
      }
    }
    throw new AppException("LIBRARY_IMPORT_BUSY", HttpStatus.CONFLICT);
  }
}
