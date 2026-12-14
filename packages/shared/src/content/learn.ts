import { AI_HELP_HISTORY_MAX, aiHelpHistoryItemSchema } from "./ai-help.js";
import { latestSubmissionSchema } from "./latest-submission.js";
import { manualAssessmentSettingsSchema, type MaterialType } from "./course.js";
import { submissionPolicySchema } from "./course.js";
import {videoMetadataSchema} from "./video.js";
import { publicQuizSchema } from "./quiz.js";
import { z } from "zod";
import { pdfMetadataSchema } from "./pdf.js";
import { learnerProjectSchema } from "./source-files.js";

import { memberAvatarUrlsShape } from "../profile/avatar.js";
import {
  caseComparatorSchema,
  courseLanguageSchema,
  exerciseDifficultySchema,
  exerciseLanguageSchema,
  inputPromptPolicySchema,
  programmingExerciseGradingModeSchema,
} from "./course.js";
import { submissionResultSchema } from "./submission.js";

/**
 * Student-facing content schemas.
 *
 * These are deliberately a separate shape from the authoring schemas in
 * `course.ts` rather than a subset of them. `programmingExerciseSchema` carries
 * `testCases[].expectedOutput` for every case including HIDDEN ones; nothing
 * here has a field capable of holding that. A student payload therefore cannot
 * leak a hidden expectation even if a service method selects too much — the
 * output schema has nowhere to put it.
 *
 * See §7.3 of the student learning experience design.
 */

const titleSchema = z.string().trim().min(1).max(200);
const descriptionSchema = z.string().trim().max(10_000);
const positionSchema = z.number().int().positive();

/**
 * `SOLVED` is unreachable until server grading lands, but it is defined now so
 * the client renders three states from the start and needs no change later.
 */
export const exerciseProgressStatuses = [
  "NOT_STARTED",
  "IN_PROGRESS",
  "SOLVED",
] as const;
export const exerciseProgressStatusSchema = z.enum(exerciseProgressStatuses);
export type ExerciseProgressStatus = z.infer<
  typeof exerciseProgressStatusSchema
>;

/** Only ever built from a SAMPLE case. Hidden cases are counted, never listed. */
export const learnSampleTestCaseSchema = z.object({
  position: positionSchema,
  input: z.string(),
  /** For a pattern rule this is the pattern, which is why `comparator` rides along. */
  expectedOutput: z.string(),
  /**
   * How this sample is judged on submit. A sample is public by the author's
   * choice, so its rule is too; a hidden case's never leaves the server.
   */
  comparator: caseComparatorSchema.default("STDOUT"),
});
export type LearnSampleTestCase = z.infer<typeof learnSampleTestCaseSchema>;

export const learnHintSchema = z.object({
  position: positionSchema,
  content: z.string(),
});
export type LearnHint = z.infer<typeof learnHintSchema>;

export const learnExerciseSummarySchema = z.object({
  manualAssessment: manualAssessmentSettingsSchema.optional(),
  submissionPolicy: submissionPolicySchema.optional(),
  hasReferencePdf: z.boolean().optional(),
  materialId: z.uuid(),
  title: titleSchema,
  position: positionSchema,
  difficulty: exerciseDifficultySchema,
  status: exerciseProgressStatusSchema,
  /** Highest ever earned, 0-100. A student stuck at 60 can find it again. */
  bestScore: z.number().int().min(0).max(100),
});
export type LearnExerciseSummary = z.infer<typeof learnExerciseSummarySchema>;

export const learnManualSummarySchema=z.object({materialId:z.uuid(),title:titleSchema,position:positionSchema,type:z.enum(['TURTLE_EXERCISE','WRITTEN_RESPONSE','MULTIPLE_CHOICE']),includeInScore:z.boolean(),status:exerciseProgressStatusSchema,pending:z.boolean(),scoreHundredths:z.number().int().nullable(),maximumHundredths:z.number().int().positive()});
export const learnLectureSchema = z.object({
  /** Set on a test (테스트): one outline item that opens the test card. */
  test: z.object({ itemCount: z.number().int().min(0) }).optional(),
  explanations: z.array(z.object({ materialId: z.uuid(), title: titleSchema, position: positionSchema, status: z.enum(["NOT_STARTED", "SOLVED"]).optional() })).optional(),
  id: z.uuid(),
  title: titleSchema,
  description: descriptionSchema,
  position: positionSchema,
  videos:z.array(z.object({materialId:z.uuid(),title:titleSchema,position:positionSchema,video:videoMetadataSchema,status:exerciseProgressStatusSchema})).optional(),
  exercises: z.array(learnExerciseSummarySchema),
  manualMaterials:z.array(learnManualSummarySchema).optional(),
  documents: z
    .array(
      z.object({
        materialId: z.uuid(),
        title: titleSchema,
        position: positionSchema,
        pdf: pdfMetadataSchema,
        status: z.enum(["NOT_STARTED", "SOLVED"]).optional(),
      }),
    )
    .optional(),
});

