'use client';

import {
  buildCaseCells,
  isTerminalStatus,
  submissionProgressEventSchema,
  type CaseOutcome,
  type SubmissionResult,
} from '@cove/shared';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { orpc } from '@/lib/orpc';
import { useLatestSubmission } from '@/components/workspace/use-latest-submission';

import {
  createSubmissionFallback,
  type SubmissionFallback,
} from '../_lib/submission-fallback';

/**
 * The one fallback. If the stream never delivers — a dropped connection, a
 * proxy that buffers — a single fetch closes it out. Deliberately not a loop:
 * v1 polled up to 400 times per submission.
 */
const FALLBACK_AFTER_MS = 15_000;

type ReportedCase = {
  position: number;
  outcome: CaseOutcome;
  isSample: boolean;
};

export function useSubmission({
  academyId,
  userId,
  classId,
  materialId,
  projectFingerprint,
  initialResult = null,
  initialCode = null,
  initialLatest,
  solveSessionId,
  reopenSolveSession,
}: {
  academyId: string;
  userId: string;
  classId: string;
  materialId: string;
  projectFingerprint?: string;
  /**
   * A historical attempt's verdict, shown until this sitting produces one.
   *
   * Entering from Answer records opens the Result tab on the attempt the
   * student chose to review, exactly as it read when they submitted it.
   */
  initialResult?: SubmissionResult | null;
  /** The code that historical attempt was made with, when it is known. */
  initialCode?: string | null;
  initialLatest?: import("@cove/shared").LatestSubmission | null;
  /** The sitting this attempt belongs to; the server owns its elapsed time. */
  solveSessionId?: string | null;
  /** Opens a fresh sitting after the server rejected the current one. */
  reopenSolveSession?: () => Promise<{ solveSessionId: string } | null>;
}) {
  const queryClient = useQueryClient();
  const latest = useLatestSubmission({ academyId, materialId, classId, mode: 'student' }, userId, true, initialLatest);
  const [phase, setPhase] = React.useState<'queued' | 'compiling' | 'running' | 'retrying'>('queued');
  const [submitting, setSubmitting] = React.useState(false);
  const [submissionId, setSubmissionId] = React.useState<string | null>(null);
  /** The code each accepted attempt was made with, so a verdict is never explained against later edits. */
  const [accepted, setAccepted] = React.useState<{ submissionId: string; code: string } | null>(null);
  const [totalCount, setTotalCount] = React.useState(0);
  const [reported, setReported] = React.useState<ReportedCase[]>([]);
  const [result, setResult] = React.useState<SubmissionResult | null>(
    initialResult,
  );
  const [error, setError] = React.useState<unknown>(null);

  /**
   * Previous/Next swaps the exercise without remounting, so a selected
   * historical verdict has to stop describing the workspace the moment it
   * stops being the one it belongs to. Adjusting during render is React's
   * documented pattern; an effect would paint the old verdict for a frame.
   */
  const [trackedResultId, setTrackedResultId] = React.useState(
    initialResult?.submissionId ?? null,
  );
  if (trackedResultId !== (initialResult?.submissionId ?? null)) {
    setTrackedResultId(initialResult?.submissionId ?? null);
    setResult(initialResult);
    setReported([]);
    setError(null);
  }

  const requestRef = React.useRef<{code: string; materialId: string; classId: string; projectFingerprint?: string; id: string} | null>(null);
  const sourceRef = React.useRef<EventSource | null>(null);
  const fallbackRef = React.useRef<SubmissionFallback | null>(null);
  const announcedRef = React.useRef('');

  const teardown = React.useCallback(() => {
    sourceRef.current?.close();
    sourceRef.current = null;
    fallbackRef.current?.cancel();
    fallbackRef.current = null;
  }, []);

  React.useEffect(() => teardown, [teardown]);

  const loadResult = React.useCallback(
    async (id: string) => {
      try {
        const fetched = await orpc.learn.getSubmission({
          academyId,
          submissionId: id,
        });
        if (!isTerminalStatus(fetched.status)) return false;
        setResult(previous => previous?.submissionId === fetched.submissionId &&
          (previous.manualAssessment?.reviewVersion ?? 0) > (fetched.manualAssessment?.reviewVersion ?? 0) ? previous : fetched);
        setSubmitting(false);
        teardown();
        // The stream and the fallback can both deliver one verdict; its
        // progress is refreshed once. A teacher's later review is a new one.
        const verdict = `${fetched.submissionId}:${fetched.status}:${fetched.manualAssessment?.reviewVersion ?? 0}`;
        if (announcedRef.current === verdict) return true;
        announcedRef.current = verdict;
        // The verdict moves progress, so the outline and catalog are stale.
        void queryClient.invalidateQueries({ queryKey: ['learn', academyId] });
        void queryClient.invalidateQueries({ queryKey: ['latest-submission', userId, academyId, materialId] });
        return true;
      } catch (caught) {
        setError(caught);
        setSubmitting(false);
        teardown();
        return true;
      }
    },
    [academyId, queryClient, teardown, userId, materialId],
  );

  React.useEffect(() => {
    if (result?.status !== 'RECORDED') return;
    const refresh = (event?: Event) => {
      const detail = (event as CustomEvent | undefined)?.detail;
      if (detail && (detail.academyId !== academyId || (detail.submissionId && detail.submissionId !== result.submissionId))) return;
      void loadResult(result.submissionId);
    };
    window.addEventListener('cove:assessment-changed', refresh); window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('cove:assessment-changed', refresh); window.removeEventListener('focus', refresh); };
  }, [academyId, result?.submissionId, result?.status, loadResult]);

  const submit = React.useCallback(
    async (code: string) => {
      teardown();
      setPhase('queued');
      setSubmitting(true);
      setResult(null);
      setReported([]);
      setError(null);

      requestRef.current = requestRef.current?.code === code && requestRef.current.materialId === materialId && requestRef.current.classId === classId && requestRef.current.projectFingerprint === projectFingerprint
        ? requestRef.current : {code, materialId, classId, projectFingerprint, id: crypto.randomUUID()};
      const identity = {requestId: requestRef.current.id, manualAssessmentVersion: 1 as const, ...(projectFingerprint ? { projectFingerprint } : {})};
      let accepted: { submissionId: string; totalCount: number; result?: SubmissionResult };
      try {
        accepted = await orpc.learn.submit({
          academyId,
          classId,
          materialId,
          code,
          ...identity,
          ...(solveSessionId ? { solveSessionId } : {}),
        });
      } catch (caught) {
        // An expired or mismatched sitting is not the student's problem: open
        // a fresh one and retry once, so a tab left open overnight costs them
        // a moment rather than the submission.
        if (isSolveSessionInvalid(caught) && reopenSolveSession) {
          const reopened = await reopenSolveSession();
          try {
            accepted = await orpc.learn.submit({
              academyId,
              classId,
              materialId,
              code,
              ...identity,
              ...(reopened ? { solveSessionId: reopened.solveSessionId } : {}),
            });
          } catch (retried) {
            setError(retried);
            setSubmitting(false);
            return;
          }
        } else {
          setError(caught);
          setSubmitting(false);
          return;
        }
      }

      if (accepted.result?.status === 'RECORDED') {
        setSubmissionId(accepted.submissionId); setTotalCount(0); setResult(accepted.result); setSubmitting(false);
        requestRef.current = null;
        const assessment = accepted.result.manualAssessment!;
        queryClient.setQueryData(['latest-submission', userId, academyId, materialId, 'student', classId, false, undefined], {
          submissionId: accepted.submissionId, createdAt: accepted.result.createdAt, submissionPolicy: 'MANUAL_REVIEW',
          status: assessment.state, scoreHundredths: assessment.scoreHundredths, maximumHundredths: assessment.maximumHundredths,
        });
        return;
      }
      requestRef.current = null;
      setAccepted({ submissionId: accepted.submissionId, code });
      void queryClient.invalidateQueries({ queryKey: ['latest-submission', userId, academyId, materialId] });
      setSubmissionId(accepted.submissionId);
      setTotalCount(accepted.totalCount);

      // The stream is proxied through the web app: `EventSource` cannot set an
      // Authorization header, and the session cookie only works same-origin.
      const source = new EventSource(
        `/api/learn/submissions/${accepted.submissionId}/stream?academyId=${academyId}`,
      );
      sourceRef.current = source;

      source.addEventListener('phase', event => {
        if (sourceRef.current !== source) return;
        const stage = (event as MessageEvent<string>).data;
        if (stage === 'compiling' || stage === 'running') {
          setPhase(previous => previous === 'running' ? previous : stage);
          fallbackRef.current?.touch();
        }
      });
      source.addEventListener('progress', (event) => {
        if (sourceRef.current !== source) return;
        const payload = submissionProgressEventSchema.safeParse(
          JSON.parse((event as MessageEvent<string>).data),
        );
        if (!payload.success || payload.data.submissionId !== accepted.submissionId) return;
        setPhase('running');
        setReported((current) => [
          ...current.filter((item) => item.position !== payload.data.position),
          payload.data,
        ]);
        fallbackRef.current?.touch();
      });

      let retries = 0;
      source.addEventListener('result', event => {
        if (sourceRef.current !== source) return;
        const { status, retry = 0 } = JSON.parse((event as MessageEvent<string>).data);
        if (status === 'QUEUED' || status === 'RUNNING') {
          if (retry > retries) {
            // The judge failed, not the student. Every case runs once more, so
            // what the first run showed no longer counts.
            retries = retry;
            setReported([]);
            setPhase('retrying');
            fallbackRef.current?.touch();
          }
          return;
        }
        void loadResult(accepted.submissionId);
      });

      source.onerror = (event) => {
        if (event instanceof MessageEvent) {
          setError(new Error('GRADING_UNAVAILABLE'));
          setSubmitting(false);
          teardown();
        }
        // Do not tear down: `EventSource` reconnects on its own, and the
        // fallback below covers the case where it never recovers.
      };

      fallbackRef.current = createSubmissionFallback(
        () => void loadResult(accepted.submissionId),
        FALLBACK_AFTER_MS,
      );
      fallbackRef.current.touch();
    },
    [
      academyId,
      classId,
      loadResult,
      materialId,
      projectFingerprint,
      queryClient,
      reopenSolveSession,
      solveSessionId,
      teardown,
      userId,
    ],
  );

  const cells = React.useMemo(
    () =>
      buildCaseCells({
        totalCount: result?.totalCount ?? totalCount,
        reported: result
          ? result.cases.map((item) => ({
              position: item.position,
              outcome: item.outcome,
              isSample: item.isSample,
            }))
          : reported,
      }),
    [reported, result, totalCount],
  );

  return {
    refreshSummary: () => { void latest.refetch(); }, summaryRefreshing: latest.isFetching, latestSubmission: latest.data, summaryLoading: latest.isPending, summaryError: latest.isError,
    submit,
    submitting,
    phase,
    submissionId,
    result,
    /** The code the shown verdict is about. Null when it is not known. */
    submittedCode: !result ? null
      : accepted?.submissionId === result.submissionId ? accepted.code
      : initialResult?.submissionId === result.submissionId ? initialCode
      : null,
    error,
    cells,
    reset: () => {
      teardown();
      setSubmitting(false);
      setSubmissionId(null);
      setTotalCount(0);
      // Back to nothing, not back to the historical verdict: a transition has
      // left the attempt this workspace was opened on.
      setResult(null);
      setTrackedResultId(null);
      setReported([]);
      setError(null);
    },
  };
}

/** The one refusal a submit may recover from by opening a fresh sitting. */
function isSolveSessionInvalid(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = (error as { code?: unknown; data?: { code?: unknown } }).code
    ?? (error as { data?: { code?: unknown } }).data?.code;
  return code === 'SOLVE_SESSION_INVALID';
}

type StudentSubmission = ReturnType<typeof useSubmission>;
export type SubmissionState = Omit<StudentSubmission, 'phase'> & Partial<Pick<StudentSubmission, 'phase'>>;
