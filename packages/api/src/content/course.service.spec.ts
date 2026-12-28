import { taughtMaterialWhere } from "../classes/assigned-course-access.js";
import { describe, expect, it, vi } from "vitest";

import type { SupabaseIdentity } from "../auth/auth.types.js";
import type { AcademyAccessService } from "../authorization/academy-access.service.js";
import type { PrismaService } from "../database/prisma.service.js";
import type { AuditService } from "../academies/audit.service.js";
import { CourseService, toCourseSummary } from "./course.service.js";

const identity: SupabaseIdentity = {
  authUserId: "10000000-0000-4000-8000-000000000001",
  email: "lead@example.com",
  emailIsPlaceholder: false,
  emailVerified: true,
  username: null,
  displayName: "Team Lead",
  avatarUrl: null,
  provider: null,
  requestedAcademyId: null,
};

const academyId = "20000000-0000-4000-8000-000000000001";
const actorUserId = "30000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-03T00:00:00.000Z");

function courseRecord() {
  return {
    id: "40000000-0000-4000-8000-000000000001",
    academyId,
    title: "Python Foundations",
    description: "Learn Python",
    isVisible: false,
    language: "PYTHON" as const,
    createdAt: now,
    updatedAt: now,
    modules: [
      {
        id: "50000000-0000-4000-8000-000000000001",
        isVisible: true,
        lectures: [
          {
            id: "60000000-0000-4000-8000-000000000001",
            isVisible: true,
            // One of the two is hidden, so the two counts differ and the test
            // below cannot pass by reading the same number twice.
            materials: [{ isVisible: true }, { isVisible: false }],
          },
        ],
      },
    ],
  };
}

function createService(options?: { duplicate?: boolean }) {
  const created = courseRecord();
  const transaction = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(0),
    programmingExercise: { findMany: vi.fn().mockResolvedValue([]) },
    course: {
      create: vi.fn().mockResolvedValue(created),
    },
  };
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: created.id, ...toCourseSummary(created).content }]),
    course: {
      findFirst: vi.fn().mockResolvedValue(
        options?.duplicate ? { id: "duplicate-course" } : null,
      ),
      findMany: vi.fn().mockResolvedValue([created]),
    },
    $transaction: vi.fn(
      async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    ),
  } as unknown as PrismaService;
  const access = {
    requirePermission: vi.fn().mockResolvedValue({
      userId: actorUserId,
      academyId,
      role: "TEAM_LEAD",
    }),
  } as unknown as AcademyAccessService;
  const audit = {
    write: vi.fn().mockResolvedValue({ id: "audit-id" }),
  } as unknown as AuditService;

  return {
    access,
    audit,
    prisma,
    service: new CourseService(
      prisma,
      access,
      audit,
      { revokeClass: vi.fn().mockResolvedValue(undefined) } as never,
    ),
    transaction,
  };
}

