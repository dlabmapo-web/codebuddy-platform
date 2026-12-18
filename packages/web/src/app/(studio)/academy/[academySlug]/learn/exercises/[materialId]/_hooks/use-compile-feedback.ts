import * as React from 'react';
import type { SampleRun } from '@/lib/workspace/use-sample-runner';

/** Bind Run and Test run messages to the source that produced them. */
export function useCompileFeedback(materialId: string, code: string) {
  const generation = React.useRef(0);
  const [feedback, setFeedback] = React.useState<{
    materialId: string; code: string; diagnostics: string; failed: boolean;
  } | null>(null);
  const clear = React.useCallback(() => {
    generation.current++;
    setFeedback(null);
  }, []);
  React.useEffect(() => {
    clear();
    return () => { generation.current++; };
  }, [materialId, code, clear]);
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
