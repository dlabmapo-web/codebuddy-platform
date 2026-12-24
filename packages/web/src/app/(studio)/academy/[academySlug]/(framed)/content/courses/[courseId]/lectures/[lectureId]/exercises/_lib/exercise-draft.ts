import { arduinoProject, hasLessonVideo, isProjectLanguage, starterBundleFor, defaultEliceGradingProfile, defaultExerciseLanguage, inferSubmissionPolicy, isCompiledLanguage, type ExerciseLanguage, type SubmissionPolicy } from "@cove/shared";

import { starterAfterLanguageChange } from '@/lib/workspace/exercise-language';

import type { ExerciseProject, ExerciseSolutionEntry } from "@cove/shared";
import { exerciseSolutionsSchema } from "@cove/shared";
import {
  quizDefinitionSchema,
  type QuizDefinition,
  gradingProfileIssues,
  legacyCaseGrading,
  legacyGradingProfile,
  type CaseComparator,
  type ExerciseAuthoringContext,
  type ExerciseDifficulty,
  type ExerciseGradingProfile,
  type GradingIssue,
  type TestCaseVisibility,
} from '@cove/shared';

/**
 * One answer as the editor holds it.
 *
 * Every grading field the server stores is here, and is written back on save.
 * An editor that only knew input, output and visibility would save a weighted
 * problem's cases at weight 1 with the default comparator — the silent reset
 * the contract now refuses.
 */
export type TestCaseDraft = {
  key: string;
  /**
   * The stored item this draft edits, round-tripped so library sync can tell
   * an edited case from a removed one. Absent for a case added here.
   */
  syncKey?: string;
  input: string;
  expectedOutput: string;
  visibility: TestCaseVisibility;
  comparator: CaseComparator;
  weight: number;
  timeLimitMsOverride: number | null;
  softTimeLimitMs: number | null;
  softPenalty: number | null;
  label: string;
};

/** A fresh answer, graded the way the problem's mode grades a new one. */
export function newTestCaseDraft(
  key: string,
  visibility: TestCaseVisibility,
): TestCaseDraft {
  return {
    key,
    input: '',
    expectedOutput: '',
    visibility,
    ...legacyCaseGrading,
    label: '',
  };
}

export type HintDraft = {
  key: string;
  /** The stored hint this draft edits; absent for a new one. */
  syncKey?: string;
  content: string;
  triggerExpression: string;
};

export type ExerciseDraft = {
  submissionPolicy?: SubmissionPolicy;
  manualAssessment?: {maximumHundredths: number; includeInScore: boolean};
  referencePdfMaterialId?: string | null;
  quiz?: QuizDefinition | null;
  title: string;
  difficulty: ExerciseDifficulty;
  description: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
  starterCode: string;
  /**
   * A multi-file C/C++ problem's files; null for one file. While set,
   * `starterCode` is its visible files' bundle, as the server derives it.
   */
  sourceProject?: ExerciseProject | null;
  /** Python, or C/C++ compiled on the native GCC runtime. */
  language: ExerciseLanguage;
  solutions: ExerciseSolutionEntry[];
  aiFeedbackEnabled: boolean;
  isVisible: boolean;
  testCases: TestCaseDraft[];
  grading: ExerciseGradingProfile;
  hints: HintDraft[];
};

export type ExerciseDraftKey = keyof ExerciseDraft;
export type ExerciseDraftUpdate = <K extends ExerciseDraftKey>(
  key: K,
  value: ExerciseDraft[K],
) => void;

