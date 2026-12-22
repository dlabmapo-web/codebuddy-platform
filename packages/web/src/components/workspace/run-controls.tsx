'use client';

import type { LearnSampleTestCase } from '@cove/shared';
import { LoaderCircle, Play, Square } from 'lucide-react';

import { useTranslation } from 'react-i18next';

import { useLayoutTranslation } from '@/i18n';
import { primaryExerciseAction } from './exercise-actions';

/** Shared run controls. Students run the complete sample set; teachers can
 * still run individual samples while inspecting a student's program. */
export function RunControls({
  running,
  ready,
  disabled = false,
  sampleTestCases,
  activeSample,
  onRun,
  onRunSample,
  onRunAll,
  onStop,
  stopping = false,
}: {
  running: boolean;
  /**
   * A server check asked to stop, whose program is still finishing its
   * bounded run. Shown rather than hidden: the slot is not free yet.
   */
  stopping?: boolean;
  ready: boolean;
  /** A private editor with no compatible runner must not appear to be loading. */
  disabled?: boolean;
  sampleTestCases: LearnSampleTestCase[];
  activeSample: number | null;
  onRun: () => void;
  onRunSample?: (index: number) => void;
  onRunAll?: () => void;
  onStop: () => void;
}) {
  const { t } = useLayoutTranslation('learn');
  const { t: tc } = useTranslation('sample-check');

  if (running) {
    return (
      <button
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-danger/90 px-2.5 py-1 text-[12px] font-bold text-on-danger transition-colors hover:bg-danger disabled:opacity-60"
        disabled={stopping}
        onClick={onStop}
        type="button"
      >
        {stopping ? (
          <LoaderCircle className="size-3 animate-spin" />
        ) : (
          <Square className="size-3" />
        )}
        {stopping ? tc('workspace.stopping') : t('workspace.stop')}
      </button>
    );
  }

  // Ten chips cannot spell out "Test" until the pane is very wide, so past a
  // handful each is its number alone and the strip rarely has to scroll at
  // all. The full label stays in the accessible name either way, so nothing is
  // lost to a screen reader, or to a test that looks a chip up by name.
  const dense = sampleTestCases.length > 4;

  return (
    <>
      {onRunAll && sampleTestCases.length > 0 ? (
        <button type="button" disabled={disabled || !ready} onClick={onRunAll} className="inline-flex shrink-0 items-center rounded-md bg-white/10 px-2 py-1 text-[12px] font-semibold text-white disabled:opacity-40">{t('workspace.run_tests')}</button>
      ) : onRunSample && sampleTestCases.length > 0 ? (
        <div className="cove-scroll-x flex min-w-0 flex-1 overflow-x-auto py-1">
          {/* `ml-auto`, not the parent's `justify-end`: see `.cove-scroll-x`. */}
          <div className="ml-auto flex items-center gap-1">
            {sampleTestCases.map((_, index) => (
              <button
                className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold transition-colors disabled:opacity-40 ${
                  activeSample === index
                    ? 'bg-brand/25 text-white'
                    : 'bg-white/10 text-[#d4d4d4] hover:bg-white/20 hover:text-white'
                }`}
                disabled={disabled || !ready}
                key={index}
                onClick={() => onRunSample(index)}
                title={t('workspace.run_sample_n', { number: index + 1 })}
                type="button"
              >
                {activeSample === index ? (
                  <LoaderCircle className="size-3 animate-spin" />
                ) : (
                  <Play className="size-2.5" />
                )}
                <span className={dense ? 'sr-only @5xl:not-sr-only' : undefined}>
                  {t('workspace.sample_n', { number: index + 1 })}
                </span>
                {dense ? (
                  <span aria-hidden className="@5xl:hidden">
                    {index + 1}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <button
        className={primaryExerciseAction}
        disabled={disabled || !ready}
        onClick={onRun}
        type="button"
      >
        {ready || disabled ? (
          <Play className="size-3" />
        ) : (
          // Pyodide is still downloading. The editor stays usable throughout,
          // so this is the only control that waits on it.
          <LoaderCircle className="size-3 animate-spin" />
        )}
        {ready || disabled ? t('workspace.run') : t('workspace.preparing')}
      </button>
    </>
  );
}