export const learnModuleSchema = z.object({
  id: z.uuid(),
  title: titleSchema,
  description: descriptionSchema,
  position: positionSchema,
  lectures: z.array(learnLectureSchema),
});

export const learnCourseProgressSchema = z.object({
  total: z.number().int().nonnegative(),
  started: z.number().int().nonnegative(),
  solved: z.number().int().nonnegative(),
});
export type LearnCourseProgress = z.infer<typeof learnCourseProgressSchema>;

export const manualGradeSummarySchema=z.object({maximumHundredths:z.number().int().nonnegative(),scoreHundredths:z.number().int().nonnegative(),reviewed:z.number().int().nonnegative(),pending:z.number().int().nonnegative()});
export const learnCourseSummarySchema = z.object({
  language: courseLanguageSchema.optional(),
  courseId: z.uuid(),
  title: titleSchema,
  description: descriptionSchema,
  manualAssessment:manualGradeSummarySchema.optional(),
  counts: z.object({
    modules: z.number().int().nonnegative(),
    lectures: z.number().int().nonnegative(),
    exercises: z.number().int().nonnegative(),
    explanations: z.number().int().nonnegative().optional(),
    documents: z.number().int().nonnegative().optional(),
  }),
  progress: learnCourseProgressSchema,
});
export type LearnCourseSummary = z.infer<typeof learnCourseSummarySchema>;

/* ------------------------------------------------------- student classes */

/**
 * A class as the student it delivers to may see it.
 *
 * Deliberately not a narrowed `ClassSummary`. The management shapes in
 * `classes/class.ts` carry the roster, membership ids, emails, statuses, and
 * timestamps a manager arranges a class with; a student surface has no
 * business holding any of them. Redeclaring the student view here means a
 * field added to the management schema later cannot reach a student, because
 * there is nowhere in these shapes to put it — the same structural guarantee
 * `learnExerciseSchema` gives against hidden test cases.
 *
 * `.strict()` is what makes that testable: an extra key is rejected at the
 * boundary rather than quietly stripped, so a service that selects too much
 * fails loudly instead of shipping.
 *
 * See §6 of the student class pages design.
 */
export const learnClassTeacherSchema = z
  .object({
    /**
     * The assigned teacher's own display name. Never an email, username, or
     * id: those identify an account, and a student is being told who teaches
     * them, not who to contact. An absent or blank name makes the whole
     * teacher `null` rather than producing an empty label.
     */
    displayName: z.string().trim().min(1).max(200),
    /**
     * The photo shown beside that name, as the same three links every other
     * member surface carries.
     *
     * Three rather than one pre-resolved URL because the fallback is a
     * read-time decision — see `memberAvatarUrlsSchema`. They are the only
     * addition this schema has ever taken beyond a name, and they are images
     * rather than identifiers: none of them can be used to reach the teacher,
     * which is the line §7.2 draws.
     */
    ...memberAvatarUrlsShape,
  })
  .strict();
export type LearnClassTeacher = z.infer<typeof learnClassTeacherSchema>;

export const learnClassSummarySchema = z
  .object({
    classId: z.uuid(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2_000),
    /** Aggregate only: classmates' identities never enter the student response. */
    studentCount: z.number().int().nonnegative().optional(),
    /** A class may run unassigned; the card says so rather than hiding it. */
    teacher: learnClassTeacherSchema.nullable(),
    /**
     * Courses this student can actually open through this class — assigned,
     * visible, and holding at least one visible exercise. Never the raw
     * assignment count, which would promise cards the detail page cannot show.
     */
    availableCourseCount: z.number().int().nonnegative(),
  })
  .strict();
export type LearnClassSummary = z.infer<typeof learnClassSummarySchema>;

export const learnClassDetailSchema = learnClassSummarySchema
  .extend({ courses: z.array(learnCourseSummarySchema) })
  .strict();
export type LearnClassDetail = z.infer<typeof learnClassDetailSchema>;

