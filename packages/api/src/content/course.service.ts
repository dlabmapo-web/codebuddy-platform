import { requireLanguageAuthoring } from "./language-authoring.js";
import { courseCounts, emptyCourseCounts } from "./course-counts.js";
import { materialTypes, type CourseContentCounts, type CourseTrashCursor, type DeleteImpact, type DeleteImpactInput, type MaterialType } from "@cove/shared";
import { defaultExerciseLanguage, defaultExerciseTimeLimitMs, exerciseLanguagesFor, inferSubmissionPolicy, isCompiledLanguage, isProjectLanguage, type CourseLanguage, type ExerciseLanguage, type SubmissionPolicy } from "@cove/shared";
import { hasLessonVideo, rolesHavePermission } from "@cove/shared";
import { taughtMaterialWhere } from "../classes/assigned-course-access.js";
import { effectivelyVisibleMaterialWhere } from "../learn/curriculum-visibility.js";
import { privateSolutions, replaceExerciseSolutions, solutionOrder } from "./exercise-solutions.js";
import { fingerprint, resolveItemKeys } from "./item-keys.js";
import type { ExerciseProject, ExerciseSolutionEntry } from "@cove/shared";
import { exerciseProjectIssues, starterBundleFor } from "@cove/shared";
import { storedExerciseProject } from "./exercise-project.js";
import { validatePdfReference, assertPublishedPdfReferences, detachSubtreePdfReferences } from "../documents/pdf-reference.js";
import { readVisibility, writeVisibility, recordLocalVisibility, activeTestAffected } from "./course-visibility.js";
import { latestOrInitialRelease } from "../library-sync/release-access.js";
import { archivedRows, assertMaterialNotInTrash, assertNotArchived } from "./archived-content.js";
import { assertNoTrashedMaterials, moveMaterialToTrash, readCourseTrash, readTrashedMaterial, restoreCourseTrash, rewriteLessonMaterialOrders } from "./material-trash.js";
import { assertLessonImages } from "./lesson-images.js";
import { assertLessonVideos, syncLessonVideos } from "./lesson-videos.js";
import { countStudentWork, deleteStudentWork } from "./student-work.js";
import { lockLibraryTitles, assertLibraryTitleAvailable } from "./library/library-title-lock.js";
import {videoMetadata} from "../videos/video-metadata.js";
import { pdfMetadata } from "../documents/pdf-metadata.js";
import {
  quizDefinitionSchema,
  sameQuizGrading,
  type QuizDefinition,
} from "@cove/shared";
import { Prisma as PrismaValues } from "../generated/prisma/client.js";
import { HttpStatus, Injectable, Logger, Optional } from "@nestjs/common";
import { ManualAssetsService } from "../manual/manual-assets.service.js";
import { randomUUID } from "node:crypto";
import {
  gradingProfileIssues,
  isCourseCustomized,
  librarySyncState,
  linkedSyncChip,
  type LibrarySyncRunStatus,
  semanticVersionForMode,
  stableKeyFromUuid,
  type CourseProvenance,
  type ExerciseGradingProfile,
  type ExerciseTestCaseDraft,
} from "@cove/shared";

import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { AppException } from "../common/app-exception.js";
import { atRevision } from "../common/optimistic-lock.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { AuditService } from "../academies/audit.service.js";
import {
  bumpContentRevision,
  compactLecturePositions,
  compactModulePositions,
  nextLecturePosition,
  nextMaterialPosition,
  nextModulePosition,
  orderingWithItemAt,
  reparentAbovePositions,
  rewritePositions,
} from "./content-positions.js";
import { MonitoringRevocationService } from "../monitoring/monitoring-revocation.service.js";
import { exerciseProfileColumns } from "../judge/grading-profile.js";
import { queueLibraries } from "../ai-assistant/library/library-read.js";
import { wakeLibraryJob } from "../ai-assistant/library/library-wake.js";

type ContentRequestContext = { requestId?: string };

/**
 * The master this course was copied from, when it was.
 *
 * Four scalars and nothing else — never the master's tree. A branch reading
 * its own course list is reading one row out of the library academy, and this
 * narrow select is the whole of that boundary.
 */
const sourceCourseInclude = {
  libraryImport: {
    select: {
      sourceAcademyId: true,
      sourceCourseId: true,
      sourceAcademyName: true,
      sourceCourseTitle: true,
      sourceContentRevision: true,
      createdAt: true,
    },
  },
  sourceCourse: {
    select: { id: true, title: true, contentRevision: true, retiredAt: true },
  },
  // Library course sync: a linked copy's chip comes from its sync state, not
  // from revision arithmetic that cannot see preserved customizations.
  syncState: {
    select: {
      status: true,
      linkMethod: true,
      appliedReleaseNumber: true,
      targetReleaseNumber: true,
      openConflictCount: true,
      divergentUnitCount: true,
    },
  },
} as const;

const archivedLinkProjection = {
  where: { state: "ARCHIVED", localId: { not: null } },
  select: { localId: true, archivedAt: true, updatedAt: true },
} as const;

/**
 * The counts a course row prints, including the one that says whether it can
 * teach anything.
 *
 * Flags rather than `_count`: Prisma cannot alias two counts of the same
 * relation, and the row needs both *how many problems this course holds* and
 * *how many a student could reach*. One boolean per material is what buys the
 * second number without a second query.
 */
const courseSummaryInclude = {
  modules: {
    select: {
      id: true,
      isVisible: true,
      lectures: {
        select: {
          id: true,
          isVisible: true,
          materials: { where: { trash: null }, select: { id: true, isVisible: true, type: true } },
        },
      },
    },
  },
  ...sourceCourseInclude,
  syncLinks: archivedLinkProjection,
} as const satisfies Prisma.CourseInclude;

