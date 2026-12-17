'use client';

import { lessonProse } from '@/components/studio/lesson-prose';
import type { LearnExercise } from '@cove/shared';
import { EyeOff, BookOpen, ArrowDownUp, FlaskConical, ShieldCheck, type LucideIcon } from 'lucide-react';
import * as React from 'react';

import { RichTextFrame } from '@/components/studio/rich-text-frame';
import { useLayoutTranslation } from '@/i18n';

import { ExampleCard } from './example-card';
import { HintsDialog } from './hints-dialog';
import { ProblemTranslation } from './problem-translation';
import { StatementCanvas } from './statement-canvas';

function Section({
  action,
  children,
  title,
  icon: Icon = BookOpen,
}: {
  action?: React.ReactNode;
  children: React.ReactNode;
  title: string;
  icon?: LucideIcon;
}) {
  return (
    <section>
      <div className="flex items-center gap-2 border-b border-border pb-3">
        <h3 className="flex items-center gap-2.5 text-[12px] font-bold uppercase tracking-wide text-sub">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand"><Icon aria-hidden className="size-4" /></span>{title}
        </h3>
        {action}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function ProblemStatement({
  collaborating = false,
  exercise,
  mirrorWidth = null,
  onReadingWidth,
  revealedHints,
  onRevealHint,
  translateProse = false,
}: {
  translateProse?: boolean;
  /**
   * Whether a teacher and this reader are sharing a document right now.
   *
   * Marks the statement as the box a shared pointer is measured against. The
   * student's own layout never changes for it.
   */
  collaborating?: boolean;
  exercise: LearnExercise;
  /**
   * On a teacher's screen, the width the watched student reads the statement
   * at; the statement is laid out at it and scaled to fit. Null (the student's
   * own screen) leaves the layout untouched.
   */
  mirrorWidth?: number | null;
  /** Reports the width this reader sees the statement at (student only). */
  onReadingWidth?: (width: number) => void;
  /** Owned by the workspace, so navigation can reset it in one place. */
  revealedHints: number;
  /**
   * Present only on the student surface. Its absence is what tells this
   * component to render the requested hints without offering more — the
   * teacher is reading the statement, not working through it.
   */
  onRevealHint?: () => void;
}) {
  const { t } = useLayoutTranslation(['learn', 'common']);
  const copyCode = t('common:action.copy');
  const copied = t('learn:workspace.copied');
  const copyFailed = t('learn:workspace.copy_failed');
  const codeExamples = React.useMemo(
    () => ({ corner: true as const, copy: copyCode, copied, copyFailed }),
    [copyCode, copied, copyFailed],
  );

  const constraintLines = exercise.constraints
    .split('\n')
    .map((line) => line.trim().replace(/^(?:[•·]\s*|-\s+)/, ''))
    .filter(Boolean);
  const hasFormat =
    exercise.inputFormat.trim().length > 0 ||
    exercise.outputFormat.trim().length > 0;
  const hasDescription = exercise.description.trim().length > 0;

  return (
    <StatementCanvas
      active={collaborating}
      logicalWidth={mirrorWidth}
      material={exercise.materialId}
      onReadingWidth={onReadingWidth}
      surface="statement"
    >
      <div
        className="max-w-full min-w-0 space-y-7 overflow-x-hidden px-5 py-5"
        data-testid="problem-statement"
      >
        {hasDescription ? (
          <Section title={t('learn:workspace.problem')} action={translateProse && /[가-힣]/.test(exercise.description) && (
            <ProblemTranslation key={exercise.materialId} description={exercise.description}
              inputFormat={exercise.inputFormat} outputFormat={exercise.outputFormat} constraints={exercise.constraints} />
          )}>
            <RichTextFrame
              translateProse={translateProse}
              content={exercise.description}
              codeExamples={codeExamples}
              fallbackHeight={120}
              minHeight={24}
              padding={0}
              title={t('learn:workspace.problem')}
            />
          </Section>
        ) : null}

        {hasFormat ? (
          <Section title={t('learn:workspace.format')} icon={ArrowDownUp}>
            <dl className="grid min-w-0 gap-4">
              {exercise.inputFormat.trim() ? (
                <div className="min-w-0 rounded-lg border border-border px-4 py-3">
                  <dt className="text-[12px] font-bold text-sub">
                    {t('learn:workspace.input')}
                  </dt>
                  <dd key={exercise.inputFormat} {...lessonProse(translateProse)} className="mt-1 whitespace-pre-wrap text-[14px] leading-6">
                    {exercise.inputFormat}
                  </dd>
                </div>
              ) : null}
              {exercise.outputFormat.trim() ? (
                <div className="min-w-0 rounded-lg border border-border px-4 py-3">
                  <dt className="text-[12px] font-bold text-sub">
                    {t('learn:workspace.output')}
                  </dt>
                  <dd key={exercise.outputFormat} {...lessonProse(translateProse)} className="mt-1 whitespace-pre-wrap text-[14px] leading-6">
                    {exercise.outputFormat}
                  </dd>
                </div>
              ) : null}
            </dl>
          </Section>
        ) : null}

        {exercise.sampleTestCases.length > 0 ? (
          <Section title={t('learn:workspace.examples')} icon={FlaskConical}>
            <div className="space-y-4">
              {exercise.sampleTestCases.map((testCase, index) => (
                <ExampleCard
                  copyLabels={codeExamples}
                  index={index}
                  key={testCase.position}
                  testCase={testCase}
                />
              ))}
            </div>
          </Section>
        ) : null}

        {constraintLines.length > 0 ? (
          <Section title={t('learn:workspace.constraints')} icon={ShieldCheck}>
            <ul className="space-y-2">
              {constraintLines.map((line, index) => (
                <li className="flex items-start gap-2.5" key={index}>
                  <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-sub/60" />
                  <span key={line} {...lessonProse(translateProse)} className="font-mono text-[13px] leading-6">{line}</span>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        {exercise.hiddenTestCaseCount > 0 ? (
          <p className="flex items-start gap-2 rounded-lg bg-canvas px-3.5 py-2.5 text-[12.5px] leading-5 text-sub">
            <EyeOff className="mt-0.5 size-3.5 shrink-0" />
            {t('learn:workspace.hidden_count', {
              count: exercise.hiddenTestCaseCount,
            })}
          </p>
        ) : null}

        <HintsDialog
          translateProse={translateProse}
          hints={exercise.hints}
          onRevealHint={onRevealHint}
          revealedHints={revealedHints}
        />
      </div>
    </StatementCanvas>
  );
}
