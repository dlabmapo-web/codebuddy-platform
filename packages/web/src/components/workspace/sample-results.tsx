'use client';

import type { LearnSampleTestCase } from '@cove/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLayoutTranslation } from '@/i18n';
import type { RunOutcome } from '@/lib/workspace/use-python-runner';
import type { SampleRun } from '@/lib/workspace/use-sample-runner';

export function SampleResults({ sampleResults, sampleTestCases, renderError, children }: {
  sampleResults: SampleRun[];
  sampleTestCases: LearnSampleTestCase[];
  renderError?: (error: NonNullable<RunOutcome['error']>) => ReactNode;
  children?: ReactNode;
}) {
  const { t } = useLayoutTranslation('learn');
  const { t: tc } = useTranslation('sample-check');
  return (
    <div className="space-y-4 p-3 font-mono text-[12px] text-editor-text" aria-live="polite">
      {sampleResults.map((result, index) => {
        const sample = sampleTestCases[index];
        const number = index + 1;
        const rule = sample?.comparator;
        const error = result.outcome?.error;
        return (
          <section key={index} className="space-y-2 border-b border-white/10 pb-3">
            <h3 className="font-bold">{t('workspace.sample_n', { number })}</h3>
            <dl className="space-y-2">
              <dt>{t('workspace.stdin')}</dt>
              <dd><pre className="whitespace-pre-wrap">{sample?.input}</pre></dd>
              <dt>{rule && rule !== 'STDOUT' ? t(`workspace.sample_rule.${rule}`) : t('workspace.expected')}</dt>
              <dd><pre className="whitespace-pre-wrap">{sample?.expectedOutput}</pre></dd>
              <dt>{t('workspace.actual')}</dt>
              <dd><pre className="whitespace-pre-wrap">{result.outcome?.stdout}</pre></dd>
            </dl>
            {result.serverDetails ? result.serverDetails.map((line, lineIndex) => {
              if ('message' in line) {
                const tone = line.kind === 'err' ? 'text-red-400' : line.kind === 'meta' ? 'text-green-400' : 'text-amber-300';
                return <p key={lineIndex} className={tone}>
                  {line.mark ? `${line.mark} ` : ''}{tc(line.message, { number })}
                </p>;
              }
              return 'text' in line && line.kind === 'err'
                ? <pre key={lineIndex} className="whitespace-pre-wrap text-red-400">{line.text}</pre>
                : null;
            }) : <SampleVerdictLine kind={result.verdict?.kind} number={number} />}
            {error ? renderError?.(error) ?? (
              <pre className="whitespace-pre-wrap text-red-400">{error.type}: {error.message}</pre>
            ) : null}
          </section>
        );
      })}
      {children}
    </div>
  );
}

function SampleVerdictLine({ kind, number }: {
  kind: NonNullable<SampleRun['verdict']>['kind'] | undefined;
  number: number;
}) {
  const { t } = useLayoutTranslation('learn');
  const { t: tc } = useTranslation('sample-check');
  if (kind === 'unchecked' || kind === 'warning') {
    const key = kind === 'unchecked' ? 'workspace.sample_checked_on_submit' : 'workspace.sample_check_warning';
    return <p className="text-amber-300">{tc(key, { number })}</p>;
  }
  const key = kind === 'match' ? 'workspace.sample_match'
    : kind === 'mismatch' ? 'workspace.sample_mismatch' : 'workspace.sample_skipped';
  return <p className={kind === 'match' ? 'text-green-400' : 'text-red-400'}>{t(key, { number })}</p>;
}
