import { describe, expect, it } from 'vitest';

import {
  formatProblemOutlineNumber,
  isOutlineItemExpanded,
  lectureProgress,
  nextStep,
  openOnArrival,
  toggleCollapsedId,
} from './course-outline';

describe('student course outline', () => {
  it('uses the same hierarchical problem number as the curriculum builder', () => {
    expect(formatProblemOutlineNumber(1, 1, 1)).toBe('1-1-1');
    expect(formatProblemOutlineNumber(2, 3, 4)).toBe('2-3-4');
  });

  it('collapses and expands one outline item without mutating sibling state', () => {
    const initial = new Set(['lecture-2']);
    const collapsed = toggleCollapsedId(initial, 'lecture-1');

    expect(initial).toEqual(new Set(['lecture-2']));
    expect(collapsed).toEqual(new Set(['lecture-2', 'lecture-1']));
    expect(toggleCollapsedId(collapsed, 'lecture-1')).toEqual(
      new Set(['lecture-2']),
    );
  });

  it('forces search results and deep links open over collapsed state', () => {
    const collapsedIds = new Set(['lecture-1']);

    expect(
      isOutlineItemExpanded({
        collapsedIds,
        forceExpanded: false,
        id: 'lecture-1',
      }),
    ).toBe(false);
    expect(
      isOutlineItemExpanded({
        collapsedIds,
        forceExpanded: true,
        id: 'lecture-1',
      }),
    ).toBe(true);
  });
});

describe('lectureProgress', () => {
  const exercise = (status: string) => ({ status });

  it('excludes ungraded practice, including its historical solved result', () => {
    expect(lectureProgress({ exercises: [
      { status: 'SOLVED', submissionPolicy: 'PRACTICE_ONLY' },
      { status: 'IN_PROGRESS', submissionPolicy: 'AUTOMATIC' },
      { status: 'SOLVED', submissionPolicy: 'AUTOMATIC' },
    ] })).toEqual({ total: 2, solved: 1, percent: 50 });
    expect(lectureProgress({ exercises: [
      { status: 'IN_PROGRESS', submissionPolicy: 'PRACTICE_ONLY' },
    ] })).toEqual({ total: 0, solved: 0, percent: null });
  });

  it('counts solved problems against the visible total', () => {
    expect(
      lectureProgress({
        exercises: [
          exercise('SOLVED'),
          exercise('IN_PROGRESS'),
          exercise('NOT_STARTED'),
          exercise('SOLVED'),
        ],
      }),
    ).toEqual({ total: 4, solved: 2, percent: 50 });
  });

  it('reports a finished lecture as complete', () => {
    expect(
      lectureProgress({ exercises: [exercise('SOLVED')] }),
    ).toEqual({ total: 1, solved: 1, percent: 100 });
  });

  /** A heading lecture is not 0% done; an empty bar would claim it is. */
  it('has no percentage for a lecture with no problems', () => {
    expect(lectureProgress({ exercises: [] })).toEqual({
      total: 0,
      solved: 0,
      percent: null,
    });
  });

  it('does not count started work as solved', () => {
    expect(
      lectureProgress({
        exercises: [exercise('IN_PROGRESS'), exercise('NOT_STARTED')],
      }).percent,
    ).toBe(0);
  });
});

it('counts every navigable Web material including PDFs placed in both locations', () => {
  expect(lectureProgress({ exercises: [], explanations: [{status: 'SOLVED'}], documents: [{status: 'SOLVED', pdf: {placement: 'MAIN'}}, {status: 'NOT_STARTED', pdf: {placement: 'BOTH'}}, {status: 'SOLVED', pdf: {placement: 'SUPPLEMENTARY'}}], videos: [{status: 'NOT_STARTED', video: {includeInScore: false}}], manualMaterials: [{status: 'SOLVED', includeInScore: false}] }, 'WEB')).toEqual({ total: 5, solved: 3, percent: 60 });
});

