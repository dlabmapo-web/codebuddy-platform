'use client';
import {videoApi} from "@/lib/video-api";

import { manualApi } from '@/lib/manual-api';
import { explanationApi } from '@/lib/explanation-api';
import { pdfApi } from '@/lib/pdf-api';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { toApiError } from '@/lib/api-errors';
import { orpc } from '@/lib/orpc';
import { placeOnPath, useCameFrom } from '@/lib/page-trail';
import { claimServerRead } from '@/lib/server-read';

import {
  countLectures,
  courseOutlineQueryKey,
  courseTrashQueryKey,
  locateItem,
  moduleOfParent,
  movedTree,
  renumbered,
  reordered,
  withVisibility,
  type CourseTree,
  type VisibilityTarget,
  type MoveKind,
  type MoveLocation,
} from '../_lib/course-tree';

/** A move the author can still undo from the toast. */
export type LastMove = {
  kind: MoveKind;
  itemId: string;
  title: string;
  from: MoveLocation;
  to: MoveLocation;
};

/** What the toast under the builder is saying, if anything. */
export type MoveNotice =
  | { id: number; kind: 'moved'; move: LastMove; destination: string }
  | { id: number; kind: 'undone' }
  | { id: number; kind: 'undo_unavailable' }
  | { id: number; kind: 'undo_failed'; error: unknown }
  | { id: number; kind: 'move_failed'; error: unknown };

/**
 * Codes meaning the tree the author chose from is no longer the course: the
 * item or a destination moved or vanished in another session.
 */
const staleMoveCodes = new Set([
  'CONTENT_MOVE_STALE',
  'CONTENT_PARENT_MISMATCH',
]);

type BuilderTarget = {
  academyId: string;
  courseId: string;
};

function outlineIds(tree: CourseTree) {
  return tree.modules.flatMap((courseModule) => [
    courseModule.id,
    ...courseModule.lectures.map((lecture) => lecture.id),
  ]);
}