describe("CourseService", () => {
  it("creates a visible course that can be edited immediately", async () => {
    const { access, audit, service, transaction } = createService();

    const result = await service.create(identity, {
      academyId,
      title: "  Python Foundations ",
      description: " Learn Python ",
    });

    expect(access.requirePermission).toHaveBeenCalledWith(
      identity.authUserId,
      academyId,
      "curriculum.manage",
    );
    expect(transaction.course.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          academyId,
          title: "Python Foundations",
          description: "Learn Python",
          isVisible: true,
          createdByUserId: actorUserId,
        }),
      }),
    );
    expect(audit.write).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        action: "content.course.created",
        academyId,
        actorUserId,
      }),
    );
    expect(result.id).toBe("40000000-0000-4000-8000-000000000001");
  });

  it("creates a course in its chosen language, Python when none is chosen", async () => {
    const { service, transaction } = createService();
    await service.create(identity, { academyId, title: "C Basics", description: "", language: "C_CPP" });
    expect(transaction.course.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ language: "C_CPP" }) }),
    );
    await service.create(identity, { academyId, title: "Python Basics", description: "" });
    expect(transaction.course.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ language: "PYTHON" }) }),
    );
  });

  it("rejects a case-insensitive title conflict", async () => {
    const { service, transaction } = createService({ duplicate: true });

    await expect(
      service.create(identity, {
        academyId,
        title: "python foundations",
        description: "",
      }),
    ).rejects.toMatchObject({ code: "COURSE_TITLE_CONFLICT" });
    expect(transaction.course.create).not.toHaveBeenCalled();
  });

  it("scopes course lists to the requested academy", async () => {
    const { access, prisma, service } = createService();

    const result = await service.list(identity, academyId);

    expect(access.requirePermission).toHaveBeenCalledWith(
      identity.authUserId,
      academyId,
      "curriculum.review",
    );
    expect(prisma.course.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { academyId } }),
    );
    expect(result.courses[0]).toEqual(toCourseSummary(courseRecord()));
  });

  it("summarizes the one live curriculum tree", () => {
    expect(toCourseSummary(courseRecord())).toMatchObject({
      isVisible: false,
      content: { modules: 1, lectures: 1, exercises: 2, visibleExercises: 1 },
    });
  });

  it("counts no problem as reachable once an ancestor is hidden", () => {
    const record = courseRecord();
    record.modules[0]!.isVisible = false;

    expect(toCourseSummary(record).content).toMatchObject({
      exercises: 2,
      visibleExercises: 0,
    });
  });
});

const courseId = "40000000-0000-4000-8000-000000000001";
const moduleId = "50000000-0000-4000-8000-000000000001";
const lectureId = "60000000-0000-4000-8000-000000000001";
const materialId = "70000000-0000-4000-8000-000000000001";

function createHierarchyService() {
  const module = {
    id: moduleId,
    courseId,
    externalKey: "MODULE-1",
    title: "Basics",
    description: "",
    position: 1,
    isVisible: false,
  };
  const lecture = {
    id: lectureId,
    courseModuleId: moduleId,
    externalKey: "LECTURE-1",
    title: "Variables",
    description: "",
    position: 1,
    isVisible: false,
  };
  const transaction = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(0),
    programmingExercise: { findMany: vi.fn().mockResolvedValue([]) },
    courseModule: { update: vi.fn().mockResolvedValue(module) },
    lecture: { update: vi.fn().mockResolvedValue(lecture) },
    course: {
      update: vi.fn().mockResolvedValue({ contentRevision: 2 }),
    },
  };
  const prisma = {
    courseModule: { findFirst: vi.fn().mockResolvedValue(module) },
    lecture: { findFirst: vi.fn().mockResolvedValue(lecture) },
    $transaction: vi.fn(
      async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    ),
  } as unknown as PrismaService;
  const service = new CourseService(
    prisma,
    {
      requirePermission: vi.fn().mockResolvedValue({
        userId: actorUserId,
        academyId,
        role: "TEAM_LEAD",
      }),
    } as unknown as AcademyAccessService,
    { write: vi.fn().mockResolvedValue({ id: "audit-id" }) } as unknown as AuditService,
    { revokeClass: vi.fn().mockResolvedValue(undefined) } as never,
  );
  Object.defineProperty(service, "currentTree", {
    value: vi.fn().mockResolvedValue({}),
  });
  return { service, transaction };
}

describe("CourseService hierarchy revisions", () => {
  it("bumps the course revision when a module changes", async () => {
    const { service, transaction } = createHierarchyService();

    await service.updateModule(identity, {
      academyId,
      courseId,
      moduleId,
      title: "Updated basics",
    });

    expect(transaction.course.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: courseId },
        data: { contentRevision: { increment: 1 } },
      }),
    );
  });

  it("bumps the course revision when a lecture changes", async () => {
    const { service, transaction } = createHierarchyService();

    await service.updateLecture(identity, {
      academyId,
      courseId,
      lectureId,
      title: "Updated variables",
    });

    expect(transaction.course.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: courseId },
        data: { contentRevision: { increment: 1 } },
      }),
    );
  });

  /**
   * `contentRevision` answers *the content changed*, and two callers depend on
   * that meaning: the import session's staleness check, and the library's
   * "customized" axis. Showing or hiding a row changes who may read the course,
   * never what it says — and bumping here made every adopted course read as
   * customized the moment its Team Lead switched a module on.
   */
  it("leaves the revision alone when only visibility moves", async () => {
    const { service, transaction } = createHierarchyService();

    await service.updateModule(identity, {
      academyId,
      courseId,
      moduleId,
      isVisible: true,
    });
    await service.updateLecture(identity, {
      academyId,
      courseId,
      lectureId,
      isVisible: true,
    });

    expect(transaction.course.update).not.toHaveBeenCalled();
  });
});

