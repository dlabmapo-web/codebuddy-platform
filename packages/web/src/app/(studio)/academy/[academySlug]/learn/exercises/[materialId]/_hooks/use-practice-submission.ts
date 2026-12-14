'use client';
import { buildCaseCells, isTerminalStatus, type SubmissionResult } from '@cove/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { orpc } from '@/lib/orpc';
import { useLatestSubmission } from '@/components/workspace/use-latest-submission';
import { observePracticeSubmission } from '../_lib/practice-submission-stream';

/** Personal practice uses its authorized stream plus bounded read recovery. */
export function usePracticeSubmission(academyId: string, materialId: string, preview = false, gradingRevision?: number, enabled = true, userId = "", projectFingerprint?: string) {
  const client = useQueryClient();
  const latest = useLatestSubmission({ academyId, materialId, mode: 'staff-practice', preview, gradingRevision }, userId, enabled);
  const [submissionId, setId] = React.useState<string | null>(null);
  const [accepting, setAccepting] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [selected, setSelected] = React.useState<SubmissionResult | null>(null);
  const [totalCount, setTotalCount] = React.useState(0);
  const [accepted, setAccepted] = React.useState<{ submissionId: string; code: string } | null>(null);
  const acceptedAt = React.useRef(0);
  const request = React.useRef<{ code: string; id: string; projectFingerprint?: string; materialId: string } | null>(null);
  const result = useQuery({
    queryKey: ['staff-practice', userId, academyId, 'result', submissionId],
    queryFn: async () => {
      const next = await orpc.learn.getPracticeResult({ academyId, submissionId: submissionId! });
      const committed = client.getQueryData<SubmissionResult>(['staff-practice', userId, academyId, 'result', submissionId]);
      // A read started before commit may finish after the terminal stream event.
      return committed && isTerminalStatus(committed.status) ? committed : next;
    },
    staleTime: query => query.state.data?.status === 'RECORDED' ? Infinity : 0,
    enabled: Boolean(submissionId), retry: 1, refetchOnWindowFocus: true,
    refetchInterval: (query) => Date.now() - acceptedAt.current >= 120000 || query.state.error || (query.state.data && isTerminalStatus(query.state.data.status)) ? false : 1000,
  });
  const recorded = result.data?.status === "RECORDED";
  React.useEffect(() => {
    if (!submissionId || recorded) return;
    return observePracticeSubmission({
      url: `/api/learn/practice-submissions/${submissionId}/stream?academyId=${encodeURIComponent(academyId)}`,
      submissionId, acceptedAt: acceptedAt.current,
      onResult: next => client.setQueryData<SubmissionResult>(['staff-practice', userId, academyId, 'result', submissionId], previous => previous && isTerminalStatus(previous.status) ? previous : next),
      recover: () => client.refetchQueries({ queryKey: ['staff-practice', userId, academyId, 'result', submissionId], exact: true }),
    });
  }, [academyId, client, submissionId, userId, recorded]);
  const history = useQuery({
    queryKey: ['staff-practice', userId, academyId, materialId, preview, gradingRevision, 'history'],
    queryFn: () => orpc.learn.listPracticeAttempts({ academyId, materialId, preview, gradingRevision }),
    enabled,
  });
  React.useEffect(() => {
    if (result.data && isTerminalStatus(result.data.status)) {
      void client.invalidateQueries({ queryKey: ['latest-submission', userId, academyId, materialId] });
      void client.invalidateQueries({ queryKey: ['staff-practice', userId, academyId, materialId, preview, gradingRevision, 'history'] });
    }
  }, [academyId, client, materialId, preview, gradingRevision, result.data, userId]);
  const submit = async (code: string) => {
    if (accepting || (result.data && !isTerminalStatus(result.data.status))) return;
    setAccepting(true); setError(null); setSelected(null); setId(null);
    // Preserve this key after an uncertain response; changing code creates a new request.
    request.current = request.current?.code === code && request.current.projectFingerprint === projectFingerprint && request.current.materialId === materialId ? request.current : { code, materialId, projectFingerprint, id: crypto.randomUUID() };
    try {
      const accepted = await orpc.learn.submitPractice({ academyId, materialId, code, preview, gradingRevision, requestId: request.current.id, ...(projectFingerprint ? { projectFingerprint } : {}) });
      setAccepted({ submissionId: accepted.submissionId, code });
      acceptedAt.current = Date.now();
      if (accepted.result) {
        client.setQueryData(['staff-practice', userId, academyId, 'result', accepted.submissionId], accepted.result);
        setSelected(accepted.result);
      }
      setTotalCount(accepted.totalCount); setId(accepted.submissionId);
      void client.invalidateQueries({ queryKey: ['latest-submission', userId, academyId, materialId] });
    } catch (caught) { setError(caught); }
    finally { setAccepting(false); }
  };
  const value = selected ?? result.data ?? null;
  React.useEffect(() => {
    if (result.data && isTerminalStatus(result.data.status)) request.current = null;
  }, [result.data]);
  return {
    submit, submissionId, result: value,
    /** The code the shown verdict is about. Null when it is not known. */
    submittedCode: value && accepted?.submissionId === value.submissionId ? accepted.code : null,
    refreshSummary: () => { void latest.refetch(); }, summaryRefreshing: latest.isFetching, latestSubmission: latest.data, summaryLoading: enabled && latest.isPending, summaryError: latest.isError,
    submitting: accepting || Boolean(submissionId && !result.error && (!result.data || !isTerminalStatus(result.data.status))),
    error: error ?? result.error,
    cells: buildCaseCells({ totalCount: value?.totalCount ?? totalCount, reported: value?.cases ?? [] }),
    reset: () => { setId(null); setError(null); setSelected(null); setTotalCount(0); },
    history: history.data?.attempts ?? [],
    select: async (id: string) => {
      try { setSelected(await orpc.learn.getPracticeResult({ academyId, submissionId: id })); }
      catch (caught) { setError(caught); }
    },
  };
}