export const learningClassOptionSchema = z.object({
  classId: z.uuid(),
  name: z.string().trim().min(1).max(120),
});
export const learningClassContextSchema = z.object({
  classId: z.uuid().nullable(),
  /*
   * Empty for staff. A student always reaches a course through a class, but a
   * teacher or curriculum owner previewing the course they teach or wrote has
   * no enrollment to deliver against — see `learningScopeFor`. An empty list
   * means "no class context", which the outline renders as a preview rather
   * than as delivery.
   */
  classes: z.array(learningClassOptionSchema),
});
export type LearningClassContext = z.infer<typeof learningClassContextSchema>;

export const learnCourseOutlineSchema = z.object({
  course: z.object({
    id: z.uuid(),
    title: titleSchema,
    description: descriptionSchema,
    language: courseLanguageSchema.optional(),
  }),
  progress: learnCourseProgressSchema,
  manualAssessment:manualGradeSummarySchema.optional(),
  modules: z.array(learnModuleSchema),
});
export type LearnCourseOutline = z.infer<typeof learnCourseOutlineSchema>;
export const learnCourseOutlineResultSchema = learnCourseOutlineSchema.extend({
  classContext: learningClassContextSchema,
});
export type LearnCourseOutlineResult = z.infer<
  typeof learnCourseOutlineResultSchema
>;

/** Where an exercise sits, for the workspace header and back-navigation. */
export const learnExerciseRefSchema = z.object({
  materialId: z.uuid(),
  title: titleSchema,
  lectureId: z.uuid(),
});
export type LearnExerciseRef = z.infer<typeof learnExerciseRefSchema>;

export const learnExerciseSchema = z.object({
  submissionPolicy: submissionPolicySchema.optional(),
  manualAssessment: manualAssessmentSettingsSchema.optional(),
  submissionAvailability: z.enum(["READY", "PRACTICE_ONLY", "INVALID_GRADING"]).optional(),
  maximumPoints: z.number().nonnegative().optional(),
  hasReferencePdf: z.boolean().optional(),
  referencePdf: z.object({ materialId: z.uuid(), title: z.string(), revision: z.number().int().positive(), originalFilename: z.string(), pageCount: z.number().int().positive(), byteSize: z.number().int().positive() }).nullable().optional(),
  quiz: publicQuizSchema.nullable().optional(),
  materialId: z.uuid(),
  title: titleSchema,
  difficulty: exerciseDifficultySchema,
  language: exerciseLanguageSchema,
  description: z.string(),
  inputFormat: z.string(),
  outputFormat: z.string(),
  constraints: z.string(),
  /** One file's text, or for a multi-file exercise the visible files' bundle. */
  starterCode: z.string(),
  /**
   * A multi-file C/C++ exercise: its visible files' flags and the rules for the
   * learner's own files. Absent or null for a single file.
   */
  project: learnerProjectSchema.nullable().optional(),
  timeLimitMs: z.number().int().positive(),
  memoryLimitMb: z.number().int().positive(),
  /**
   * Which semantics the server grades under. Only legacy output comparison is
   * reproduced in the browser; for anything else a sample run shows what the
   * program printed and leaves the verdict to Submit, rather than judging it by
   * rules that differ from the server's.
   */
  gradingMode: programmingExerciseGradingModeSchema.default("LEGACY_STDIO"),
  inputPromptPolicy: inputPromptPolicySchema.default("INCLUDE"),
  /**
   * The grading revision this workspace was loaded at. A sample check names
   * it, and a mismatch means the case list may have moved: refresh first.
   */
  gradingRevision: z.number().int().positive().default(1),
  /**
   * Whether this problem's public samples run on the server: always for C and
   * C++, and where the academy has it on, for Python the browser cannot judge
   * (`comparesSampleLocally`). Off, they run in the browser.
   */
  serverSampleChecks: z.boolean().default(false),
  /**
   * Whether the AI assistant may explain this learner's failed submissions.
   * A convenience for what to draw: every request decides it again.
   */
  aiAssistant: z.boolean().default(false),
  sampleTestCases: z.array(learnSampleTestCaseSchema),
  hints: z.array(learnHintSchema),
  /** A count. The cases themselves never cross this boundary. */
  hiddenTestCaseCount: z.number().int().nonnegative(),
});
export type LearnExercise = z.infer<typeof learnExerciseSchema>;

