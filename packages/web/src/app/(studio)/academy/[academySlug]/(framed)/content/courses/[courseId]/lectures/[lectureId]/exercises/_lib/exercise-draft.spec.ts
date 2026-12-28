import { describe, expect, it } from 'vitest';

import { starterBundleFor, defaultEliceGradingProfile, exerciseDraftFieldsSchema, legacyGradingProfile } from '@cove/shared';

import {
  contextToDraft,
  withLanguage,
  withSubmissionPolicy,
  draftGradingIssues,
  draftToPayload,
  exerciseCompleteness,
  serializeDraft,
  type ExerciseDraft,
} from './exercise-draft';

const legacyFields = {
  comparator: 'STDOUT' as const,
  weight: 1,
  timeLimitMsOverride: null,
  softTimeLimitMs: null,
  softPenalty: null,
  label: '',
};

function draft(overrides: Partial<ExerciseDraft> = {}): ExerciseDraft {
  return {
    title: ' Sum two numbers ',
    language: 'PYTHON',
    difficulty: 'EASY',
    description: '<p>Add the values.</p>',
    inputFormat: '',
    outputFormat: '',
    constraints: '',
    starterCode: '',
    solutions: [{ title: null, code: 'print(sum(map(int, input().split())))\n' }],
    aiFeedbackEnabled: false,
    isVisible: true,
    testCases: [
      {
        key: 'sample',
        input: '1 2',
        expectedOutput: '3',
        visibility: 'SAMPLE',
        ...legacyFields,
      },
      {
        key: 'blank',
        input: '',
        expectedOutput: '',
        visibility: 'HIDDEN',
        ...legacyFields,
      },
    ],
    grading: legacyGradingProfile,
    hints: [
      { key: 'hint', content: ' Use addition. ', triggerExpression: '' },
      { key: 'blank-hint', content: '', triggerExpression: '' },
    ],
    ...overrides,
  };
}

