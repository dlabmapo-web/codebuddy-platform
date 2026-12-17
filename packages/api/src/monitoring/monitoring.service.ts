import { arduinoLiveCapabilities } from "./arduino-live.js";
import { learnerProjectView } from "../content/exercise-project.js";
import { privateSolutions, solutionOrder } from "../content/exercise-solutions.js";
import type { ExerciseSolutionEntry } from "@cove/shared";
import { referencePdfMetadata } from "../documents/pdf-reference.js";
import { publicQuiz, teacherOutlineNumber } from "@cove/shared";
import { publicChoiceSchema, sourceFilesSchema, type ObservedMaterial } from '@cove/shared';
import { ManualAssetsService } from "../manual/manual-assets.service.js";
import { lessonImageIds } from "../content/lesson-images.js";
import { HttpStatus, Injectable, Optional } from "@nestjs/common";
import {
  displayableEmail,
  monitoringLimits,
  toNavigatorContext,
  type MonitoringClassRoster,
  type MonitoringRosterExercise,
  type MonitoringClassSummary,
  type MonitoringExercisePreview,
  type MonitoringPublicExercise,
  type MonitoringFeedback,
  type MonitoringStudentContext,
  type WorkspaceNavigatorContext,
} from "@cove/shared";

import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AuditService } from "../academies/audit.service.js";
import { AppException } from "../common/app-exception.js";
import type { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../database/prisma.service.js";
import { CurriculumOutlineService } from "../learn/curriculum-outline.service.js";
import { effectivelyVisibleMaterialWhere, effectivelyVisibleActivityWhere } from "../learn/curriculum-visibility.js";
import {
  memberAvatarSelect,
  noMemberAvatar,
  resolveMemberAvatars,
} from "../profile/member-avatars.js";
import { ProfileMediaService } from "../profile/profile-media.service.js";
import {
  MonitoringAccessService,
  type MonitoringClassClaim,
  type MonitoringMaterialClaim,
} from "./monitoring-access.service.js";
import { MonitoringFeedbackBroadcaster } from "./monitoring-feedback-broadcaster.js";

/**
 * The durable reads behind live monitoring.
 *
 * Everything here works with the realtime service down: a class list, a
 * roster, one student's exercise, and their feedback history are ordinary
 * authorized queries. Live state is deliberately absent — presence arrives on
 * the class room and is merged client-side, so a cached response can never
 * claim a student is online right now.
 */
@Injectable()
export class MonitoringService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: MonitoringAccessService,
    private readonly broadcaster: MonitoringFeedbackBroadcaster,
    private readonly curriculum: CurriculumOutlineService,
    private readonly audit: AuditService,
    /** Signs the roster's avatars, in one batch rather than one per student. */
    private readonly profileMedia: ProfileMediaService,
    @Optional() private readonly lessonImages?: ManualAssetsService,
  ) {}

  /**
   * The teacher's own classes.
   *
   * The flag is reported rather than thrown so the page can say monitoring is
   * not enabled yet. Authorization still runs first: a Team Lead asking is
   * refused whether or not the academy is in the rollout, so the response
   * cannot be used to probe which academies have it turned on.
   */
  async listAssignedClasses(
    identity: SupabaseIdentity,
    input: { academyId: string },
  ): Promise<{ featureEnabled: boolean; classes: MonitoringClassSummary[] }> {
    const actor = await this.access.requireTeacher(identity, input.academyId);
    if (!(await this.access.isFeatureEnabled(input.academyId))) {
      return { featureEnabled: false, classes: [] };
    }

    const classes = await this.prisma.class.findMany({
      where: this.access.assignedClassScope(actor),
      select: {
        id: true,
        academyId: true,
        name: true,
        description: true,
        status: true,
        updatedAt: true,
        _count: { select: { courseAssignments: true, enrollments: true } },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    });

    return {
      featureEnabled: true,
      classes: classes.map((record) => ({
        classId: record.id,
        academyId: record.academyId,
        name: record.name,
        description: record.description,
        status: record.status,
        courseCount: record._count.courseAssignments,
        studentCount: record._count.enrollments,
        updatedAt: record.updatedAt.toISOString(),
      })),
    };
  }

  /**
   * One class's enrollments, bounded.
   *
   * The bound is the supported class size, and exceeding it is reported rather
   * than silently trimmed: a teacher must not believe they are seeing everyone
   * when they are seeing the first two hundred.
   */
  async getClassRoster(
    identity: SupabaseIdentity,
    input: { academyId: string; classId: string },
  ): Promise<MonitoringClassRoster> {
    const claim = await this.requireClass(identity, input);
    const record = await this.prisma.class.findFirstOrThrow({
      where: { id: claim.classId, ...this.access.assignedClassScope(claim) },
      select: {
        id: true,
        academyId: true,
        name: true,
        description: true,
        status: true,
        updatedAt: true,
        _count: { select: { courseAssignments: true, enrollments: true } },
        courseAssignments: {
          select: {
            course: { select: { id: true, title: true, isVisible: true } },
          },
          orderBy: [{ course: { title: "asc" } }, { courseId: "asc" }],
        },
        enrollments: {
          select: {
            enrolledAt: true,
            lastLearningSeenAt: true,
            membership: {
              select: {
                id: true,
                role: true,
                status: true,
                user: {
                  select: {
                    id: true,
                    displayName: true,
                    username: true,
                    email: true,
                    status: true,
                    ...memberAvatarSelect.user.select,
                  },
                },
                memberProfile: memberAvatarSelect.memberProfile,
              },
            },
          },
          orderBy: [{ enrolledAt: "asc" }, { membershipId: "asc" }],
          take: monitoringLimits.rosterMaxEnrollments,
        },
      },
    });

    const avatars = await resolveMemberAvatars(
      this.profileMedia,
      record.enrollments.map((enrollment) => ({
        ...enrollment.membership,
        key: enrollment.membership.id,
      })),
    );
    const exercises = await this.rosterExercises(
      record.academyId,
      record.courseAssignments.map((assignment) => assignment.course.id),
    );

    return {
      class: {
        classId: record.id,
        academyId: record.academyId,
        name: record.name,
        description: record.description,
        status: record.status,
        courseCount: record._count.courseAssignments,
        studentCount: record._count.enrollments,
        updatedAt: record.updatedAt.toISOString(),
      },
      courses: record.courseAssignments.map((assignment) => assignment.course),
      exercises,
      students: record.enrollments.map((enrollment) => ({
        membershipId: enrollment.membership.id,
        userId: enrollment.membership.user.id,
        displayName: enrollment.membership.user.displayName,
        username: enrollment.membership.user.username,
        email: displayableEmail(enrollment.membership.user.email),
        // Reported as they stand now: an enrollment row for a suspended member
        // stays on the roster, and the teacher sees why it grants nothing.
        membershipStatus: enrollment.membership.status,
        userStatus: enrollment.membership.user.status,
        enrolledAt: enrollment.enrolledAt.toISOString(),
        lastLearningSeenAt: enrollment.lastLearningSeenAt?.toISOString() ?? null,
        ...(avatars.get(enrollment.membership.id) ?? noMemberAvatar),
      })),
      truncated:
        record._count.enrollments > monitoringLimits.rosterMaxEnrollments,
    };
  }

  /**
   * Every exercise on this class's courses, numbered as its students see it.
   *
   * Presence reports a material id, which reads as "In an exercise" and tells
   * a teacher nothing they can act on. Resolving it needs the course walked in
   * order, so it is done once per roster read rather than per heartbeat — the
   * curriculum does not change between two beats, and the alternative was a
   * count query on the hottest path in the gateway.
   *
   * The ordering is module, lecture, then material — position first and id as
   * the tiebreak, which is `flattenOutlineExercises`' traversal. Numbering by
   * a second rule that merely agreed today would eventually print a different
   * number here than the one the student is looking at.
   */
  private async rosterExercises(
    academyId: string,
    courseIds: string[],
  ): Promise<MonitoringRosterExercise[]> {
    if (courseIds.length === 0) return [];
    const materials = await this.prisma.material.findMany({
      where: {
        AND: [effectivelyVisibleActivityWhere(academyId),
          { lecture: { courseModule: { courseId: { in: courseIds } } } }],
      },
      select: {
        id: true,
        title: true,
        type: true,
        position: true,
        pdfDocument: { select: { placement: true } },
        videoLesson: { select: { placement: true } },
        lecture: {
          select: {
            position: true,
            courseModule: { select: { courseId: true, position: true } },
          },
        },
      },
      orderBy: [
        { lecture: { courseModule: { position: "asc" } } },
        { lecture: { courseModule: { id: "asc" } } },
        { lecture: { position: "asc" } },
        { lecture: { id: "asc" } },
        { position: "asc" },
        { id: "asc" },
      ],
    });

    // Course-relative, so a class assigned two courses numbers each from one.
    const counted = new Map<string, number>();
    return materials.filter(material => material.pdfDocument?.placement !== 'SUPPLEMENTARY' && material.videoLesson?.placement !== 'SUPPLEMENTARY').map((material) => {
      const courseId = material.lecture.courseModule.courseId;
      const number = (counted.get(courseId) ?? 0) + 1;
      counted.set(courseId, number);
      return {
        materialId: material.id,
        number,
        outlineNumber: teacherOutlineNumber({
          modulePosition: material.lecture.courseModule.position,
          lecturePosition: material.lecture.position,
          problemPosition: material.position,
        }),
        title: material.title,
        type: material.type,
      };
    });
  }

  /**
   * Trusted identity for one student, and optionally the exercise to open
   * beside them.
   *
   * The material is an input because the roster knows the student before it
   * knows what they have open: the socket's watch acknowledgement names the
   * exercise, and the page then loads it here. It is re-authorized on the way
   * in — a remembered id from an exercise since hidden or unassigned does not
   * open.
   */
  async getStudentContext(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      classId: string;
      membershipId: string;
      materialId?: string;
      includeDraftCode?: boolean;
    },
  ): Promise<MonitoringStudentContext> {
    const claim = await this.requireClass(identity, input);
    const student = await this.access.requireMonitorableStudent(
      claim,
      input.membershipId,
    );
    const [classRecord, profile] = await Promise.all([
      this.prisma.class.findFirstOrThrow({
        where: { id: claim.classId },
        select: { id: true, name: true },
      }),
      this.prisma.user.findFirstOrThrow({
        where: { id: student.studentUserId },
        select: { id: true, displayName: true, email: true },
      }),
    ]);

    return {
      viewerMembershipId: claim.membershipId,
      student: {
        membershipId: student.studentMembershipId,
        userId: profile.id,
        displayName: profile.displayName,
        email: displayableEmail(profile.email),
      },
      class: { classId: classRecord.id, name: classRecord.name },
      exercise: input.materialId
        ? await this.loadExercise(claim, student.studentUserId, input.materialId, input.includeDraftCode)
        : null,
    };
  }

  /**
   * The monitored student's course, as the teacher's navigator draws it.
   *
   * The subject is derived, never supplied: the input names a class and a
   * membership, and the student's user id comes out of the assignment and
   * enrollment checks. Knowing a membership id is therefore not a way to read
   * somebody's progress — the caller has to be the teacher responsible for
   * them, in a class that is actually taught the course being asked about.
   */
  async getObservedMaterial(identity: SupabaseIdentity, input: {
    academyId: string; classId: string; membershipId: string; materialId: string;
  }): Promise<ObservedMaterial> {
    const claim = await this.requireClass(identity, input);
    this.access.requireLiveWatch(claim);
    const student = await this.access.requireMonitorableStudent(claim, input.membershipId);
    const material = await this.access.requireObservableMaterial(student, input.materialId);
    const row = await this.prisma.material.findUniqueOrThrow({ where: { id: input.materialId },
      include: { explanationMaterial: true, manualMaterial: true, videoLesson: true, programmingExercise: true } });
    const [navigator, draft, submitted, explanationImages] = await Promise.all([
      // The checks above are getStudentCurriculum's, plus the live watch.
      this.navigatorFor(material),
      row.manualMaterial && !row.manualMaterial.shortAnswer && !row.manualMaterial.multipleChoice
        ? this.prisma.manualDraft.findUnique({ where: { materialId_userId: { materialId: row.id, userId: student.studentUserId } } }) : null,
      row.manualMaterial ? this.prisma.manualSubmission.findFirst({
        where: { materialId: row.id, userId: student.studentUserId, classId: input.classId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { answer: true, files: true, createdAt: true },
      }) : null,
      row.explanationMaterial ? this.lessonImages?.imageDataUrls(lessonImageIds(row.explanationMaterial.body, row.explanationMaterial.sideBody)) : undefined,
    ]);
    const config = row.manualMaterial;
    const choice = config?.multipleChoice ? publicChoiceSchema.parse(config.multipleChoice) : null;
    let choices: string[] | undefined;
    if (choice && submitted) {
      try { const parsed: unknown = JSON.parse(submitted.answer);
        if (parsed && typeof parsed === 'object' && 'selectedOptionIds' in parsed && Array.isArray(parsed.selectedOptionIds))
          choices = parsed.selectedOptionIds.filter((id): id is string => typeof id === 'string' && choice.options.some(option => option.id === id));
      } catch { /* Legacy responses may be plain text. */ }
    }
    const saved = draft ?? submitted;
    return {
      materialId: row.id, type: row.type, title: row.title,
      explanationImages,
      sideBody: row.explanationMaterial?.sideBody,
      description: row.explanationMaterial?.body ?? config?.description ?? row.videoLesson?.description ?? row.programmingExercise?.description ?? '',
      question: config?.shortAnswer && typeof config.shortAnswer === 'object' && 'question' in config.shortAnswer
        ? String(config.shortAnswer.question) : choice?.question ?? null,
      choice, navigator, hint: config?.hint ?? undefined, includeInScore: config?.includeInScore,
      entryPoint: config?.entryPoint, files: row.type === 'TURTLE_EXERCISE' && config ? sourceFilesSchema.parse(config.files) : undefined,
      automaticallyGraded: Boolean(choice || (config?.shortAnswer && typeof config.shortAnswer === 'object' && 'gradingMode' in config.shortAnswer && config.shortAnswer.gradingMode !== 'MANUAL')),
      saved: saved ? { answer: saved.answer, files: sourceFilesSchema.parse(saved.files), ...(choices ? { choices } : {}) } : null,
      savedAt: draft?.updatedAt.toISOString() ?? submitted?.createdAt.toISOString() ?? null,
    };
  }

  async getStudentCurriculum(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      classId: string;
      membershipId: string;
      materialId: string;
    },
  ): Promise<WorkspaceNavigatorContext> {
    const claim = await this.requireClass(identity, input);
    const student = await this.access.requireMonitorableStudent(
      claim,
      input.membershipId,
    );
    // Reachability through *this* class's assigned courses, so a student in two
    // classes never exposes one class's curriculum to the other's teacher.
    const material = await this.access.requireObservableMaterial(
      student,
      input.materialId,
    );
    return this.navigatorFor(material);
  }

  private async navigatorFor(
    material: MonitoringMaterialClaim,
  ): Promise<WorkspaceNavigatorContext> {
    const outline = await this.curriculum.outlineForCourse(
      material.courseId,
      material.academyId,
      material.studentUserId,
      { includeTestProblems: true },
    );
    const navigator = outline && toNavigatorContext(outline, material.materialId);
    if (!navigator) {
      // The same shape as an exercise outside the claim: a teacher must not be
      // able to tell "hidden" from "not yours" by the error they receive.
      throw new AppException(
        "MONITORING_STUDENT_UNAVAILABLE",
        HttpStatus.NOT_FOUND,
      );
    }
    return navigator;
  }

  /**
   * One exercise the teacher wants to read while the watch stays live.
   *
   * Built from the same public projection as the live workspace and returned
   * as a contract with no draft id, so nothing in this response can be used to
   * join a collaboration room or apply an update. Saved student code is a
   * read-only snapshot, not a collaboration document.
   */
  async getExercisePreview(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      classId: string;
      membershipId: string;
      materialId: string;
    },
  ): Promise<MonitoringExercisePreview> {
    const claim = await this.requireClass(identity, input);
    const student = await this.access.requireMonitorableStudent(
      claim,
      input.membershipId,
    );
    await this.access.requireMonitorableMaterial(student, input.materialId);

    const preview = await this.loadPublicExercise(claim, input.materialId);
    if (!preview) {
      throw new AppException(
        "MONITORING_STUDENT_UNAVAILABLE",
        HttpStatus.NOT_FOUND,
      );
    }
    const draft = await this.prisma.exerciseDraft.findUnique({
      where: { userId_materialId: { userId: student.studentUserId, materialId: input.materialId } },
      select: { code: true },
    });
    // An empty draft is still the student's latest work; do not resurrect an
    // older submission when they deliberately cleared their editor.
    if (draft) return { ...preview, studentCode: draft.code };
    const latest = await this.prisma.submission.findFirst({
      where: { userId: student.studentUserId, materialId: input.materialId,
        OR: [{ classId: claim.classId }, { classId: null }], regradeRunId: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { code: true },
    });
    return { ...preview, studentCode: latest?.code ?? null };
  }

  /**
   * The private model solution for the exact visit that is active now.
   * Every fact is rechecked on this request; possession of ids is not access.
   */
  async getExerciseSolution(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      classId: string;
      membershipId: string;
      materialId: string;
      visitId: string;
    },
  ): Promise<{ materialId: string; solutions: ExerciseSolutionEntry[] }> {
    const claim = await this.requireClass(identity, input);
    const student = await this.access.requireMonitorableStudent(
      claim,
      input.membershipId,
    );
    await this.access.requireMonitorableMaterial(student, input.materialId);

    const visit = await this.prisma.teacherMonitoringVisit.findFirst({
      where: {
        id: input.visitId,
        academyId: claim.academyId,
        classId: claim.classId,
        teacherMembershipRef: claim.membershipId,
        studentMembershipRef: student.studentMembershipId,
        materialId: input.materialId,
        endedAt: null,
      },
      select: {
        id: true,
        material: {
          select: {
            programmingExercise: { select: { solutions: solutionOrder } },
          },
        },
      },
    });
    const solutions = visit?.material?.programmingExercise?.solutions;
    if (!solutions?.length) {
      throw new AppException(
        "MONITORING_STUDENT_UNAVAILABLE",
        HttpStatus.NOT_FOUND,
      );
    }

    await this.prisma.$transaction((tx) =>
      this.audit.write(tx, {
        actorUserId: claim.userId,
        academyId: claim.academyId,
        action: "monitoring.exercise_solution.viewed",
        targetType: "Material",
        targetId: input.materialId,
        after: {
          classId: claim.classId,
          studentMembershipId: student.studentMembershipId,
          visitId: input.visitId,
        },
      }),
    );

    return { materialId: input.materialId, solutions: privateSolutions(solutions) };
  }

  /**
   * The current notes on one student, newest first — one per teacher.
   *
   * Read through the same access claim as the live workspace, so a teacher who
   * loses the assignment loses the notes with it. Rows are matched on the
   * immutable membership reference: a note stays readable after the membership
   * row behind it is gone.
   */
  async listFeedback(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      classId: string;
      membershipId: string;
      materialId?: string;
      limit: number;
      before?: string;
    },
  ): Promise<{ feedback: MonitoringFeedback[]; nextBefore: string | null }> {
    const claim = await this.requireClass(identity, input);
    const student = await this.access.requireMonitorableStudent(
      claim,
      input.membershipId,
    );

    const rows = await this.prisma.teacherFeedback.findMany({
      where: {
        academyId: claim.academyId,
        classId: claim.classId,
        studentMembershipRef: student.studentMembershipId,
        ...(input.materialId ? { materialId: input.materialId } : {}),
      },
      select: feedbackSelection,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: monitoringLimits.feedbackPageSize,
    });

    return currentNotes(rows, input.limit);
  }

  /**
   * The notes a student currently has, newest first — one per teacher.
   *
   * The recipient's read, not the author's. Rows are selected on the caller's
   * own membership reference — resolved from their identity, never accepted as
   * input — so there is no argument to this method capable of naming another
   * student's notes.
   *
   * Not scoped to a class: a student enrolled in two classes experiences one
   * exercise, not two, and splitting their notes by which class the teacher
   * happened to write from would be an implementation detail surfacing as a
   * feature.
   */
  async listMyFeedback(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      materialId?: string;
      limit: number;
      before?: string;
    },
  ): Promise<{ feedback: MonitoringFeedback[]; nextBefore: string | null }> {
    await this.access.requireFeature(input.academyId);
    const self = await this.access.requireStudentSelf(identity, input.academyId);

    const rows = await this.prisma.teacherFeedback.findMany({
      where: {
        academyId: input.academyId,
        studentMembershipRef: self.membershipId,
        ...(input.materialId ? { materialId: input.materialId } : {}),
      },
      select: feedbackSelection,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: monitoringLimits.feedbackPageSize,
    });

    return currentNotes(rows, input.limit);
  }

  /**
   * Marks one exercise's thread read.
   *
   * Idempotent by construction: already-read rows fail the `readAt: null`
   * predicate, so a second call updates nothing and reports zero rather than
   * restamping a timestamp the teacher may already have seen.
   */
  async markMyFeedbackRead(
    identity: SupabaseIdentity,
    input: { academyId: string; materialId: string },
  ): Promise<{ readCount: number }> {
    await this.access.requireFeature(input.academyId);
    const self = await this.access.requireStudentSelf(identity, input.academyId);

    const result = await this.prisma.teacherFeedback.updateMany({
      where: {
        academyId: input.academyId,
        studentMembershipRef: self.membershipId,
        materialId: input.materialId,
        readAt: null,
      },
      data: { readAt: new Date() },
    });

    // Best-effort, and deliberately after the write has already committed: the
    // student's panel must open whether or not a teacher is listening, so a
    // broadcast failure cannot become their error.
    await this.broadcaster
      .feedbackRead({
        academyId: input.academyId,
        studentUserId: self.userId,
        materialId: input.materialId,
        readCount: result.count,
      })
      .catch(() => undefined);

    return { readCount: result.count };
  }

  /** Feature, teacher, and assignment, in the order that leaks the least. */
  private async requireClass(
    identity: SupabaseIdentity,
    input: { academyId: string; classId: string },
  ): Promise<MonitoringClassClaim> {
    const actor = await this.access.requireTeacher(identity, input.academyId);
    await this.access.requireFeature(input.academyId);
    return this.access.requireAssignedClass(actor, input.classId);
  }

  /**
   * The live workspace's exercise: the public text, plus the room to join.
   *
   * The draft id is added here and nowhere else. `loadPublicExercise` below is
   * what the preview reads, and it has no access to one — which is what makes
   * "preview cannot join a document" a property of the code rather than a rule
   * somebody has to remember.
   */
  private async loadExercise(
    claim: MonitoringClassClaim,
    studentUserId: string,
    materialId: string,
    includeDraftCode = false,
  ) {
    const preview = await this.loadPublicExercise(claim, materialId);
    if (!preview) return null;

    const [draft, answer, latest] = await Promise.all([
      this.prisma.exerciseDraft.findUnique({
        where: {
          userId_materialId: { userId: studentUserId, materialId },
        },
        select: { id: true, ...(includeDraftCode ? { code: true } : {}) },
      }),
      this.prisma.programmingExercise.findUnique({
        where: { materialId },
        select: { _count: { select: { solutions: true } } },
      }),
      this.prisma.submission.findFirst({
        where: { userId: studentUserId, materialId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, status: true },
      }),
    ]);

    return {
      ...preview,
      // Null until the student has actually started: the collaboration
      // document is created lazily, and naming a room for a draft that does
      // not exist is how a client ends up inventing one.
      draftId: draft?.id ?? null,
      ...(includeDraftCode ? { draftCode: draft?.code ?? null } : {}),
      hasSolution: Boolean(answer?._count.solutions),
      latestSubmission: latest
        ? { submissionId: latest.id, status: latest.status }
        : null,
    };
  }

  /** The exercise as a student sees it, and nothing a teacher could act with. */
  private async loadPublicExercise(
    claim: MonitoringClassClaim,
    materialId: string,
  ): Promise<MonitoringPublicExercise | null> {
    const material = await this.prisma.material.findFirst({
      where: {
        id: materialId,
        ...this.access.monitoredMaterialScope(claim),
      },
      select: {
        id: true,
        title: true,
        lecture: {
          select: {
            id: true,
            title: true,
            kind: true,
            courseModule: {
              select: {
                id: true,
                title: true,
                course: { select: { id: true, title: true } },
              },
            },
          },
        },
        // Named columns rather than `include`. An include pulls every scalar
        // on the table, which since the model solution landed means the answer
        // was read into memory on every preview and then dropped by the
        // mapping below — safe only for as long as nobody spreads it. The
        // answer has exactly one route out of this service, and it is audited.
        programmingExercise: {
          select: {
            submissionPolicy: true,
            materialMaximumHundredths: true,
            referencePdfMaterialId: true,
            referencePdf: { include: { asset: true, material: { include: { lecture: { include: { courseModule: true } } } } } },
            quiz: true,
            difficulty: true,
            language: true,
            description: true,
            inputFormat: true,
            outputFormat: true,
            constraints: true,
            starterCode: true,
            sourceProject: true,
            timeLimitMs: true,
            memoryLimitMb: true,
            gradingMode: true,
            inputPromptPolicy: true,
            gradingRevision: true,
            testCases: { orderBy: [{ position: "asc" }, { id: "asc" }] },
            hints: { orderBy: [{ position: "asc" }, { id: "asc" }] },
          },
        },
      },
    });
    const exercise = material?.programmingExercise;
    if (!material || !exercise) {
      // The same shape as "this student is not solving anything monitorable":
      // a teacher must not learn that a hidden exercise exists.
      return null;
    }

    return {
      ...(exercise.language === "ARDUINO" && material.lecture.kind === "STANDARD"
        ? { arduinoLive: arduinoLiveCapabilities(claim.academyId) } : {}),
      breadcrumb: {
        course: {
          id: material.lecture.courseModule.course.id,
          title: material.lecture.courseModule.course.title,
        },
        module: {
          id: material.lecture.courseModule.id,
          title: material.lecture.courseModule.title,
        },
        lecture: { id: material.lecture.id, title: material.lecture.title, kind: material.lecture.kind },
      },
      exercise: {
        materialId: material.id,
        title: material.title,
        difficulty: exercise.difficulty,
        language: exercise.language,
        description: exercise.description,
        inputFormat: exercise.inputFormat,
        outputFormat: exercise.outputFormat,
        constraints: exercise.constraints,
        submissionPolicy: exercise.submissionPolicy ?? "AUTOMATIC",
        maximumPoints: (exercise.materialMaximumHundredths ?? 10000) / 100,
        hasReferencePdf: Boolean(exercise.referencePdfMaterialId),
        referencePdf: referencePdfMetadata(exercise.referencePdf, material.lecture.courseModule.course.id),
        quiz: publicQuiz(exercise.quiz),
        starterCode: exercise.starterCode,
        project: exercise.language === "ARDUINO" ? learnerProjectView(exercise.sourceProject, exercise.language) : undefined,
        timeLimitMs: exercise.timeLimitMs,
        memoryLimitMb: exercise.memoryLimitMb,
        gradingMode: exercise.gradingMode,
        inputPromptPolicy: exercise.inputPromptPolicy,
        gradingRevision: exercise.gradingRevision,
        // The teacher's copy runs locally and never claims a server verdict.
        serverSampleChecks: false,
        // Sample cases only, and hidden ones as a count. The teacher surface
        // reuses the student shape precisely so it cannot become the one place
        // a hidden expectation leaks.
        sampleTestCases: (exercise.submissionPolicy === "PRACTICE_ONLY" ? [] : exercise.testCases)
          .filter((testCase) => testCase.visibility === "SAMPLE")
          .map((testCase) => ({
            position: testCase.position,
            input: testCase.input,
            expectedOutput: testCase.expectedOutput,
            comparator: testCase.comparator,
          })),
        // A teacher asks the assistant nothing on a student's behalf.
        aiAssistant: false,
        hints: exercise.hints.map((hint) => ({
          position: hint.position,
          content: hint.content,
        })),
        hiddenTestCaseCount: (exercise.submissionPolicy === "PRACTICE_ONLY" ? [] : exercise.testCases).filter(
          (testCase) => testCase.visibility === "HIDDEN",
        ).length,
      },
    };
  }
}