export const learnExerciseWorkspaceSchema = z.object({
  latestSubmission: latestSubmissionSchema.nullable().optional(),
  latestResult: submissionResultSchema.nullable().optional(),
  breadcrumb: z.object({
    course: z.object({ id: z.uuid(), title: titleSchema }),
    module: z.object({ id: z.uuid(), title: titleSchema }),
    lecture: z.object({ id: z.uuid(), title: titleSchema }),
  }),
  exercise: learnExerciseSchema,
  neighbors: z.object({
    previous: learnExerciseRefSchema.nullable(),
    next: learnExerciseRefSchema.nullable(),
  }),
  draft: z.object({ code: z.string(), updatedAt: z.iso.datetime(), gradingRevision: z.number().int().optional() }).nullable(),
  status: exerciseProgressStatusSchema,
  /**
   * The student's own AI teacher answers on this problem, oldest first. Read
   * only where `exercise.aiAssistant` is on.
   */
  aiHelpHistory: z.array(aiHelpHistoryItemSchema).max(AI_HELP_HISTORY_MAX).optional(),
});
export type LearnExerciseWorkspace = z.infer<
  typeof learnExerciseWorkspaceSchema
>;

/* --------------------------------------------- curriculum navigator */

/**
 * Where the workspace currently is, as one line of context.
 *
 * The same four segments the fullscreen header prints — Course › Module ›
 * Lecture › Exercise — and the same four the gateway sends when a watched
 * student moves. Declared once so the header, the navigator, and the realtime
 * event cannot disagree about what a position is.
 */
export const navigatorPathSchema = z.object({
  course: z.object({ id: z.uuid(), title: titleSchema }),
  module: z.object({ id: z.uuid(), title: titleSchema }),
  lecture: z.object({ id: z.uuid(), title: titleSchema }),
  exercise: z.object({ materialId: z.uuid(), title: titleSchema }),
});
export type NavigatorPath = z.infer<typeof navigatorPathSchema>;

export const navigatorExerciseSchema = z.object({
  submissionPolicy: submissionPolicySchema.optional(),
  hasReferencePdf: z.boolean().optional(),
  materialId: z.uuid(),
  title: titleSchema,
  position: positionSchema,
  status: exerciseProgressStatusSchema,
  /** Null until the student has earned one, so 0 never reads as a grade. */
  bestScore: z.number().int().min(0).max(100).nullable(),
});
export type NavigatorExercise = z.infer<typeof navigatorExerciseSchema>;

export const navigatorLectureSchema = z.object({
  id: z.uuid(),
  title: titleSchema,
  position: positionSchema,
  exercises: z.array(navigatorExerciseSchema),
  videos:learnLectureSchema.shape.videos,
  explanations: learnLectureSchema.shape.explanations,
  documents: learnLectureSchema.shape.documents,
  manualMaterials:learnLectureSchema.shape.manualMaterials,
});

export const navigatorModuleSchema = z.object({
  id: z.uuid(),
  title: titleSchema,
  position: positionSchema,
  lectures: z.array(navigatorLectureSchema),
});

/**
 * One course, as the fullscreen navigator draws it.
 *
 * Deliberately a projection of `LearnCourseOutline` rather than a second
 * curriculum type: `toNavigatorContext` is the only thing that builds one, so
 * a change to ordering or progress semantics happens in one place and reaches
 * the outline page, both fullscreen panels, and previous/next together.
 */
export const workspaceNavigatorContextSchema = z.object({
  path: navigatorPathSchema,
  course: z.object({
    language: courseLanguageSchema.optional(),
    id: z.uuid(),
    title: titleSchema,
    progress: learnCourseProgressSchema,
    modules: z.array(navigatorModuleSchema),
  }),
});
export type WorkspaceNavigatorContext = z.infer<
  typeof workspaceNavigatorContextSchema
>;

/**
 * One historical attempt, opened in the ordinary editable workspace.
 *
 * The submitted code and the verdict it earned, and nothing else. There is no
 * field here for a grading input, so reopening an old attempt cannot disclose
 * more than the attempt itself already did — the `cases` are the same
 * student-safe shape the Result panel always renders.
 *
 * Immutable: a new submission inserts a new row and leaves this one alone.
 */
export const learnSelectedSubmissionSchema = z
  .object({
    submissionId: z.uuid(),
    code: z.string(),
    createdAt: z.iso.datetime(),
    result: submissionResultSchema,
  })
  .strict();
export type LearnSelectedSubmission = z.infer<
  typeof learnSelectedSubmissionSchema
>;

/**
 * The workspace and its course, in one authorized read.
 *
 * The initial fullscreen entry needs both; an in-place transition inside the
 * same course needs only the first, which is why they stay separable.
 */