describe('exercise draft helpers', () => {
  it('normalizes the authoring draft into the existing save payload', () => {
    expect(draftToPayload(draft())).toMatchObject({
      title: 'Sum two numbers',
      testCases: [
        { input: '1 2', expectedOutput: '3', visibility: 'SAMPLE' },
      ],
      hints: [{ content: 'Use addition.', triggerExpression: null }],
    });
  });

  it('keeps dirty-state serialization aligned with the save payload', () => {
    expect(
      serializeDraft(
        draft({
          testCases: [
            {
              key: 'different-client-key',
              input: '1 2',
              expectedOutput: '3',
              visibility: 'SAMPLE',
              ...legacyFields,
            },
          ],
        }),
      ),
    ).toBe(
      serializeDraft(
        draft({
          testCases: [
            {
              key: 'server-id',
              input: '1 2',
              expectedOutput: '3',
              visibility: 'SAMPLE',
              ...legacyFields,
            },
          ],
        }),
      ),
    );
  });

  it('keeps the visibility the author chose per case, not the position', () => {
    expect(
      draftToPayload(
        draft({
          testCases: [
            {
              key: 'hidden-first',
              input: '1 2',
              expectedOutput: '3',
              visibility: 'HIDDEN',
              ...legacyFields,
            },
            {
              key: 'sample-second',
              input: '4 5',
              expectedOutput: '9',
              visibility: 'SAMPLE',
              ...legacyFields,
            },
          ],
        }),
      ).testCases,
    ).toEqual([
      expect.objectContaining({ input: '1 2', expectedOutput: '3', visibility: 'HIDDEN' }),
      expect.objectContaining({ input: '4 5', expectedOutput: '9', visibility: 'SAMPLE' }),
    ]);
  });

  it('reports the four save requirements', () => {
    expect(exerciseCompleteness(draft({ testCases: draft().testCases.slice(0, 1) })).every((item) => item.complete)).toBe(
      true,
    );
    expect(
      exerciseCompleteness(draft({ description: '<p>&nbsp;</p>' })).find(
        (item) => item.id === 'description',
      )?.complete,
    ).toBe(false);
  });

  it('accepts hidden-only cases for automatic grading', () => {
    expect(
      exerciseCompleteness(
        draft({
          testCases: [
            {
              key: 'hidden-only',
              input: '1 2',
              expectedOutput: '3',
              visibility: 'HIDDEN',
              ...legacyFields,
            },
          ],
        }),
      ).find((item) => item.id === 'test')?.complete,
    ).toBe(true);
  });

  it('writes back every grading field it read, so a save never resets them', () => {
    // The editor used to send input, output and visibility only, and the
    // contract defaulted the rest: opening a 30/30/40 problem and saving it
    // untouched turned it into 1/1/1.
    const loaded = contextToDraft({
      course: { id: '10000000-0000-4000-8000-000000000001', title: 'Course', language: 'PYTHON', aiTeacherEnabled: false },
      module: { id: '20000000-0000-4000-8000-000000000001', title: 'Module' },
      lecture: { id: '30000000-0000-4000-8000-000000000001', title: 'Lecture' },
      material: {
        id: '40000000-0000-4000-8000-000000000001',
        type: 'PROGRAMMING_EXERCISE',
        title: 'Calculator',
        position: 1,
        isRequired: true,
        isVisible: true,
        programmingExercise: {
          materialId: '40000000-0000-4000-8000-000000000001',
          externalKey: 'calculator',
          legacyProblemNo: null,
          difficulty: 'EASY',
          description: '<p>Calculate.</p>',
          inputFormat: '',
          outputFormat: '',
          constraints: '',
          starterCode: '',
          language: 'PYTHON',
          timeLimitMs: 3000,
          memoryLimitMb: 256,
          aiFeedbackEnabled: false,
          gradingRevision: 3,
          grading: {
            mode: 'ELICE_STDIO', inputPromptPolicy: "INCLUDE" as const,
            semanticVersion: 'elice-v1',
            totalTimeLimitMs: 60_000,
            comparatorTimeLimitMs: 100,
            materialMaximumHundredths: 10_000,
            materialScorePolicy: 'PROPORTIONAL',
          },
          updatedAt: '2026-09-10T00:00:00.000Z',
          testCases: [30, 30, 40].map((weight, index) => ({
            id: `50000000-0000-4000-8000-00000000000${index + 1}`,
            syncKey: `60000000-0000-4000-8000-00000000000${index + 1}`,
            position: index + 1,
            input: `${index}`,
            expectedOutput: `${index}`,
            visibility: 'HIDDEN' as const,
            comparator: index === 0 ? ('STDOUT_REGEX' as const) : ('STDOUT' as const),
            weight,
            timeLimitMsOverride: index === 1 ? 2_000 : null,
            softTimeLimitMs: index === 2 ? 500 : null,
            softPenalty: index === 2 ? 10 : null,
            label: index === 0 ? 'shape' : null,
          })),
          hints: [],
        },
      },
    });

    const payload = draftToPayload(loaded);

    expect(payload.grading).toEqual({
      mode: 'ELICE_STDIO', inputPromptPolicy: "INCLUDE" as const,
      totalTimeLimitMs: 60_000,
      comparatorTimeLimitMs: 100,
      materialMaximumHundredths: 10_000,
      materialScorePolicy: 'PROPORTIONAL',
    });
    expect(payload.testCases).toEqual([
      expect.objectContaining({ weight: 30, comparator: 'STDOUT_REGEX', label: 'shape' }),
      expect.objectContaining({ weight: 30, timeLimitMsOverride: 2_000, label: null }),
      expect.objectContaining({ weight: 40, softTimeLimitMs: 500, softPenalty: 10 }),
    ]);
    expect(draftGradingIssues(loaded)).toEqual([]);
  });

  it('retains prompt handling through draft serialization', () => {
    const value = draft({ grading: { ...legacyGradingProfile, inputPromptPolicy: 'IGNORE' } });
    expect(draftToPayload(value).grading.inputPromptPolicy).toBe('IGNORE');
  });

  it('reports a weight on a standard problem before the server has to refuse it', () => {
    const issues = draftGradingIssues(
      draft({
        testCases: [
          { key: 'a', input: '1', expectedOutput: '1', visibility: 'SAMPLE', ...legacyFields, weight: 30 },
        ],
      }),
    );

    expect(issues.map((issue) => issue.code)).toEqual(['needs_weighted_grading']);
  });

  it('accepts a weighted problem once it is worth points', () => {
    expect(
      draftGradingIssues(
        draft({
          grading: defaultEliceGradingProfile,
          testCases: [
            { key: 'a', input: '1', expectedOutput: '1', visibility: 'SAMPLE', ...legacyFields, weight: 0 },
          ],
        }),
      ).map((issue) => issue.code),
    ).toEqual(['no_points']);
  });
});

