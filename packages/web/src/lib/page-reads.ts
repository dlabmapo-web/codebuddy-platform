import { cache } from 'react';

import { createServerORPCClient } from './orpc-server';

/**
 * Reads a page and its tab title share, resolved once per request.
 *
 * `cache()` compares arguments by identity, so these take plain values rather
 * than one input object.
 */
export const readExerciseBootstrap = cache((
  academyId: string,
  materialId: string,
  preview: boolean,
  studentMode: boolean,
  classId: string | undefined,
  submissionId: string | undefined,
) => createServerORPCClient().learn.getExerciseBootstrap({
  academyId,
  materialId,
  ...(preview ? { preview: true } : {}),
  ...(studentMode ? { mode: 'student' as const } : {}),
  ...(classId ? { classId } : {}),
  ...(submissionId ? { submissionId } : {}),
}));

export const readCourseOutline = cache((
  academyId: string,
  courseId: string,
  studentMode: boolean,
  classId: string | undefined,
) => createServerORPCClient().learn.getCourseOutline({
  academyId,
  courseId,
  ...(studentMode ? { mode: 'student' as const } : {}),
  ...(classId ? { classId } : {}),
}));

export const readStaffCourse = cache((academyId: string, courseId: string) =>
  createServerORPCClient().academyCourses.getOutline({ academyId, courseId }));

export const readManagedClass = cache((academyId: string, classId: string) =>
  createServerORPCClient().academyClasses.get({ academyId, classId }));

export const readLearnClass = cache((academyId: string, classId: string) =>
  createServerORPCClient().learn.getClass({ academyId, classId }));

export const readAuthoredExercise = cache((
  academyId: string,
  courseId: string,
  lectureId: string,
  materialId: string,
) => createServerORPCClient().academyCourses.getExercise({ academyId, courseId, lectureId, materialId }));

export const readSubmissionReview = cache((
  academyId: string,
  classId: string,
  membershipId: string,
  submissionId: string,
) => createServerORPCClient().teacherProgress.getSubmissionReview({ academyId, classId, membershipId, submissionId }));