export function contextToDraft(
  context: ExerciseAuthoringContext,
  solutions: ExerciseSolutionEntry[] = [],
): ExerciseDraft {
  if (context.course.language === 'WEB') throw new Error('Problems are not part of web courses.');
  const exercise = context.material?.programmingExercise;
  if (!exercise) {
    // A new problem is written in its course's language, from that
    // language's template and grading defaults.
    const fresh = withLanguage({
      submissionPolicy: 'AUTOMATIC',
      referencePdfMaterialId: null,
      title: '',
      difficulty: 'EASY',
      description: '',
      inputFormat: '',
      outputFormat: '',
      constraints: '',
      starterCode: '',
      sourceProject: null,
      language: 'PYTHON',
      solutions: solutions.length ? solutions : [{ title: null, code: '' }],
      aiFeedbackEnabled: false,
      // Visible by default, as every new course, module and material is.
      isVisible: true,
      testCases: [newTestCaseDraft('new-sample', 'SAMPLE')],
      grading: legacyGradingProfile,
      hints: [],
    }, defaultExerciseLanguage(context.course.language ?? 'PYTHON'));
    if (fresh.language !== 'JAVA') return fresh;

    // Open Main.java immediately, with the explorer available for helper classes.
    const project: ExerciseProject = {
      version: 1,
      files: [{ path: 'Main.java', content: fresh.starterCode, readOnly: false, hidden: false, openByDefault: true }],
      sources: ['Main.java'],
      includeLearnerSources: true,
      fileTree: 'CLOSED',
    };
    return { ...fresh, sourceProject: project, starterCode: starterBundleFor(project) };
  }

  return {
    manualAssessment: exercise.manualAssessment ?? {maximumHundredths: 10000, includeInScore: exercise.language === 'ARDUINO'},
    submissionPolicy: inferSubmissionPolicy(exercise),
    referencePdfMaterialId: exercise.referencePdfMaterialId ?? null,
    quiz: exercise.quiz ?? null,
    title: context.material!.title,
    difficulty: exercise.difficulty,
    description: exercise.description,
    inputFormat: exercise.inputFormat,
    outputFormat: exercise.outputFormat,
    constraints: exercise.constraints,
    starterCode: exercise.starterCode,
    sourceProject: exercise.sourceProject ?? null,
    language: exercise.language,
    solutions: exercise.quiz ? [] : solutions.length || exercise.language === 'ARDUINO' ? solutions : [{ title: null, code: '' }],
    aiFeedbackEnabled: exercise.aiFeedbackEnabled,
    isVisible: context.material!.isVisible,
    testCases: exercise.testCases.map((testCase) => ({
      key: testCase.id,
      syncKey: testCase.syncKey,
      input: testCase.input,
      expectedOutput: testCase.expectedOutput,
      visibility: testCase.visibility,
      comparator: testCase.comparator,
      weight: testCase.weight,
      timeLimitMsOverride: testCase.timeLimitMsOverride,
      softTimeLimitMs: testCase.softTimeLimitMs,
      softPenalty: testCase.softPenalty,
      label: testCase.label ?? '',
    })),
    grading: {
      mode: exercise.grading.mode,
      inputPromptPolicy: exercise.grading.inputPromptPolicy,
      totalTimeLimitMs: exercise.grading.totalTimeLimitMs,
      comparatorTimeLimitMs: exercise.grading.comparatorTimeLimitMs,
      materialMaximumHundredths: exercise.grading.materialMaximumHundredths,
      materialScorePolicy: exercise.grading.materialScorePolicy,
    },
    hints: exercise.hints.map((hint) => ({
      key: hint.id,
      syncKey: hint.syncKey,
      content: hint.content,
      triggerExpression: hint.triggerExpression ?? '',
    })),
  };
}

/**
 * A draft in the given language. C and C++ grade with weighted rules and no
 * prompt stripping, so the profile follows; an untouched starter becomes the
 * language's template, and anything an author wrote stays.
 */
