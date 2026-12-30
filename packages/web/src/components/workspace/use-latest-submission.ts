'use client';
import type { LatestSubmission } from "@cove/shared";

import { useSubmissionStatus } from './use-submission-status';
import { orpc } from '@/lib/orpc';

type LatestSubmissionInput = {
  academyId: string; materialId: string; classId?: string; mode: 'student' | 'staff-practice'; preview?: boolean; gradingRevision?: number;
};
export function latestSubmissionKey(input: LatestSubmissionInput, userId: string) {
  return ['latest-submission', userId, input.academyId, input.materialId, input.mode, input.classId, input.preview ?? false, input.gradingRevision];
}

/** A student's page follows a running submission by its stream (`useSubmission`). Staff practice polls. */
export function useLatestSubmission(input: LatestSubmissionInput, userId: string, enabled = true, seed?: LatestSubmission | null) {
  return useSubmissionStatus({
    queryKey: latestSubmissionKey(input, userId),
    read: signal => orpc.learn.getLatestSubmission(input, { signal }), enabled, seed, streamed: input.mode === 'student',
  });
}
