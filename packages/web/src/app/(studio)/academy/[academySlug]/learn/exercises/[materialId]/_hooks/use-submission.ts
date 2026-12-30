'use client';

import {
  buildCaseCells,
  isTerminalStatus,
  submissionProgressEventSchema,
  submissionResultEventSchema,
  type CaseOutcome,
  type LatestSubmission,
  type SubmissionResult,
} from '@cove/shared';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { orpc } from '@/lib/orpc';
import { latestSubmissionKey, useLatestSubmission } from '@/components/workspace/use-latest-submission';
import { newestSummary, submissionReadDenied } from '@/components/workspace/use-submission-status';

import {
  createSubmissionFallback,
  type SubmissionFallback,
} from '../_lib/submission-fallback';

/**
 * How long the stream may be quiet — a dropped connection, a proxy that
 * buffers — before the page reads the submission itself.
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
  initialLatest?: LatestSubmission | null;
  /** The sitting this attempt belongs to; the server owns its elapsed time. */
  solveSessionId?: string | null;
  /** Opens a fresh sitting after the server rejected the current one. */
  reopenSolveSession?: () => Promise<{ solveSessionId: string } | null>;
}) {
  const queryClient = useQueryClient();
  const latest = useLatestSubmission({ academyId, materialId, classId, mode: 'student' }, userId, true, initialLatest);
  const setSummary = React.useCallback((summary: LatestSubmission) =>
    queryClient.setQueryData<LatestSubmission | null>(
      latestSubmissionKey({ academyId, materialId, classId, mode: 'student' }, userId),
      current => newestSummary(current, summary),
    ),
  [queryClient, academyId, materialId, classId, userId]);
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
  /** The submission whose stream is open, and the last one whose verdict came. */
  const watchedRef = React.useRef<{ id: string; resumed: boolean } | null>(null);
  /** The recovery read under way for that submission: one at a time. */
  const readingRef = React.useRef<AbortController | null>(null);
  const [needsRefresh, setNeedsRefresh] = React.useState(false);
  const settledRef = React.useRef<string | null>(null);
  /** The latest verdict that has moved progress, and the reads it made stale. */
  const [verdict, setVerdict] = React.useState<{ key: string; stale: unknown[][] } | null>(null);

  const teardown = React.useCallback(() => {
    readingRef.current?.abort();
    readingRef.current = null;
    watchedRef.current = null;
    setNeedsRefresh(false);
    sourceRef.current?.close();
    sourceRef.current = null;
    fallbackRef.current?.cancel();
    fallbackRef.current = null;
  }, []);

  // Also when Previous/Next puts another exercise into this workspace.
  React.useEffect(() => teardown, [teardown, academyId, materialId]);

  /**
   * Shows a verdict. The summary changes with it when it came along.
   *
   * A submission that was already running when the page opened does not
   * replace what the student has opened since, such as an earlier attempt.
   */
  const settle = React.useCallback((next: SubmissionResult, summary: LatestSubmission | undefined, resumed: boolean) => {
    settledRef.current = next.submissionId;
    setResult(previous => previous?.submissionId === next.submissionId
      ? (previous.manualAssessment?.reviewVersion ?? 0) > (next.manualAssessment?.reviewVersion ?? 0) ? previous : next
      : resumed && previous ? previous : next);
    if (summary) setSummary(summary);
    setError(null);
    setSubmitting(false);
    teardown();
    // The stream and the fallback can both deliver one verdict; its progress
    // is refreshed once. A teacher's later review is a new one.
    const key = `${next.submissionId}:${next.status}:${next.manualAssessment?.reviewVersion ?? 0}`;
    setVerdict(previous => previous?.key === key ? previous : { key, stale: [
      ['learn', academyId], ...(summary ? [] : [['latest-submission', userId, academyId, materialId]]),
    ] });
  }, [academyId, materialId, setSummary, teardown, userId]);

  // The verdict moves progress, so the outline and catalog are stale. They are
  // read after it is on the screen, and never compete with it.
  React.useEffect(() => {
    verdict?.stale.forEach(queryKey => void queryClient.invalidateQueries({ queryKey }));
  }, [queryClient, verdict]);

  const loadResult = React.useCallback(
    async (id: string, summary?: LatestSubmission) => {
      const watched = watchedRef.current?.id === id ? watchedRef.current : null;
      if (watched && readingRef.current) return;
      // A hung request must not block all later reads, including Refresh.
      const controller = watched ? new AbortController() : null;
      if (controller) readingRef.current = controller;
      const timeout = controller ? setTimeout(() => controller.abort(), FALLBACK_AFTER_MS) : undefined;
      // The verdict came another way, or another exercise is open by now.
      const late = () => watched && watchedRef.current !== watched;
      try {
        const fetched = await orpc.learn.getSubmission({
          academyId,
          submissionId: id,
        }, { signal: controller?.signal });
        if (isTerminalStatus(fetched.status) && !late()) settle(fetched, summary, watched?.resumed ?? false);
      } catch (caught) {
        if (late()) return;
        if (watched) {
          if (submissionReadDenied(caught)) {
            fallbackRef.current?.cancel();
            sourceRef.current?.close();
            sourceRef.current = null;
            setSubmitting(false);
            setError(caught);
          }
          // A failed recovery read must not turn off a working stream. Keep
          // Refresh available even if the summary already says graded.
          setNeedsRefresh(true);
          return;
        }
        setError(caught);
        setSubmitting(false);
        teardown();
      } finally {
        clearTimeout(timeout);
        if (readingRef.current === controller) readingRef.current = null;
      }
    },
    [academyId, settle, teardown],
  );

  /** Follows one submission until its verdict is here. */
  const watch = React.useCallback((id: string, resumed = false) => {
    teardown();
    watchedRef.current = { id, resumed };
    const fallback = createSubmissionFallback(last => {
      if (last) {
        // The read budget is finite. Leave the stream open and let the
        // student fetch this same attempt again without submitting it.
        setSubmitting(false);
        setNeedsRefresh(true);
      }
      void loadResult(id);
    }, FALLBACK_AFTER_MS);
    fallbackRef.current = fallback;
    // The stream is proxied through the web app: `EventSource` cannot set an
    // Authorization header, and the session cookie only works same-origin.
    const source = new EventSource(
      `/api/learn/submissions/${id}/stream?academyId=${academyId}`,
    );
    sourceRef.current = source;

    source.addEventListener('phase', event => {
      if (sourceRef.current !== source) return;
      const stage = (event as MessageEvent<string>).data;
      if (stage === 'compiling' || stage === 'running') {
        setPhase(previous => previous === 'running' ? previous : stage);
        fallback.touch();
      }
    });
    source.addEventListener('progress', (event) => {
      if (sourceRef.current !== source) return;
      const payload = submissionProgressEventSchema.safeParse(
        JSON.parse((event as MessageEvent<string>).data),
      );
      if (!payload.success || payload.data.submissionId !== id) return;
      setPhase('running');
      setReported((current) => [
        ...current.filter((item) => item.position !== payload.data.position),
        payload.data,
      ]);
      fallback.touch();
    });

    let retries = 0;
    source.addEventListener('result', event => {
      if (sourceRef.current !== source) return;
      const state = submissionResultEventSchema.safeParse(JSON.parse((event as MessageEvent<string>).data));
      if (!state.success) return;
      const { status, retry, submission, latest: summary } = state.data;
      if (!isTerminalStatus(status)) {
        if (retry > retries) {
          // The judge failed, not the student. Every case runs once more, so
          // what the first run showed no longer counts.
          retries = retry;
          setReported([]);
          setPhase('retrying');
          fallback.touch();
        }
        return;
      }
      if (submission?.submissionId === id && isTerminalStatus(submission.status)) settle(submission, summary, resumed);
      // The API is older than this page, or sent something it does not know.
      else void loadResult(id);
    });

    source.onerror = (event) => {
      if (sourceRef.current !== source) return;
      // `EventSource` reconnects on its own after a dropped connection. After
      // a refusal, or when the API gave up, nothing more comes from it.
      if (!(event instanceof MessageEvent) && source.readyState !== EventSource.CLOSED) return;
      source.close();
      fallback.lost();
    };
    fallback.touch();
  }, [academyId, loadResult, settle, teardown]);

  // The page was opened, or came back, while the newest attempt is being
  // graded. Its verdict arrives as if the student had stayed.
  const runningId = latest.data?.status === 'PENDING' ? latest.data.submissionId : null;
  const [unwatched, setUnwatched] = React.useState(0);
  React.useEffect(() => {
    if (runningId && !submitting && ![watchedRef.current?.id, settledRef.current].includes(runningId)) watch(runningId, true);
  }, [runningId, submitting, unwatched, watch]);

  // A refresh or a return to this tab can see the grade before the stream.
  // A verdict delivered by the stream already tore its watch down.
  React.useEffect(() => {
    const summary = latest.data;
    if (summary && summary.status !== 'PENDING' && watchedRef.current?.id === summary.submissionId) {
      void loadResult(summary.submissionId, summary);
    }
  }, [latest.data, loadResult]);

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
      const refuse = (reason: unknown) => {
        setError(reason);
        setSubmitting(false);
        // An earlier attempt may still be running: follow it again.
        setUnwatched(count => count + 1);
      };
      let accepted: { submissionId: string; totalCount: number; result?: SubmissionResult; latest?: LatestSubmission };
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
            refuse(retried);
            return;
          }
        } else {
          refuse(caught);
          return;
        }
      }

      if (accepted.result?.status === 'RECORDED') {
        setSubmissionId(accepted.submissionId); setTotalCount(0); setResult(accepted.result); setSubmitting(false);
        requestRef.current = null;
        const assessment = accepted.result.manualAssessment!;
        setSummary({
          submissionId: accepted.submissionId, createdAt: accepted.result.createdAt, submissionPolicy: 'MANUAL_REVIEW',
          status: assessment.state, scoreHundredths: assessment.scoreHundredths, maximumHundredths: assessment.maximumHundredths,
        });
        return;
      }
      requestRef.current = null;
      setAccepted({ submissionId: accepted.submissionId, code });
      if (accepted.latest) setSummary(accepted.latest);
      else void queryClient.invalidateQueries({ queryKey: ['latest-submission', userId, academyId, materialId] });
      setSubmissionId(accepted.submissionId);
      setTotalCount(accepted.totalCount);
      watch(accepted.submissionId);
    },
    [
      academyId,
      classId,
      materialId,
      projectFingerprint,
      queryClient,
      reopenSolveSession,
      setSummary,
      solveSessionId,
      teardown,
      userId,
      watch,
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
    refreshSummary: () => {
      if (needsRefresh && watchedRef.current) void loadResult(watchedRef.current.id);
      else void latest.refetch();
    },
    summaryRefreshing: latest.isFetching, latestSubmission: latest.data, summaryLoading: latest.isPending,
    summaryError: latest.isError || (needsRefresh && latest.data?.status !== 'PENDING'),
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
      setUnwatched(count => count + 1);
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