export const workspaceAccessSchema = z.object({
  mode: z.enum(["student", "staff-practice"]),
  preview: z.boolean().optional(),
  canParticipateAsStudent: z.boolean().optional(),
  canPractice: z.boolean().optional(),
  canSubmit: z.boolean(), canAuthor: z.boolean(), canReview: z.boolean(),
  canViewSolutions: z.boolean(), canObserve: z.boolean(),
  canObserveAssignedStudents: z.boolean().optional(),
});
export type WorkspaceAccess = z.infer<typeof workspaceAccessSchema>;

export const learnExerciseBootstrapSchema = z.object({
  access: workspaceAccessSchema.optional(),
  workspace: learnExerciseWorkspaceSchema,
  navigator: workspaceNavigatorContextSchema,
  /**
   * Present only when the route asked for one and it resolved. A requested
   * submission that cannot be loaded leaves this absent rather than failing
   * the page — the ordinary workspace is still perfectly good.
   */
  selectedSubmission: learnSelectedSubmissionSchema.nullish(),
  classContext: learningClassContextSchema,
});
export type LearnExerciseBootstrap = z.infer<
  typeof learnExerciseBootstrapSchema
>;

export const learnDraftSummarySchema = z.object({
  materialId: z.uuid(),
  exerciseTitle: titleSchema,
  courseId: z.uuid(),
  courseTitle: titleSchema,
  lineCount: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
});
export type LearnDraftSummary = z.infer<typeof learnDraftSummarySchema>;

/* --------------------------------------------------------------- inputs */

export const learnAcademyInputSchema = z.object({ academyId: z.uuid() });

export const learnCourseInputSchema = learnAcademyInputSchema.extend({
  courseId: z.uuid(),
  preview: z.boolean().optional(),
  mode: z.enum(["student", "staff-practice"]).optional(),
  classId: z.uuid().optional(),
});

export const learnMaterialInputSchema = learnAcademyInputSchema.extend({
  materialId: z.uuid(),
});

export const learnClassMaterialInputSchema = learnMaterialInputSchema.extend({
  classId: z.uuid(),
});

export const learnClassInputSchema = learnAcademyInputSchema.extend({
  classId: z.uuid(),
});

/**
 * The workspace, optionally positioned on one of the student's own attempts.
 *
 * Optional rather than a second procedure: entry from Answer records is the
 * same authorized read as entry from My Courses, and splitting it would make
 * the historical path a route that could drift out of step with the ordinary
 * one's authorization.
 */
export const learnExerciseBootstrapInputSchema =
  learnMaterialInputSchema.extend({
    submissionId: z.uuid().optional(),
    mode: z.enum(["student", "staff-practice"]).optional(),
    preview: z.boolean().optional(),
    classId: z.uuid().optional(),
  });

/**
 * 256 KiB. Large enough that no realistic solution hits it, small enough that a
 * runaway client cannot post megabytes on every autosave.
 */
export const DRAFT_MAX_BYTES = 262_144;

export const saveDraftSchema = learnMaterialInputSchema.extend({
  code: z.string().max(DRAFT_MAX_BYTES),
  /**
   * The revision this buffer was edited from.
   *
   * Sent so the server can refuse a replacement written against a draft it has
   * since moved past — a second tab, another device, or a teacher's live edit.
   * Optional because a beacon fired by a closing tab cannot always say, and a
   * write is better than a refusal at that point.
   */
  baseUpdatedAt: z.iso.datetime().nullish(),
  preview: z.boolean().optional(),
  gradingRevision: z.number().int().positive().optional(),
});

/**
 * What became of a save.
 *
 * A refusal is reported rather than thrown: the caller still holds the text,
 * and the code the server has travels back with it so the disagreement can be
 * put in front of the student instead of one side of it being dropped.
 */
export const saveDraftResultSchema = z.object({
  outcome: z.enum(["SAVED", "CONFLICT"]),
  updatedAt: z.iso.datetime(),
  /** Present only on a conflict: what the server holds instead. */
  serverCode: z.string().nullable(),
});
export type SaveDraftResult = z.infer<typeof saveDraftResultSchema>;

/* ------------------------------------------------------------ pure logic */

type OrderedExercise = { materialId: string; title: string; lectureId: string };

/**
 * Flattens a published outline into the order a student walks it: modules by
 * position, then lectures, then exercises. Previous/Next in the workspace step
 * through this list, so it must match what the outline page renders.
 */
