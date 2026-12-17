import { expect, it } from 'vitest';
import { studentHandoff } from './student-handoff';

it('never seeds from a stale model over a concurrent edit of the same text', () => {
  expect(studentHandoff('abc', 'abc', 'newer')).toEqual({ kind: 'text' });
  expect(studentHandoff('abc', 'locally changed', 'abc')).toEqual({ kind: 'model' });
  expect(studentHandoff('abc', 'axc', 'ayc')).toEqual({ kind: 'conflict' });
});

it('applies only the student insertion to the current teacher text on first handoff', () => {
  expect(studentHandoff('abc', 'a!bc', 'abc+')).toEqual({ kind: 'merge', edit: { at: 1, remove: 0, insert: '!' } });
  expect(studentHandoff('abc', 'ab!c', '+abc')).toEqual({ kind: 'merge', edit: { at: 3, remove: 0, insert: '!' } });
});