// The save guard must reject invalid numeric drafts before JSON can turn NaN
// into null (which means “unset” for optional grading settings).
describe('grading control save validation', () => {
  it.each(['weight', 'timeLimitMsOverride', 'softTimeLimitMs', 'softPenalty'] as const)(
    'rejects an invalid %s instead of silently saving it as unset', (field) => {
      const value = draft({ grading: defaultEliceGradingProfile });
      value.testCases[0][field] = Number.NaN;
      expect(exerciseDraftFieldsSchema.safeParse(draftToPayload(value)).success).toBe(false);
    },
  );

  it('preserves hundredths and milliseconds through the save payload', () => {
    const value = draft({ grading: { ...defaultEliceGradingProfile, materialMaximumHundredths: 10125 } });
    value.testCases[0].timeLimitMsOverride = 1101;
    const payload = exerciseDraftFieldsSchema.parse(draftToPayload(value));
    expect(payload.grading.materialMaximumHundredths).toBe(10125);
    expect(payload.testCases[0].timeLimitMsOverride).toBe(1101);
    expect(payload.testCases[0].softTimeLimitMs).toBeNull();
  });
});

describe('quiz authoring', () => {
  const quiz = {
    choices: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }],
    correctChoiceId: 'b', explanation: 'Because B',
  };
  it('saves a complete quiz without Python code or inherited test cases', () => {
    const value = draft({ quiz, solutions: [], grading: defaultEliceGradingProfile });
    const payload = draftToPayload(value);
    expect(payload.testCases).toEqual([]);
    expect(payload.grading).toEqual(legacyGradingProfile);
    expect(payload.quiz).toEqual(quiz);
    expect(exerciseDraftFieldsSchema.safeParse(payload).success).toBe(true);
    expect(exerciseCompleteness(value).filter(item => !item.optional).every(item => item.complete)).toBe(true);
  });
  it('blocks an incomplete quiz answer key', () => {
    const value = draft({ quiz: { ...quiz, correctChoiceId: 'missing' } });
    expect(exerciseCompleteness(value).find(item => item.id === 'solution')?.complete).toBe(false);
    expect(exerciseDraftFieldsSchema.safeParse(draftToPayload(value)).success).toBe(false);
  });
});


describe('PDF instructions without a duplicate problem statement', () => {
  const pdfId = '10000000-0000-4000-8000-000000000001';
  it('allows a PDF-only runnable practice without solutions or tests', () => {
    const value = draft({ referencePdfMaterialId: pdfId, description: '', solutions: [{ title: null, code: '' }], testCases: [] });
    expect(exerciseCompleteness(value).filter(item => !item.optional).every(item => item.complete)).toBe(true);
    const payload = draftToPayload(value);
    expect(payload.description).toBe('');
    expect(payload.solutions).toEqual([]);
    expect(exerciseDraftFieldsSchema.safeParse(payload).success).toBe(true);
  });
  it('keeps the written statement and solution requirements for ordinary coding', () => {
    const value = draft({ referencePdfMaterialId: null, description: '', solutions: [{ title: null, code: '' }] });
    expect(exerciseCompleteness(value).filter(item => !item.optional && !item.complete).map(item => item.id)).toEqual(['description', 'solution']);
  });
  it('preserves provided PDF notes and reference solutions and rejects a named incomplete solution', () => {
    expect(draftToPayload(draft({ referencePdfMaterialId: pdfId })).description).toBe('<p>Add the values.</p>');
    expect(draftToPayload(draft({ referencePdfMaterialId: pdfId })).solutions).toHaveLength(1);
    expect(exerciseDraftFieldsSchema.safeParse(draftToPayload(draft({ referencePdfMaterialId: pdfId, solutions: [{ title: 'Incomplete answer', code: '' }] }))).success).toBe(false);
  });
});


