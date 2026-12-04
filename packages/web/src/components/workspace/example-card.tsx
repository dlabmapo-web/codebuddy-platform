'use client';

import type { LearnSampleTestCase } from '@cove/shared';
import * as React from 'react';

import type { CodeExampleLabels } from '@/components/explanation/code-example-frame';
import { useLayoutTranslation } from '@/i18n';

type CopyLabels = Pick<CodeExampleLabels, 'copy' | 'copied' | 'copyFailed'>;

/**
 * One worked example.
 *
 * Copy only. Running a sample lives in the terminal toolbar, because that is
 * where its output appears — a control and its result in the same region is the
 * shorter loop, and duplicating it here would leave two buttons needing to be
 * explained to each other.
 */
export function ExampleCard({
  copyLabels,
  index,
  testCase,
}: {
  copyLabels: CopyLabels;
  index: number;
  testCase: LearnSampleTestCase;
}) {
  const { t } = useLayoutTranslation('learn');

  return (
    <article className="min-w-0 overflow-hidden rounded-lg border border-border p-4">
      <header className="mb-3">
        <h4 className="text-[13.5px] font-bold">
          {t('workspace.example_n', { number: index + 1 })}
        </h4>
      </header>

      <div className="grid min-w-0 gap-3">
        <ValueBlock
          copyLabels={copyLabels}
          label={t('workspace.stdin')}
          value={testCase.input}
        />
        <ValueBlock
          copyLabels={copyLabels}
          // For a contains or pattern rule this is not the output itself, and
          // labelling it "output" would tell a student to print a regex.
          label={
            testCase.comparator === 'STDOUT'
              ? t('workspace.stdout')
              : t(`workspace.sample_rule.${testCase.comparator}`)
          }
          value={testCase.expectedOutput}
        />
      </div>
    </article>
  );
}

/** Literal values a student can copy: dark, monospaced, unmistakably data. */
function ValueBlock({
  copyLabels,
  label,
  value,
}: {
  copyLabels: CopyLabels;
  label: string;
  value: string;
}) {
  const labelId = React.useId();
  const [feedback, setFeedback] = React.useState<'copied' | 'copyFailed' | null>(null);
  React.useEffect(() => {
    if (feedback === null) return;
    const timer = setTimeout(() => setFeedback(null), 1_800);
    return () => clearTimeout(timer);
  }, [feedback]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('copied');
    } catch {
      setFeedback('copyFailed');
    }
  };

  return (
    <div className="min-w-0">
      <div id={labelId} className="mb-1.5 font-mono text-[11.5px] font-bold uppercase tracking-wider text-sub">
        {label}
      </div>
      <div className="relative">
        <pre className="overflow-x-auto rounded-lg bg-[#0f172a] px-3 pt-7 pb-2.5 font-mono text-[13px] leading-[1.6] text-[#e2e8f0]">
          {value || ' '}
        </pre>
        <button
          aria-label={copyLabels.copy}
          aria-describedby={labelId}
          className="absolute end-1 top-1 max-w-[calc(100%_-_8px)] truncate rounded-[5px] bg-white px-[7px] py-0.5 font-mono text-[13px] leading-[1.25] text-[#18181b] hover:bg-[#e4e4e7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          onClick={() => void copy()}
          title={copyLabels[feedback ?? 'copy']}
          type="button"
        >
          <span aria-live="polite">{copyLabels[feedback ?? 'copy']}</span>
        </button>
      </div>
    </div>
  );
}
