import * as React from 'react';
import type { SampleRun } from '@/lib/workspace/use-sample-runner';

/** Bind Run and Test run messages to the source that produced them. */
export function useCompileFeedback(materialId: string, code: string) {
  const generation = React.useRef(0);
  const [feedback, setFeedback] = React.useState<{
    materialId: string; code: string; diagnostics: string; failed: boolean;
  } | null>(null);
  const invalidate = React.useCallback(() => { generation.current++; }, []);
  const clear = React.useCallback(() => {
    invalidate();
    setFeedback(null);
  }, [invalidate]);
  React.useLayoutEffect(() => invalidate, [materialId, code, invalidate]);
  if (feedback && (feedback.materialId !== materialId || feedback.code !== code)) {
    setFeedback(null);
  }
  const begin = React.useCallback(() => {
    clear();
    const id = generation.current;
    return (result: SampleRun | null) => {
      if (generation.current !== id || !result?.compileDiagnostics) return;
      setFeedback({ materialId, code, diagnostics: result.compileDiagnostics, failed: Boolean(result.compileFailed) });
    };
  }, [clear, materialId, code]);
  return { begin, clear, feedback: feedback?.materialId === materialId && feedback.code === code ? feedback : null };
}