export function flattenOutlineExercises(
  modules: ReadonlyArray<{
    position: number;
    lectures: ReadonlyArray<{
      id: string;
      position: number;
      exercises: ReadonlyArray<{
        materialId: string;
        title: string;
        position: number;
      }>;
    }>;
  }>,
): OrderedExercise[] {
  return [...modules]
    .sort((left, right) => left.position - right.position)
    .flatMap((module) =>
      [...module.lectures]
        .sort((left, right) => left.position - right.position)
        .flatMap((lecture) =>
          [...lecture.exercises]
            .sort((left, right) => left.position - right.position)
            .map((exercise) => ({
              materialId: exercise.materialId,
              title: exercise.title,
              lectureId: lecture.id,
            })),
        ),
    );
}

/**
 * Neighbours cross lecture and module boundaries — reaching the end of a
 * lecture continues into the next one rather than dead-ending.
 */
export function resolveExerciseNeighbors(
  ordered: ReadonlyArray<OrderedExercise>,
  materialId: string,
): { previous: LearnExerciseRef | null; next: LearnExerciseRef | null } {
  const index = ordered.findIndex((item) => item.materialId === materialId);
  if (index < 0) return { previous: null, next: null };
  return {
    previous: ordered[index - 1] ?? null,
    next: ordered[index + 1] ?? null,
  };
}

/**
 * The outline as one course the navigator can draw, positioned at a material.
 *
 * Returns `null` when the material is not a visible learning material of
 * this course. That is not an error shape — it is how a caller learns that a
 * remembered id no longer belongs here, and it is the only way this function
 * refuses.
 */
export function toNavigatorContext(
  outline: LearnCourseOutline,
  materialId: string,
): WorkspaceNavigatorContext | null {
  const path = navigatorPathFor(outline, materialId);
  if (!path) return null;

  return {
    path,
    course: {
      id: outline.course.id,
      title: outline.course.title,
      ...(outline.course.language ? { language: outline.course.language } : {}),
      progress: outline.progress,
      modules: orderedModules(outline.modules).map((courseModule) => ({
        id: courseModule.id,
        title: courseModule.title,
        position: courseModule.position,
        lectures: orderedLectures(courseModule.lectures).map((lecture) => ({
          id: lecture.id,
          title: lecture.title,
          position: lecture.position,
          videos:lecture.videos,
          explanations: lecture.explanations,
          documents: lecture.documents,
          manualMaterials:lecture.manualMaterials,
          exercises: orderedExercises(lecture.exercises).map((exercise) => ({
            submissionPolicy: exercise.submissionPolicy,
            hasReferencePdf: exercise.hasReferencePdf,
            materialId: exercise.materialId,
            title: exercise.title,
            position: exercise.position,
            status: exercise.status,
            // A best score belongs to work that happened. Reporting 0 for an
            // untouched exercise would render as a failing grade.
            bestScore:
              exercise.status === "NOT_STARTED" ? null : exercise.bestScore,
          })),
        })),
      })),
    },
  };
}

/**
 * The same four segments, from a payload that already carries them.
 *
 * Both fullscreen workspaces receive a breadcrumb and an exercise with every
 * response; deriving the header path from those rather than from the loaded
 * course is what keeps the printed position and the rendered exercise from
 * ever describing two different things.
 */
export function navigatorPathFromBreadcrumb(input: {
  breadcrumb: {
    course: { id: string; title: string };
    module: { id: string; title: string };
    lecture: { id: string; title: string };
  };
  exercise: { materialId: string; title: string };
}): NavigatorPath {
  return {
    course: input.breadcrumb.course,
    module: input.breadcrumb.module,
    lecture: input.breadcrumb.lecture,
    exercise: {
      materialId: input.exercise.materialId,
      title: input.exercise.title,
    },
  };
}

/** The four segments the fullscreen header prints, or nothing. */
export function navigatorPathFor(
  outline: LearnCourseOutline,
  materialId: string,
): NavigatorPath | null {
  for (const courseModule of outline.modules) {
    for (const lecture of courseModule.lectures) {
      const exercise = [...lecture.exercises, ...(lecture.manualMaterials ?? []), ...(lecture.videos ?? []),
        ...(lecture.explanations ?? []), ...(lecture.documents ?? [])].find(
        (candidate) => candidate.materialId === materialId,
      );
      if (!exercise) continue;
      return {
        course: { id: outline.course.id, title: outline.course.title },
        module: { id: courseModule.id, title: courseModule.title },
        lecture: { id: lecture.id, title: lecture.title },
        exercise: { materialId: exercise.materialId, title: exercise.title },
      };
    }
  }
  return null;
}