const treeInclude = {
  modules: {
    orderBy: [{ position: "asc" }, { id: "asc" }],
    include: {
      lectures: {
        orderBy: [{ position: "asc" }, { id: "asc" }],
        include: {
          materials: {
            where: { trash: null },
            orderBy: [{ position: "asc" }, { id: "asc" }],
            include: {
              videoLesson: { include: { asset: true } },
              pdfDocument: { include: { asset: true } },
              manualMaterial:true,
              programmingExercise: {
                include: {
                  testCases: {
                    orderBy: [{ position: "asc" }, { id: "asc" }],
                  },
                  hints: {
                    orderBy: [{ position: "asc" }, { id: "asc" }],
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  ...sourceCourseInclude,
  // The builder disables showing and moving archived rows (archived-content.ts).
  syncLinks: archivedLinkProjection,
} as const satisfies Prisma.CourseInclude;

/** Explicit projection: do not fetch rich exercise/manual content for an outline. */
const outlineInclude = {
  ...sourceCourseInclude,
  syncState: { select: { ...sourceCourseInclude.syncState.select, reviewItems: true } },
  // readVisibility returns archive markers with the linked row settings.
  modules: {
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: {
      id: true, title: true, description: true, position: true, isVisible: true,
      lectures: {
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: {
          id: true, title: true, description: true, position: true, isVisible: true, kind: true,
          materials: {
            where: { trash: null },
            orderBy: [{ position: "asc" }, { id: "asc" }],
            select: {
              id: true, type: true, title: true, position: true,
              isRequired: true, isVisible: true,
              programmingExercise: { select: {
                difficulty: true, aiFeedbackEnabled: true, referencePdfMaterialId: true,
              } },
              manualMaterial: { select: {
                revision: true, includeInScore: true, submitEnabled: true, maximumHundredths: true,
              } },
              videoLesson: { select: {
                assetId: true, revision: true, placement: true,
                includeInScore: true, maximumHundredths: true,
                asset: { select: { state: true, durationMs: true, filename: true, byteSize: true } },
              } },
              pdfDocument: { include: { asset: true } },
            },
          },
        },
      },
    },
  },
} as const satisfies Prisma.CourseInclude;

const exerciseAuthoringInclude = {
  lecture: {
    include: {
      courseModule: { include: { course: true } },
    },
  },
  programmingExercise: {
    include: {
      solutions: solutionOrder,
      testCases: { orderBy: [{ position: "asc" }, { id: "asc" }] },
      hints: { orderBy: [{ position: "asc" }, { id: "asc" }] },
    },
  },
} as const satisfies Prisma.MaterialInclude;

type CourseRecord = Prisma.CourseGetPayload<{ include: typeof treeInclude }>;
type ExerciseRecord = Prisma.MaterialGetPayload<{
  include: typeof exerciseAuthoringInclude;
}>;

type ExerciseWriteInput = {
  submissionPolicy?: SubmissionPolicy;
  manualAssessment?: { maximumHundredths: number; includeInScore: boolean };
  /** C or C++ in a C/C++ course; checked against the course. */
  language?: ExerciseLanguage;
  referencePdfMaterialId?: string | null;
  quiz?: QuizDefinition | null;
  academyId: string;
  courseId: string;
  lectureId: string;
  title: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  description: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
  starterCode: string;
  /** Multi-file C/C++; null = single file; absent keeps the stored project. */
  sourceProject?: ExerciseProject | null;
  solutions: ExerciseSolutionEntry[];
  aiFeedbackEnabled: boolean;
  isVisible: boolean;
  testCases: ExerciseTestCaseDraft[];
  grading: ExerciseGradingProfile;
  hints: Array<{ syncKey?: string; content: string; triggerExpression: string | null }>;
};

@Injectable()
export class CourseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AcademyAccessService,
    private readonly audit: AuditService,
    private readonly revocation: MonitoringRevocationService,
    /** Copies pictures from Elice and other allowed hosts on save (QA-006). */
    @Optional() private readonly lessonAssets?: ManualAssetsService,
  ) {}

  private readonly logger = new Logger(CourseService.name);

  /**
   * The statement with its outside pictures copied into the course's own
   * storage. Before the transaction: downloads must not hold the course lock.
   * A picture that cannot be copied stays as it was and the save goes on.
   */
  private async withCopiedImages<T extends { academyId: string; courseId: string; description: string }>(input: T): Promise<T> {
    if (!this.lessonAssets || !input.description) return input;
    const copy = await this.lessonAssets.copyRemoteImages(input.academyId, input.courseId, input.description);
    if (copy.failed.length)
      this.logger.warn(`Pictures left on their original host (${copy.failed.length}): ${copy.failed.join(", ")}`);
    return copy.html === input.description ? input : { ...input, description: copy.html };
  }

  async list(identity: SupabaseIdentity, academyId: string) {
    await this.access.requirePermission(
      identity.authUserId,
      academyId,
      "curriculum.review",
    );
    const courses = await this.prisma.course.findMany({
      where: { academyId },
      include: sourceCourseInclude,
      orderBy: [{ isVisible: "desc" }, { updatedAt: "desc" }, { id: "asc" }],
    });
    const counts = await courseCounts(this.prisma, academyId, courses.map((c) => c.id));
    return { courses: courses.map((course) => toCourseSummary(
      course, counts.get(course.id) ?? emptyCourseCounts(),
    )) };
  }

  async create(
    identity: SupabaseIdentity,
    input: { academyId: string; title: string; description: string; language?: CourseLanguage; aiTeacherEnabled?: boolean },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const title = input.title.trim();
    const language = input.language ?? "PYTHON";
    requireLanguageAuthoring(input.academyId, language);
    await this.assertTitleAvailable(input.academyId, title);
    const course = await this.prisma.$transaction(async (tx) => {
      if (actor.via === "platform" && await lockLibraryTitles(tx, input.academyId)) {
        await assertLibraryTitleAvailable(tx, input.academyId, title);
      }
      const aiTeacherEnabled = input.aiTeacherEnabled === true && await aiTeacherAllowed(tx, input.academyId, language);
      const created = await tx.course.create({
        data: {
          academyId: input.academyId,
          title,
          description: input.description.trim(),
          // Visible from the start: students see a course only once it is
          // assigned to their class, and an author can still hide it.
          isVisible: true,
          language,
          aiTeacherEnabled,
          createdByUserId: actor.userId,
        },
        include: courseSummaryInclude,
      });
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.course.created",
        targetType: "Course",
        targetId: created.id,
        requestId: context.requestId,
        after: { title: created.title, isVisible: true, language: created.language, aiTeacherEnabled: created.aiTeacherEnabled },
      });
      return created;
    });
    return toCourseSummary(course);
  }

  async update(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      title?: string;
      description?: string;
      language?: CourseLanguage;
      aiTeacherEnabled?: boolean;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const current = await this.requireCourse(input.academyId, input.courseId);
    requireLanguageAuthoring(input.academyId, input.language ?? current.language);
    const language =
      input.language !== undefined && input.language !== current.language
        ? input.language
        : undefined;
    const title = input.title?.trim();
    if (
      title &&
      title.toLocaleLowerCase() !== current.title.toLocaleLowerCase()
    ) {
      await this.assertTitleAvailable(input.academyId, title, current.id);
    }
    const course = await this.prisma.$transaction(async (tx) => {
      if (title && actor.via === "platform" && await lockLibraryTitles(tx, input.academyId)) {
        await assertLibraryTitleAvailable(tx, input.academyId, title, input.courseId);
      }
      if (language) {
        // Starter code, solutions and test cases are written for the course's
        // language, so it is fixed once the course holds a problem. Held under
        // the course lock that exercise creation also takes.
        await lockCourse(tx, current.id);
        const problems = await tx.material.count({
          where: { type: language === "WEB" ? { in: ["PROGRAMMING_EXERCISE", "TURTLE_EXERCISE"] } : "PROGRAMMING_EXERCISE", lecture: { courseModule: { courseId: current.id } } },
        });
        if (problems > 0)
          throw new AppException("CONTENT_VALIDATION_FAILED", HttpStatus.BAD_REQUEST, "The language is fixed once the course has problems.");
      }
      // The AI teacher stays only on a Python course in an academy that has
      // it: a language change away from Python turns it off.
      const wantsAi = input.aiTeacherEnabled ?? current.aiTeacherEnabled;
      const aiTeacherEnabled = wantsAi && await aiTeacherAllowed(tx, input.academyId, language ?? current.language);
      const updated = await tx.course.update({
        where: { id: current.id },
        data: {
          ...(title === undefined ? {} : { title }),
          ...(language ? { language } : {}),
          ...(aiTeacherEnabled === current.aiTeacherEnabled ? {} : { aiTeacherEnabled }),
          ...(input.description === undefined
            ? {}
            : { description: input.description.trim() }),
        },
        include: courseSummaryInclude,
      });
      // Turned on: its switched-on problems are learned now (the campus
      // courses design, §5). Unchanged ones keep a library they already have.
      if (aiTeacherEnabled && !current.aiTeacherEnabled) await queueLibraries(tx, { courseId: current.id });
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.course.updated",
        targetType: "Course",
        targetId: current.id,
        requestId: context.requestId,
        before: { title: current.title, description: current.description, language: current.language, aiTeacherEnabled: current.aiTeacherEnabled },
        after: { title: updated.title, description: updated.description, language: updated.language, aiTeacherEnabled: updated.aiTeacherEnabled },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
      return updated;
    });
    if (course.aiTeacherEnabled && !current.aiTeacherEnabled) wakeLibraryJob();
    return toCourseSummary(course);
  }

  async setVisibility(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string; isVisible: boolean },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const current = await this.requireCourse(input.academyId, input.courseId);
    if (input.isVisible) {
      requireLanguageAuthoring(input.academyId, current.language);
      await this.assertTitleAvailable(
        input.academyId,
        current.title,
        current.id,
        true,
      );
    }
    const course = await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      const updated = await tx.course.update({
        where: { id: current.id },
        data: { isVisible: input.isVisible },
        include: courseSummaryInclude,
      });
      if (input.isVisible && actor.library) await latestOrInitialRelease(tx, current.id, this.audit);
      else if (input.isVisible) await assertPublishedPdfReferences(tx, input.courseId);
      else if (!actor.library && await activeTestAffected(tx, current.id, null))
        throw new AppException("CONTENT_VALIDATION_FAILED", 409, "A test is in progress.");
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.course.visibility_changed",
        targetType: "Course",
        targetId: current.id,
        requestId: context.requestId,
        before: { isVisible: current.isVisible },
        after: { isVisible: updated.isVisible },
      });
      // Deliberately no `bumpContentRevision`. Publishing changes who may read
      // the course, never what it says, and `contentRevision` answers the
      // second question for two callers that must not hear the first: the
      // import session's staleness check, and the library's "customized" axis.
      // Bumping here made every adopted course read as customized the moment
      // its Team Lead published it, before anyone had edited a word.
      return updated;
    });
    if (!input.isVisible) await this.revokeCourseMonitoring(input.courseId);
    return toCourseSummary(course);
  }

  /**
   * Show or hide every module, lecture and problem under one course.
   *
   * The action the per-row toggles could not be: a course arriving complete —
   * copied from the library, or filled by the workbook importer — is several
   * hundred rows, and making it teachable one request at a time is why courses
   * end up published and empty.
   *
   * Three `updateMany` writes rather than a walk, because the course is the
   * scope and every row under it is going to the same value. The course's own
   * visibility is untouched: publishing and stocking are two decisions, and
   * merging them would remove the only way to prepare a course out of sight.
   */
  async setContentVisibility(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string; isVisible: boolean },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const course = await this.requireCourse(input.academyId, input.courseId);
    await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      // Showing everything leaves library-archived rows, and what sits under
      // them, hidden: they are kept for student work, not for teaching.
      const archived = await archivedRows(tx, course.id);
      await recordLocalVisibility(tx, course.id, null, input.isVisible, [
        ...archived.modules, ...archived.lectures, ...archived.materials,
      ]);
      const modules = await tx.courseModule.updateMany({
        where: { courseId: course.id, ...(archived.modules.length ? { id: { notIn: archived.modules } } : {}) },
        data: { isVisible: input.isVisible },
      });
      const lectures = await tx.lecture.updateMany({
        where: { courseModule: { courseId: course.id }, ...(archived.lectures.length ? { id: { notIn: archived.lectures } } : {}) },
        data: { isVisible: input.isVisible },
      });
      const materials = await tx.material.updateMany({
        where: { lecture: { courseModule: { courseId: course.id } }, ...(archived.materials.length ? { id: { notIn: archived.materials } } : {}) },
        data: { isVisible: input.isVisible },
      });
      if (input.isVisible) await assertPublishedPdfReferences(tx, input.courseId);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.course.content_visibility_changed",
        targetType: "Course",
        targetId: course.id,
        requestId: context.requestId,
        // The counts, not merely the fact: the log has to say how much of the
        // curriculum moved, or an operator reading it later cannot tell a
        // published course from a published typo.
        after: {
          isVisible: input.isVisible,
          modules: modules.count,
          lectures: lectures.count,
          materials: materials.count,
        },
      });
      // No revision bump, for the reason `setVisibility` records.
    });
    // Hiding can pull content out from under a lesson in progress, exactly as
    // a single-row hide can.
    if (!input.isVisible) await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  async changeLibraryVisibility(identity: SupabaseIdentity, input: import("@cove/shared").ChangeLibraryVisibility) {
    const actor = await this.requireCurriculumManager(identity, input.academyId);
    const master = !!actor.library;
    const hidden = await this.prisma.$transaction(async tx => {
      await lockCourse(tx, input.courseId);
      return writeVisibility(tx, this.audit, actor.userId, master, input);
    }, { timeout: 30_000 });
    if (hidden) await this.revokeCourseMonitoring(input.courseId);
    return this.readOutline(input, master);
  }

  async getOutline(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string },
  ) {
    const actor = await this.access.requirePermission(identity.authUserId, input.academyId, "curriculum.review");
    return this.readOutline(input, !!actor.library);
  }

  private async readOutline(input: { academyId: string; courseId: string }, master: boolean) {
    const found = await this.prisma.course.findFirst({
      where: { id: input.courseId, academyId: input.academyId },
      include: outlineInclude,
    });
    if (!found) throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
    const delivery = master || found.syncState ? await readVisibility(this.prisma, input, master) : undefined;
    const course = activeBuilderTree({ ...found, syncLinks: delivery?.archives ?? [] });
    const visibility = delivery?.settings;
    if (delivery) {
      const apply = (row: { id: string; isVisible: boolean }) => {
        row.isVisible = delivery.all.get(row.id)?.visible ?? row.isVisible;
      };
      for (const mod of course.modules) {
        apply(mod);
        for (const lecture of mod.lectures) {
          apply(lecture);
          lecture.materials.forEach(apply);
        }
      }
    }
    return {
      visibility,
      course: toCourseSummary(course),
      modules: course.modules.map((module) => ({
        ...module,
        lectures: module.lectures.map((lecture) => ({
          ...lecture,
          materials: lecture.materials.map((material) => ({
            ...material,
            videoLesson: material.videoLesson ? videoMetadata(material.videoLesson) : null,
            pdfDocument: material.pdfDocument ? pdfMetadata(material.pdfDocument) : null,
          })),
        })),
      })),
    };
  }

  async getTree(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string },
  ) {
    await this.access.requirePermission(
      identity.authUserId,
      input.academyId,
      "curriculum.review",
    );
    return toCourseTree(await this.findCourseTree(input));
  }

  private async trashAccess(identity: SupabaseIdentity, academyId: string) {
    const actor = await this.requireExerciseManager(identity, academyId);
    // The write-capable library/support staff paths authorize the same
    // roles as a direct authoring request. Restrict the row types in SQL.
    const types: readonly MaterialType[] = rolesHavePermission(actor.roles, "curriculum.manage")
      ? materialTypes : ["PROGRAMMING_EXERCISE"];
    return { actor, types };
  }

  async listTrash(identity: SupabaseIdentity, input: { academyId: string; courseId: string; cursor?: CourseTrashCursor }) {
    const { types } = await this.trashAccess(identity, input.academyId);
    return readCourseTrash(this.prisma, input, types);
  }

  async getTrashMaterial(identity: SupabaseIdentity, input: { academyId: string; courseId: string; materialId: string }) {
    const { types } = await this.trashAccess(identity, input.academyId);
    return readTrashedMaterial(this.prisma, input, types);
  }

  async trashMaterial(identity: SupabaseIdentity, input: { academyId: string; courseId: string; materialId: string }, context: ContentRequestContext = {}) {
    const { actor, types } = await this.trashAccess(identity, input.academyId);
    const target = await this.prisma.material.findFirst({
      where: { id: input.materialId, lecture: { courseModule: { courseId: input.courseId, course: { academyId: input.academyId } } } },
      select: { type: true },
    });
    if (!target) throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
    if (!types.includes(target.type)) throw new AppException("PERMISSION_DENIED", HttpStatus.FORBIDDEN);
    const changed = await this.prisma.$transaction((tx) => moveMaterialToTrash(tx,
      { ...input, ...context, type: target.type, actorUserId: actor.userId }, this.audit));
    if (changed) await this.revokeCourseMonitoring(input.courseId);
    return { materialId: input.materialId };
  }

  async restoreTrash(identity: SupabaseIdentity, input: { academyId: string; courseId: string; materialId?: string }, context: ContentRequestContext = {}) {
    const { actor, types } = await this.trashAccess(identity, input.academyId);
    return this.prisma.$transaction((tx) => restoreCourseTrash(tx,
      { ...input, ...context, actorUserId: actor.userId }, types, this.audit));
  }

  async createModule(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      title: string;
      description: string;
      position?: number;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    await this.requireCourse(input.academyId, input.courseId);
    await this.prisma.$transaction(async (tx) => {
      const position =
        input.position ?? (await nextModulePosition(tx, input.courseId));
      const created = await tx.courseModule.create({
        data: {
          courseId: input.courseId,
          // §5.2 — server-generated, never author-supplied. The generated
          // workbook exposes this key, which is what lets a team lead update a
          // module they created by hand through Excel later.
          externalKey: stableKeyFromUuid(randomUUID()),
          title: input.title.trim(),
          description: input.description.trim(),
          position,
          isVisible: true,
        },
      });
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.course_module.created",
        targetType: "CourseModule",
        targetId: created.id,
        requestId: context.requestId,
        after: { title: created.title, position, isVisible: true },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
    });
    return this.currentTree(input);
  }

  async updateModule(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      moduleId: string;
      title?: string;
      description?: string;
      isVisible?: boolean;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const current = await this.requireModule(input.courseId, input.moduleId);
    await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      if (input.isVisible) await assertNotArchived(tx, input.courseId, { moduleIds: [current.id] });
      if (input.isVisible !== undefined) await recordLocalVisibility(tx, input.courseId, [current.id], input.isVisible);
      const updated = await tx.courseModule.update({
        where: { id: current.id },
        data: {
          ...(input.title === undefined ? {} : { title: input.title.trim() }),
          ...(input.description === undefined
            ? {}
            : { description: input.description.trim() }),
          ...(input.isVisible === undefined
            ? {}
            : { isVisible: input.isVisible }),
        },
      });
      if (input.isVisible !== undefined) await assertPublishedPdfReferences(tx, input.courseId);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action:
          input.isVisible === undefined
            ? "content.course_module.updated"
            : "content.course_module.visibility_changed",
        targetType: "CourseModule",
        targetId: current.id,
        requestId: context.requestId,
        before: moduleAudit(current),
        after: moduleAudit(updated),
      });
      // Title and description are content; visibility is delivery. A call
      // carrying only `isVisible` leaves the revision where it was, so a
      // library copy is not reported as customized for being switched on.
      if (input.title !== undefined || input.description !== undefined) {
        await bumpContentRevision(tx, input.courseId);
      }
    });
    if (input.isVisible === false)
      await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  /**
   * Destroy a course and everything under it.
   *
   * Students' submissions go with it, as with a module, lecture or problem:
   * Managers and Team Leads decide that, after the confirm dialog has said how
   * much work is lost (QA-004). A course that should merely stop being taught
   * is hidden, which is reversible.
   *
   * The title is typed back. This is the largest thing a Team Lead can delete,
   * and the only lock worth having is one nobody performs by accident.
   */
  async deleteCourse(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string; confirmTitle: string },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const course = await this.prisma.course.findFirst({
      where: { id: input.courseId, academyId: input.academyId },
      select: { id: true, title: true, isVisible: true },
    });
    if (!course) {
      throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    if (input.confirmTitle.trim() !== course.title.trim()) {
      throw new AppException(
        "CONTENT_VALIDATION_FAILED",
        HttpStatus.BAD_REQUEST,
      );
    }

    // A master some academy has already adopted is not the platform's to
    // destroy. `courses_source_course_id_fkey` is RESTRICT, so the database
    // refuses this anyway — but it refuses with a foreign-key violation, and
    // this turns that into the answer that names the remedy: retire it.
    const copies = await this.prisma.course.count({
      where: { sourceCourseId: course.id },
    });
    if (copies > 0) {
      throw new AppException("LIBRARY_COURSE_HAS_COPIES", HttpStatus.CONFLICT);
    }

    await this.prisma.$transaction(async (tx) => {
      // Ordered, because `Submission.course` and the draft relations are the
      // ones the schema refuses to cascade. Student work goes with the course
      // (QA-004); the drafts are the author's own working copies.
      const deletedStudentWork = await deleteStudentWork(tx, { courseId: course.id });
      await tx.exerciseCollaborationDocument.deleteMany({
        where: { draft: { courseId: course.id } },
      });
      await tx.exerciseDraft.deleteMany({ where: { courseId: course.id } });
      await tx.classCourse.deleteMany({ where: { courseId: course.id } });
      await tx.contentImportSession.deleteMany({
        where: { courseId: course.id },
      });
      await tx.studentCourseLearningDay.deleteMany({
        where: { courseId: course.id },
      });
      await tx.studentClassCourseLearningDay.deleteMany({
        where: { courseId: course.id },
      });
      // Modules cascade to lectures, materials, exercises, cases and hints.
      await lockCourse(tx, course.id);
      await detachSubtreePdfReferences(tx, { lecture: { courseModule: { courseId: course.id } } });
      await tx.courseModule.deleteMany({ where: { courseId: course.id } });
      await tx.course.delete({ where: { id: course.id } });

      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.course.deleted",
        targetType: "Course",
        targetId: course.id,
        requestId: context.requestId,
        before: { title: course.title, isVisible: course.isVisible },
        after: { deletedStudentWork },
      });
    });

    return { courseId: course.id };
  }

  async deleteModule(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string; moduleId: string },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const current = await this.requireModule(input.courseId, input.moduleId);
    await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      await assertNoTrashedMaterials(tx, input.courseId, { moduleId: current.id });
      const deletedStudentWork = await deleteStudentWork(tx, { moduleId: current.id });
      await detachSubtreePdfReferences(tx, { lecture: { courseModuleId: current.id } });
      await tx.courseModule.delete({ where: { id: current.id } });
      await compactModulePositions(tx, input.courseId);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.course_module.deleted",
        targetType: "CourseModule",
        targetId: current.id,
        requestId: context.requestId,
        before: moduleAudit(current),
        after: { deletedStudentWork },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
    });
    await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  async reorderModules(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string; orderedModuleIds: string[] },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    await this.assertExactIds(
      input.orderedModuleIds,
      await this.prisma.courseModule.findMany({
        where: { courseId: input.courseId },
        select: { id: true },
      }),
    );
    await this.prisma.$transaction(async (tx) => {
      await rewritePositions(tx, "module", input.orderedModuleIds);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.course_module.reordered",
        targetType: "Course",
        targetId: input.courseId,
        requestId: context.requestId,
        after: { orderedModuleIds: input.orderedModuleIds },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
    });
    return this.currentTree(input);
  }

  async createLecture(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      moduleId: string;
      title: string;
      description: string;
      position?: number;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    await this.requireModule(input.courseId, input.moduleId);
    await this.prisma.$transaction(async (tx) => {
      const position =
        input.position ?? (await nextLecturePosition(tx, input.moduleId));
      const created = await tx.lecture.create({
        data: {
          courseModuleId: input.moduleId,
          externalKey: stableKeyFromUuid(randomUUID()),
          title: input.title.trim(),
          description: input.description.trim(),
          position,
          isVisible: true,
        },
      });
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.lecture.created",
        targetType: "Lecture",
        targetId: created.id,
        requestId: context.requestId,
        after: { title: created.title, position, isVisible: true },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
    });
    return this.currentTree(input);
  }

  async updateLecture(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      lectureId: string;
      title?: string;
      description?: string;
      isVisible?: boolean;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const current = await this.requireLecture(input.courseId, input.lectureId);
    await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      if (input.isVisible) await assertNotArchived(tx, input.courseId, { lectureIds: [current.id] });
      if (input.isVisible !== undefined) await recordLocalVisibility(tx, input.courseId, [current.id], input.isVisible);
      const updated = await tx.lecture.update({
        where: { id: current.id },
        data: {
          ...(input.title === undefined ? {} : { title: input.title.trim() }),
          ...(input.description === undefined
            ? {}
            : { description: input.description.trim() }),
          ...(input.isVisible === undefined
            ? {}
            : { isVisible: input.isVisible }),
        },
      });
      if (input.isVisible !== undefined) await assertPublishedPdfReferences(tx, input.courseId);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action:
          input.isVisible === undefined
            ? "content.lecture.updated"
            : "content.lecture.visibility_changed",
        targetType: "Lecture",
        targetId: current.id,
        requestId: context.requestId,
        before: lectureAudit(current),
        after: lectureAudit(updated),
      });
      // Title and description are content; visibility is delivery. A call
      // carrying only `isVisible` leaves the revision where it was, so a
      // library copy is not reported as customized for being switched on.
      if (input.title !== undefined || input.description !== undefined) {
        await bumpContentRevision(tx, input.courseId);
      }
    });
    if (input.isVisible === false)
      await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  async deleteLecture(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string; lectureId: string },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    const current = await this.requireLecture(input.courseId, input.lectureId);
    await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      await assertNoTrashedMaterials(tx, input.courseId, { lectureId: current.id });
      const deletedStudentWork = await deleteStudentWork(tx, { lectureId: current.id });
      await detachSubtreePdfReferences(tx, { lectureId: current.id });
      await tx.lecture.delete({ where: { id: current.id } });
      await compactLecturePositions(tx, current.courseModuleId);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.lecture.deleted",
        targetType: "Lecture",
        targetId: current.id,
        requestId: context.requestId,
        before: lectureAudit(current),
        after: { deletedStudentWork },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
    });
    await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  async reorderLectures(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      moduleId: string;
      orderedLectureIds: string[];
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    await this.requireModule(input.courseId, input.moduleId);
    await this.assertExactIds(
      input.orderedLectureIds,
      await this.prisma.lecture.findMany({
        where: { courseModuleId: input.moduleId },
        select: { id: true },
      }),
    );
    await this.prisma.$transaction(async (tx) => {
      await rewritePositions(tx, "lecture", input.orderedLectureIds);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.lecture.reordered",
        targetType: "CourseModule",
        targetId: input.moduleId,
        requestId: context.requestId,
        after: { orderedLectureIds: input.orderedLectureIds },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
    });
    return this.currentTree(input);
  }

  /**
   * Move a lecture to any chapter of the same course, at a position there.
   *
   * Its problems come with it, and everything students did on them is keyed by
   * the problem, so nothing of theirs changes. The course row is locked for the
   * whole move: two authors moving at once must queue, not interleave position
   * rewrites. `fromModuleId` must still be where the lecture is, so a move built
   * from a stale tree is refused instead of moving it from wherever it went.
   */
  async moveLecture(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      lectureId: string;
      fromModuleId: string;
      toModuleId: string;
      toIndex: number;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireCurriculumManager(
      identity,
      input.academyId,
    );
    await this.requireCourse(input.academyId, input.courseId);
    const hidden = await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      const lecture = await tx.lecture.findUnique({
        where: { id: input.lectureId },
        include: {
          courseModule: {
            select: {
              courseId: true,
              isVisible: true,
              course: { select: { isVisible: true } },
            },
          },
        },
      });
      if (!lecture) {
        throw new AppException("CONTENT_MOVE_STALE", HttpStatus.CONFLICT);
      }
      if (lecture.courseModule.courseId !== input.courseId) {
        throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
      }
      if (lecture.courseModuleId !== input.fromModuleId) {
        throw new AppException("CONTENT_MOVE_STALE", HttpStatus.CONFLICT);
      }
      const destination = await tx.courseModule.findFirst({
        where: { id: input.toModuleId, courseId: input.courseId },
        select: {
          id: true,
          isVisible: true,
          lectures: { orderBy: { position: "asc" }, select: { id: true } },
        },
      });
      if (!destination) {
        throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
      }

      const currentIds = destination.lectures.map((item) => item.id);
      const ordering = orderingWithItemAt(
        currentIds,
        lecture.id,
        input.toIndex,
      );
      const reparenting = lecture.courseModuleId !== destination.id;
      // Reordering in place is fine. Leaving an archived chapter would publish
      // the lecture again, and entering one would trap it there.
      if (reparenting) await assertNotArchived(tx, input.courseId, { lectureIds: [lecture.id], moduleIds: [destination.id] });
      const beforeIndex = reparenting
        ? await this.lectureIndex(tx, lecture.courseModuleId, lecture.id)
        : currentIds.indexOf(lecture.id);
      if (!reparenting && sameOrder(currentIds, ordering)) return false;

      if (reparenting) {
        await reparentAbovePositions(tx, "lecture", lecture.id, destination.id);
        const remaining = await tx.lecture.findMany({
          where: { courseModuleId: lecture.courseModuleId },
          orderBy: { position: "asc" },
          select: { id: true },
        });
        await rewritePositions(
          tx,
          "lecture",
          remaining.map((item) => item.id),
        );
      }
      await rewritePositions(tx, "lecture", ordering);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.lecture.moved",
        targetType: "Lecture",
        targetId: lecture.id,
        requestId: context.requestId,
        before: { moduleId: lecture.courseModuleId, index: beforeIndex },
        after: {
          moduleId: destination.id,
          index: ordering.indexOf(lecture.id),
        },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);

      const course = lecture.courseModule.course.isVisible;
      const wasReachable =
        course && lecture.courseModule.isVisible && lecture.isVisible;
      const isReachable = course && destination.isVisible && lecture.isVisible;
      return wasReachable && !isReachable;
    });
    if (hidden) await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  /**
   * Move a problem to any lecture of the same course; see `moveLecture`.
   *
   * `exercises.manage`, like reordering problems: the permission follows the
   * thing being moved, not how far it travels.
   */
  async moveExercise(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      materialId: string;
      fromLectureId: string;
      toLectureId: string;
      toIndex: number;
    },
    context: ContentRequestContext = {},
  ) {
    await this.access.requirePermission(identity.authUserId,input.academyId,"curriculum.review");
    await this.requireCourse(input.academyId, input.courseId);
    const hidden = await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      const material = await tx.material.findFirst({
        where: { id: input.materialId },
        include: {
          programmingExercise: { select: { referencePdfMaterialId: true, quiz: true } },
          lecture: {
            select: {
              isVisible: true,
              courseModule: {
                select: {
                  courseId: true,
                  isVisible: true,
                  course: { select: { isVisible: true } },
                },
              },
            },
          },
        },
      });

      if (!material) {
        throw new AppException("CONTENT_MOVE_STALE", HttpStatus.CONFLICT);
      }
      if (material.lecture.courseModule.courseId !== input.courseId) {
        throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
      }
      if (material.lectureId !== input.fromLectureId) {
        throw new AppException("CONTENT_MOVE_STALE", HttpStatus.CONFLICT);
      }
      const actor=material.type !== "PROGRAMMING_EXERCISE" ? await this.requireCurriculumManager(identity,input.academyId) : await this.requireExerciseManager(identity,input.academyId);
      const destination = await tx.lecture.findFirst({
        where: {
          id: input.toLectureId,
          courseModule: { courseId: input.courseId },
        },
        select: {
          id: true,
          isVisible: true,
          courseModule: { select: { isVisible: true } },
        },
      });
      if (!destination) {
        throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
      }

      await assertMaterialNotInTrash(tx, input.courseId, material.id);
      const destOrder = await readLessonMaterialOrder(tx, input.courseId, destination.id);
      const currentIds = destOrder.filter((item) => !item.inTrash).map((item) => item.id);
      const ordering = orderingWithItemAt(
        currentIds,
        material.id,
        input.toIndex,
      );
      const reparenting = material.lectureId !== destination.id;
      // Reordering in place is fine. Leaving an archived lecture would publish
      // the material again, and entering one would trap it there.
      if (reparenting) await assertNotArchived(tx, input.courseId, { materialIds: [material.id], lectureIds: [destination.id] });
      const beforeIndex = reparenting
        ? await this.materialIndex(tx, material.lectureId, material.id)
        : currentIds.indexOf(material.id);
      if (!reparenting && sameOrder(currentIds, ordering)) return false;

      const lessonOrders = new Map<string, string[]>();
      if (reparenting) {
        if (material.type === "PROGRAMMING_EXERCISE" && material.programmingExercise?.referencePdfMaterialId) {
          await validatePdfReference(tx, { academyId: input.academyId, courseId: input.courseId,
            lectureId: destination.id, quiz: material.programmingExercise.quiz },
          material.programmingExercise.referencePdfMaterialId,
          material.isVisible && material.lecture.courseModule.course.isVisible && destination.isVisible && destination.courseModule.isVisible);
        }
        await reparentAbovePositions(
          tx,
          "material",
          material.id,
          destination.id,
        );
        const remaining = await tx.material.findMany({
          where: { lectureId: material.lectureId },
          orderBy: { position: "asc" },
          select: { id: true },
        });
        lessonOrders.set(material.lectureId, remaining.map((item) => item.id));
      }
      lessonOrders.set(destination.id, [...ordering, ...destOrder.filter((item) => item.inTrash).map((item) => item.id)]);
      await rewriteLessonMaterialOrders(tx, lessonOrders);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: material.type === "EXPLANATION" ? "content.explanation.moved" : material.type === "PDF_DOCUMENT" ? "content.pdf.moved" : "content.programming_exercise.moved",
        targetType: "Material",
        targetId: material.id,
        requestId: context.requestId,
        before: { lectureId: material.lectureId, index: beforeIndex },
        after: {
          lectureId: destination.id,
          index: ordering.indexOf(material.id),
        },
      });
      await bumpContentRevision(tx, input.courseId);

      const source = material.lecture;
      const course = source.courseModule.course.isVisible;
      const wasReachable =
        course &&
        source.courseModule.isVisible &&
        source.isVisible &&
        material.isVisible;
      const isReachable =
        course &&
        destination.courseModule.isVisible &&
        destination.isVisible &&
        material.isVisible;
      return wasReachable && !isReachable;
    },{timeout:30_000});
    if (hidden) await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  private async lectureIndex(
    tx: Prisma.TransactionClient,
    moduleId: string,
    lectureId: string,
  ) {
    const siblings = await tx.lecture.findMany({
      where: { courseModuleId: moduleId },
      orderBy: { position: "asc" },
      select: { id: true },
    });
    return siblings.findIndex((item) => item.id === lectureId);
  }

  private async materialIndex(
    tx: Prisma.TransactionClient,
    lectureId: string,
    materialId: string,
  ) {
    const siblings = await tx.material.findMany({
      where: { lectureId },
      orderBy: { position: "asc" },
      select: { id: true },
    });
    return siblings.findIndex((item) => item.id === materialId);
  }

  async getExercise(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      lectureId: string;
      materialId: string;
    },
  ) {
    await this.access.requirePermission(
      identity.authUserId,
      input.academyId,
      "curriculum.review",
    );
    return toExerciseAuthoringContext(await this.requireExercise(input));
  }

  async getExerciseSolution(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      lectureId: string;
      materialId: string;
    },
  ) {
    const actor = await this.access.requirePermission(identity.authUserId, input.academyId, "curriculum.review");
    const canManage = rolesHavePermission(actor.roles ?? [actor.role], "exercises.manage");
    // Solution reading does not grant editing. Teachers must still teach this
    // material through an active class in this academy on every request.
    const permitted = await this.prisma.material.findFirst({
      where: {
        id: input.materialId,
        AND: [
          { lecture: { courseModule: { course: { id: input.courseId, academyId: input.academyId } } } },
          ...(canManage ? [] : [taughtMaterialWhere(input.academyId, actor.userId), effectivelyVisibleMaterialWhere(input.academyId)]),
        ],
      },
      select: { id: true },
    });
    if (!permitted) throw new AppException("EXERCISE_NOT_FOUND", HttpStatus.NOT_FOUND);
    const material = await this.requireExercise(input);
    // A material that is not a programming exercise answers the same way a
    // missing one does. The non-null assertion this replaces would have been a
    // 500 the first time that assumption stopped holding.
    if (!material.programmingExercise) {
      throw new AppException("EXERCISE_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    return {
      materialId: material.id,
      solutions: privateSolutions(material.programmingExercise.solutions),
    };
  }

  /** PDF-linked practice can use the PDF as its instructions without a reference answer. */
  async createExercise(
    identity: SupabaseIdentity,
    input: ExerciseWriteInput,
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireExerciseManager(identity, input.academyId);
    const [course, lecture] = await Promise.all([
      this.requireCourse(input.academyId, input.courseId),
      this.requireLecture(input.courseId, input.lectureId),
    ]);
    requireLanguageAuthoring(input.academyId, course.language);
    if (input.referencePdfMaterialId) await this.requireCurriculumManager(identity, input.academyId);
    assertGradingSupported(input, CREATED_EXERCISE_TIME_LIMIT_MS);
    input = await this.withCopiedImages(input);
    const record = await this.prisma.$transaction(async (tx) => {
      // The course's language, read under its lock so a concurrent language
      // change cannot slip between the read and this exercise. A quiz has no
      // code and stays Python.
      const courseLanguage = await lockCourse(tx, input.courseId);
      if (courseLanguage === "WEB") throw new AppException("CONTENT_VALIDATION_FAILED", 400, "Problems are not part of web courses.");
      const language = input.quiz ? "PYTHON" : exerciseLanguageIn(courseLanguage, input.language);
      requireLanguageAuthoring(input.academyId, courseLanguage);
      assertLanguageGrading(input, language, lecture.kind);
      // Created as the author set it, visible by default; a visible problem
      // needs a visible reference PDF, exactly as when it is edited.
      await validatePdfReference(tx, input, input.referencePdfMaterialId, input.isVisible);
      await assertLessonImages(tx, { academyId: input.academyId, courseId: input.courseId, html: input.description });
      await assertLessonVideos(tx, { academyId: input.academyId, courseId: input.courseId, html: [input.description] });
      const position = await nextMaterialPosition(tx, input.lectureId);
      const material = await tx.material.create({
        data: {
          lectureId: input.lectureId,
          type: "PROGRAMMING_EXERCISE",
          title: input.title.trim(),
          position,
          isRequired: true,
          isVisible: input.isVisible,
          programmingExercise: {
            create: {
              // §9.1 — the same canonical form imported keys use, so a
              // generated workbook round-trips a hand-made problem unchanged.
              externalKey: stableKeyFromUuid(randomUUID()),
              submissionPolicy: inferSubmissionPolicy(input),
              manualMaximumHundredths: input.manualAssessment?.maximumHundredths ?? 10000,
              manualIncludeInScore: input.manualAssessment?.includeInScore ?? false,
              referencePdfMaterialId: input.referencePdfMaterialId ?? null,
              quiz: input.quiz ?? PrismaValues.DbNull,
              difficulty: input.difficulty,
              description: input.description,
              inputFormat: input.inputFormat,
              outputFormat: input.outputFormat,
              constraints: input.constraints,
              ...projectColumns(input.sourceProject, input.starterCode, language),
              language,
              timeLimitMs: CREATED_EXERCISE_TIME_LIMIT_MS,
              memoryLimitMb: 256,
              aiFeedbackEnabled: input.aiFeedbackEnabled,
              gradingRevision: 1,
              ...exerciseProfileColumns(input.grading),
              gradingSemanticVersion: semanticVersionForMode(
                input.grading.mode,
                input.grading.inputPromptPolicy,
              ),
              testCases: { create: testCaseCreates(input.testCases, testCaseKeys([], input.testCases)) },
              hints: { create: hintCreates(input.hints, hintKeys([], input.hints)) },
            },
          },
        },
        include: exerciseAuthoringInclude,
      });
      if (hasLessonVideo(input.description)) await syncLessonVideos(tx, [material.id], { created: true });
      await replaceExerciseSolutions(tx, material.id, input.solutions);
      // Learned right after Create when its AI is on (the campus courses design, §5).
      await queueLibraries(tx, { materialIds: [material.id] });
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.programming_exercise.created",
        targetType: "Material",
        targetId: material.id,
        requestId: context.requestId,
        after: exerciseAuditFromInput(input, position, input.isVisible, 1, language),
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
      return material;
    });
    if (input.aiFeedbackEnabled) wakeLibraryJob();
    return toExerciseAuthoringContext(record);
  }

  async updateExercise(
    identity: SupabaseIdentity,
    input: ExerciseWriteInput & {
      materialId: string;
      expectedUpdatedAt: string;
      expectedVisibility?: boolean;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireExerciseManager(identity, input.academyId);
    const current = await this.requireExercise(input);
    const exercise = current.programmingExercise!;
    if (input.referencePdfMaterialId !== undefined && input.referencePdfMaterialId !== exercise.referencePdfMaterialId) await this.requireCurriculumManager(identity, input.academyId);
    // An old client or a forged request cannot reinterpret existing attempts
    // as a different question type. Create another material to change type.
    if (Boolean(exercise.quiz) !== Boolean(input.quiz)) {
      throw new AppException("CONTENT_EDIT_CONFLICT", HttpStatus.CONFLICT);
    }
    if (exercise.updatedAt.toISOString() !== input.expectedUpdatedAt ||
        (input.expectedVisibility !== undefined && input.expectedVisibility !== current.isVisible)) {
      throw new AppException("CONTENT_EDIT_CONFLICT", HttpStatus.CONFLICT);
    }
    input = await this.withCopiedImages(input);
    const submissionPolicy = input.submissionPolicy ?? exercise.submissionPolicy ?? "AUTOMATIC";
    // Checked against the limit this exercise actually has, which an imported
    // or migrated problem may not share with the authoring default.
    assertGradingSupported({...input, submissionPolicy}, exercise.timeLimitMs);
    // Absent keeps the stored language. A C/C++ problem may move between C
    // and C++, which is a different program for every case; nothing leaves
    // its course's family.
    const language = input.quiz || input.language === undefined
      ? exercise.language
      : exerciseLanguageIn(current.lecture.courseModule.course.language, input.language);
    requireLanguageAuthoring(input.academyId, current.lecture.courseModule.course.language);
    assertLanguageGrading({...input, submissionPolicy}, language, current.lecture.kind);
    const storedProject = storedExerciseProject(exercise.sourceProject);
    const nextProject = input.sourceProject === undefined ? storedProject : input.sourceProject;
    const profileColumns = exerciseProfileColumns(input.grading);
    const definitionChanged =
      !sameQuizGrading(exercise.quiz, input.quiz) ||
      !sameGradingDefinition(exercise.testCases, input.testCases) ||
      !sameGradingProfile(exercise, profileColumns);
    const manualChanged = Boolean(input.manualAssessment && (input.manualAssessment.maximumHundredths !== exercise.manualMaximumHundredths || input.manualAssessment.includeInScore !== exercise.manualIncludeInScore));
    // What a project compiles, and every file a learner cannot change, is
    // part of every case's program; an editable file's starting text is not.
    const gradingChanged = manualChanged || definitionChanged || language !== exercise.language ||
      projectGradingKey(storedProject) !== projectGradingKey(nextProject) ||
      submissionPolicy !== (exercise.submissionPolicy ?? "AUTOMATIC");
    const nextRevision = exercise.gradingRevision + (gradingChanged ? 1 : 0);
    const record = await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      await assertMaterialNotInTrash(tx, input.courseId, current.id);
      if (input.isVisible) await assertNotArchived(tx, input.courseId, { materialIds: [current.id] });
      if (current.isVisible !== input.isVisible)
        await recordLocalVisibility(tx, input.courseId, [current.id], input.isVisible);
      const latest = await tx.programmingExercise.findUniqueOrThrow({ where: { materialId: current.id } });
      await validatePdfReference(tx, input, input.referencePdfMaterialId === undefined ? latest.referencePdfMaterialId : input.referencePdfMaterialId, input.isVisible);
      await assertLessonImages(tx, { academyId: input.academyId, courseId: input.courseId, html: input.description, previousHtml: latest.description });
      await assertLessonVideos(tx, { academyId: input.academyId, courseId: input.courseId, html: [input.description], previousHtml: [latest.description] });
      const claimed = await tx.programmingExercise.updateMany({
        where: {
          materialId: current.id,
          updatedAt: atRevision(exercise.updatedAt),
        },
        data: {
          ...(input.referencePdfMaterialId !== undefined ? { referencePdfMaterialId: input.referencePdfMaterialId } : {}),
          submissionPolicy,
          ...(input.manualAssessment ? {manualMaximumHundredths: input.manualAssessment.maximumHundredths, manualIncludeInScore: input.manualAssessment.includeInScore} : {}),
          quiz: input.quiz ?? PrismaValues.DbNull,
          difficulty: input.difficulty,
          description: input.description,
          inputFormat: input.inputFormat,
          outputFormat: input.outputFormat,
          constraints: input.constraints,
          ...projectColumns(nextProject, input.starterCode, language),
          language,
          aiFeedbackEnabled: input.aiFeedbackEnabled,
          ...(gradingChanged
            ? {
                gradingRevision: nextRevision,
                ...(definitionChanged ? { ...profileColumns,
                // A changed profile is authored now, at the version current
                // now. An unchanged one keeps the version it was authored at.
                gradingSemanticVersion: semanticVersionForMode(
                  input.grading.mode,
                  input.grading.inputPromptPolicy,
                ), } : {}),
              }
            : {}),
        },
      });
      if (claimed.count !== 1) {
        throw new AppException("CONTENT_EDIT_CONFLICT", HttpStatus.CONFLICT);
      }
      await tx.material.update({
        where: { id: current.id },
        data: { title: input.title.trim(), ...(current.isVisible !== input.isVisible ? { isVisible: input.isVisible } : {}) },
      });
      if (hasLessonVideo(input.description) || hasLessonVideo(latest.description)) await syncLessonVideos(tx, [current.id]);
      await replaceExerciseSolutions(tx, current.id, input.solutions, exercise.solutions);
      await tx.exerciseTestCase.deleteMany({
        where: { exerciseMaterialId: current.id },
      });
      await tx.exerciseTestCase.createMany({
        data: testCaseCreates(input.testCases, testCaseKeys(exercise.testCases, input.testCases)).map((testCase) => ({
          ...testCase,
          exerciseMaterialId: current.id,
        })),
      });
      await tx.exerciseHint.deleteMany({
        where: { exerciseMaterialId: current.id },
      });
      if (input.hints.length > 0) {
        await tx.exerciseHint.createMany({
          data: hintCreates(input.hints, hintKeys(exercise.hints, input.hints)).map((hint) => ({
            ...hint,
            exerciseMaterialId: current.id,
          })),
        });
      }
      let progressResetCount = 0;
      if (gradingChanged && !definitionChanged) {
        await tx.studentExerciseProgress.updateMany({ where: { materialId: current.id, gradingRevision: exercise.gradingRevision }, data: { gradingRevision: nextRevision } });
      }
      if (definitionChanged) {
        const reset = await tx.studentExerciseProgress.updateMany({
          where: { materialId: current.id },
          data: {
            status: "NOT_STARTED",
            attemptCount: 0,
            bestPassed: 0,
            bestScore: 0,
            gradingRevision: nextRevision,
            firstSolvedAt: null,
            lastAttemptAt: null,
          },
        });
        progressResetCount = reset.count;
      }
      // Learned again right after Save when what it is learned from changed,
      // or when its AI was just turned on (the campus courses design, §5).
      await queueLibraries(tx, { materialIds: [current.id] });
      const updated = await tx.material.findUniqueOrThrow({
        where: { id: current.id },
        include: exerciseAuthoringInclude,
      });
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.programming_exercise.updated",
        targetType: "Material",
        targetId: current.id,
        requestId: context.requestId,
        before: exerciseRecordAudit(current),
        after: {
          ...exerciseRecordAudit(updated),
          gradingChanged,
          progressResetCount,
        },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
      return updated;
    });
    if (input.aiFeedbackEnabled) wakeLibraryJob();
    if (current.isVisible && !input.isVisible) await this.revokeCourseMonitoring(input.courseId);
    return toExerciseAuthoringContext(record);
  }

  async setExerciseVisibility(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      lectureId: string;
      materialId: string;
      isVisible: boolean;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireExerciseManager(identity, input.academyId);
    const current = await this.requireExercise(input);
    await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      if (input.isVisible) await assertNotArchived(tx, input.courseId, { materialIds: [current.id] });
      await recordLocalVisibility(tx, input.courseId, [current.id], input.isVisible);
      await tx.material.update({
        where: { id: current.id },
        data: { isVisible: input.isVisible },
      });
      if (input.isVisible) await assertPublishedPdfReferences(tx, input.courseId);
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.programming_exercise.visibility_changed",
        targetType: "Material",
        targetId: current.id,
        requestId: context.requestId,
        before: { isVisible: current.isVisible },
        after: { isVisible: input.isVisible },
      });
      // No revision bump: showing or hiding a problem is delivery, not content.
    });
    if (!input.isVisible) await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  /**
   * Students' work a delete would remove, for the confirm dialog (QA-004).
   * Who may ask is who may delete: course, module and lecture deletes need
   * `curriculum.manage`, a material delete `exercises.manage`. Two reads: the
   * permission and one count statement; the target is checked by that count's
   * own join, so an id of another course simply counts nothing.
   */
  async deleteImpact(
    identity: SupabaseIdentity,
    input: DeleteImpactInput,
  ): Promise<DeleteImpact> {
    const { target } = input;
    if (target.kind === "material")
      await this.requireExerciseManager(identity, input.academyId);
    else await this.requireCurriculumManager(identity, input.academyId);
    await this.requireCourse(input.academyId, input.courseId);
    const scope =
      target.kind === "course"
        ? { courseId: input.courseId }
        : target.kind === "module"
          ? { moduleId: target.id }
          : target.kind === "lecture"
            ? { lectureId: target.id }
            : { materialId: target.id };
    return countStudentWork(this.prisma, scope, input.courseId);
  }

  async deleteExercise(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      lectureId: string;
      materialId: string;
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireExerciseManager(identity, input.academyId);
    const changed = await this.prisma.$transaction((tx) => moveMaterialToTrash(tx,
      { ...input, ...context, type: "PROGRAMMING_EXERCISE", actorUserId: actor.userId }, this.audit));
    if (changed) await this.revokeCourseMonitoring(input.courseId);
    return this.currentTree(input);
  }

  async reorderExercises(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      lectureId: string;
      orderedMaterialIds: string[];
    },
    context: ContentRequestContext = {},
  ) {
    const actor = await this.requireExerciseManager(identity, input.academyId);
    await this.requireCourse(input.academyId, input.courseId);
    await this.requireLecture(input.courseId, input.lectureId);
    if (await this.prisma.pdfDocument.count({where:{material:{lectureId:input.lectureId}}})) await this.requireCurriculumManager(identity,input.academyId);
    await this.prisma.$transaction(async (tx) => {
      await lockCourse(tx, input.courseId);
      const rows = await readLessonMaterialOrder(tx, input.courseId, input.lectureId);
      await this.assertExactIds(input.orderedMaterialIds, rows.filter((item) => !item.inTrash));
      await rewriteLessonMaterialOrders(tx, new Map([[input.lectureId,
        [...input.orderedMaterialIds, ...rows.filter((item) => item.inTrash).map((item) => item.id)],
      ]]));
      await this.audit.write(tx, {
        actorUserId: actor.userId,
        academyId: input.academyId,
        action: "content.programming_exercise.reordered",
        targetType: "Lecture",
        targetId: input.lectureId,
        requestId: context.requestId,
        after: { orderedMaterialIds: input.orderedMaterialIds },
      });
      // §9.2 — the course's content moved, so any import preview taken
      // against the old revision is now stale and will be refused.
      await bumpContentRevision(tx, input.courseId);
    });
    return this.currentTree(input);
  }

  private async revokeCourseMonitoring(courseId: string): Promise<void> {
    const assignments = await this.prisma.classCourse.findMany({
      where: { courseId },
      select: { classId: true },
    });
    await Promise.all(
      assignments.map(({ classId }) =>
        this.revocation.revokeClass(classId, "MATERIAL_UNAVAILABLE"),
      ),
    );
  }

  private async requireCurriculumManager(
    identity: SupabaseIdentity,
    academyId: string,
  ) {
    return this.access.requirePermission(
      identity.authUserId,
      academyId,
      "curriculum.manage",
    );
  }

  private async requireExerciseManager(
    identity: SupabaseIdentity,
    academyId: string,
  ) {
    return this.access.requirePermission(
      identity.authUserId,
      academyId,
      "exercises.manage",
    );
  }

  /**
   * Choosing C or C++ is gated per academy. Running existing C/C++ exercises
   * is not: that depends on the native node's eligibility alone.
   */
  private async currentTree(input: { academyId: string; courseId: string }) {
    return toCourseTree(await this.findCourseTree(input));
  }

  private async findCourseTree(input: { academyId: string; courseId: string }) {
    const course = await this.prisma.course.findFirst({
      where: { id: input.courseId, academyId: input.academyId },
      include: treeInclude,
    });
    if (!course) {
      throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    return course;
  }

  private async requireCourse(academyId: string, courseId: string) {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, academyId },
    });
    if (!course) {
      throw new AppException("COURSE_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    return course;
  }

  private async requireModule(courseId: string, moduleId: string) {
    const courseModule = await this.prisma.courseModule.findFirst({
      where: { id: moduleId, courseId },
    });
    if (!courseModule) {
      throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
    }
    return courseModule;
  }

  private async requireLecture(courseId: string, lectureId: string) {
    const lecture = await this.prisma.lecture.findFirst({
      where: { id: lectureId, courseModule: { courseId } },
    });
    if (!lecture) {
      throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.NOT_FOUND);
    }
    return lecture;
  }

  private async requireExercise(input: {
    courseId: string;
    lectureId: string;
    materialId: string;
  }) {
    const material = await this.prisma.material.findFirst({
      where: {
        id: input.materialId,
        lectureId: input.lectureId,
        lecture: { courseModule: { courseId: input.courseId } },
      },
      include: exerciseAuthoringInclude,
    });
    if (!material?.programmingExercise) {
      throw new AppException("EXERCISE_NOT_FOUND", HttpStatus.NOT_FOUND);
    }
    return material;
  }

  private async assertTitleAvailable(
    academyId: string,
    title: string,
    excludedCourseId?: string,
    visibleOnly = false,
  ) {
    const duplicate = await this.prisma.course.findFirst({
      where: {
        academyId,
        title: { equals: title, mode: "insensitive" },
        ...(visibleOnly ? { isVisible: true } : {}),
        ...(excludedCourseId ? { id: { not: excludedCourseId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new AppException("COURSE_TITLE_CONFLICT", HttpStatus.CONFLICT);
    }
  }

  private async assertExactIds(
    orderedIds: string[],
    records: Array<{ id: string }>,
  ) {
    const expected = new Set(records.map((record) => record.id));
    const actual = new Set(orderedIds);
    if (
      actual.size !== orderedIds.length ||
      actual.size !== expected.size ||
      [...actual].some((id) => !expected.has(id))
    ) {
      throw new AppException("CONTENT_PARENT_MISMATCH", HttpStatus.CONFLICT);
    }
  }
}

/** The time limit a newly authored exercise runs at. */
const CREATED_EXERCISE_TIME_LIMIT_MS = defaultExerciseTimeLimitMs;

/**
 * Refuses a profile the judge could not honour, before anything is written.
 *
 * The schema already ran the same rules against the authoring default; this
 * repeats them against the exercise's real per-case limit. Rejecting is the
 * point: a setting accepted here and then ignored by grading is the defect
 * this replaces.
 */
function assertGradingSupported(
  input: ExerciseWriteInput,
  timeLimitMs: number,
) {
  if (input.submissionPolicy === "MANUAL_REVIEW") return;
  const issues = gradingProfileIssues({
    grading: input.grading,
    testCases: input.testCases,
    timeLimitMs,
  });
  const [first] = issues;
  if (first) {
    throw new AppException(
      "EXERCISE_VALIDATION_FAILED",
      HttpStatus.BAD_REQUEST,
      `${first.path.join(".")}: ${first.message}`,
    );
  }
}

/** Every stored field of every case: grading reads all of them. */
function testCaseCreates(testCases: ExerciseWriteInput["testCases"], keys: string[]) {
  return testCases.map((testCase, index) => ({
    syncKey: keys[index]!,
    position: index + 1,
    input: testCase.input,
    expectedOutput: testCase.expectedOutput,
    visibility: testCase.visibility,
    comparator: testCase.comparator,
    weight: testCase.weight,
    timeLimitMsOverride: testCase.timeLimitMsOverride,
    softTimeLimitMs: testCase.softTimeLimitMs,
    softPenalty: testCase.softPenalty,
    label: emptyToNull(testCase.label),
  }));
}

function hintCreates(hints: ExerciseWriteInput["hints"], keys: string[]) {
  return hints.map((hint, index) => ({
    syncKey: keys[index]!,
    position: index + 1,
    content: hint.content.trim(),
    triggerExpression: emptyToNull(hint.triggerExpression),
  }));
}

const caseFingerprint = (testCase: {
  input: string; expectedOutput: string; visibility: string; comparator: string; weight: number;
  timeLimitMsOverride: number | null; softTimeLimitMs: number | null; softPenalty: number | null; label?: string | null;
}) =>
  fingerprint({
    input: testCase.input,
    expectedOutput: testCase.expectedOutput,
    visibility: testCase.visibility,
    comparator: testCase.comparator,
    weight: testCase.weight,
    timeLimitMsOverride: testCase.timeLimitMsOverride,
    softTimeLimitMs: testCase.softTimeLimitMs,
    softPenalty: testCase.softPenalty,
    label: emptyToNull(testCase.label ?? null),
  });

/** Library-sync identity for a saved case list (item-keys.ts). */
function testCaseKeys(
  existing: ReadonlyArray<Parameters<typeof caseFingerprint>[0] & { syncKey: string }>,
  incoming: ExerciseWriteInput["testCases"],
) {
  return resolveItemKeys(
    existing.map((item) => ({ syncKey: item.syncKey, fingerprint: caseFingerprint(item) })),
    incoming.map((item) => ({ syncKey: item.syncKey, fingerprint: caseFingerprint(item) })),
  );
}

function hintKeys(
  existing: ReadonlyArray<{ syncKey: string; content: string; triggerExpression: string | null }>,
  incoming: ExerciseWriteInput["hints"],
) {
  return resolveItemKeys(
    existing.map((item) => ({ syncKey: item.syncKey, fingerprint: fingerprint({ content: item.content, trigger: item.triggerExpression }) })),
    incoming.map((item) => ({
      syncKey: item.syncKey,
      fingerprint: fingerprint({ content: item.content.trim(), trigger: emptyToNull(item.triggerExpression) }),
    })),
  );
}

function emptyToNull(value: string | null) {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Whether the cases grade the same way. Every field that changes a verdict or a
 * score counts — a new weight rescored nothing before, which is how a 30/30/40
 * edit could have been saved without the revision moving. A label changes
 * neither, so relabelling does not reset anyone's progress.
 */
function sameGradingDefinition(
  current: Array<{
    input: string;
    expectedOutput: string;
    visibility: "SAMPLE" | "HIDDEN";
    comparator: string;
    weight: number;
    timeLimitMsOverride: number | null;
    softTimeLimitMs: number | null;
    softPenalty: number | null;
  }>,
  next: ExerciseWriteInput["testCases"],
) {
  return (
    current.length === next.length &&
    current.every((testCase, index) => {
      const candidate = next[index];
      return (
        candidate !== undefined &&
        testCase.input === candidate.input &&
        testCase.expectedOutput === candidate.expectedOutput &&
        testCase.visibility === candidate.visibility &&
        testCase.comparator === candidate.comparator &&
        testCase.weight === candidate.weight &&
        testCase.timeLimitMsOverride === candidate.timeLimitMsOverride &&
        testCase.softTimeLimitMs === candidate.softTimeLimitMs &&
        testCase.softPenalty === candidate.softPenalty
      );
    })
  );
}

function sameGradingProfile(
  current: ReturnType<typeof exerciseProfileColumns>,
  next: ReturnType<typeof exerciseProfileColumns>,
) {
  return (Object.keys(next) as Array<keyof typeof next>).every(
    (field) => current[field] === next[field],
  );
}

function moduleAudit(record: {
  title: string;
  description: string;
  position: number;
  isVisible: boolean;
}) {
  return {
    title: record.title,
    description: record.description,
    position: record.position,
    isVisible: record.isVisible,
  };
}

function lectureAudit(record: {
  title: string;
  description: string;
  position: number;
  isVisible: boolean;
}) {
  return moduleAudit(record);
}

function exerciseAuditFromInput(
  input: ExerciseWriteInput,
  position: number,
  isVisible: boolean,
  gradingRevision: number,
  language: ExerciseLanguage,
) {
  return {
    manualAssessment: input.manualAssessment,
    submissionPolicy: inferSubmissionPolicy(input),
    referencePdfMaterialId: input.referencePdfMaterialId,
    instructionSource: input.referencePdfMaterialId ? "PDF" : "TEXT",
    title: input.title.trim(),
    difficulty: input.difficulty,
    position,
    language,
    timeLimitMs: CREATED_EXERCISE_TIME_LIMIT_MS,
    memoryLimitMb: 256,
    aiFeedbackEnabled: input.aiFeedbackEnabled,
    isVisible,
    gradingRevision,
    gradingMode: input.grading.mode,
    inputPromptPolicy: input.grading.inputPromptPolicy,
    totalWeight: input.testCases.reduce(
      (total, testCase) => total + testCase.weight,
      0,
    ),
    testCaseCount: input.testCases.length,
    sampleTestCaseCount: input.testCases.filter(
      (testCase) => testCase.visibility === "SAMPLE",
    ).length,
    hintCount: input.hints.length,
    hasSolution: input.solutions.length > 0,
    solutionCount: input.solutions.length,
  };
}

function exerciseRecordAudit(record: ExerciseRecord) {
  const exercise = record.programmingExercise!;
  return {
    manualAssessment: {maximumHundredths: exercise.manualMaximumHundredths ?? 10000, includeInScore: exercise.manualIncludeInScore ?? false},
    submissionPolicy: exercise.submissionPolicy ?? "AUTOMATIC",
    referencePdfMaterialId: exercise.referencePdfMaterialId ?? null,
    title: record.title,
    difficulty: exercise.difficulty,
    position: record.position,
    language: exercise.language,
    timeLimitMs: exercise.timeLimitMs,
    memoryLimitMb: exercise.memoryLimitMb,
    aiFeedbackEnabled: exercise.aiFeedbackEnabled,
    isVisible: record.isVisible,
    gradingRevision: exercise.gradingRevision,
    gradingMode: exercise.gradingMode,
    inputPromptPolicy: exercise.inputPromptPolicy,
    totalWeight: exercise.testCases.reduce(
      (total, testCase) => total + testCase.weight,
      0,
    ),
    testCaseCount: exercise.testCases.length,
    sampleTestCaseCount: exercise.testCases.filter(
      (testCase) => testCase.visibility === "SAMPLE",
    ).length,
    hintCount: exercise.hints.length,
    hasSolution: Boolean(exercise.solutions?.length),
    solutionCount: exercise.solutions?.length ?? 0,
  };
}

/**
 * Where a course came from, when it came from the content library.
 *
 * Null for a course the academy authored itself, which is most of them — and
 * null too when the caller's select did not ask for the master, so a summary
 * built from a narrower read says "no provenance" rather than inventing one.
 *
 * Both halves of the status are computed here from revisions that already
 * exist, by the same two functions the branch's chips and head office's
 * fan-out use. One definition, so the two surfaces cannot disagree about what
 * "up to date" means.
 */
function courseProvenance(course: {
  contentRevision?: number;
  baselineRevision?: number | null;
  sourceContentRevision?: number | null;
  createdAt: Date;
  sourceCourse?: {
    id: string;
    title: string;
    contentRevision: number;
    retiredAt: Date | null;
  } | null;
  syncState?: {
    linkMethod?: string;
    status: LibrarySyncRunStatus;
    appliedReleaseNumber: number;
    targetReleaseNumber: number;
    openConflictCount: number;
    divergentUnitCount: number;
    reviewItems?: Prisma.JsonValue;
  } | null;
  syncLinks?: Array<{ localId: string | null }>;
}): CourseProvenance | null {
  const source = course.sourceCourse;
  if (!source) return null;
  const linked = course.syncState;
  if (linked)
    return {
      sourceCourseId: source.id,
      sourceTitle: source.title,
      syncState: linkedSyncChip({ ...linked, sourceRetiredAt: source.retiredAt }),
      isCustomized: linked.divergentUnitCount > 0,
      copiedAt: course.createdAt.toISOString(),
      linked: {
        ...(linked.linkMethod === "LEGACY_LINKED" ? { legacyLinked: true } : {}),
        releaseNumber: linked.appliedReleaseNumber,
        openConflictCount: linked.openConflictCount,
        ...(linked.reviewItems ? { reviewItems: linked.reviewItems as NonNullable<CourseProvenance["linked"]>["reviewItems"] } : {}),
        ...(course.syncLinks ? { archivedIds: course.syncLinks.flatMap((link) => (link.localId ? [link.localId] : [])) } : {}),
      },
    };
  return {
    sourceCourseId: source.id,
    sourceTitle: source.title,
    syncState: librarySyncState({
      sourceContentRevision: source.contentRevision,
      copiedAtRevision: course.sourceContentRevision ?? 0,
      sourceRetiredAt: source.retiredAt,
    }),
    isCustomized: isCourseCustomized({
      contentRevision: course.contentRevision ?? 0,
      baselineRevision: course.baselineRevision ?? null,
    }),
    copiedAt: course.createdAt.toISOString(),
  };
}

export function toCourseSummary(course: {
  id: string;
  academyId: string;
  title: string;
  description: string;
  isVisible: boolean;
  language: CourseLanguage;
  aiTeacherEnabled?: boolean;
  createdAt: Date;
  updatedAt: Date;
  libraryImport?: {
    sourceAcademyId: string;
    sourceCourseId: string;
    sourceAcademyName: string;
    sourceCourseTitle: string;
    sourceContentRevision: number;
    createdAt: Date;
  } | null;
  contentRevision?: number;
  baselineRevision?: number | null;
  sourceContentRevision?: number | null;
  sourceCourse?: {
    id: string;
    title: string;
    contentRevision: number;
    retiredAt: Date | null;
  } | null;
  syncLinks?: ArchivedLink[];
  /** Complete trees supply flags; list reads supply explicit aggregate counts.
   * Missing both is a programming error, never a fake empty curriculum. */
  modules?: Array<{
    id?: string;
    isVisible: boolean;
    lectures: Array<{
      id?: string;
      isVisible: boolean;
      materials: Array<{ id?: string; isVisible: boolean; type?: string }>;
    }>;
  }>;
}, counts?: CourseContentCounts) {
  if (!counts && !course.modules) throw new Error("Course counts or tree required");
  let lectures = 0;
  let exercises = 0;
  let problems = 0;
  let visibleExercises = 0;
  let explanations = 0;
  let visibleExplanations = 0;
  let documents = 0;
  let visibleDocuments = 0;
  const archived = archiveTimes(course.syncLinks);
  for (const courseModule of course.modules ?? []) {
    lectures += courseModule.lectures.length;
    for (const lecture of courseModule.lectures) {
      const materials = lecture.materials.filter((m) => !isIndividualArchive(archived, m.id, lecture.id, courseModule.id));
      exercises += materials.filter(
        (m) => m.type !== "PDF_DOCUMENT" && m.type !== "EXPLANATION",
      ).length;
      problems += materials.filter(
        (m) => m.type === "PROGRAMMING_EXERCISE",
      ).length;
      explanations += materials.filter(m => m.type === "EXPLANATION").length;
      documents += materials.filter(
        (m) => m.type === "PDF_DOCUMENT",
      ).length;
      // The same ancestor chain `effectivelyVisibleMaterialWhere` walks on the
      // student's side, so the number a Manager reads and the number a student
      // can reach are the one number.
      if (!courseModule.isVisible || !lecture.isVisible) continue;
      for (const material of materials) {
        if (material.isVisible) {
          if (material.type === "PDF_DOCUMENT") visibleDocuments += 1;
          else if (material.type === "EXPLANATION") visibleExplanations += 1;
          else visibleExercises += 1;
        }
      }
    }
  }
  return {
    id: course.id,
    academyId: course.academyId,
    title: course.title,
    description: course.description,
    isVisible: course.isVisible,
    language: course.language,
    aiTeacherEnabled: course.aiTeacherEnabled ?? false,
    content: counts ?? {
      modules: course.modules!.length,
      lectures,
      exercises,
      problems,
      visibleExercises,
      documents,
      visibleDocuments,
      explanations, visibleExplanations,
    },
    libraryImportOrigin: course.libraryImport ? {
      sourceAcademyId: course.libraryImport.sourceAcademyId,
      sourceCourseId: course.libraryImport.sourceCourseId,
      sourceAcademyName: course.libraryImport.sourceAcademyName,
      sourceCourseTitle: course.libraryImport.sourceCourseTitle,
      sourceContentRevision: course.libraryImport.sourceContentRevision,
      copiedAt: course.libraryImport.createdAt.toISOString(),
    } : null,
    provenance: courseProvenance(course),
    createdAt: course.createdAt.toISOString(),
    updatedAt: course.updatedAt.toISOString(),
  };
}

type ArchivedLink = { localId: string | null; archivedAt: Date | null; updatedAt: Date };

function archiveTimes(links: readonly ArchivedLink[] = []) {
  return new Map(links.flatMap((link) => link.localId ? [[link.localId, (link.archivedAt ?? link.updatedAt).getTime()] as const] : []));
}

function isIndividualArchive(archives: ReadonlyMap<string, number>, id?: string, lessonId?: string, chapterId?: string) {
  const entry = id ? archives.get(id) : undefined;
  return entry !== undefined && [lessonId, chapterId].every((parent) => !parent || (archives.get(parent) ?? Infinity) > entry);
}

/** Container archives keep their current outline behavior. Individual archives
 * belong to the course's Trash even though their material rows still exist. */
function activeBuilderTree<T extends {
  modules: Array<{ id: string; lectures: Array<{ id: string; materials: Array<{ id: string }> }> }>;
  syncLinks?: ArchivedLink[];
}>(course: T): T {
  if (!course.syncLinks?.length) return course;
  const archived = archiveTimes(course.syncLinks);
  return {
    ...course,
    modules: course.modules.map((module) => ({
      ...module,
      lectures: module.lectures.map((lecture) => ({
        ...lecture,
        materials: lecture.materials.filter((material) => !isIndividualArchive(archived, material.id, lecture.id, module.id)),
      })),
    })),
  };
}

function toCourseTree(record: CourseRecord) {
  const course = activeBuilderTree(record);
  return {
    course: toCourseSummary(course),
    modules: course.modules.map((courseModule) => ({
      id: courseModule.id,
      title: courseModule.title,
      description: courseModule.description,
      position: courseModule.position,
      isVisible: courseModule.isVisible,
      lectures: courseModule.lectures.map((lecture) => ({
        id: lecture.id,
        title: lecture.title,
        description: lecture.description,
        position: lecture.position,
        isVisible: lecture.isVisible,
        kind: lecture.kind,
        materials: lecture.materials.map((material) => ({
          id: material.id,
          type: material.type,
          title: material.title,
          position: material.position,
          isRequired: material.isRequired,
          isVisible: material.isVisible,
          manualMaterial: material.manualMaterial ? {revision:material.manualMaterial.revision,includeInScore:material.manualMaterial.includeInScore,submitEnabled:material.manualMaterial.submitEnabled,maximumHundredths:material.manualMaterial.maximumHundredths}:null,
          videoLesson:material.videoLesson?videoMetadata(material.videoLesson):null,
          pdfDocument: material.pdfDocument
            ? pdfMetadata(material.pdfDocument)
            : null,
          programmingExercise: material.programmingExercise
            ? serializeExercise(material.programmingExercise)
            : null,
        })),
      })),
    })),
  };
}

function serializeExercise(
  exercise: NonNullable<
    CourseRecord["modules"][number]["lectures"][number]["materials"][number]["programmingExercise"]
  >,
) {
  return {
    quiz:
      exercise.quiz == null ? null : quizDefinitionSchema.parse(exercise.quiz),
    manualAssessment: {maximumHundredths: exercise.manualMaximumHundredths ?? 10000, includeInScore: exercise.manualIncludeInScore ?? false},
    submissionPolicy: exercise.submissionPolicy ?? "AUTOMATIC",
    referencePdfMaterialId: exercise.referencePdfMaterialId,
    materialId: exercise.materialId,
    externalKey: exercise.externalKey,
    legacyProblemNo: exercise.legacyProblemNo,
    difficulty: exercise.difficulty,
    description: exercise.description,
    inputFormat: exercise.inputFormat,
    outputFormat: exercise.outputFormat,
    constraints: exercise.constraints,
    starterCode: exercise.starterCode,
    sourceProject: storedExerciseProject(exercise.sourceProject),
    language: exercise.language,
    timeLimitMs: exercise.timeLimitMs,
    memoryLimitMb: exercise.memoryLimitMb,
    aiFeedbackEnabled: exercise.aiFeedbackEnabled,
    gradingRevision: exercise.gradingRevision,
    grading: {
      mode: exercise.gradingMode,
      inputPromptPolicy: exercise.inputPromptPolicy,
      semanticVersion: exercise.gradingSemanticVersion,
      totalTimeLimitMs: exercise.totalTimeLimitMs,
      comparatorTimeLimitMs: exercise.comparatorTimeLimitMs,
      materialMaximumHundredths: exercise.materialMaximumHundredths,
      materialScorePolicy: exercise.materialScorePolicy,
    },
    updatedAt: exercise.updatedAt.toISOString(),
    testCases: exercise.testCases.map((testCase) => ({
      id: testCase.id,
      syncKey: testCase.syncKey,
      position: testCase.position,
      input: testCase.input,
      expectedOutput: testCase.expectedOutput,
      visibility: testCase.visibility,
      comparator: testCase.comparator,
      weight: testCase.weight,
      timeLimitMsOverride: testCase.timeLimitMsOverride,
      softTimeLimitMs: testCase.softTimeLimitMs,
      softPenalty: testCase.softPenalty,
      label: testCase.label,
    })),
    hints: exercise.hints.map((hint) => ({
      id: hint.id,
      syncKey: hint.syncKey,
      position: hint.position,
      content: hint.content,
      triggerExpression: hint.triggerExpression,
    })),
  };
}

function toExerciseAuthoringContext(record: ExerciseRecord) {
  const courseModule = record.lecture.courseModule;
  return {
    course: {
      id: courseModule.course.id, title: courseModule.course.title, language: courseModule.course.language,
      aiTeacherEnabled: courseModule.course.aiTeacherEnabled,
    },
    module: { id: courseModule.id, title: courseModule.title },
    lecture: { id: record.lecture.id, title: record.lecture.title, kind: record.lecture.kind },
    material: {
      id: record.id,
      type: record.type,
      title: record.title,
      position: record.position,
      isRequired: record.isRequired,
      isVisible: record.isVisible,
      programmingExercise: serializeExercise(record.programmingExercise!),
    },
  };
}

/**
 * Serialize structural writes to one course.
 *
 * The same row lock the workbook importer takes, so a move cannot interleave
 * with an import or another move and leave two siblings contending for one
 * position.
 */
/** Locks the course row for this transaction and returns its language. */
async function lockCourse(tx: Prisma.TransactionClient, courseId: string): Promise<CourseLanguage> {
  const rows = await tx.$queryRaw<Array<{ language: CourseLanguage }>>`SELECT language::text AS language FROM courses WHERE id = ${courseId}::uuid FOR UPDATE`;
  return rows?.[0]?.language ?? "PYTHON";
}

function readLessonMaterialOrder(tx: Prisma.TransactionClient, courseId: string, lectureId: string) {
  return tx.$queryRaw<Array<{ id: string; inTrash: boolean }>>`
    SELECT m.id, (EXISTS(SELECT 1 FROM material_trash t WHERE t.material_id=m.id)
      OR EXISTS(SELECT 1 FROM library_sync_links k WHERE k.copy_course_id=${courseId}::uuid AND k.state='ARCHIVED' AND k.local_id=m.id
          AND NOT EXISTS(SELECT 1 FROM library_sync_links parent WHERE parent.copy_course_id=k.copy_course_id AND parent.state='ARCHIVED'
            AND parent.local_id IN (l.id,l.course_module_id) AND COALESCE(parent.archived_at,parent.updated_at)<=COALESCE(k.archived_at,k.updated_at)))) AS "inTrash"
    FROM materials m JOIN lectures l ON l.id=m.lecture_id JOIN course_modules cm ON cm.id=l.course_module_id
    WHERE l.id=${lectureId}::uuid AND cm.course_id=${courseId}::uuid ORDER BY m.position,m.id`;
}

/**
 * A coding problem's language within its course: Python in a Python course;
 * C or C++ in a C/C++ course, the course's default when none is chosen.
 */
function exerciseLanguageIn(course: CourseLanguage, requested: ExerciseLanguage | undefined): ExerciseLanguage {
  if (course === "WEB") throw new AppException("CONTENT_VALIDATION_FAILED", 400, "Problems are not part of web courses.");
  if (requested === undefined) return defaultExerciseLanguage(course);
  if (!exerciseLanguagesFor(course).includes(requested))
    throw new AppException(
      "EXERCISE_VALIDATION_FAILED",
      HttpStatus.BAD_REQUEST,
      "language: a problem is written in its course's language.",
    );
  return requested;
}

/**
 * C and C++ grade with weighted rules and keep every byte a program prints:
 * the input-prompt setting only has a meaning for Python's `input()`.
 */
/**
 * The stored columns of an exercise's files. A project is checked against the
 * exercise's language and stored whole; the learner's starting code is then
 * always the bundle of its visible files, never a client's copy, so a hidden
 * file cannot reach a learner through `starterCode`.
 */
function projectColumns(project: ExerciseProject | null | undefined, starterCode: string, language: ExerciseLanguage) {
  if (language === "ARDUINO" && !project)
    throw new AppException("EXERCISE_VALIDATION_FAILED", HttpStatus.BAD_REQUEST, "An Arduino sketch is required.");
  if (!project) return { sourceProject: PrismaValues.DbNull, starterCode };
  if (!isProjectLanguage(language))
    throw new AppException("EXERCISE_VALIDATION_FAILED", HttpStatus.BAD_REQUEST, "sourceProject: Python problems cannot have source projects.");
  const issues = exerciseProjectIssues(project, language);
  if (issues.length)
    throw new AppException("EXERCISE_VALIDATION_FAILED", HttpStatus.BAD_REQUEST, `sourceProject: ${issues.join("; ")}`);
  return { sourceProject: project as unknown as Prisma.InputJsonValue, starterCode: starterBundleFor(project) };
}

/** What of a project changes every case's program: compile list and fixed files. */
function projectGradingKey(project: ExerciseProject | null): string {
  if (!project) return "";
  return JSON.stringify({
    arduinoProfile: project.arduinoProfile,
    sources: project.sources,
    includeLearnerSources: project.includeLearnerSources,
    files: project.files.map((file) => [file.path, file.readOnly, file.hidden,
      file.readOnly || file.hidden ? file.content : null]),
  });
}

function assertLanguageGrading(input: ExerciseWriteInput, language: ExerciseLanguage, lectureKind: string) {
  if (language === "ARDUINO" && lectureKind === "TEST" && input.referencePdfMaterialId)
    throw new AppException("PDF_REFERENCE_INVALID", HttpStatus.BAD_REQUEST);
  if (language === "ARDUINO" && ((lectureKind === "TEST" && input.submissionPolicy !== "MANUAL_REVIEW") || input.testCases.length
      || (input.submissionPolicy !== "MANUAL_REVIEW" && input.submissionPolicy !== "PRACTICE_ONLY")))
    throw new AppException("EXERCISE_VALIDATION_FAILED", HttpStatus.BAD_REQUEST, "Arduino tests require manual review. Arduino exercises cannot use automatic grading or test cases.");
  if (input.quiz || input.submissionPolicy === "MANUAL_REVIEW" || !isCompiledLanguage(language)) return;
  if (input.grading.mode !== "ELICE_STDIO" || input.grading.inputPromptPolicy !== "INCLUDE")
    throw new AppException(
      "EXERCISE_VALIDATION_FAILED",
      HttpStatus.BAD_REQUEST,
      "grading: Compiled problems use weighted grading and keep input prompts.",
    );
}

function sameOrder(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

/**
 * Whether a course may have the AI teacher: Python, in an academy with the
 * AI_ASSISTANT feature (the campus courses design, §4). Otherwise the choice
 * is saved off.
 */
async function aiTeacherAllowed(tx: Prisma.TransactionClient, academyId: string, language: CourseLanguage): Promise<boolean> {
  if (language !== "PYTHON") return false;
  const flag = await tx.academyFeatureFlag.findUnique({
    where: { academyId_feature: { academyId, feature: "AI_ASSISTANT" } },
    select: { isEnabled: true },
  });
  return flag?.isEnabled === true;
}