const legacyCase = {
  comparator: "STDOUT" as const,
  weight: 1,
  timeLimitMsOverride: null,
  softTimeLimitMs: null,
  softPenalty: null,
  label: null,
};

const legacyGrading = {
  mode: "LEGACY_STDIO" as const, inputPromptPolicy: "INCLUDE" as const,
  totalTimeLimitMs: null,
  comparatorTimeLimitMs: null,
  materialMaximumHundredths: null,
  materialScorePolicy: null,
};

const weightedGrading = {
  mode: "ELICE_STDIO" as const, inputPromptPolicy: "INCLUDE" as const,
  totalTimeLimitMs: 60_000,
  comparatorTimeLimitMs: 100,
  materialMaximumHundredths: 10_000,
  materialScorePolicy: "PROPORTIONAL" as const,
};

function exerciseRecord() {
  return {
    id: materialId,
    lectureId,
    type: "PROGRAMMING_EXERCISE",
    title: "Sum two numbers",
    position: 1,
    isRequired: true,
    isVisible: true,
    createdAt: now,
    updatedAt: now,
    lecture: {
      id: lectureId,
      title: "Addition",
      courseModule: {
        id: moduleId,
        title: "Basics",
        course: { id: courseId, title: "Python Foundations" },
      },
    },
    programmingExercise: {
      materialId,
      externalKey: "sum-two",
      legacyProblemNo: null,
      difficulty: "EASY",
      description: "<p>Add the values.</p>",
      inputFormat: "Two integers",
      outputFormat: "One integer",
      constraints: "",
      starterCode: "",
      solutions: [{ title: null, code: "a, b = map(int, input().split())\nprint(a + b)\n" }],
      language: "PYTHON",
      timeLimitMs: 3_000,
      memoryLimitMb: 256,
      aiFeedbackEnabled: false,
      gradingRevision: 1,
      gradingMode: "LEGACY_STDIO",
      inputPromptPolicy: "INCLUDE",
      gradingSemanticVersion: "legacy-v1",
      totalTimeLimitMs: null,
      comparatorTimeLimitMs: null,
      continuationPolicy: "LEGACY_STOP_ON_RESOURCE",
      exitStatusPolicy: "FAIL_ON_RUNTIME_ERROR",
      materialMaximumHundredths: null,
      materialScorePolicy: null,
      feedbackPolicy: null,
      createdAt: now,
      updatedAt: now,
      testCases: [
        {
          id: "80000000-0000-4000-8000-000000000001",
          exerciseMaterialId: materialId,
          position: 1,
          input: "1 2",
          expectedOutput: "3",
          visibility: "SAMPLE",
          ...legacyCase,
          createdAt: now,
          updatedAt: now,
        },
      ],
      hints: [],
    },
  };
}

const exerciseInput = {
  academyId,
  courseId,
  lectureId,
  materialId,
  expectedUpdatedAt: now.toISOString(),
  title: "Sum two numbers",
  difficulty: "EASY" as const,
  description: "<p>Add the values.</p>",
  inputFormat: "Two integers",
  outputFormat: "One integer",
  constraints: "",
  starterCode: "",
  solutions: [{ title: null, code: "a, b = map(int, input().split())\nprint(a + b)\n" }],
  aiFeedbackEnabled: false,
  isVisible: true,
  testCases: [
    {
      input: "1 2",
      expectedOutput: "3",
      visibility: "SAMPLE" as const,
      ...legacyCase,
    },
  ],
  grading: legacyGrading,
  hints: [],
};