it('retains weighted settings and cases through practice/automatic toggles', () => {
  const original = draft({ submissionPolicy: 'AUTOMATIC', referencePdfMaterialId: 'pdf', grading: defaultEliceGradingProfile });
  const practice = withSubmissionPolicy(original, 'PRACTICE_ONLY');
  const automatic = withSubmissionPolicy(practice, 'AUTOMATIC');
  expect(automatic).toEqual(original);
  expect(draftToPayload(practice).testCases).toHaveLength(2);
});
it('starts an empty PDF grader at 100 absolute points with a hidden case', () => {
  const automatic = withSubmissionPolicy(draft({ referencePdfMaterialId: 'pdf', testCases: [] }), 'AUTOMATIC');
  expect(automatic.grading).toMatchObject({ mode: 'ELICE_STDIO', materialScorePolicy: 'ABSOLUTE_CAP', materialMaximumHundredths: 10000 });
  expect(automatic.testCases[0]).toMatchObject({ visibility: 'HIDDEN', weight: 100 });
  expect(draftToPayload(automatic).testCases).toHaveLength(1);
  expect(exerciseCompleteness(automatic).find(field => field.id === 'test')).toMatchObject({ optional: false, complete: false });
});

describe('withLanguage', () => {
  it('moves a C exercise to weighted grading with prompts included and fills an empty starter', () => {
    const next = withLanguage(draft({ starterCode: '' }), 'C');
    expect(next.language).toBe('C');
    expect(next.grading.mode).toBe('ELICE_STDIO');
    expect(next.grading.inputPromptPolicy).toBe('INCLUDE');
    expect(next.starterCode).toContain('#include <stdio.h>');
  });

  it('keeps an author-written starter and swaps an untouched template between C and C++', () => {
    expect(withLanguage(draft({ starterCode: 'int main(void) { return 1; }' }), 'CPP').starterCode)
      .toBe('int main(void) { return 1; }');
    const c = withLanguage(draft({ starterCode: '' }), 'C');
    expect(withLanguage(c, 'CPP').starterCode).toContain('#include <iostream>');
    expect(withLanguage(c, 'PYTHON').starterCode).toBe('');
  });

  it('keeps an already weighted profile and only clears prompt stripping', () => {
    const weighted = draft({ grading: { ...defaultEliceGradingProfile, inputPromptPolicy: 'IGNORE', totalTimeLimitMs: 20_000 } });
    const next = withLanguage(weighted, 'CPP');
    expect(next.grading).toEqual({ ...weighted.grading, inputPromptPolicy: 'INCLUDE' });
  });

  it("sends a coding problem's language for the server to check, and none for a quiz", () => {
    expect(draftToPayload(withLanguage(draft(), 'CPP')).language).toBe('CPP');
    expect(draftToPayload(draft({ quiz: { choices: [], correctChoiceId: '', explanation: '' } }))).not.toHaveProperty('language');
  });
});

