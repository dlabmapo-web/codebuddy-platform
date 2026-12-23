'use client';

import type { LearnCourseOutline } from '@cove/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';

import { orpc } from '@/lib/orpc';
import { useCameFrom } from '@/lib/page-trail';
import { SERVER_READ_FRESH_MS } from '@/lib/server-read';

import {
  filterCourseModules,
  isOutlineItemExpanded,
  nextStep,
  openOnArrival,
  toggleCollapsedId,
} from '../_lib/course-outline';

export function useCourseOutline({
  academyId,
  classId,
  courseId,
  initialOutline,
}: {
  academyId: string;
  /** Null while staff preview a course they have no enrollment in. */
  classId: string | null;
  courseId: string;
  initialOutline: LearnCourseOutline;
}) {
  const searchParams = useSearchParams();
  const requestedLectureId = searchParams.get('lecture');
  const [query, setQuery] = useState('');
  const cameFrom = useCameFrom();
  const [arrival] = useState(() => openOnArrival(initialOutline, requestedLectureId, cameFrom));
  const [collapsedLectureIds, setCollapsedLectureIds] = useState<Set<string>>(
    () => new Set(initialOutline.modules.flatMap((module) => module.lectures.map((lecture) => lecture.id)).filter((id) => id !== arrival.lectureId)),
  );

  const outlineQuery = useQuery({
    queryKey: ['learn', academyId, 'outline', courseId, classId],
    queryFn: () =>
      orpc.learn.getCourseOutline({
        academyId,
        courseId,
        ...(classId ? { classId, mode: "student" as const } : {}),
      }),
    initialData: initialOutline,
    staleTime: SERVER_READ_FRESH_MS,
    retry: false,
  });

  const outline = outlineQuery.data;

  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(
    // Modules closed, so a long course is scannable.
    () => new Set(outline.modules.map((module) => module.id).filter((id) => id !== arrival.moduleId)),
  );

  const modules = useMemo(
    // The whole visible tree is already in memory, so searching must not cost
    // a request per keystroke.
    () => filterCourseModules(outline, query),
    [outline, query],
  );

  const next = useMemo(() => nextStep(outline), [outline]);

  const searching = query.trim().length > 0;

  return {
    course: outline.course,
    progress: outline.progress,
    modules,
    next,
    query,
    setQuery,
    searching,
    requestedLectureId,
    arrivalLectureId: requestedLectureId ?? arrival.lectureId,
    // A search result is useless behind a collapsed header, so filtering
    // overrides the collapsed set rather than fighting it.
    isExpanded: (moduleId: string) =>
      isOutlineItemExpanded({
        collapsedIds,
        forceExpanded: searching,
        id: moduleId,
      }),
    toggleModule: (moduleId: string) =>
      setCollapsedIds((current) => toggleCollapsedId(current, moduleId)),
    isLectureExpanded: (lectureId: string) =>
      isOutlineItemExpanded({
        collapsedIds: collapsedLectureIds,
        forceExpanded: searching || lectureId === requestedLectureId,
        id: lectureId,
      }),
    toggleLecture: (lectureId: string) =>
      setCollapsedLectureIds((current) =>
        toggleCollapsedId(current, lectureId),
      ),
  };
}

export type CourseOutlineState = ReturnType<typeof useCourseOutline>;