function createExerciseService() {
  const current = exerciseRecord();
  const updated = exerciseRecord();
  const transaction = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    // Queues the AI teacher's learning in the same transaction (the campus courses design, §5).
    $executeRaw: vi.fn().mockResolvedValue(0),

    programmingExerciseSolution: { deleteMany: vi.fn(), createMany: vi.fn() },
    programmingExercise: {
      update: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue(current.programmingExercise),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    material: {
      update: vi.fn().mockResolvedValue({}),
      findUniqueOrThrow: vi.fn().mockResolvedValue(updated),
    },
    exerciseTestCase: {
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    exerciseHint: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    studentExerciseProgress: {
      updateMany: vi.fn().mockResolvedValue({ count: 4 }),
    },
    // §9.2 — every content mutation bumps the course's content revision in the
    // same transaction, so an import preview taken beforehand is refused.
    course: {
      update: vi.fn().mockResolvedValue({ contentRevision: 2 }),
    },
  };
  const prisma = {
    material: { findFirst: vi.fn().mockResolvedValue(current) },
    submission: { count: vi.fn().mockResolvedValue(0) },
    $transaction: vi.fn(
      async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    ),
  } as unknown as PrismaService;
  const access = {
    requirePermission: vi.fn().mockResolvedValue({
      userId: actorUserId,
      academyId,
      role: "TEAM_LEAD",
    }),
  } as unknown as AcademyAccessService;
  const audit = {
    write: vi.fn().mockResolvedValue({ id: "audit-id" }),
  } as unknown as AuditService;
  return {
    service: new CourseService(
      prisma,
      access,
      audit,
      { revokeClass: vi.fn().mockResolvedValue(undefined) } as never,
    ),
    prisma,
    access,
    audit,
    transaction,
  };
}

describe("CourseService direct problem editing", () => {
  it("rejects an Arduino PDF reference in a test even with manual grading", async () => {
    const { service, prisma } = createExerciseService();
    const current = exerciseRecord();
    Object.assign(current.lecture, { kind: "TEST" });
    Object.assign(current.lecture.courseModule.course, { language: "ARDUINO" });
    current.programmingExercise.language = "ARDUINO";
    vi.mocked(prisma.material.findFirst).mockResolvedValueOnce(current as never);
    vi.stubEnv("ARDUINO_AUTHORING_ACADEMIES", academyId);
    try {
      await expect(service.updateExercise(identity, {
        ...exerciseInput, submissionPolicy: "MANUAL_REVIEW", testCases: [], solutions: [],
        referencePdfMaterialId: "40000000-0000-4000-8000-000000000001",
      })).rejects.toMatchObject({ code: "PDF_REFERENCE_INVALID" });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reads a solution through review permission without granting editing", async () => {
    const { service, access } = createExerciseService();

    await expect(
      service.getExerciseSolution(identity, {
        academyId,
        courseId,
        lectureId,
        materialId,
      }),
    ).resolves.toEqual({
      materialId,
      solutions: [{ title: null, code: "a, b = map(int, input().split())\nprint(a + b)\n" }],
    });
    expect(access.requirePermission).toHaveBeenCalledWith(
      identity.authUserId,
      academyId,
      "curriculum.review",
    );
  });

  it("checks teacher assignment and the academy before reading private solutions", async () => {
    const { service, access, prisma } = createExerciseService();
    vi.mocked(access.requirePermission).mockResolvedValue({ userId: actorUserId, role: "TEACHER", roles: ["TEACHER"] } as never);
    await service.getExerciseSolution(identity, { academyId, courseId, lectureId, materialId });
    expect(prisma.material.findFirst).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({ id: materialId, AND: expect.arrayContaining([
        { lecture: { courseModule: { course: { id: courseId, academyId } } } },
        taughtMaterialWhere(academyId, actorUserId),
        expect.objectContaining({ isVisible: true }),
      ]) }),
    }));
  });

  it("refuses solutions when the scoped material is unavailable", async () => {
    const { service, prisma } = createExerciseService();
    vi.mocked(prisma.material.findFirst).mockResolvedValueOnce(null);
    await expect(service.getExerciseSolution(identity, { academyId, courseId, lectureId, materialId })).rejects.toThrow();
    expect(prisma.material.findFirst).toHaveBeenCalledTimes(1);
  });

  it("changes prompt policy as a new grading revision and audits it", async () => {
    const { service, transaction, audit } = createExerciseService();
    const updated = exerciseRecord();
    updated.programmingExercise.inputPromptPolicy = "IGNORE";
    updated.programmingExercise.gradingSemanticVersion = "legacy-v2";
    updated.programmingExercise.gradingRevision = 2;
    transaction.material.findUniqueOrThrow.mockResolvedValue(updated);
    await service.updateExercise(identity, { ...exerciseInput,
      grading: { ...exerciseInput.grading, inputPromptPolicy: "IGNORE" } });
    expect(transaction.programmingExercise.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ inputPromptPolicy: "IGNORE", gradingSemanticVersion: "legacy-v2", gradingRevision: 2 }),
    }));
    expect(audit.write).toHaveBeenCalledWith(transaction, expect.objectContaining({
      after: expect.objectContaining({ inputPromptPolicy: "IGNORE", gradingChanged: true }),
    }));
  });

  it("bumps the course content revision so an open import preview goes stale", async () => {
    const { service, transaction } = createExerciseService();

    await service.updateExercise(identity, { ...exerciseInput });

    // §9.2 — `updatedAt` on the course row does not move when a test case four
    // levels down changes, which is exactly the edit an import preview must not
    // survive. The counter is bumped inside the same transaction as the write.
    expect(transaction.course.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { contentRevision: { increment: 1 } },
      }),
    );
  });

  it("increments the grading revision and resets current progress", async () => {
    const { service, transaction, audit } = createExerciseService();

    await service.updateExercise(identity, {
      ...exerciseInput,
      testCases: [
        {
          input: "2 2",
          expectedOutput: "4",
          visibility: "SAMPLE",
          ...legacyCase,
        },
      ],
    });

    expect(transaction.programmingExercise.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ gradingRevision: 2 }),
      }),
    );
    expect(transaction.studentExerciseProgress.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { materialId },
        data: expect.objectContaining({
          status: "NOT_STARTED",
          gradingRevision: 2,
          bestScore: 0,
          attemptCount: 0,
        }),
      }),
    );
    expect(audit.write).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        after: expect.objectContaining({
          gradingChanged: true,
          progressResetCount: 4,
        }),
      }),
    );
  });

  it("does not reset progress for presentation-only changes", async () => {
    const { service, transaction } = createExerciseService();

    await service.updateExercise(identity, {
      ...exerciseInput,
      title: "A clearer title",
      description: "<p>A clearer explanation.</p>",
    });

    expect(transaction.programmingExercise.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ gradingRevision: 2 }),
      }),
    );
    expect(transaction.studentExerciseProgress.updateMany).not.toHaveBeenCalled();
  });

  it("stores a changed model solution without changing the grading revision", async () => {
    const { service, transaction } = createExerciseService();

    await service.updateExercise(identity, {
      ...exerciseInput,
      solutions: [{ title: null, code: "print(sum(map(int, input().split())))\n" }],
    });

    // A new solution gets a fresh library-sync identity (item-keys.ts).
    expect(transaction.programmingExerciseSolution.createMany).toHaveBeenCalledWith({data: [{ materialId, position: 0, title: null, code: "print(sum(map(int, input().split())))\n", syncKey: expect.any(String) }]});
    expect(transaction.programmingExercise.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ gradingRevision: 2 }),
      }),
    );
    expect(transaction.studentExerciseProgress.updateMany).not.toHaveBeenCalled();
  });

  describe("grading profile", () => {
    const weightedCases = [30, 30, 40].map((weight, index) => ({
      input: `${index} ${index}`,
      expectedOutput: String(index * 2),
      visibility: index === 0 ? ("SAMPLE" as const) : ("HIDDEN" as const),
      ...legacyCase,
      weight,
    }));

    it("stores every case setting and the profile, instead of dropping them", async () => {
      // The finding: comparator, weight and limits were accepted by the
      // contract and never written, so a 30/30/40 problem saved as 1/1/1.
      const { service, transaction } = createExerciseService();

      await service.updateExercise(identity, {
        ...exerciseInput,
        grading: weightedGrading,
        testCases: [
          { ...weightedCases[0]!, comparator: "STDOUT_REGEX", label: "shape" },
          { ...weightedCases[1]!, timeLimitMsOverride: 2_000 },
          { ...weightedCases[2]!, softTimeLimitMs: 500, softPenalty: 10 },
        ],
      });

      expect(transaction.exerciseTestCase.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            weight: 30,
            comparator: "STDOUT_REGEX",
            label: "shape",
          }),
          expect.objectContaining({ weight: 30, timeLimitMsOverride: 2_000 }),
          expect.objectContaining({
            weight: 40,
            softTimeLimitMs: 500,
            softPenalty: 10,
          }),
        ],
      });
      expect(transaction.programmingExercise.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            gradingRevision: 2,
            gradingMode: "ELICE_STDIO",
            gradingSemanticVersion: "elice-v1",
            continuationPolicy: "CONTINUE_WITHIN_BUDGET",
            totalTimeLimitMs: 60_000,
            comparatorTimeLimitMs: 100,
            materialMaximumHundredths: 10_000,
            materialScorePolicy: "PROPORTIONAL",
          }),
        }),
      );
    });

    it("treats a changed weight alone as a grading change", async () => {
      const { service, transaction } = createExerciseService();

      await service.updateExercise(identity, {
        ...exerciseInput,
        grading: weightedGrading,
        testCases: [{ ...exerciseInput.testCases[0]!, weight: 5 }],
      });

      expect(transaction.programmingExercise.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ gradingRevision: 2 }),
        }),
      );
      expect(transaction.studentExerciseProgress.updateMany).toHaveBeenCalled();
    });

    it("does not reset progress for a relabelled case", async () => {
      const { service, transaction } = createExerciseService();

      await service.updateExercise(identity, {
        ...exerciseInput,
        testCases: [{ ...exerciseInput.testCases[0]!, label: "Adds two numbers" }],
      });

      expect(transaction.studentExerciseProgress.updateMany).not.toHaveBeenCalled();
      expect(transaction.exerciseTestCase.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ label: "Adds two numbers" })],
      });
    });

    it("refuses a legacy exercise carrying a weight rather than saving it unused", async () => {
      const { service, transaction } = createExerciseService();

      await expect(
        service.updateExercise(identity, {
          ...exerciseInput,
          testCases: [{ ...exerciseInput.testCases[0]!, weight: 30 }],
        }),
      ).rejects.toMatchObject({ code: "EXERCISE_VALIDATION_FAILED" });
      expect(transaction.exerciseTestCase.createMany).not.toHaveBeenCalled();
    });

    it("refuses a soft limit at or above the exercise's own hard limit", async () => {
      // The contract checks against the authoring default; the service checks
      // against the limit this exercise really has.
      const { service } = createExerciseService();

      await expect(
        service.updateExercise(identity, {
          ...exerciseInput,
          grading: weightedGrading,
          testCases: [
            { ...exerciseInput.testCases[0]!, softTimeLimitMs: 3_000, softPenalty: 1 },
          ],
        }),
      ).rejects.toMatchObject({ code: "EXERCISE_VALIDATION_FAILED" });
    });
  });

});

