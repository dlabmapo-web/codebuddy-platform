'use client';

import { RotateCcw, Send } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLayoutTranslation } from '@/i18n';

export const primaryExerciseAction = 'inline-flex shrink-0 items-center gap-1.5 rounded-md bg-brand px-2.5 py-1 text-[12px] font-bold text-on-brand transition-colors hover:bg-brand-deep disabled:opacity-50';
/** Everything beside Submit. One solid button per bar, so finishing the problem is the clear next step. */
export const quietExerciseAction = 'inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-white/20 disabled:opacity-50';

/** Shared by the exercise editor and the private copy in student history. */
export function ExerciseActionBar({
  children, resetDisabled, onReset, resetLabel,
}: {
  children: ReactNode;
  resetDisabled: boolean;
  onReset: () => void;
  resetLabel?: string;
}) {
  const { t } = useLayoutTranslation('learn');
  return (
    <div data-testid="exercise-actions" className="@container flex shrink-0 flex-wrap items-center gap-2 py-1 border-b border-white/10 bg-editor-bar px-2">
      <button type="button" disabled={resetDisabled} onClick={onReset} aria-label={resetLabel} title={resetLabel}
        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[12px] text-white disabled:opacity-50">
        <RotateCcw className="size-3" />{t('workspace.reset')}
      </button>
      {children}
    </div>
  );
}

/** Language-specific run controls sit between the shared Reset and Submit actions. */
export function ExerciseActions({
  children, resetDisabled, onReset, practiceOnly, submitDisabled, onSubmit, aiHelpButton, summary,
}: {
  children: ReactNode;
  resetDisabled: boolean;
  onReset: () => void;
  practiceOnly: boolean;
  submitDisabled: boolean;
  onSubmit: () => void;
  aiHelpButton?: ReactNode;
  summary: ReactNode;
}) {
  const { t } = useLayoutTranslation('learn');
  return (
    <ExerciseActionBar resetDisabled={resetDisabled} onReset={onReset}>
      {children}
      {!practiceOnly && (
        <button type="button" disabled={submitDisabled} onClick={onSubmit}
          className={primaryExerciseAction}>
          <Send className="size-3" />{t('workspace.submit')}
        </button>
      )}
      {aiHelpButton}
      {!practiceOnly && summary}
    </ExerciseActionBar>
  );
}