export type NavigatorRow = NavigatorExercise & {
  /** Stable, course-relative, and 1-based: the number printed on the row. */
  number: number;
  moduleId: string;
  lectureId: string;
};

/**
 * The course in the order a student walks it, numbered.
 *
 * The same traversal as `flattenOutlineExercises`, so the number on a
 * navigator row and the destination Previous/Next reaches for it are decided
 * by one ordering rather than two that happen to agree today.
 */
export function flattenNavigatorExercises(
  context: WorkspaceNavigatorContext,
): NavigatorRow[] {
  const rows: NavigatorRow[] = [];
  for (const courseModule of orderedModules(context.course.modules)) {
    for (const lecture of orderedLectures(courseModule.lectures)) {
      for (const exercise of orderedExercises(lecture.exercises)) {
        rows.push({
          ...exercise,
          number: rows.length + 1,
          moduleId: courseModule.id,
          lectureId: lecture.id,
        });
      }
    }
  }
  return rows;
}

/**
 * Fresh progress over the tree the user is already looking at.
 *
 * Merged rather than replaced so a refresh after a submission cannot reset the
 * accordion branches they opened: statuses move, identity and order do not.
 */
export function mergeNavigatorProgress(
  current: WorkspaceNavigatorContext,
  incoming: WorkspaceNavigatorContext,
): WorkspaceNavigatorContext {
  if (current.course.id !== incoming.course.id) return incoming;
  const statuses = new Map(
    flattenNavigatorExercises(incoming).map((row) => [
      row.materialId,
      { status: row.status, bestScore: row.bestScore },
    ]),
  );

  return {
    ...incoming,
    course: {
      ...incoming.course,
      modules: incoming.course.modules.map((courseModule) => ({
        ...courseModule,
        lectures: courseModule.lectures.map((lecture) => ({
          ...lecture,
          exercises: lecture.exercises.map((exercise) => ({
            ...exercise,
            ...(statuses.get(exercise.materialId) ?? {}),
          })),
        })),
      })),
    },
  };
}

/**
 * One graded verdict, applied to the outline a watcher already holds.
 *
 * The same rule the server writes with (`nextProgress` in the API's
 * `judge/grading.ts`): a pass solves the problem for good, a failure marks it
 * in progress unless it was already solved, the best score only rises, and a
 * fault, cancellation, queued or manual-review verdict changes nothing. A
 * teacher watching live gets the student's new icon from the event they
 * already received instead of waiting for the outline to be read again
 * (QA T-02).
 */
export function applyVerdictToNavigator(
  context: WorkspaceNavigatorContext,
  verdict: {
    materialId: string;
    status: "QUEUED" | "RUNNING" | "PASSED" | "FAILED" | "ERRORED" | "CANCELLED" | "RECORDED";
    score: number | null;
  },
): WorkspaceNavigatorContext {
  if (verdict.status !== "PASSED" && verdict.status !== "FAILED") return context;
  let changed = false;
  let startedDelta = 0;
  let solvedDelta = 0;
  const modules = context.course.modules.map((courseModule) => ({
    ...courseModule,
    lectures: courseModule.lectures.map((lecture) => ({
      ...lecture,
      exercises: lecture.exercises.map((exercise) => {
        if (exercise.materialId !== verdict.materialId) return exercise;
        const status =
          exercise.status === "SOLVED" || verdict.status === "PASSED"
            ? ("SOLVED" as const)
            : ("IN_PROGRESS" as const);
        const bestScore = Math.max(exercise.bestScore ?? 0, verdict.score ?? 0);
        if (status === exercise.status && bestScore === exercise.bestScore) return exercise;
        changed = true;
        // The header's "N of M solved" counts started including solved, the
        // way the server's countProgress does.
        if (exercise.status === "NOT_STARTED") startedDelta += 1;
        if (status === "SOLVED" && exercise.status !== "SOLVED") solvedDelta += 1;
        return { ...exercise, status, bestScore };
      }),
    })),
  }));
  if (!changed) return context;
  const progress = context.course.progress;
  return {
    ...context,
    course: {
      ...context.course,
      modules,
      progress: {
        ...progress,
        started: Math.min(progress.total, progress.started + startedDelta),
        solved: Math.min(progress.total, progress.solved + solvedDelta),
      },
    },
  };
}

function orderedModules<T extends { position: number; id: string }>(
  modules: ReadonlyArray<T>,
): T[] {
  return byPosition(modules);
}

