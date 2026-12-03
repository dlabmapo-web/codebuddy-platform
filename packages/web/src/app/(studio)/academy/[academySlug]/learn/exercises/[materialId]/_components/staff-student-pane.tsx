'use client';
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { routes } from '@/lib/routes';
import { useAcademySlug } from '@/components/studio/academy-route-provider';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, X, MessageSquare, Play, Square, LockKeyhole, Pencil } from 'lucide-react';
import { isCompiledLanguage, isFileBundle, type MonitoringStudentContext } from '@cove/shared';
import { MultiFileEditor } from '@/components/editor/multi-file-editor';
import { orpc } from '@/lib/orpc';
import { useLiveWorkspace } from '@/lib/monitoring/use-live-workspace';
import { usePythonRunner } from '@/lib/workspace/use-python-runner';
import { monacoLanguageFor, sourceFileName } from '@/lib/workspace/exercise-language';
import { TerminalPanel } from '@/components/workspace/terminal-panel';
import { ProblemDescriptionToggle, type useProblemDescription } from '@/components/workspace/problem-description-toggle';
import { EDITOR_FONT_FAMILY, registerPaircodeTheme } from '@/lib/monaco/theme';
import { LiveEditor } from '@/app/(studio)/academy/[academySlug]/teach/classes/[classId]/students/[membershipId]/live/_components/live-editor';
import { FeedbackDock } from '@/app/(studio)/academy/[academySlug]/teach/classes/[classId]/students/[membershipId]/live/_components/live-feedback';
import { RemotePointer } from '@/components/monitoring/remote-pointer';
import { surfaceProps } from '@/lib/monitoring/awareness/surfaces';
import type { TutoringStudent } from './staff-tutoring-drawer';
import { displayTimeZone } from '@cove/i18n/settings';
import { intlLocale } from '@cove/i18n/format';
import { useLocale } from '@/i18n';
const MonacoEditor = dynamic(() => import('@/lib/monaco/editor'), { ssr: false });
export type TutoringTransitionGuard = { current: (() => Promise<boolean>) | null };
type Props = { academyId: string; materialId: string; userId: string; starterCode: string; student: TutoringStudent; problemDescription: ReturnType<typeof useProblemDescription>; beforeChangeRef: TutoringTransitionGuard; close: () => Promise<boolean> };

function StudentEditorToolbar({ problemDescription, children }: Pick<Props, 'problemDescription'> & { children: React.ReactNode }) {
  return <header data-testid="exercise-editor-toolbar" className="flex shrink-0 items-center gap-2 border-b border-border bg-canvas px-3 py-1.5">
    <ProblemDescriptionToggle {...problemDescription} className="hidden md:inline-flex" />
    {children}
  </header>;
}