export function withLanguage(draft: ExerciseDraft, language: ExerciseLanguage): ExerciseDraft {
  if (language === 'ARDUINO') {
    if (draft.language === language && draft.sourceProject) return draft;
    const project = arduinoProject();
    return {
      ...draft,
      language,
      sourceProject: project,
      starterCode: starterBundleFor(project),
      submissionPolicy: 'MANUAL_REVIEW',
      manualAssessment: { maximumHundredths: 10_000, includeInScore: true },
      grading: legacyGradingProfile,
      testCases: [],
      // Adding the first answer is explicit. An untouched starter is never a solution.
      solutions: draft.solutions.filter((entry) => entry.code.trim() || entry.title?.trim()),
    };
  }
  // Python has no projects; between C and C++ the files stay, and any name the
  // new language cannot compile is reported in the file editor.
  const next = { ...draft, language, starterCode: draft.sourceProject && isCompiledLanguage(language) ? draft.starterCode : starterAfterLanguageChange(draft.sourceProject ? '' : draft.starterCode, language),
    sourceProject: isCompiledLanguage(language) ? draft.sourceProject : null };
  if (!isCompiledLanguage(language)) return next;
  return {
    ...next,
    grading: draft.grading.mode === 'ELICE_STDIO'
      ? { ...draft.grading, inputPromptPolicy: 'INCLUDE' }
      : defaultEliceGradingProfile,
  };
}

/** Policy toggles preserve cases; only a fresh empty PDF grader gets enhanced defaults. */
export function withSubmissionPolicy(draft: ExerciseDraft, submissionPolicy: SubmissionPolicy): ExerciseDraft {
  if (draft.language === 'ARDUINO' && submissionPolicy === 'AUTOMATIC') return draft;
  const fresh = !draft.testCases.length || draft.testCases.every(test => test.key === 'new-sample' && !test.input && !test.expectedOutput && !test.label);
  if (submissionPolicy === 'AUTOMATIC' && draft.referencePdfMaterialId && fresh && draft.grading.mode === 'LEGACY_STDIO') {
    return { ...draft, submissionPolicy, grading: { ...defaultEliceGradingProfile, materialScorePolicy: 'ABSOLUTE_CAP', materialMaximumHundredths: 10000 },
      testCases: [{ ...newTestCaseDraft('new-sample', 'HIDDEN'), weight: 100 }] };
  }
  return { ...draft, submissionPolicy };
}

export function draftToPayload(draft: ExerciseDraft) {
  return {
    manualAssessment: draft.language === 'ARDUINO' && (draft.quiz || draft.submissionPolicy !== 'MANUAL_REVIEW') ? undefined : draft.manualAssessment,
    submissionPolicy: draft.quiz ? "AUTOMATIC" as const : draft.submissionPolicy,
    referencePdfMaterialId: draft.quiz ? null : draft.referencePdfMaterialId,
    ...(draft.quiz ? { quiz: draft.quiz } : {}),
    title: draft.title.trim(),
    difficulty: draft.difficulty,
    description: draft.description,
    inputFormat: draft.inputFormat,
    outputFormat: draft.outputFormat,
    constraints: draft.constraints,
    starterCode: draft.quiz && draft.language === 'ARDUINO' ? '' : draft.starterCode,
    // Always sent for C and C++, so turning a project off really removes it.
    ...(!draft.quiz && isProjectLanguage(draft.language) ? { sourceProject: draft.sourceProject ?? null } : {}),
    // Checked by the server against the course: C or C++ in a C/C++ course.
    ...(draft.quiz ? {} : { language: draft.language }),
    solutions: draft.quiz ? [] : (draft.language === 'ARDUINO' || draft.referencePdfMaterialId || draft.submissionPolicy === "MANUAL_REVIEW") ? draft.solutions.filter(solution => solution.code.trim() || solution.title?.trim()) : draft.solutions,
    aiFeedbackEnabled: draft.aiFeedbackEnabled,
    isVisible: draft.isVisible,
    testCases: (draft.quiz ? [] : draft.testCases)
      .filter((testCase) => draft.submissionPolicy === 'AUTOMATIC' || ((draft.submissionPolicy === 'PRACTICE_ONLY' || draft.submissionPolicy === 'MANUAL_REVIEW')
        ? !(testCase.key === 'new-sample' && !testCase.expectedOutput && !testCase.input && !testCase.label)
        : testCase.expectedOutput.trim().length > 0))
      .map((testCase) => ({
        ...(testCase.syncKey ? { syncKey: testCase.syncKey } : {}),
        input: testCase.input,
        expectedOutput: testCase.expectedOutput,
        visibility: testCase.visibility,
        comparator: testCase.comparator,
        weight: testCase.weight,
        timeLimitMsOverride: testCase.timeLimitMsOverride,
        softTimeLimitMs: testCase.softTimeLimitMs,
        softPenalty: testCase.softPenalty,
        label: testCase.label.trim() || null,
      })),
    grading: draft.quiz ? legacyGradingProfile : draft.grading,
    hints: draft.hints
      .filter((hint) => hint.content.trim().length > 0)
      .map((hint) => ({
        ...(hint.syncKey ? { syncKey: hint.syncKey } : {}),
        content: hint.content.trim(),
        triggerExpression: hint.triggerExpression.trim() || null,
      })),
  };
}

