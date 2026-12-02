import { expect, it } from 'vitest';
import { compareCaseLines, highlightCaseLine } from './test-case-diff';

it('finds separated changes without treating intervening lines as edits', () => {
  const rows = compareCaseLines('start\n42\nshared\n84\nend', 'start\n48\nshared\n96\nend');
  expect(rows?.filter(row => row.changed).map(({ ours, theirs }) => [ours, theirs])).toEqual([
    [{ number: 2, text: '42' }, { number: 2, text: '48' }],
    [{ number: 4, text: '84' }, { number: 4, text: '96' }],
  ]);
});

it('aligns shared lines across inserted and deleted lines', () => {
  const rows = compareCaseLines('first\nremoved\nshared\nlast', 'first\nshared\nnew\nlast');
  expect(rows?.filter(row => row.changed)).toEqual([
    { ours: { number: 2, text: 'removed' }, theirs: null, changed: true },
    { ours: null, theirs: { number: 3, text: 'new' }, changed: true },
  ]);
  expect(rows?.[2]).toEqual({ ours: { number: 3, text: 'shared' }, theirs: { number: 2, text: 'shared' }, changed: false });
});

it('highlights whole changed values and preserves common text between them', () => {
  const [ours, theirs] = highlightCaseLine('10 101 42, café 84', '10 101 48, café 96');
  expect(ours.filter(x => x.changed).map(x => x.text)).toEqual(['42', '84']);
  expect(theirs.filter(x => x.changed).map(x => x.text)).toEqual(['48', '96']);
  expect(theirs.map(x => x.text).join('')).toBe('10 101 48, café 96');
});

it('does not hide whitespace edits, empty values or the final newline', () => {
  expect(highlightCaseLine('x ', 'x\t')[1]).toEqual([{text: 'x', changed: false}, {text: '\t', changed: true}]);
  expect(compareCaseLines('x', 'x\n')?.at(-1)).toEqual({ ours: null, theirs: { number: 2, text: '' }, changed: true });
  expect(compareCaseLines('', 'x')).toEqual([{ ours: null, theirs: { number: 1, text: 'x' }, changed: true }]);
});

it('uses a full-view fallback beyond the character, line or matrix budget', () => {
  expect(compareCaseLines('a'.repeat(131_073), 'b')).toBeNull();
  expect(compareCaseLines('a\n'.repeat(350), 'b')).toBeNull();
  expect(compareCaseLines('a\n'.repeat(260), 'b\n'.repeat(260))).toBeNull();
});
