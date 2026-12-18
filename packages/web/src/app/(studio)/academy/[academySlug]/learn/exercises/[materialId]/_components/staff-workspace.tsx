'use client';
import { useCompileFeedback } from '../_hooks/use-compile-feedback';
import { ClassroomWorkspaceActions, useClassroom, useClassroomNavigationGuard } from '@/components/classroom/classroom-context';
import { MonitoringProblemEditLink } from '@/components/monitoring/problem-edit-link';
import { STATEMENT_PANE } from '@/lib/workspace/statement-canvas';
import { SubmissionSummary } from '@/components/workspace/submission-summary';
import { isPdfRunOnly } from '@/components/pdf/pdf-practice-mode';
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { Code2, LogOut, Pencil, History, ClipboardList } from 'lucide-react';
import { isCompiledLanguage, workspaceMaterialSequence, type LearnExerciseBootstrap } from '@cove/shared';
import { useAcademySlug } from '@/components/studio/academy-route-provider';
import { RichTextFrame } from '@/components/studio/rich-text-frame';
import { GradingNotice } from '@/components/pdf/grading-notice';
import { ExerciseReferencePane } from '@/components/pdf/exercise-reference-pane';
import { WorkspaceCurriculumNavigator } from '@/components/workspace/curriculum-navigator';
import { CurriculumTrigger } from '@/components/workspace/curriculum-trigger';
import { ProblemStatement } from '@/components/workspace/problem-statement';
import { ProblemDescriptionDivider, useProblemDescription } from '@/components/workspace/problem-description-toggle';
import { usePythonRunner } from '@/lib/workspace/use-python-runner';
import { runCommandFor, sourceFileName } from '@/lib/workspace/exercise-language';
import { useSampleRunner, type SampleRun } from '@/lib/workspace/use-sample-runner';
import { useSplitPane } from '@/lib/workspace/use-split-pane';
import { useNavigatorPanel } from '@/lib/workspace/use-navigator-panel';
import { routes } from '@/lib/routes';
import { useDraftAutosave } from '../_hooks/use-draft-autosave';
import { usePracticeSubmission } from '../_hooks/use-practice-submission';
import { usePythonErrorLines } from '../_lib/python-error-lines';
import { EditorPane, type OutputTab } from './editor-pane';
import { LessonHeader, LessonFooter, lessonAction, lessonPrimary } from '@/components/workspace/lesson-chrome';
import { ResultPanel } from './result-panel';
import { StaffSolutionDialog } from './staff-workspace-dialogs';
import { StaffTutoringDrawer, type TutoringStudent } from './staff-tutoring-drawer';
import { StaffStudentPane, type TutoringTransitionGuard } from './staff-student-pane';
import { displayTimeZone } from '@cove/i18n/settings';
import { intlLocale } from '@cove/i18n/format';
import { useLocale } from '@/i18n';