/**
 * The one write that makes a complete course teachable.
 *
 * Its shape is the point: three `updateMany` calls scoped by the course, not a
 * walk. A course adopted from the library or filled by the workbook importer is
 * several hundred rows, and the per-row toggles are why those courses sat
 * published and empty.
 */
function createBulkVisibilityService() {
  const revocation = { revokeClass: vi.fn().mockResolvedValue(undefined) };
  const audit = { write: vi.fn().mockResolvedValue({ id: "audit-id" }) };
  const transaction = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(0),
    programmingExercise: { findMany: vi.fn().mockResolvedValue([]) },
    courseModule: { updateMany: vi.fn().mockResolvedValue({ count: 3 }) },
    lecture: { updateMany: vi.fn().mockResolvedValue({ count: 11 }) },
    material: { updateMany: vi.fn().mockResolvedValue({ count: 96 }) },
    course: { update: vi.fn().mockResolvedValue({ contentRevision: 2 }) },
  };
  const requirePermission = vi.fn().mockResolvedValue({
    userId: actorUserId,
    academyId,
    role: "TEAM_LEAD",
  });
  const prisma = {
    course: { findFirst: vi.fn().mockResolvedValue({ id: courseId, title: "C" }) },
    classCourse: { findMany: vi.fn().mockResolvedValue([{ classId: "class-1" }]) },
    $transaction: vi.fn(
      async (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    ),
  } as unknown as PrismaService;
  const service = new CourseService(
    prisma,
    { requirePermission } as unknown as AcademyAccessService,
    audit as unknown as AuditService,
    revocation as never,
  );
  Object.defineProperty(service, "currentTree", {
    value: vi.fn().mockResolvedValue({}),
  });
  return { service, transaction, audit, revocation, requirePermission };
}

