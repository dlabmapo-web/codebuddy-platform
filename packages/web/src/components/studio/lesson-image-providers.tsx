'use client';

import * as React from 'react';

import { LessonVideoScopeProvider, manualVideoScope } from '@/components/video/lesson-video';
import { PrivateImageContext } from '@/components/editor/private-image-context';
import { lessonImageResolver } from '@/lib/lesson-images';

/**
 * Lets every statement below show a programming problem's private pictures and videos.
 *
 * `staff` readers (history, live monitoring) may be looking at a problem that
 * is no longer reachable for learners; they fall back to a reviewer preview,
 * which the server refuses to anyone without review permission.
 */
export function ExerciseImageProvider({ academyId, materialId, preview = false, staff = false, local, children }: {
  academyId: string;
  /** Absent for a problem not saved yet: only this session's uploads can show. */
  materialId?: string;
  preview?: boolean;
  staff?: boolean;
  /** Pictures uploaded in this editing session, shown before the problem is saved. */
  local?: ReadonlyMap<string, string>;
  children: React.ReactNode;
}) {
  const server = React.useMemo(() => lessonImageResolver(materialId ? {
    kind: 'exercise', academyId, materialId, ...(preview ? { preview: 'true' } : staff ? { staff: 'true' } : {}),
  } : null), [academyId, materialId, preview, staff]);
  const resolve = React.useCallback((src: string) => local?.get(src) ? Promise.resolve(local.get(src)!) : server(src), [local, server]);
  const videos = React.useMemo(() => materialId ? { kind: 'material' as const, academyId, id: materialId } : null, [academyId, materialId]);
  return <LessonVideoScopeProvider scope={videos}><PrivateImageContext.Provider value={local ? resolve : server}>{children}</PrivateImageContext.Provider></LessonVideoScopeProvider>;
}

/** The same for a quiz, written-answer, Turtle or short-answer material, through its own scope. */
export function ManualImageProvider({ scope, children }: {
  scope: { academyId: string; materialId: string; classId?: string; submissionId?: string; preview?: boolean };
  children: React.ReactNode;
}) {
  const { academyId, materialId, classId, submissionId, preview } = scope;
  const resolve = React.useMemo(() => lessonImageResolver({
    kind: 'manual', academyId, materialId, classId, submissionId, ...(preview ? { preview: 'true' } : {}),
  }), [academyId, materialId, classId, submissionId, preview]);
  const videos = React.useMemo(() => manualVideoScope({ academyId, materialId, classId, submissionId }), [academyId, materialId, classId, submissionId]);
  return <LessonVideoScopeProvider scope={videos}><PrivateImageContext.Provider value={resolve}>{children}</PrivateImageContext.Provider></LessonVideoScopeProvider>;
}