it('counts main Arduino reading, scored review and quizzes independently of navigation', () => {
  const progress = lectureProgress({
    explanations: [{ status: 'SOLVED' }],
    documents: [{ status: 'SOLVED', pdf: { placement: 'SUPPLEMENTARY' } }],
    exercises: [
      { status: 'SOLVED', submissionPolicy: 'AUTOMATIC' },
      { status: 'IN_PROGRESS', submissionPolicy: 'MANUAL_REVIEW', manualAssessment: { includeInScore: true } },
      { status: 'SOLVED', submissionPolicy: 'MANUAL_REVIEW', manualAssessment: { includeInScore: false } },
      { status: 'SOLVED', submissionPolicy: 'PRACTICE_ONLY' },
    ],
    videos: [{ status: 'SOLVED', video: { source: 'YOUTUBE', includeInScore: false } }],
  }, 'ARDUINO');
  expect(progress).toEqual({ total: 3, solved: 2, percent: 67 });
});

describe('where a student continues', () => {
  type Outline = Parameters<typeof nextStep>[0];
  /** Two modules of one lecture each, holding exercises with these statuses. */
  const outline = (...modules: string[][]) => ({
    modules: modules.map((statuses, m) => ({
      id: `m${m + 1}`,
      lectures: [{
        id: `l${m + 1}`,
        exercises: statuses.map((status, e) => ({ materialId: `e${m + 1}-${e + 1}`, position: e + 1, status })),
      }],
    })),
  }) as unknown as Outline;

  it('starts a new course at its first problem', () => {
    expect(nextStep(outline(['NOT_STARTED', 'NOT_STARTED'], ['NOT_STARTED']))?.material.id).toBe('e1-1');
  });

  it('continues at the first unsolved problem without opening its lecture', () => {
    const half = outline(['SOLVED', 'SOLVED'], ['SOLVED', 'IN_PROGRESS']);
    expect(nextStep(half)?.material).toEqual({ id: 'e2-2', type: 'PROGRAMMING_EXERCISE' });
    expect(openOnArrival(half, null)).toEqual({ moduleId: undefined, lectureId: undefined });
  });

  it('offers nothing to continue in a finished course', () => {
    const done = outline(['SOLVED'], ['SOLVED']);
    expect(nextStep(done)).toBeNull();
  });

  it('opens the way to a lecture the link asked for', () => {
    expect(openOnArrival(outline(['NOT_STARTED'], ['NOT_STARTED']), 'l2')).toEqual({ moduleId: 'm2', lectureId: 'l2' });
  });

  it('reopens the lecture the student comes back from', () => {
    const course = outline(['SOLVED'], ['NOT_STARTED']);
    expect(openOnArrival(course, null, '/academy/a/learn/exercises/e2-1')).toEqual({ moduleId: 'm2', lectureId: 'l2' });
    expect(openOnArrival(course, null, '/academy/a/learn/tests/l1')).toEqual({ moduleId: 'm1', lectureId: 'l1' });
    expect(openOnArrival(course, 'l1', '/academy/a/learn/exercises/e2-1')).toEqual({ moduleId: 'm1', lectureId: 'l1' });
    expect(openOnArrival(course, null, '/academy/a/learn/classes')).toEqual({ moduleId: undefined, lectureId: undefined });
  });

  it('passes over optional practice and work waiting for a teacher', () => {
    const waiting = outline(['NOT_STARTED'], ['NOT_STARTED']);
    const [lecture] = waiting.modules[0].lectures;
    lecture.exercises[0].submissionPolicy = 'PRACTICE_ONLY';
    lecture.manualMaterials = [{ materialId: 'w', position: 1, type: 'WRITTEN_RESPONSE', status: 'IN_PROGRESS', pending: true }] as unknown as typeof lecture.manualMaterials;
    expect(nextStep(waiting)?.material.id).toBe('e2-1');
  });
});