export function useCourseBuilder({
  target,
  initialTree,
  serverReadToken,
  treeStaleTime = 30_000,
  canEditCurriculum,
  canEditExercises,
}: {
  target: BuilderTarget;
  initialTree: CourseTree;
  serverReadToken?: string;
  treeStaleTime?: number;
  canEditCurriculum: boolean;
  canEditExercises: boolean;
}) {
  const { academyId, courseId } = target;
  const queryClient = useQueryClient();
  const queryKey = courseOutlineQueryKey(academyId, courseId);
  const [moduleTitle, setModuleTitle] = useState('');
  const [lectureModuleId, setLectureModuleId] = useState<string | null>(null);
  const [lectureTitle, setLectureTitle] = useState('');

  const treeQuery = useQuery({
    queryKey,
    queryFn: () => orpc.academyCourses.getOutline(target),
    initialData: initialTree,
    staleTime: treeStaleTime,
    retry: false,
  });
  // initialData only seeds an empty query. A same-course notification refresh
  // supplies a new server snapshot to an already mounted/cached builder.
  // Consume that snapshot once; back/forward must not replay an older tree.
  useEffect(() => {
    if (claimServerRead(serverReadToken)) {
      queryClient.setQueryData(courseOutlineQueryKey(academyId, courseId), initialTree);
    }
  }, [academyId, courseId, initialTree, queryClient, serverReadToken]);
  const tree = treeQuery.data;
  const editable = canEditCurriculum;
  const exerciseEditable = canEditExercises;

  function isPdf(id: string) {
    return tree.modules.some((m) =>
      m.lectures.some((l) =>
        l.materials.some((row) => row.id === id && row.type === 'PDF_DOCUMENT'),
      ),
    );
  }

  function applyTree(next: CourseTree) {
    // Legacy edit responses contain a full tree without the release metadata.
    if (tree.visibility && !next.visibility) {
      void treeQuery.refetch();
      return;
    }
    queryClient.setQueryData(queryKey, next);
  }

  const [visibilityTarget, setVisibilityTarget] = useState<string | null>(null);
  const visibilityChange = useMutation({
    mutationFn: (selection: { isVisible: boolean; ids: string[]; expectedVersion: string }) =>
      orpc.academyCourses.changeLibraryVisibility({ ...target, ...selection }),
    onSuccess: next => {
      applyTree(next);
      setVisibilityTarget(null);
    },
    onError: () => { void treeQuery.refetch(); },
  });

  /**
   * Show a visibility change before the server confirms it.
   *
   * The write reloads the whole course, which is most of a second against a
   * remote database; the flag itself is one bit the page already knows. The
   * previous tree is kept so a refused write puts the eye back.
   */
  async function flipOptimistically(
    target: VisibilityTarget,
    id: string,
    isVisible: boolean | undefined,
  ) {
    if (isVisible === undefined) return { previous: undefined };
    await queryClient.cancelQueries({ queryKey });
    const previous = queryClient.getQueryData<CourseTree>(queryKey);
    if (previous) {
      queryClient.setQueryData(
        queryKey,
        withVisibility(previous, target, id, isVisible),
      );
    }
    return { previous };
  }

  function restoreTree(context: { previous?: CourseTree } | undefined) {
    if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
  }

  const setCourseVisibilityMutation = useMutation({
    mutationFn: (isVisible: boolean) =>
      orpc.academyCourses.setVisibility({ academyId, courseId, isVisible }),
    onMutate: (isVisible) => flipOptimistically('course', courseId, isVisible),
    onError: (_error, _input, context) => restoreTree(context),
    onSuccess: (course) => {
      const current = queryClient.getQueryData<CourseTree>(queryKey) ?? tree;
      applyTree({ ...current, course });
      // Listing a master can create its first release. Both the listing flag
      // and campus course visibility are part of the optimistic version.
      if (current.visibility) return treeQuery.refetch();
    },
  });

  /**
   * Show every module, lecture and problem at once.
   *
   * The action that makes a course arriving complete — copied from the library,
   * or filled by the workbook importer — teachable. Doing it a row at a time is
   * several hundred requests, which is how courses end up published and empty.
   */
  const setContentVisibilityMutation = useMutation({
    mutationFn: () =>
      orpc.academyCourses.setContentVisibility({
        academyId,
        courseId,
        isVisible: true,
      }),
    onSuccess: applyTree,
  });

  const createModuleMutation = useMutation({
    mutationFn: () =>
      orpc.academyCourses.createModule({
        ...target,
        title: moduleTitle,
        description: '',
      }),
    onSuccess: (next) => {
      applyTree(next);
      setModuleTitle('');
    },
  });
  const updateModuleMutation = useMutation({
    mutationFn: (input: {
      moduleId: string;
      title?: string;
      isVisible?: boolean;
    }) => orpc.academyCourses.updateModule({ ...target, ...input }),
    onMutate: (input) =>
      flipOptimistically('module', input.moduleId, input.isVisible),
    onError: (_error, _input, context) => restoreTree(context),
    onSuccess: applyTree,
  });
  const deleteModuleMutation = useMutation({
    mutationFn: (moduleId: string) =>
      orpc.academyCourses.deleteModule({ ...target, moduleId }),
    onSuccess: applyTree,
  });
  const reorderModulesMutation = useMutation({
    mutationFn: (orderedModuleIds: string[]) =>
      orpc.academyCourses.reorderModules({ ...target, orderedModuleIds }),
    // Reordered on screen at once; a dragged chapter must not spring back
    // to where it was for the length of a round trip.
    onMutate: async (orderedModuleIds) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<CourseTree>(queryKey);
      if (previous) {
        const byId = new Map(previous.modules.map((item) => [item.id, item]));
        const modules = orderedModuleIds.flatMap((id) => byId.get(id) ?? []);
        if (modules.length === previous.modules.length) {
          queryClient.setQueryData(
            queryKey,
            renumbered({ ...previous, modules }),
          );
        }
      }
      return { previous };
    },
    onError: (_error, _input, context) => restoreTree(context),
    onSuccess: applyTree,
  });
  const createLectureMutation = useMutation({
    mutationFn: () =>
      orpc.academyCourses.createLecture({
        ...target,
        moduleId: lectureModuleId!,
        title: lectureTitle,
        description: '',
      }),
    onSuccess: (next) => {
      applyTree(next);
      setLectureModuleId(null);
      setLectureTitle('');
    },
  });
  const updateLectureMutation = useMutation({
    mutationFn: (input: {
      lectureId: string;
      title?: string;
      isVisible?: boolean;
    }) => orpc.academyCourses.updateLecture({ ...target, ...input }),
    onMutate: (input) =>
      flipOptimistically('lecture', input.lectureId, input.isVisible),
    onError: (_error, _input, context) => restoreTree(context),
    onSuccess: applyTree,
  });
  const setExerciseVisibilityMutation = useMutation({
    mutationFn: (input: {
      lectureId: string;
      materialId: string;
      isVisible: boolean;
    }) =>
      isExplanation(input.materialId) ? explanationApi.mutate({ ...target, ...input }).then(() => orpc.academyCourses.getOutline(target)) : isVideo(input.materialId) ? videoApi.mutate({...target,...input}).then(()=>orpc.academyCourses.getOutline(target)) : isManual(input.materialId) ? manualApi.visibility({...target,...input}).then(()=>orpc.academyCourses.getOutline(target)) : isPdf(input.materialId)
        ? pdfApi
            .mutate({ ...target, ...input })
            .then(() => orpc.academyCourses.getOutline(target))
        : orpc.academyCourses.setExerciseVisibility({ ...target, ...input }),
    onMutate: (input) =>
      flipOptimistically('exercise', input.materialId, input.isVisible),
    onError: (_error, _input, context) => restoreTree(context),
    onSuccess: applyTree,
  });
  const deleteLectureMutation = useMutation({
    mutationFn: (lectureId: string) =>
      orpc.academyCourses.deleteLecture({ ...target, lectureId }),
    onSuccess: applyTree,
  });
  const moveLectureMutation = useMutation({
    mutationFn: (input: {
      lectureId: string;
      fromModuleId: string;
      toModuleId: string;
      toIndex: number;
    }) => orpc.academyCourses.moveLecture({ ...target, ...input }),
    onSuccess: applyTree,
  });
  const isExplanation = (id: string) => tree.modules.some(m => m.lectures.some(l => l.materials.some(x => x.id === id && x.type === 'EXPLANATION')));
  const isVideo=(id:string)=>tree.modules.some(m=>m.lectures.some(l=>l.materials.some(x=>x.id===id&&x.type==='VIDEO_LESSON')));
  const isManual=(id:string)=>tree.modules.some(m=>m.lectures.some(l=>l.materials.some(x=>x.id===id&&(x.type==='TURTLE_EXERCISE'||x.type==='WRITTEN_RESPONSE'||x.type==='MULTIPLE_CHOICE'))));
  const trashMaterialMutation = useMutation({
    mutationFn: (materialId: string) =>
      orpc.academyCourses.trashMaterial({ ...target, materialId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey, exact: true }),
        queryClient.invalidateQueries({ queryKey: courseTrashQueryKey(academyId, courseId), exact: true }),
      ]);
    },
  });
  const moveExerciseMutation = useMutation({
    mutationFn: (input: {
      materialId: string;
      fromLectureId: string;
      toLectureId: string;
      toIndex: number;
    }) => orpc.academyCourses.moveExercise({ ...target, ...input }),
    onSuccess: applyTree,
  });
  const [notice, setNotice] = useState<MoveNotice | null>(null);
  // Back from a lesson or its editor, the author carries on where they were.
  const cameFrom = useCameFrom();
  const [arrival] = useState(() =>
    placeOnPath(tree, cameFrom, (lecture) => lecture.materials.map((item) => item.id)),
  );
  const [revealId, setRevealId] = useState<string | null>(
    arrival && (arrival.materialId ?? arrival.lectureId),
  );
  const movePending =
    reorderModulesMutation.isPending ||
    moveLectureMutation.isPending ||
    moveExerciseMutation.isPending;
  // Otherwise the page opens as a list of modules. Collapsed ids only, so anything
  // added while it is open starts open. Both trees, because the cached one may
  // be older than the server's, which replaces it after the first render.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set(
      [...outlineIds(initialTree), ...outlineIds(tree)].filter(
        (id) => id !== arrival?.moduleId && id !== arrival?.lectureId,
      ),
    ),
  );
  // Library sync archived these: hidden, kept for student work. They and
  // everything under them are never shown again or moved by hand (the API
  // refuses too), and nothing new is put inside them.
  const archivedIds = new Set(tree.course.provenance?.linked?.archivedIds ?? []);
  const archivedRows = new Set<string>();
  for (const courseModule of tree.modules) {
    const moduleArchived = archivedIds.has(courseModule.id);
    if (moduleArchived) archivedRows.add(courseModule.id);
    for (const lecture of courseModule.lectures) {
      const lectureArchived = moduleArchived || archivedIds.has(lecture.id);
      if (lectureArchived) archivedRows.add(lecture.id);
      for (const material of lecture.materials)
        if (lectureArchived || archivedIds.has(material.id)) archivedRows.add(material.id);
    }
  }

  /**
   * One move, from wherever the item is now to `to`.
   *
   * Throws on failure so the dialog can stay open with the author's choice
   * intact. A stale tree is refetched on the way out, so the choice they make
   * next is made against the course as it now is.
   */
  async function performMove(kind: MoveKind, itemId: string, to: MoveLocation) {
    const from = locateItem(tree, kind, itemId);
    if (!from) throw new Error('The item is no longer in this course.');
    // Shown in its new place at once, from either the dialog or a drop. The
    // server's tree replaces this when it answers; a refusal puts it back.
    await queryClient.cancelQueries({ queryKey });
    const previous = queryClient.getQueryData<CourseTree>(queryKey);
    if (previous) {
      queryClient.setQueryData(
        queryKey,
        renumbered(movedTree(previous, kind, itemId, to)),
      );
    }
    try {
      if (kind === 'lecture') {
        await moveLectureMutation.mutateAsync({
          lectureId: itemId,
          fromModuleId: from.parentId,
          toModuleId: to.parentId,
          toIndex: to.index,
        });
      } else {
        await moveExerciseMutation.mutateAsync({
          materialId: itemId,
          fromLectureId: from.parentId,
          toLectureId: to.parentId,
          toIndex: to.index,
        });
      }
    } catch (error) {
      restoreTree({ previous });
      const code = toApiError(error).code;
      if (code && staleMoveCodes.has(code)) void treeQuery.refetch();
      throw error;
    }

    // The destination is opened wherever it was collapsed, so the row the
    // author is about to be shown is actually on the page.
    const destinationModule = moduleOfParent(tree, kind, to.parentId);
    setCollapsed((current) => {
      const next = new Set(current);
      if (destinationModule) next.delete(destinationModule.id);
      next.delete(to.parentId);
      return next;
    });
    setRevealId(itemId);
    return from;
  }

  function destinationLabel(kind: MoveKind, parentId: string) {
    const courseModule = moduleOfParent(tree, kind, parentId);
    if (!courseModule) return '';
    if (kind === 'lecture') return courseModule.title;
    const lecture = courseModule.lectures.find((item) => item.id === parentId);
    return lecture
      ? `${courseModule.title} › ${lecture.title}`
      : courseModule.title;
  }

  const structuralError = [
    createModuleMutation,
    updateModuleMutation,
    reorderModulesMutation,
    createLectureMutation,
    updateLectureMutation,
    setExerciseVisibilityMutation,
    setCourseVisibilityMutation,
    setContentVisibilityMutation,
  ].find((mutation) => mutation.isError)?.error;

  return {
    tree,
    target,
    visibilityTarget,
    openVisibility: (id: string | null) => {
      if (visibilityChange.isPending) return;
      visibilityChange.reset();
      setVisibilityTarget(id);
    },
    visibilityChange,
    /** Archived by library sync, or inside something that is: read-only placement and visibility. */
    isArchived: (id: string) => archivedRows.has(id),
    /** Archived by library sync itself, where the row says so. */
    isArchivedRoot: (id: string) => archivedIds.has(id),
    refresh: () => treeQuery.refetch(),
    editable,
    exerciseEditable,
    moduleTitle,
    setModuleTitle,
    lectureModuleId,
    lectureTitle,
    setLectureTitle,
    lectureCount: countLectures(tree),
    structuralError,
    isCollapsed: (id: string) => collapsed.has(id),
    toggleCollapsed: (id: string) =>
      setCollapsed((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    expand: (id: string) =>
      setCollapsed((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      }),
    createModulePending: createModuleMutation.isPending,
    createLecturePending: createLectureMutation.isPending,
    createModule: () => createModuleMutation.mutate(),
    startLecture: (moduleId: string) => {
      setLectureModuleId(moduleId);
      setLectureTitle('');
    },
    cancelLecture: () => setLectureModuleId(null),
    createLecture: () => createLectureMutation.mutate(),
    renameModule: (moduleId: string, title: string) =>
      updateModuleMutation.mutate({ moduleId, title }),
    setCourseVisible: (isVisible: boolean) =>
      setCourseVisibilityMutation.mutate(isVisible),
    showAllContent: () => setContentVisibilityMutation.mutate(),
    setContentVisiblePending: setContentVisibilityMutation.isPending,
    /**
     * Whether this row's visibility toggle is the one mid-request.
     *
     * Per row rather than one flag: flipping a lecture must not put a spinner
     * in every toggle on the page, only in the one that was pressed.
     */
    visibilityPending: (id: string) =>
      (setCourseVisibilityMutation.isPending && id === tree.course.id) ||
      (updateModuleMutation.isPending &&
        updateModuleMutation.variables?.moduleId === id &&
        updateModuleMutation.variables.isVisible !== undefined) ||
      (updateLectureMutation.isPending &&
        updateLectureMutation.variables?.lectureId === id &&
        updateLectureMutation.variables.isVisible !== undefined) ||
      (setExerciseVisibilityMutation.isPending &&
        setExerciseVisibilityMutation.variables?.materialId === id),
    setModuleVisible: (moduleId: string, isVisible: boolean) =>
      updateModuleMutation.mutate({ moduleId, isVisible }),
    // Deletes resolve or reject for the dialog that asked, which shows the
    // reason beside the row instead of at the foot of the page (QA-004).
    deleteModule: (moduleId: string) => deleteModuleMutation.mutateAsync(moduleId),
    renameLecture: (lectureId: string, title: string) =>
      updateLectureMutation.mutate({ lectureId, title }),
    setLectureVisible: (lectureId: string, isVisible: boolean) =>
      updateLectureMutation.mutate({ lectureId, isVisible }),
    deleteLecture: (lectureId: string) =>
      deleteLectureMutation.mutateAsync(lectureId),
    trashMaterial: (materialId: string) => trashMaterialMutation.mutateAsync(materialId),
    /*
     * The three moves. Each rebuilds the whole sibling ordering from the tree
     * already in hand, because the endpoint verifies the set it receives
     * matches the parent's children exactly. Callers report a destination
     * index and nothing else; the arithmetic lives here rather than in a row.
     */
    moveModule: (moduleId: string, toIndex: number) => {
      const ids = tree.modules.map((item) => item.id);
      const from = ids.indexOf(moduleId);
      if (from < 0 || from === toIndex) return;
      reorderModulesMutation.mutate(reordered(ids, from, toIndex));
    },
    /**
     * Move a lecture to any chapter, or a problem to any lecture, of this
     * course. Resolves once the server has the new tree; rejects with the
     * API error otherwise.
     */
    move: async (kind: MoveKind, itemId: string, to: MoveLocation) => {
      const from = await performMove(kind, itemId, to);
      setNotice({
        id: Date.now(),
        kind: 'moved',
        destination: destinationLabel(kind, to.parentId),
        move: { kind, itemId, title: from.title, from, to },
      });
    },
    /**
     * A move from a drop. Nothing waits on it, so a failure is reported in the
     * toast rather than thrown to a dialog that does not exist.
     */
    moveFromDrag: async (kind: MoveKind, itemId: string, to: MoveLocation) => {
      try {
        const from = await performMove(kind, itemId, to);
        setNotice({
          id: Date.now(),
          kind: 'moved',
          destination: destinationLabel(kind, to.parentId),
          move: { kind, itemId, title: from.title, from, to },
        });
      } catch (error) {
        setNotice({ id: Date.now(), kind: 'move_failed', error });
      }
    },
    movePending,
    notice,
    dismissNotice: () => setNotice(null),
    /**
     * Put a move back where it came from.
     *
     * Refused when the tree no longer holds the item, or no longer holds its
     * original parent: a lecture deleted in the meantime is not somewhere
     * anything can return to.
     */
    undoMove: async (move: LastMove) => {
      const originExists =
        move.kind === 'lecture'
          ? tree.modules.some((item) => item.id === move.from.parentId)
          : tree.modules.some((item) =>
              item.lectures.some(
                (lecture) => lecture.id === move.from.parentId,
              ),
            );
      if (!originExists || !locateItem(tree, move.kind, move.itemId)) {
        setNotice({ id: Date.now(), kind: 'undo_unavailable' });
        return;
      }
      try {
        await performMove(move.kind, move.itemId, move.from);
        setNotice({ id: Date.now(), kind: 'undone' });
      } catch (error) {
        setNotice({ id: Date.now(), kind: 'undo_failed', error });
      }
    },
    revealId,
    clearReveal: () => setRevealId(null),
    setExerciseVisible: (
      lectureId: string,
      materialId: string,
      isVisible: boolean,
    ) =>
      setExerciseVisibilityMutation.mutate({
        lectureId,
        materialId,
        isVisible,
      }),
  };
}

export type CourseBuilderState = ReturnType<typeof useCourseBuilder>;