/**
 * What the problem still needs, and which of it actually blocks saving.
 *
 * `optional` is the whole distinction: an answer is what makes the problem
 * *gradeable*, not what makes it *writable*. An author who has the question but
 * not yet the answer used to be unable to save at all, so the work lived in a
 * browser tab until they invented a test case. The row is still listed, still
 * unchecked, and now simply does not hold the button shut.
 */
export function exerciseCompleteness(draft: ExerciseDraft) {
  return [
    { id: 'title', complete: draft.title.trim().length > 0, optional: false },
    { id: 'difficulty', complete: Boolean(draft.difficulty), optional: false },
    {
      id: 'description',
      complete: Boolean(!draft.quiz && draft.referencePdfMaterialId) || (richTextToPlainText(draft.description).length > 0 || hasLessonVideo(draft.description)),
      optional: Boolean(!draft.quiz && draft.referencePdfMaterialId),
    },
    {
      id: 'solution',
      complete: draft.quiz ? quizDefinitionSchema.safeParse(draft.quiz).success : draft.solutions.length > 0 && exerciseSolutionsSchema.safeParse(draft.solutions).success,
      optional: !draft.quiz && (draft.language === 'ARDUINO' || draft.submissionPolicy === 'MANUAL_REVIEW' || Boolean(draft.referencePdfMaterialId)),
    },
    {
      id: 'test',
      complete: draft.quiz ? quizDefinitionSchema.safeParse(draft.quiz).success : draft.testCases.length > 0 && draft.testCases.every(test => test.expectedOutput.length > 0 || ['STDOUT_REGEX', 'STDOUT_REGEX_NOMATCH'].includes(test.comparator)),
      optional: draft.submissionPolicy !== 'AUTOMATIC' || Boolean(draft.quiz),
    },
  ] as const;
}

/**
 * What the grading settings may not say together, as the server will judge
 * them — shown in the editor so the author fixes it before pressing Save.
 */
export function draftGradingIssues(draft: ExerciseDraft): GradingIssue[] {
  if (draft.language === "ARDUINO" || draft.submissionPolicy === "MANUAL_REVIEW") return [];
  const payload = draftToPayload(draft);
  return gradingProfileIssues({
    grading: payload.grading,
    testCases: payload.testCases,
  });
}

export function serializeDraft(draft: ExerciseDraft) {
  return JSON.stringify(draftToPayload(draft));
}

/**
 * Renders authored rich text the way students see it. The stylesheet has to
 * cover every mark the editor can produce, otherwise a preview under-reports
 * headings, lists, and code the author actually wrote.
 */
export function replaceAt<T>(items: T[], index: number, item: T) {
  return items.map((current, itemIndex) =>
    itemIndex === index ? item : current,
  );
}

export function newClientKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

function richTextToPlainText(value: string) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
