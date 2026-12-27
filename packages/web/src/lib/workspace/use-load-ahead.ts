import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { LearnCourseOutline } from '@cove/shared';
import { monacoFirstFiles } from '@/lib/monaco/files';
import { loadFilesAhead, loadMaterialAhead, loadPdfReaderAhead, mayLoadAhead, pythonRuntimeFiles, type AheadScope, type KnownProblem, type NextMaterial } from './load-ahead';
import { afterVisibleContent } from './visible-content';

/** What is on screen goes first, however slow the connection is. */
const PATIENCE_MS = 60_000;
/** Next may already be opening the very material being loaded: let that finish. */
const LEAVING_MS = 1_000;

/** Loads the material behind Next once the current one has fully arrived. */
export function useNextMaterialAhead(next: NextMaterial | null | undefined, { academyId, classId }: AheadScope, { enabled = true, problem }: { enabled?: boolean; problem?: () => KnownProblem | undefined } = {}) {
  const client = useQueryClient();
  const { materialId, type } = next ?? {};
  const known = React.useRef(problem);
  React.useEffect(() => { known.current = problem; });
  React.useEffect(() => {
    if (!enabled || !materialId || !type || !mayLoadAhead()) return;
    const stop = new AbortController();
    const cancel = afterVisibleContent(() => {
      // A failure here costs nothing: opening the material asks again.
      void loadMaterialAhead(client, { materialId, type }, { academyId, classId }, stop.signal, known.current?.()).catch(() => undefined);
    }, PATIENCE_MS);
    return () => {
      cancel();
      setTimeout(() => { if (!window.location.pathname.includes(materialId)) stop.abort(); }, LEAVING_MS);
    };
  }, [academyId, classId, client, enabled, materialId, type]);
}

/** On a course page: the tools its lessons open with, which are the same for every lesson. */
export function useLessonToolsAhead(outline: Pick<LearnCourseOutline, 'course' | 'modules'>, enabled: boolean) {
  const lectures = outline.modules.flatMap((module) => module.lectures);
  const problems = lectures.some((lecture) => lecture.exercises.length > 0);
  const editor = problems || lectures.some((lecture) => lecture.manualMaterials?.some((item) => item.type === 'TURTLE_EXERCISE'));
  const pdf = lectures.some((lecture) => Boolean(lecture.documents?.length));
  const python = problems && outline.course.language === 'PYTHON';
  React.useEffect(() => {
    if (!enabled || !mayLoadAhead()) return;
    const stop = new AbortController();
    const load = async () => {
      if (editor) await loadFilesAhead(monacoFirstFiles, stop.signal);
      if (pdf) await loadPdfReaderAhead(stop.signal);
      if (python) await loadFilesAhead(pythonRuntimeFiles, stop.signal);
    };
    const cancel = afterVisibleContent(() => { void load().catch(() => undefined); }, PATIENCE_MS);
    return () => { cancel(); stop.abort(); };
  }, [editor, enabled, pdf, python]);
}
