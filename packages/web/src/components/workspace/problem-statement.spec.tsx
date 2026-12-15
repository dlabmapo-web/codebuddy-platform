import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LearnExercise } from '@cove/shared';

vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./statement-canvas', () => ({ StatementCanvas: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/studio/rich-text-frame', () => ({ RichTextFrame: () => null }));
vi.mock('./example-card', () => ({ ExampleCard: () => null }));
vi.mock('./hints-dialog', () => ({ HintsDialog: () => null }));
import { ProblemStatement } from './problem-statement';

describe('problem constraints', () => {
  it('preserves negative numbers while removing optional list markers', () => {
    const exercise = {
      materialId: 'material', description: '', inputFormat: '', outputFormat: '',
      constraints: '-1000000 <= a, b <= 1000000\n  - -20 <= n\n• n is an integer\n·No extra output',
      sampleTestCases: [], hiddenTestCaseCount: 0, hints: [],
    } as unknown as LearnExercise;
    const html = renderToStaticMarkup(<ProblemStatement exercise={exercise} revealedHints={0} />);
    expect(html).toContain('-1000000 &lt;= a, b &lt;= 1000000');
    expect(html).toContain('-20 &lt;= n');
    expect(html).toContain('>n is an integer</span>');
    expect(html).toContain('>No extra output</span>');
    expect(html).not.toContain('•');
  });
});

it('limits translation to opted-in descriptions of formats and constraints', () => {
  const exercise = {
    materialId: 'material', description: '', inputFormat: '입력은 없습니다.', outputFormat: '출력하세요.',
    constraints: '공백은 없습니다.', sampleTestCases: [], hiddenTestCaseCount: 0, hints: [],
  } as unknown as LearnExercise;
  const render = (translateProse?: boolean) => renderToStaticMarkup(
    <ProblemStatement exercise={exercise} revealedHints={0} translateProse={translateProse} />,
  );
  expect(render()).not.toContain('translate="yes"');
  expect(render(true).match(/translate="yes"/g)).toHaveLength(3);
});

it('offers the Korean translation dialog only on the eligible student surface', () => {
  const exercise = {
    materialId: 'test', inputFormat: '', outputFormat: '', constraints: '',
    sampleTestCases: [], hiddenTestCaseCount: 0, hints: [],
  } as unknown as LearnExercise;
  const render = (description: string, translateProse: boolean) => renderToStaticMarkup(
    <ProblemStatement exercise={{ ...exercise, description }} revealedHints={0} translateProse={translateProse} />,
  );
  expect(render('<p>두 수의 합을 출력하세요.</p>', true)).toContain('translate-problem');
  expect(render('<p>두 수의 합을 출력하세요.</p>', false)).not.toContain('translate-problem');
  expect(render('<p>Print the sum.</p>', true)).not.toContain('translate-problem');
});