/** Personal practice stays mounted and isolated while explicit tutoring owns a separate student session. */
export function StaffWorkspace({ academyId, bootstrap, userId }: {
  academyId: string; bootstrap: LearnExerciseBootstrap; userId: string;
}) {
  const { t } = useTranslation('practice');
  const { t: monitoringT } = useTranslation('monitoring');
  const locale = useLocale();
  const classroom = useClassroom();
  const slug = useAcademySlug();
  const router = useRouter();
  const { workspace, access } = bootstrap;
  const { exercise, breadcrumb } = workspace;
  const compiled = isCompiledLanguage(exercise.language);
  const preview = access?.preview ?? false;
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [selectedStudent, setSelectedStudent] = React.useState<TutoringStudent | null>(null);
  const beforeStudentChange = React.useRef<TutoringTransitionGuard["current"]>(null);
  const [tab, setTab] = React.useState<OutputTab>('terminal');
  const problemDescription = useProblemDescription();
  const mobile = problemDescription.collapsed ? 'code' : 'problem';
  const [hints, setHints] = React.useState(0);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [activeSample, setSample] = React.useState<number | null>(null);
  const [samples, setSamples] = React.useState<SampleRun[]>([]);
  const [testing, setTesting] = React.useState(false);
  const runningBatch = React.useRef(false);
  const [navigating, setNavigating] = React.useState(false);
  const formatError = usePythonErrorLines();
  const runner = usePythonRunner({ browserRuntime: exercise.language === 'PYTHON', formatError });
  const sampleRunner = useSampleRunner(runner);
  // C/C++ practice compiles on the server, as the student's does: the same
  // checks, as the staff member's own, with no class.
  const serverTarget = compiled ? {
    academyId, classId: 'staff-practice', materialId: exercise.materialId,
    workspaceRevision: exercise.gradingRevision, currentCode: () => latestCode.current,
    practice: { preview },
  } : undefined;
  const { open: panelOpen, toggle: togglePanel, close: closePanel, panelId, triggerRef } = useNavigatorPanel('staff-practice-curriculum');
  const { size, containerRef, dividerProps, buttonDragProps, dragging } = useSplitPane({
    axis: 'horizontal', initial: classroom ? STATEMENT_PANE.initialPercent : exercise.hasReferencePdf ? 45 : 40,
    min: classroom ? STATEMENT_PANE.minPercent : 25, max: classroom ? STATEMENT_PANE.maxPercent : 65,
  });
  const draft = useDraftAutosave({
    academyId, materialId: exercise.materialId, classId: 'staff-practice',
    // Separate IndexedDB identity from the same person's student buffer.
    userId: `${userId}:staff-practice${preview ? `:preview:${exercise.gradingRevision}` : ""}`, serverDraft: workspace.draft,
    starterCode: exercise.quiz ? '' : exercise.starterCode, practice: true, preview, gradingRevision: exercise.gradingRevision,
  });
  const submission = usePracticeSubmission(academyId, exercise.materialId, preview, exercise.gradingRevision, access?.canSubmit, userId, exercise.project?.fingerprint);
  // The editor's code now, to label a server result that belongs to earlier code.
  const { begin: beginCompile, clear: clearCompile, feedback: compileFeedback } = useCompileFeedback(exercise.materialId, draft.code);
  const latestCode = React.useRef(draft.code);
  React.useEffect(() => { latestCode.current = draft.code; }, [draft.code]);
  const busy = runner.running || submission.submitting || testing || navigating || sampleRunner.serverCheck.active || runner.serverInputWaiting;
  useClassroomNavigationGuard(async () => {
    if (busy) return false;
    await draft.flushWithoutPromoting();
    return true;
  });
  const coursePath = classroom?.exitHref ?? `${routes.academy(slug)}/learn/courses/${breadcrumb.course.id}`;
  const editPath = `${routes.academy(slug)}/content/courses/${breadcrumb.course.id}/lectures/${breadcrumb.lecture.id}/exercises/${exercise.materialId}${preview ? "?practicePreview=true" : "?practice=true"}`;
  const ordered = workspaceMaterialSequence(bootstrap.navigator);
  const position = ordered.findIndex((item) => item.materialId === exercise.materialId) + 1;
  async function selectStudent(next: TutoringStudent | null) {
    if (busy) return false;
    if (next && selectedStudent?.classId === next.classId && selectedStudent.membershipId === next.membershipId) return true;
    if (beforeStudentChange.current && !await beforeStudentChange.current()) return false;
    await draft.flushWithoutPromoting();
    setSelectedStudent(next);
    return true;
  }
  async function leaveTo(href: string, event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (beforeStudentChange.current && !await beforeStudentChange.current()) return;
    await draft.flushWithoutPromoting();
    router.push(href);
  }
  async function navigate(id: string) {
    if (classroom) { await classroom.navigate(classroom.materialHref(id)); return; }
    if (busy || id === exercise.materialId) return;
    setNavigating(true);
    try {
      if (beforeStudentChange.current && !await beforeStudentChange.current()) return;
      await draft.flushWithoutPromoting();
      if (selectedStudent) {
        router.push(routes.academyTeachStudentLive(slug, selectedStudent.classId, selectedStudent.membershipId, { materialId: id, tutoring: true }));
      } else {
        const destination = ordered.find((item) => item.materialId === id);
        router.push(routes.academyLearnMaterial(slug, id, destination?.type ?? 'PROGRAMMING_EXERCISE', preview ? { preview: true } : undefined));
      }
    } finally {
      setNavigating(false);
    }
  }
  async function runSample(index: number) {
    if (exercise.language === 'ARDUINO') return;
    const sample = exercise.sampleTestCases[index];
    if (!sample) return;
    const finishCompile = compiled ? beginCompile() : null;
    setTab('terminal'); setSample(index);
    try {
      const result = await sampleRunner.runSample(draft.code, sample, index, {
        sampleCount: exercise.sampleTestCases.length,
        gradingMode: exercise.gradingMode, inputPromptPolicy: exercise.inputPromptPolicy,
        server: serverTarget,
      });
      finishCompile?.(result);
      return result;
    } finally { setSample(null); }
  }
  async function runAll() {
    if (busy) return;
    setTesting(true); setSamples([]); runningBatch.current = true;
    try {
      for (let i = 0; i < exercise.sampleTestCases.length && runningBatch.current; i++) {
        const result = await runSample(i);
        if (result?.compileFailed) {
          setSamples([result]);
          break;
        }
        if (result) setSamples((current) => [...current, result]);
      }
    } finally { setTesting(false); runningBatch.current = false; }
  }
  /** C/C++ Run on the server, as Python's behaves: input is typed when the program waits. */
  async function runCompiled(target: NonNullable<typeof serverTarget>) {
    const finishCompile = beginCompile();
    const result = await sampleRunner.runInteractive(draft.code,
      runCommandFor(exercise.language, exercise.project ? { project: exercise.project, code: draft.code } : null), target);
    finishCompile(result);
  }
  function submit() { clearCompile(); draft.flushNow(); setTab('result'); void submission.submit(draft.code); }
  React.useEffect(() => () => { runningBatch.current = false; }, []);
  return <div ref={rootRef} className="relative flex h-dvh flex-col overflow-hidden bg-canvas text-ink">
    <ClassroomWorkspaceActions exercise={workspace}>
      <MonitoringProblemEditLink canEdit={Boolean(access?.canAuthor)} exercise={workspace} />
      {access?.canViewSolutions ? <StaffSolutionDialog academyId={academyId} courseId={breadcrumb.course.id} lectureId={breadcrumb.lecture.id} materialId={exercise.materialId} userId={userId} language={exercise.language} label={monitoringT('answer.show')} /> : null}
    </ClassroomWorkspaceActions>
    <LessonHeader courseTitle={breadcrumb.course.title} lectureTitle={breadcrumb.lecture.title} title={exercise.title}
      curriculum={<CurriculumTrigger compact ref={triggerRef} onToggle={togglePanel} open={panelOpen} panelId={panelId} path={bootstrap.navigator.path} />}>
      <span className="hidden items-center gap-1.5 rounded-full bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand sm:inline-flex"><Code2 className="size-3.5" />{t(selectedStudent ? 'tutoring' : 'label')}</span>
      <button type="button" aria-label={t('history')} aria-expanded={historyOpen} onClick={() => setHistoryOpen(!historyOpen)} className="inline-flex items-center gap-1.5 rounded-lg p-2 text-sub hover:bg-accent"><History className="size-4" />{submission.history[0]?.score != null ? <span className="hidden text-xs font-semibold tabular-nums sm:inline" title={t('last_score', { score: submission.history[0].score })}>{submission.history[0].score}/100</span> : null}</button>
      {access?.canParticipateAsStudent ? <Link href={routes.academyLearnExercise(slug, exercise.materialId, { mode: 'student' })} onClick={(event) => void leaveTo(routes.academyLearnExercise(slug, exercise.materialId, { mode: 'student' }), event)} className="rounded-lg border border-border px-2 py-1.5 text-xs font-semibold text-sub">{t('learn_as_student')}</Link> : null}
      {access?.canViewSolutions ? <StaffSolutionDialog academyId={academyId} courseId={breadcrumb.course.id} lectureId={breadcrumb.lecture.id} materialId={exercise.materialId} userId={userId} language={exercise.language} /> : null}
      {access?.canObserve && !exercise.quiz ? <StaffTutoringDrawer academyId={academyId} courseId={breadcrumb.course.id} materialId={exercise.materialId} userId={userId} assignedTeacher={access.canObserveAssignedStudents ?? false} selected={selectedStudent} onSelect={selectStudent} /> : null}
      {access?.canReview && !access.canAuthor ? <Link href={editPath} onClick={(event) => void leaveTo(editPath, event)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-sub hover:text-brand"><ClipboardList aria-hidden className="size-4 shrink-0" />{t('review')}</Link> : null}
      {access?.canAuthor ? <Link href={editPath} onClick={(event) => void leaveTo(editPath, event)} className={lessonAction}><Pencil className="size-3.5" />{t('edit')}</Link> : null}

      <Link href={coursePath} onClick={(event) => void leaveTo(coursePath, event)} className={lessonPrimary}><LogOut className="size-3.5" />{t('leave')}</Link>
    </LessonHeader>
    {!classroom || draft.saveState === 'error' || draft.saveState === 'conflict' ? <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-brand/15 bg-brand-soft px-4 py-2 text-xs text-brand" role="note">
      <span className="font-bold sm:hidden">{classroom?.labels.teaching ?? t('label')}</span><span>{classroom?.labels.notice ?? t(selectedStudent ? 'tutoring_notice' : 'notice')}</span>
      <span className="ml-auto" aria-live="polite">{draft.saveState !== 'idle' ? t(`save.${draft.saveState}`) : null}</span>
      {(draft.saveState === 'error' || draft.saveState === 'conflict') ? <button className="underline" type="button" onClick={() => {
        const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([draft.code], { type: 'text/plain' })); link.download = sourceFileName(exercise.language); link.click(); URL.revokeObjectURL(link.href);
      }}>{t('download')}</button> : null}
    </div> : null}
    {workspace.draft?.gradingRevision !== undefined && workspace.draft.gradingRevision !== exercise.gradingRevision ? <p role="status" className="border-b border-warning/25 bg-warning/5 px-4 py-2 text-xs text-warning">{t('revision_changed')}</p> : null}
    {preview ? <p role="status" className="border-b border-warning/25 bg-warning/5 px-4 py-2 text-xs font-semibold text-warning">{t('preview')}</p> : null}
    {historyOpen ? <section className="max-h-44 shrink-0 overflow-auto border-b border-border bg-card px-4 py-3" aria-label={t('history')}>
      <h2 className="mb-2 text-xs font-bold">{t('history')}</h2>
      {!submission.history.length ? <p className="text-xs text-sub">{t('history_empty')}</p> : submission.history.map((attempt) => <button key={attempt.submissionId} type="button" disabled={busy} onClick={() => { void submission.select(attempt.submissionId); setTab('result'); }} className="mr-2 mb-2 rounded-lg border border-border px-3 py-2 text-xs hover:border-brand disabled:opacity-50">{new Date(attempt.createdAt).toLocaleString(intlLocale(locale), { timeZone: displayTimeZone })} · {attempt.score ?? '—'}</button>)}
    </section> : null}
    {!exercise.quiz ? <div className="flex shrink-0 border-b border-border bg-card p-1 md:hidden">{(['problem', 'code'] as const).map((value) => <button type="button" key={value} aria-pressed={mobile === value} onClick={() => problemDescription.setCollapsed(value === 'code')} className={`flex-1 rounded-md px-3 py-2 text-xs font-semibold ${mobile === value ? 'bg-brand-soft text-brand' : 'text-sub'}`}>{t(value)}</button>)}</div> : null}
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <WorkspaceCurriculumNavigator context={bootstrap.navigator} displayedMaterialId={exercise.materialId} disabled={busy}
        busyMaterialId={null} error={false} footer={{ href: coursePath, label: t('course') }} onClose={closePanel}
        onRetry={() => router.refresh()} onSelect={(id) => void navigate(id)} open={panelOpen} panelId={panelId} />
      {exercise.quiz ? <main className="min-h-0 flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-3xl space-y-5">
          <RichTextFrame title={exercise.title} content={exercise.description} />
          <fieldset disabled={submission.submitting} className="space-y-3"><legend className="mb-3 text-sm font-semibold">{t('choose')}</legend>
            {exercise.quiz.choices.map((choice) => <label key={choice.id} className="flex cursor-pointer gap-3 rounded-xl border border-border bg-card p-4 has-checked:border-brand has-checked:bg-brand-soft"><input type="radio" name="practice-answer" value={choice.id} checked={draft.code === choice.id} onChange={() => draft.setCode(choice.id)} /><span>{choice.text}</span></label>)}
          </fieldset>
          <button type="button" disabled={!draft.code || submission.submitting || !access?.canSubmit} onClick={submit} className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-on-brand disabled:opacity-50">{t('submit')}</button>
          <SubmissionSummary latest={submission.latestSubmission} loading={submission.summaryLoading} failed={submission.summaryError} onRefresh={submission.refreshSummary} refreshing={submission.summaryRefreshing} />
          <ResultPanel submission={submission} />
        </div>
      </main> : <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <section id={problemDescription.panelId} className={`@container min-w-0 overflow-y-auto bg-card ${problemDescription.collapsed ? 'hidden' : 'flex-1 md:flex-none'}`} style={{ flexBasis: `${size}%` }}>
          <ExerciseReferencePane key={exercise.materialId} academyId={academyId} exercise={exercise} teacher preview={preview}
            notice={<GradingNotice exercise={exercise} />}>
            <ProblemStatement collaborating={Boolean(classroom)} exercise={exercise} revealedHints={hints} onRevealHint={() => setHints((count) => Math.min(count + 1, exercise.hints.length))} />
          </ExerciseReferencePane>
        </section>
        <ProblemDescriptionDivider {...problemDescription} dragging={dragging} dragProps={dividerProps} buttonDragProps={buttonDragProps} />
        <section className={`min-w-0 flex-1 flex-col ${mobile === 'code' ? 'flex' : 'hidden'} md:flex`}>
          <div className={selectedStudent ? "hidden" : "flex min-h-0 flex-1 flex-col"}><EditorPane code={draft.code} onCodeChange={draft.setCode} runner={runner} submission={submission} language={exercise.language}
            arduino={exercise.language === 'ARDUINO' ? {
              academyId, userId, materialId: exercise.materialId, practice: true, preview,
              projectFingerprint: exercise.project?.fingerprint ?? '',
            } : undefined}
            project={exercise.project ?? null} starterCode={exercise.starterCode} compileDiagnostics={compiled && tab === 'result'
              ? submission.submittedCode === draft.code ? submission.result?.compileDiagnostics ?? null : null
              : compileFeedback?.diagnostics ?? null} compileFailed={compileFeedback?.failed}
            sampleTestCases={exercise.sampleTestCases} activeSample={activeSample} testingSamples={testing} sampleResults={samples} sampleRunFailed={false}
            onReset={() => {
              // Confirmed in the editor pane's dialog. The output always clears;
              // the code goes back to the starter when it changed.
              runningBatch.current = false;
              clearCompile(); runner.clear(); submission.reset(); setSamples([]); setTab('terminal');
              if (draft.code !== exercise.starterCode) draft.resetTo(exercise.starterCode);
            }}
            onSubmit={submit} practiceOnly={isPdfRunOnly(exercise)} canSubmit={Boolean(access?.canSubmit) && !isPdfRunOnly(exercise) && exercise.submissionAvailability !== "INVALID_GRADING"} onRun={() => { setTab('terminal'); setSamples([]); if (serverTarget) void runCompiled(serverTarget); else if (exercise.language === 'PYTHON') void runner.run(draft.code); }}
            onRunSample={(index) => { void runSample(index); }} onRunAll={() => { void runAll(); }}
            onStop={() => { runningBatch.current = false; if (sampleRunner.serverCheck.active) sampleRunner.serverCheck.stop(); else runner.stop(); }} tab={tab}
            serverCheck={{ ...sampleRunner.serverCheck, active: sampleRunner.serverCheck.active || runner.serverInputWaiting }} /></div>
          {selectedStudent ? <StaffStudentPane key={`${selectedStudent.classId}:${selectedStudent.membershipId}`} academyId={academyId} materialId={exercise.materialId} userId={userId} starterCode={exercise.starterCode} student={selectedStudent} beforeChangeRef={beforeStudentChange} close={() => selectStudent(null)} /> : null}
        </section>
      </div>}
    </div>
    <LessonFooter previous={workspace.neighbors.previous ? { onClick: () => void navigate(workspace.neighbors.previous!.materialId) } : null}
      next={workspace.neighbors.next ? { onClick: () => void navigate(workspace.neighbors.next!.materialId) } : null}
      index={position} total={ordered.length} disabled={busy}
      onFullscreen={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void rootRef.current?.requestFullscreen(); }} />
  </div>;
}