export function StaffStudentPane(props: Props) {
  const { t } = useTranslation('practice');
  const { academyId, materialId, student } = props;
  const context = useQuery({ queryKey: ['staff-selected-student', academyId, props.userId, student.classId, student.membershipId, materialId], queryFn: () => orpc.monitoring.getStudentContext({ academyId, classId: student.classId, membershipId: student.membershipId, materialId, includeDraftCode: true }), refetchInterval: 15_000, retry: false, gcTime: 0 });
  if (context.isError) return <div className="flex h-full flex-col bg-card">
    <StudentEditorToolbar problemDescription={props.problemDescription}><p role="alert" className="text-sm text-sub">{t('tutoring_student_unavailable')}</p></StudentEditorToolbar>
    <button type="button" onClick={() => void props.close()} className="m-4 self-start font-bold text-brand">{t('tutoring_own_code')}</button>
  </div>;
  if (!context.data) return <StudentEditorToolbar problemDescription={props.problemDescription}><p role="status" className="text-sm text-sub">{t('dialog_loading')}</p></StudentEditorToolbar>;
  return <StudentSession {...props} context={context.data} />;
}
function StudentSession({ academyId, materialId, userId, student, context, starterCode, problemDescription, beforeChangeRef, close }: Props & { context: MonitoringStudentContext }) {
  const { t } = useTranslation('practice');
  const { t: tm } = useTranslation('monitoring');
  const { t: th } = useTranslation('teach');
  const locale = useLocale();
  const slug=useAcademySlug(),router=useRouter();
  const historyHref=`${routes.academyTeachProgress(slug,student.classId)}?view=students&student=${student.membershipId}`;
  const live = useLiveWorkspace({ academyId, classId: student.classId, studentMembershipId: student.membershipId, displayedMaterialId: materialId, autoEdit: true });
  const language = context.exercise?.exercise?.language;
  // A staff member's own Run is browser Python; C and C++ have none in this phase.
  const compiled = isCompiledLanguage(language ?? 'PYTHON');
  const runner = usePythonRunner({ browserRuntime: !compiled });
  const [note, setNote] = React.useState('');
  const [feedbackOpen, setFeedbackOpen] = React.useState(false);
  const [terminal, setTerminal] = React.useState<'you' | 'student'>('you');
  const exact = live.session?.materialId === materialId;
  const synchronized = exact && live.canEdit;
  const history = useQuery({ queryKey: ['tutoring-last-attempt', academyId, userId, student.classId, student.membershipId, materialId], queryFn: () => orpc.teacherProgress.listAttempts({ academyId, classId: student.classId, membershipId: student.membershipId, materialId, page: 1 }), refetchInterval: 15_000, retry: false, gcTime: 0 });
  const latest = history.data?.attempts[0];
  const feedback = useQuery({ queryKey: ['tutoring-feedback', academyId, userId, student.classId, student.membershipId, materialId], queryFn: () => orpc.monitoring.listFeedback({ academyId, classId: student.classId, membershipId: student.membershipId, materialId, limit: 50 }), enabled: feedbackOpen, retry: false, gcTime: 0 });
  const notes = [...new Map([...(feedback.data?.feedback ?? []), ...live.feedback].map((item) => [item.id, item])).values()];
  const stored = notes.find((item) => item.teacherMembershipRef === context.viewerMembershipId)?.body ?? '';
  // Every student change, return, and curriculum navigation waits for shared edits.
  React.useEffect(() => {
    const prepare = async () => {
      if (feedbackOpen && note.trim() !== stored.trim() && !window.confirm(t('tutoring_discard_feedback'))) return false;
      if (await live.prepareStudentSwitch()) return true;
      live.cancelStudentSwitch();
      return false;
    };
    beforeChangeRef.current = prepare;
    return () => { if (beforeChangeRef.current === prepare) beforeChangeRef.current = null; };
  }, [beforeChangeRef, feedbackOpen, live, note, stored, t]);
  const savedCode = context.exercise?.draftCode ?? starterCode;
  const canRun = !compiled && runner.ready && !runner.running;
  return <div className="flex h-full min-h-0 flex-col bg-card">
    <RemotePointer name={student.displayName} materialId={materialId} sourceMaterialId={live.canEdit ? live.session?.materialId ?? null : null} pointer={live.remote.pointer} />
    <div className="grid shrink-0 grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-border bg-card px-4 py-3 sm:flex sm:flex-wrap">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft font-bold text-brand">{[...student.displayName][0]}</span>
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{student.displayName}</p><p className="truncate text-xs text-sub">{student.identifier}</p></div>
      <button type="button" onClick={() => void close()} aria-label={t('tutoring_own_code')} className="rounded-lg p-2 text-sub hover:bg-canvas sm:order-last"><X className="size-4" /></button>
      <Link href={historyHref} className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-brand" onClick={event=>{if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();void(async()=>{if(await(beforeChangeRef.current?.()??Promise.resolve(true)))router.push(historyHref);})();}}>{th('history.title')}</Link>
      <div className="col-span-3 flex min-w-0 flex-wrap items-center gap-3 sm:contents">
        <div className="text-xs text-sub sm:text-right"><p>{t('tutoring_last_submission')}</p><p className="mt-1 font-semibold text-ink">{latest ? new Date(latest.createdAt).toLocaleString(intlLocale(locale), { timeZone: displayTimeZone }) : t(history.isError ? 'tutoring_status_unknown' : 'tutoring_not_submitted')}</p></div>
        <div className="border-l border-border pl-3 text-right text-xs text-sub"><p>{t('tutoring_score')}</p><p className="mt-1 font-bold text-ink">{latest ? `${latest.score}/100` : '—'}</p></div>
        <button type="button" onClick={() => setFeedbackOpen(!feedbackOpen)} aria-expanded={feedbackOpen} className="inline-flex items-center gap-1.5 rounded-lg border border-brand/20 bg-brand-soft px-3 py-2 text-xs font-bold text-brand"><MessageSquare aria-hidden className="size-3.5" />{t('tutoring_feedback')}</button>
      </div>
    </div>
    <StudentEditorToolbar problemDescription={problemDescription}>
      <p className="flex items-center gap-2 text-xs text-sub">{synchronized && live.helping ? <Pencil aria-hidden className="size-3.5 text-brand" /> : <LockKeyhole aria-hidden className="size-3.5" />}{t(synchronized && live.helping ? 'tutoring_editing' : 'tutoring_readonly')}</p>
    </StudentEditorToolbar>
    {live.pendingRecovery ? <div role="status" className="flex shrink-0 gap-3 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs"><span>{tm('workspace.pending_blocked')}</span><button type="button" onClick={live.follow}>{t('dialog_retry')}</button><button type="button" onClick={() => {
      const url = URL.createObjectURL(new Blob([live.text.toString()], { type: 'text/plain' }));
      const link = document.createElement('a'); link.href = url; link.download = `unsynced-teacher-code.${sourceFileName(language).split('.')[1]}`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }}>{t('download')}</button></div> : null}
    {!synchronized ? <p role="status" className="shrink-0 border-b border-border px-4 py-2 text-xs text-sub">{t('tutoring_saved_snapshot')} <button type="button" onClick={live.follow} className="font-bold text-brand">{t('dialog_retry')}</button></p> : null}
    <div className="flex min-h-32 flex-1 flex-col bg-editor-bg" {...surfaceProps('editor')}>
      {synchronized ? <LiveEditor pointerIdentity={live.session ? { draftId: live.session.draftId, material: live.session.materialId } : undefined} fontSize={13} language={language} readOnly={!live.canEditCode} text={live.text} multiFile={isFileBundle(starterCode)} /> : isFileBundle(savedCode) && compiled ? <MultiFileEditor key={savedCode} code={savedCode} fontSize={13} language={language as 'C' | 'CPP'} /> : <MonacoEditor beforeMount={registerPaircodeTheme} language={monacoLanguageFor(language)} theme="paircode-dark" height="100%" value={savedCode} options={{ ariaLabel: t('tutoring_saved_code'), automaticLayout: true, readOnly: true, fontFamily: EDITOR_FONT_FAMILY, fontSize: 13, minimap: { enabled: false }, scrollBeyondLastLine: false }} />}
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-y border-border bg-canvas px-3 py-2">
      <button type="button" disabled={!canRun} onClick={() => { setTerminal('you'); void runner.run(synchronized ? live.text.toString() : savedCode); }} className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-bold text-on-brand hover:bg-brand-deep disabled:opacity-50"><Play aria-hidden className="size-3.5" />{t('tutoring_run')}</button>
      {runner.running ? <button type="button" onClick={runner.stop} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-bold"><Square aria-hidden className="size-3.5" />{t('tutoring_stop')}</button> : null}
      <button type="button" aria-pressed={terminal === 'you'} onClick={() => setTerminal('you')} className="px-2 py-1 text-xs font-semibold text-sub">{t('tutoring_your_output')}</button>
      <button type="button" aria-pressed={terminal === 'student'} disabled={!synchronized} onClick={() => setTerminal('student')} className="px-2 py-1 text-xs font-semibold text-sub disabled:opacity-40">{t('tutoring_student_output')}</button>
      <button type="button" onClick={() => void close()} className="ml-auto inline-flex items-center gap-1 text-xs font-bold text-brand"><ArrowLeft className="size-3.5" />{t('tutoring_own_code')}</button>
    </div>
    <div className="h-44 min-h-24 shrink-0 overflow-hidden bg-editor-bg">
      <TerminalPanel lines={terminal === 'you' ? runner.lines : live.terminal.lines} awaitingInput={terminal === 'you' ? runner.awaitingInput : live.terminal.awaitingInput} supported={runner.supported} mode={terminal === 'you' ? 'interactive' : 'mirror'} shared={terminal !== 'you'} onSubmitInput={runner.submitInput} onEndInput={runner.endInput} />
    </div>
    {feedbackOpen ? feedback.isError ? <p role="alert" className="p-3 text-sm text-danger">{t('tutoring_feedback_error')}</p> : <div className="max-h-64 shrink-0 overflow-auto"><FeedbackDock canSend={synchronized} draft={note} feedback={notes} materialId={materialId} onDraftChange={setNote} onHydrate={setNote} onSend={async (body) => {
      const result = await live.sendFeedback(body);
      if (result?.ok) { void feedback.refetch(); setNote(body); }
      return result;
    }} teacherMembershipRef={context.viewerMembershipId} /></div> : null}
  </div>;
}