describe("CourseService.setContentVisibility", () => {
  it("shows every level under the course in one transaction", async () => {
    const { service, transaction } = createBulkVisibilityService();

    await service.setContentVisibility(identity, {
      academyId,
      courseId,
      isVisible: true,
    });

    expect(transaction.courseModule.updateMany).toHaveBeenCalledWith({
      where: { courseId },
      data: { isVisible: true },
    });
    expect(transaction.lecture.updateMany).toHaveBeenCalledWith({
      where: { courseModule: { courseId } },
      data: { isVisible: true },
    });
    expect(transaction.material.updateMany).toHaveBeenCalledWith({
      where: { lecture: { courseModule: { courseId } } },
      data: { isVisible: true },
    });
  });

  it("takes the same permission every other visibility write takes", async () => {
    const { service, requirePermission } = createBulkVisibilityService();

    await service.setContentVisibility(identity, {
      academyId,
      courseId,
      isVisible: true,
    });

    expect(requirePermission).toHaveBeenCalledWith(
      identity.authUserId,
      academyId,
      "curriculum.manage",
    );
  });

  it("records how much of the curriculum moved, not merely that it did", async () => {
    const { service, audit } = createBulkVisibilityService();

    await service.setContentVisibility(identity, {
      academyId,
      courseId,
      isVisible: false,
    });

    expect(audit.write).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "content.course.content_visibility_changed",
        after: {
          isVisible: false,
          modules: 3,
          lectures: 11,
          materials: 96,
        },
      }),
    );
  });

  /** Hiding can pull a problem out from under a lesson in progress. */
  it("revokes monitoring when hiding, and not when showing", async () => {
    const hiding = createBulkVisibilityService();
    await hiding.service.setContentVisibility(identity, {
      academyId,
      courseId,
      isVisible: false,
    });
    expect(hiding.revocation.revokeClass).toHaveBeenCalledWith(
      "class-1",
      "MATERIAL_UNAVAILABLE",
    );

    const showing = createBulkVisibilityService();
    await showing.service.setContentVisibility(identity, {
      academyId,
      courseId,
      isVisible: true,
    });
    expect(showing.revocation.revokeClass).not.toHaveBeenCalled();
  });

  it("does not move the content revision", async () => {
    const { service, transaction } = createBulkVisibilityService();

    await service.setContentVisibility(identity, {
      academyId,
      courseId,
      isVisible: true,
    });

    expect(transaction.course.update).not.toHaveBeenCalled();
  });
});


it("policy changes retain solved aggregates and stored semantic versions", async () => {
  const { service, transaction } = createExerciseService();
  await service.updateExercise(identity, { ...exerciseInput, submissionPolicy: "PRACTICE_ONLY" });
  const data = transaction.programmingExercise.updateMany.mock.calls[0]![0].data;
  expect(data).toMatchObject({ submissionPolicy: "PRACTICE_ONLY", gradingRevision: 2 });
  expect(data).not.toHaveProperty("gradingSemanticVersion");
  expect(transaction.studentExerciseProgress.updateMany).toHaveBeenCalledWith({ where: { materialId, gradingRevision: 1 }, data: { gradingRevision: 2 } });
});