describe('a new problem', () => {
  const context = (language: 'PYTHON' | 'C_CPP' | 'ARDUINO' | 'JAVA') => ({
    course: { id: '10000000-0000-4000-8000-000000000001', title: 'Course', language, aiTeacherEnabled: false },
    module: { id: '20000000-0000-4000-8000-000000000001', title: 'Module' },
    lecture: { id: '30000000-0000-4000-8000-000000000001', title: 'Lecture' },
    material: null,
  });

  it('opens new Java exercises on Main.java and compiles learner files', () => {
    const fresh = contextToDraft(context('JAVA'));
    expect(fresh.sourceProject).toMatchObject({
      files: [{ path: 'Main.java', content: expect.stringContaining('class Main'), openByDefault: true, readOnly: false, hidden: false }],
      sources: ['Main.java'], includeLearnerSources: true, fileTree: 'CLOSED',
    });
    expect(fresh.starterCode).toBe(starterBundleFor(fresh.sourceProject!));
    expect(draftToPayload(fresh).sourceProject).toEqual(fresh.sourceProject);
  });

  it('starts a blank Arduino sketch with teacher review and no test cases', () => {
    const fresh = contextToDraft(context('ARDUINO'));
    expect(fresh).toMatchObject({
      language: 'ARDUINO', starterCode: '//@cove-file sketch.ino\n', solutions: [], testCases: [],
      submissionPolicy: 'MANUAL_REVIEW', manualAssessment: { maximumHundredths: 10_000, includeInScore: true },
      sourceProject: { arduinoProfile: 'avr-v1', sources: ['sketch.ino'], includeLearnerSources: false, fileTree: 'CLOSED' },
    });
    const valid = { ...fresh, title: 'Blink', description: 'Light the LED' };
    expect(exerciseDraftFieldsSchema.safeParse(draftToPayload(valid)).success).toBe(true);
    expect(withSubmissionPolicy(valid, 'AUTOMATIC')).toEqual(valid);
    const practice = withSubmissionPolicy(valid, 'PRACTICE_ONLY');
    expect(draftToPayload(practice).manualAssessment).toBeUndefined();
    expect(exerciseCompleteness(practice).filter((item) => !item.optional && !item.complete)).toEqual([]);
    expect(exerciseDraftFieldsSchema.safeParse(draftToPayload(practice)).success).toBe(true);
    expect(draftGradingIssues(practice)).toEqual([]);
  });

  it('keeps Arduino review settings when attaching a PDF and needs a statement when detaching it', () => {
    const linked = { ...contextToDraft(context('ARDUINO')), title: 'Blink',
      referencePdfMaterialId: '10000000-0000-4000-8000-000000000001' };
    const stored = exerciseDraftFieldsSchema.parse(draftToPayload(linked));
    expect(stored).toMatchObject({ referencePdfMaterialId: linked.referencePdfMaterialId,
      submissionPolicy: 'MANUAL_REVIEW', manualAssessment: linked.manualAssessment, sourceProject: linked.sourceProject });
    const detached = { ...linked, referencePdfMaterialId: null };
    expect(exerciseCompleteness(detached).filter(item => !item.optional && !item.complete).map(item => item.id)).toEqual(['description']);
    const withText = { ...detached, description: 'Blink the built-in LED.' };
    expect(exerciseCompleteness(withText).every(item => item.optional || item.complete)).toBe(true);
    expect(draftToPayload(withText).referencePdfMaterialId).toBeNull();
  });

  it('preserves a header, file flags and scoring options and clears them when making a quiz', () => {
    const fresh = contextToDraft(context('ARDUINO'));
    const header = { path: 'config.h', content: '#define LED 13', readOnly: true, hidden: false, openByDefault: false };
    const sourceProject = { ...fresh.sourceProject!, files: [...fresh.sourceProject!.files, header] };
    const value = {
      ...fresh, title: 'Blink', description: 'Hello', sourceProject, starterCode: starterBundleFor(sourceProject),
      manualAssessment: { maximumHundredths: 8000, includeInScore: false },
    };
    const stored = exerciseDraftFieldsSchema.parse(draftToPayload(value));
    expect(stored.sourceProject?.files[1]).toEqual(header);
    expect(stored.manualAssessment).toEqual(value.manualAssessment);
    expect(stored.starterCode).toContain('//@cove-file config.h');
    const quiz = { choices: [{ id: 'a', text: 'Yes' }, { id: 'b', text: 'No' }], correctChoiceId: 'a', explanation: '' };
    const payload = draftToPayload({ ...value, quiz });
    expect(payload).not.toHaveProperty('sourceProject');
    expect(payload).not.toHaveProperty('language');
    expect(payload.manualAssessment).toBeUndefined();
    expect(payload.starterCode).toBe('');
    expect(exerciseDraftFieldsSchema.safeParse(payload).success).toBe(true);
  });

  it("starts a C/C++ course's problem in C, with its template and weighted grading", () => {
    const fresh = contextToDraft(context('C_CPP'));
    expect(fresh).toMatchObject({ language: 'C', grading: { mode: 'ELICE_STDIO', inputPromptPolicy: 'INCLUDE' } });
    expect(fresh.starterCode).toContain('#include <stdio.h>');
    // Switching the problem to C++ swaps the untouched template.
    expect(withLanguage(fresh, 'CPP').starterCode).toContain('#include <iostream>');
  });

  it('starts a Python course\'s problem exactly as before', () => {
    expect(contextToDraft(context('PYTHON'))).toMatchObject({ language: 'PYTHON', starterCode: '', grading: { mode: 'LEGACY_STDIO' } });
  });
});