const feedbackSelection = {
  id: true,
  classId: true,
  teacherMembershipRef: true,
  // The author's name, through the membership rather than stored on the note:
  // a teacher who changes their display name changes it on past notes too.
  teacherMembership: { select: { user: { select: { displayName: true } } } },
  studentMembershipRef: true,
  materialId: true,
  body: true,
  createdAt: true,
  updatedAt: true,
  readAt: true,
} as const;

/**
 * Derived from the selection rather than restated.
 *
 * A hand-written copy drifts the moment a field is added to `feedbackSelection`
 * — and it drifts into a type error somewhere unrelated, which is exactly what
 * happened the first time the author's name was selected here.
 */
type FeedbackRow = Prisma.TeacherFeedbackGetPayload<{
  select: typeof feedbackSelection;
}>;

/**
 * Collapses stored rows to the note each teacher currently has standing.
 *
 * A teacher now writes one note per student per exercise and rewrites it in
 * place, but rows written before that are still in the table. Rather than
 * delete them, the newest row per author wins and the superseded ones simply
 * stop being returned — the history stays on disk, and nobody is shown a
 * transcript of every time a sentence was reworded.
 *
 * Rows arrive newest-first, so the first sighting of an author is their
 * current note.
 */
function currentNotes(
  rows: readonly FeedbackRow[],
  limit: number,
): { feedback: MonitoringFeedback[]; nextBefore: string | null } {
  const seenAuthors = new Set<string>();
  const current: MonitoringFeedback[] = [];

  for (const row of rows) {
    // Keyed on author *and* exercise: one teacher legitimately has a separate
    // note on every exercise the student is working through.
    const author = `${row.teacherMembershipRef}:${row.materialId ?? ""}`;
    if (seenAuthors.has(author)) continue;
    seenAuthors.add(author);
    current.push({
      id: row.id,
      classId: row.classId,
      teacherMembershipRef: row.teacherMembershipRef,
      // Named: a written note is attributable, unlike the live indicator.
      teacherName: row.teacherMembership?.user.displayName ?? null,
      studentMembershipRef: row.studentMembershipRef,
      materialId: row.materialId,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      readAt: row.readAt?.toISOString() ?? null,
    });
    if (current.length === limit) break;
  }

  // Always null: the result is bounded by how many teachers have written, not
  // by how much they have written, so there is no second page to fetch.
  return { feedback: current, nextBefore: null };
}
