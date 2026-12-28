'use client';

import { withSubmissionPolicy } from '../_lib/exercise-draft';

import type { ExerciseSolutionEntry } from "@cove/shared";

import { useContentBasePath, useContentSurface } from '@/components/studio/content-base-path-provider';

import { exerciseDraftFieldsSchema, type ExerciseAuthoringContext } from '@cove/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import * as React from 'react';

import { useTranslation } from 'react-i18next';
import { toApiError } from '@/lib/api-errors';
import { orpc } from '@/lib/orpc';

import { courseTreeQueryKey } from '../../../../_lib/course-tree';
import {
  contextToDraft,
  draftToPayload,
  exerciseCompleteness,
  draftGradingIssues,
  serializeDraft,
  type ExerciseDraft,
} from '../_lib/exercise-draft';

type AuthoringTarget = {
  academyId: string;
  courseId: string;
  lectureId: string;
};

export function useExerciseAuthoring({
  target,
  initialContext,
  canEdit,
  initialSolutions,
  requireReferencePdf = false,
}: {
  target: AuthoringTarget;
  initialContext: ExerciseAuthoringContext;
  canEdit: boolean;
  initialSolutions: ExerciseSolutionEntry[];
  requireReferencePdf?: boolean;
}) {
  const contentPaths = useContentBasePath();
  const library = useContentSurface() === 'library';
  const { t } = useTranslation('content');
  const router = useRouter();
  const queryClient = useQueryClient();
  const initialDraft = React.useMemo(
    () => { const draft = contextToDraft(initialContext, initialSolutions); return !initialContext.material && requireReferencePdf ? { ...draft, submissionPolicy: "PRACTICE_ONLY" as const } : draft; },
    [initialContext, initialSolutions, requireReferencePdf],
  );
  const [draft, setDraft] = React.useState(initialDraft);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [savedMaterialId, setSavedMaterialId] = React.useState(
    initialContext.material?.id ?? null,
  );
  const [expectedUpdatedAt, setExpectedUpdatedAt] = React.useState(
    initialContext.material?.programmingExercise?.updatedAt ?? null,
  );
  const [savedSnapshot, setSavedSnapshot] = React.useState(() =>
    serializeDraft(initialDraft),
  );

  // A field only shows its error once the author has actually touched it, so a
  // fresh form isn't covered in red before anything has been typed.
  const [touched, setTouched] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const dirty = serializeDraft(draft) !== savedSnapshot;
  const editable = canEdit;
  const completeness = exerciseCompleteness(draft);
  const completeCount = completeness.filter((item) => item.complete).length;
  const required = completeness.filter((item) => !item.optional);
  /**
   * What the server would refuse about the grading settings, shown beside them
   * and holding Save shut, so an author never learns it from a failed request.
   */
  const gradingIssues = draftGradingIssues(draft);
  const saveReady =
    (!requireReferencePdf || Boolean(draft.referencePdfMaterialId)) &&
    required.every((item) => item.complete) && gradingIssues.length === 0 &&
    exerciseDraftFieldsSchema.safeParse(draftToPayload(draft)).success;
  const missing = required
    .filter((item) => !item.complete)
    .map((item) => item.id);
  /**
   * Saveable, but a student could not attempt it.
   *
   * Said rather than enforced: the console already counts these across every
   * academy as `problemsWithoutTests`, and a submission to one is refused, so
   * the author needs the fact — not a locked button.
   */
  const notGradeable = draft.language !== 'ARDUINO' && draft.submissionPolicy !== 'MANUAL_REVIEW' && !completeness.find((item) => item.id === 'test')!
    .complete;

  const builderPath = contentPaths.course(target.courseId);

  React.useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = exerciseDraftFieldsSchema.parse(draftToPayload(draft));
      if (savedMaterialId && expectedUpdatedAt) {
        return orpc.academyCourses.updateExercise({
          ...target,
          materialId: savedMaterialId,
          expectedUpdatedAt,
          expectedVisibility: initialDraft.isVisible,
          ...payload,
        });
      }
      return orpc.academyCourses.createExercise({ ...target, ...payload });
    },
    onSuccess: async (context) => {
      const material = context.material!;
      setSavedMaterialId(material.id);
      setExpectedUpdatedAt(material.programmingExercise!.updatedAt);
      setSavedSnapshot(serializeDraft(draft));

      /*
       * The builder caches its tree, so without this the curriculum would show
       * the pre-save title and badges until the cache went stale on its own.
       * `refresh` re-runs the server component that seeds that cache.
       */
      await queryClient.invalidateQueries({
        queryKey: courseTreeQueryKey(target.academyId, target.courseId),
      });
      router.push(builderPath);
      router.refresh();
    },
  });

  function update<K extends keyof ExerciseDraft>(
    key: K,
    value: ExerciseDraft[K],
  ) {
    // The rich text editor reports `<p></p>` for an empty field when it mounts.
    // That is not an edit: it must not raise an error or an unsaved warning.
    if (!editable || sameFieldValue(draft[key], value)) return;
    setTouched((current) => { const next = new Set(current).add(key); if (key === "submissionPolicy") next.add("testCases"); return next; });
    setDraft((current) => key === "submissionPolicy" ? withSubmissionPolicy(current, value as "PRACTICE_ONLY" | "AUTOMATIC" | "MANUAL_REVIEW") : ({ ...current, [key]: value }));
  }

  /** Errors surface per field, next to the input that needs fixing. */
  function errorFor(field: 'title' | 'difficulty' | 'description' | 'solution' | 'test') {
    if (!editable) return null;
    const key = field === 'test' ? 'testCases' : field === 'solution' ? 'solutions' : field;
    if (!touched.has(key)) return null;
    // `missing` no longer includes `test` — answers are optional — so the
    // comparison is widened here rather than widening `missing` itself, which
    // the typed translation keys above depend on staying narrow.
    if (!(missing as readonly string[]).includes(field)) return null;
    // With cases present, the gap is an unfinished one (often a just-added blank
    // case), not a missing first case.
    if (field === 'test' && !draft.quiz && draft.testCases.length > 0) return t('exercise.error.test_incomplete');
    return t(`exercise.error.${field}`);
  }

  function leave(destination = builderPath) {
    if (dirty && !window.confirm(t('exercise.unsaved_confirm'))) return;
    router.push(destination);
  }

  return {
    draft,
    update,
    editable,
    library,
    dirty,
    completeness,
    completeCount,
    saveReady,
    gradingIssues,
    notGradeable,
    missing,
    errorFor,
    isNew: !initialContext.material,
    savedMaterialId,
    previewOpen,
    openPreview: () => setPreviewOpen(true),
    closePreview: () => setPreviewOpen(false),
    leave,
    save: () => saveMutation.mutate(),
    savePending: saveMutation.isPending,
    saveError: saveMutation.error,
    saveConflict:
      saveMutation.isError &&
      toApiError(saveMutation.error).code === 'CONTENT_EDIT_CONFLICT',
  };
}

/** An empty string and the editor's empty paragraph are the same content. */
function sameFieldValue(current: unknown, next: unknown): boolean {
  const plain = (value: unknown) => (value === '<p></p>' ? '' : value);
  return Object.is(plain(current), plain(next));
}

export type ExerciseAuthoring = ReturnType<typeof useExerciseAuthoring>;