function orderedLectures<T extends { position: number; id: string }>(
  lectures: ReadonlyArray<T>,
): T[] {
  return byPosition(lectures);
}

function orderedExercises<T extends { position: number; materialId: string }>(
  exercises: ReadonlyArray<T>,
): T[] {
  return [...exercises].sort(
    (left, right) =>
      left.position - right.position ||
      left.materialId.localeCompare(right.materialId),
  );
}

/** Position first, id as the tiebreak — the ordering every read applies. */
function byPosition<T extends { position: number; id: string }>(
  items: ReadonlyArray<T>,
): T[] {
  return [...items].sort(
    (left, right) =>
      left.position - right.position || left.id.localeCompare(right.id),
  );
}

/**
 * Which code the editor opens with. A local entry newer than the server's means
 * the last sync did not complete, so the student's own machine wins.
 */
export function resolveInitialCode(input: {
  localDraft: { code: string; updatedAt: string } | null;
  serverDraft: { code: string; updatedAt: string } | null;
  starterCode: string;
}): { code: string; source: "local" | "server" | "starter" } {
  const { localDraft, serverDraft, starterCode } = input;

  if (localDraft && serverDraft) {
    return Date.parse(localDraft.updatedAt) > Date.parse(serverDraft.updatedAt)
      ? { code: localDraft.code, source: "local" }
      : { code: serverDraft.code, source: "server" };
  }
  if (localDraft) return { code: localDraft.code, source: "local" };
  if (serverDraft) return { code: serverDraft.code, source: "server" };
  return { code: starterCode, source: "starter" };
}

/**
 * Until grading lands, a draft is the only evidence a student has engaged with
 * a problem. `SOLVED` becomes reachable when submissions exist.
 */
export function progressStatusFromDraft(
  hasDraft: boolean,
): ExerciseProgressStatus {
  return hasDraft ? "IN_PROGRESS" : "NOT_STARTED";
}


export const practiceSubmitSchema = learnMaterialInputSchema.extend({
  projectFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  requestId: z.uuid(),
  preview: z.boolean().optional(),
  gradingRevision: z.number().int().positive().optional(),
  code: z.string().min(1).max(100_000),
});
export const practiceHistorySchema = z.object({
  attempts: z.array(z.object({
    submissionId: z.uuid(), code: z.string(), createdAt: z.iso.datetime(),
    status: z.enum(["QUEUED", "RUNNING", "PASSED", "FAILED", "ERRORED", "CANCELLED", "RECORDED"]),
    score: z.number().nullable(),
  })),
});


/** Material order shared by the workspace footer and personal-practice navigation. */
export function workspaceMaterialSequence(context: WorkspaceNavigatorContext | null | undefined): Array<{
  materialId: string; title: string; position: number; type: MaterialType;
}> {
  return (context?.course?.modules ?? []).flatMap((module) => module.lectures.flatMap((lecture) => [
    ...(lecture.explanations ?? []).map((item) => ({ ...item, type: "EXPLANATION" as const })),
    ...lecture.exercises.map((item) => ({ materialId: item.materialId, title: item.title, position: item.position, type: "PROGRAMMING_EXERCISE" as const })),
    ...(lecture.videos ?? []).map((item) => ({ materialId: item.materialId, title: item.title, position: item.position, type: "VIDEO_LESSON" as const })),
    ...(lecture.documents ?? []).filter((item) => item.pdf.placement !== "SUPPLEMENTARY").map((item) => ({ materialId: item.materialId, title: item.title, position: item.position, type: "PDF_DOCUMENT" as const, status: item.status })),
    ...(lecture.manualMaterials ?? []).map((item) => ({ materialId: item.materialId, title: item.title, position: item.position, type: item.type })),
  ].sort((left, right) => left.position - right.position)));
}

/**
 * Whether the browser can decide a Python sample's verdict exactly as the
 * server will; the API sends only the other samples to the judge.
 *
 * Only legacy comparison is: the browser's `normalizeSampleOutput` is the
 * judge's legacy normalizer. Weighted grading compares in CPython — Python's
 * `splitlines`, `re.search`, substring rules — and a JavaScript imitation
 * would pass samples that fail on Submit, or the reverse. Better to say
 * nothing than to say something the grade will contradict.
 */
export function comparesSampleLocally(gradingMode: string | undefined, inputPromptPolicy = "INCLUDE"): boolean {
  return inputPromptPolicy === "INCLUDE" && (gradingMode ?? "LEGACY_STDIO") === "LEGACY_STDIO";
}
