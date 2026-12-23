'use client';

import { routes } from '@/lib/routes';

import { useAcademySlug } from '@/components/studio/academy-route-provider';

import {
  navigatorPathFromBreadcrumb,
  workspaceMaterialSequence,
  type MonitoringStudentContext,
  type ObservationSnapshot,
  type ObservationAwarenessEvent,
  type MaterialType,
} from '@cove/shared';
import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { ObservationPresence } from '@/components/monitoring/observation-presence';
import { MonitoringLessonFooter } from '@/components/monitoring/monitoring-lesson-footer';
import { RemotePointer } from '@/components/monitoring/remote-pointer';
import { WorkspaceCurriculumNavigator } from '@/components/workspace/curriculum-navigator';
import { CurriculumTrigger } from '@/components/workspace/curriculum-trigger';
import { FontSizeControls } from '@/components/workspace/font-size-controls';
import { QuizFeedback } from '@/components/workspace/quiz-feedback';
import { GradingNotice } from '@/components/pdf/grading-notice';
import { ExerciseReferencePane } from '@/components/pdf/exercise-reference-pane';
import { ProblemStatement } from '@/components/workspace/problem-statement';
import { ProblemDescriptionDivider, useProblemDescription } from '@/components/workspace/problem-description-toggle';
import { lessonAction } from '@/components/workspace/lesson-chrome';
import { ExerciseImageProvider } from '@/components/studio/lesson-image-providers';
import { useLayoutTranslation } from '@/i18n';
import { orpc } from '@/lib/orpc';
import { surfaceProps } from '@/lib/monitoring/awareness/surfaces';
import { useLiveWorkspace } from '@/lib/monitoring/use-live-workspace';
import { codingConnectionState } from '@/lib/monitoring/connection';
import { navigatorRow } from '@/lib/workspace/navigator-geometry';
import { useNavigatorPanel } from '@/lib/workspace/use-navigator-panel';
import { useEditorPreferences } from '@/lib/workspace/use-editor-preferences';
import { usePythonRunner } from '@/lib/workspace/use-python-runner';
import { languageLabelKey } from '@/lib/workspace/exercise-language';
import { LanguageTag } from '@/components/workspace/language-tag';
import { isFileBundle } from '@cove/shared';
import { useSampleRunner } from '@/lib/workspace/use-sample-runner';
import {
  STATEMENT_CANVAS_MIN_WIDTH,
  STATEMENT_CANVAS_WIDTH,
  STATEMENT_PANE,
} from '@/lib/workspace/statement-canvas';
import { useSplitPane } from '@/lib/workspace/use-split-pane';

import { useTeacherDisplay } from '../_hooks/use-teacher-display';
import { useArduinoStatus } from '@/lib/monitoring/arduino-live';
import { ArduinoStatus } from './arduino-status';
import { LiveEditor } from './live-editor';
import { feedbackScope } from '@/lib/monitoring/feedback-draft-store';
import { useFeedbackDraft } from '@/lib/monitoring/feedback-draft-provider';
import { LiveHelpQueue } from '@/components/monitoring/help-queue';
import { MonitoringTutorOutlet, MonitoringLiveContent } from '@/components/student-history/monitor-history';
import { HistoryPresentationContext } from '@/lib/monitoring/history-presentation';
import { StudentSwitcher } from '@/components/monitoring/student-switcher';

import { FeedbackDock } from './live-feedback';
import { LiveHeader } from './live-header';
import { LiveOutput, type LiveOutputTab } from './live-output';
import { ProgrammingGradingDrawer } from '@/components/programming-review/grading-drawer';
import { useLiveSubmissionResult } from '../_hooks/use-live-submission-result';
import { PreviewEditor } from './preview-editor';
import { AnswerCodeModal } from './answer-code-modal';

/**
 * One student's exercise, opened beside them.
 *
 * The shape is the student's own workspace — problem on the left, editor and
 * terminal on the right — so a teacher reads the same screen the student is
 * describing to them. What differs is ownership: the code is shared, the
 * terminal on the "you" tab is the teacher's alone, and submitting is not
 * offered here at all.
 *
 * The page owns layout and nothing else: the watch, the document, awareness,
 * and feedback all live in `useLiveWorkspace`, and the durable exercise text
 * comes from an ordinary query.
 */
export function LiveWorkspace({
  academyId,
  classId,
  membershipId,
  context,
  teacherMembershipRef,
  onSelectMaterial,
  selectedMaterialId,
  observation,
  observationAwareness,
  observationConnection,
  onRegisterTransition,
  onReturnToObserved, onPauseFollow, followPaused, onArduinoCourse,
  canEditProblem,
  requireExplicitCodeEdit = false,
}: {
  academyId: string;
  classId: string;
  membershipId: string;
  context: MonitoringStudentContext;
  teacherMembershipRef: string | null;
  onSelectMaterial: (materialId: string, type?: MaterialType) => Promise<void>;
  selectedMaterialId?: string;
  observation?: ObservationSnapshot | null;
  observationAwareness?: ObservationAwarenessEvent | null;
  observationConnection?: React.ComponentProps<typeof LiveHeader>['connection'];
  onRegisterTransition?: (prepare: (() => Promise<boolean>) | null) => void;
  followPaused?: boolean;
  onPauseFollow?: () => void;
  onArduinoCourse?: (id: string | null) => void;
  onReturnToObserved?: () => void;
  requireExplicitCodeEdit?: boolean;
  canEditProblem?: boolean;
}) {
  const academySlug = useAcademySlug();
  const { t } = useTranslation('monitoring');
  const { t: tl } = useLayoutTranslation('learn');
  const selectedCodeIsCurrent = observation?.type === 'PROGRAMMING_EXERCISE' &&
    observation.materialId === (selectedMaterialId ?? observation.materialId);
  const live = useLiveWorkspace({
    academyId,
    classId,
    studentMembershipId: membershipId,
    displayedMaterialId: selectedMaterialId ?? context.exercise?.exercise.materialId ?? null,
    autoEdit: !requireExplicitCodeEdit,
    sourceRevision: observation?.sourceRevision,
    availableCode: selectedCodeIsCurrent && observation.source && observation.materialId &&
      observation.state !== 'OFFLINE' && observation.state !== 'RECONNECTING'
      ? { materialId: observation.materialId, source: observation.source } : null,
  });
  const runner = usePythonRunner({ preload: false });
  // Local runs only: the teacher's copy never claims a server verdict.
  const { runSample } = useSampleRunner(runner);
  const preferences = useEditorPreferences();
  const problemDescription = useProblemDescription();

  const [gradingOpen, setGradingOpen] = React.useState(false);
  const [outputTab, setOutputTab] = React.useState<LiveOutputTab>('you');
  const [activeSample, setActiveSample] = React.useState<number | null>(null);
  const [readRunId, setReadRunId] = React.useState<string | null>(null);

  /**
   * A new student run brings the mirror forward; nothing else does.
   *
   * The tab follows the *start* of an execution and not its output, so a
   * teacher who deliberately switched back to their own terminal keeps it for
   * the rest of that run. Their next run selects the mirror again, because a
   * run beginning is the moment the interesting thing is happening elsewhere.
   */
  const mirroredRunId = live.terminal.clientRunId;
  const shownRunIdRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!mirroredRunId || shownRunIdRef.current === mirroredRunId) return;
    shownRunIdRef.current = mirroredRunId;
    setOutputTab('student');
  }, [mirroredRunId]);

  // Fetch the live statement after the server acknowledges the watched draft.
  // Other selected coding materials use their saved preview in the same layout.
  const materialId = live.session?.materialId;
  const exerciseQuery = useQuery({
    queryKey: ['academy', academyId, 'live-exercise', membershipId, materialId],
    queryFn: () =>
      orpc.monitoring.getStudentContext({
        academyId,
        classId,
        membershipId,
        materialId,
      }),
    enabled: Boolean(materialId),
    retry: false,
  });
  const liveExercise = exerciseQuery.data?.exercise ?? null;
  const [lastExercise, setLastExercise] = React.useState<typeof liveExercise>(null);
  if (liveExercise && lastExercise !== liveExercise) setLastExercise(liveExercise);

  const submissionResult = useLiveSubmissionResult({
    academyId,
    classId,
    event: live.result,
    // Only the snapshot for the exercise the student is on; a context still
    // loaded from the previous exercise describes a different problem.
    latest:
      liveExercise && liveExercise.exercise.materialId === materialId
        ? liveExercise.latestSubmission
        : null,
    materialId: materialId ?? null,
    membershipId,
    viewing: outputTab === 'result',
  });

  /**
   * A new submission brings the result tab forward the moment the student
   * submits, from whichever output tab is open: the teacher is watching this
   * student, and a submission is the most important thing they can do. The
   * one exception is the teacher's own run in progress, whose output would be
   * pulled out from under them; then the tab is only marked unread.
   *
   * Keyed on the submission, so each submission moves the tab once and a
   * teacher who switches away while it is grading is not pulled back when the
   * verdict lands. A submission that was already there when the teacher
   * arrived is not news (`unread` is false) and moves nothing.
   */
  const newSubmissionKey =
    submissionResult.unread && submissionResult.view !== 'empty'
      ? submissionResult.submissionId
      : null;
  // Adjusted during render rather than in an effect, so the tab and the
  // submission that moved it arrive in the same paint.
  const [shownSubmission, setShownSubmission] = React.useState<string | null>(null);
  if (newSubmissionKey && newSubmissionKey !== shownSubmission) {
    setShownSubmission(newSubmissionKey);
    if (outputTab !== 'result' && !runner.running) setOutputTab('result');
  }

  /**
   * Where the student is, derived once per exercise rather than per render.
   *
   * The controller below reacts to this identity, so rebuilding the object on
   * every render would make it react to every render — which is exactly the
   * loop this memo exists to prevent.
   */
  const livePath = React.useMemo(
    () =>
      liveExercise
        ? navigatorPathFromBreadcrumb({
            breadcrumb: liveExercise.breadcrumb,
            exercise: liveExercise.exercise,
          })
        : null,
    [liveExercise],
  );

  /**
   * The teacher's two independent facts: what is on screen, and where the
   * student is. `useLiveWorkspace` owns the watch and the document; this owns
   * which of those the reader is currently being shown.
   */
  const display = useTeacherDisplay({
    academyId,
    classId,
    membershipId,
    liveMaterialId: materialId ?? null,
    livePath,
    liveVisitId: live.session?.visitId ?? null,
    follow: live.follow,
    socket: live.socket,
    watchDenied: live.denied !== null,
    watchEnded: live.ended !== null,
  });
  const { prepareStudentSwitch, cancelStudentSwitch } = live;
  React.useEffect(() => {
    onRegisterTransition?.(async () => {
      try {
        return await prepareStudentSwitch();
      } finally {
        cancelStudentSwitch();
      }
    });
    return () => onRegisterTransition?.(null);
  }, [onRegisterTransition, prepareStudentSwitch, cancelStudentSwitch]);
  const requestedPreviewRef = React.useRef<string | null>(null);
  const { displayedMaterialId: displayedForNavigation, select: selectForNavigation,
    resumeWatched: resumeWatchedForNavigation, following: followingForNavigation, previewing: previewingForNavigation } = display;
  React.useEffect(() => {
    // The watch acknowledgement announces this material in the display hook.
    // Do not race that announcement with a saved preview of the same problem.
    if (!selectedMaterialId || followingForNavigation || previewingForNavigation) return;
    if (!live.session && (!observation || (observation.type === 'PROGRAMMING_EXERCISE' &&
      observation.materialId === selectedMaterialId && observation.state !== 'OFFLINE' && observation.state !== 'RECONNECTING'))) return;
    if (selectedMaterialId === live.session?.materialId) {
      requestedPreviewRef.current = null;
      if (live.canEdit && display.display?.mode === 'preview') resumeWatchedForNavigation();
      return;
    }
    if (selectedMaterialId === displayedForNavigation && display.display?.mode === 'preview') return;
    const request = `${selectedMaterialId}:${live.session?.visitId ?? 'saved'}`;
    if (requestedPreviewRef.current === request) return;
    requestedPreviewRef.current = request;
    selectForNavigation(selectedMaterialId);
  }, [selectedMaterialId, live.session, live.canEdit, displayedForNavigation, selectForNavigation, resumeWatchedForNavigation, followingForNavigation, previewingForNavigation, observation, display.display?.mode]);
  // Destructured rather than kept as an object: reading `.open` off a hook
  // result that also carries a ref is a ref access as far as the React
  // compiler is concerned, and it is right to flag it.
  const {
    close: closePanel,
    open: panelOpen,
    panelId,
    toggle: togglePanel,
    triggerRef,
  } = useNavigatorPanel('live-curriculum', true, 'lg');

  // A verdict for any problem in the course updates the student's outline
  // icon at once (QA T-02), not only the result tab.
  const { applyVerdict } = display;
  React.useEffect(() => {
    if (live.result) applyVerdict(live.result);
  }, [applyVerdict, live.result]);

  const previewed = display.display?.mode === 'preview' &&
    (!selectedMaterialId || display.display.materialId === selectedMaterialId) ? display.display.snapshot : null;
  const navigator = display.navigator;
  const materials = React.useMemo(() => workspaceMaterialSequence(navigator), [navigator]);
  const selectFromCurriculum = (id: string) => {
    const material = materials.find((item) => item.materialId === id);
    if (material) void onSelectMaterial(id, material.type);
  };
  // What the statement pane renders. Preview and live share the presentation
  // exactly; what differs is where the payload came from and what may be done
  // with it.
  const candidate = previewed ?? liveExercise ?? (lastExercise?.exercise.materialId === selectedMaterialId ? lastExercise : null);
  const loadingSelection = Boolean(selectedMaterialId && candidate?.exercise.materialId !== selectedMaterialId);
  const shown = loadingSelection ? null : candidate;
  const pointerSourceMaterialId = live.canEdit && (!observation || (observationConnection === 'live' &&
    observation.type === 'PROGRAMMING_EXERCISE' && observation.materialId === live.session?.materialId &&
    observation.state !== 'OFFLINE' && observation.state !== 'RECONNECTING')) ? live.session?.materialId ?? null : null;
  const historyPresentation = React.useContext(HistoryPresentationContext);
  const setHistoryMaterial = historyPresentation?.setMaterial;
  React.useEffect(() => {setHistoryMaterial?.(selectedMaterialId ?? materialId ?? context.exercise?.exercise.materialId ?? null,
    shown?.breadcrumb.course.id, 'PROGRAMMING_EXERCISE', shown?.exercise.title);},
    [selectedMaterialId,materialId,context.exercise?.exercise.materialId,shown?.breadcrumb.course.id,shown?.exercise.title,setHistoryMaterial]);
  const sampleTestCases = React.useMemo(
    () => (previewed ? [] : (liveExercise?.exercise.sampleTestCases ?? [])),
    [liveExercise, previewed],
  );

  const feedbackQuery = useQuery({
    queryKey: ['academy', academyId, 'live-feedback', membershipId, selectedMaterialId ?? materialId],
    queryFn: () =>
      orpc.monitoring.listFeedback({
        academyId,
        classId,
        membershipId,
        materialId: selectedMaterialId ?? materialId,
        limit: 50,
      }),
    enabled: Boolean(selectedMaterialId ?? materialId),
    retry: false,
  });

  // Stored history first, live arrivals after: both are server-owned rows, so
  // they merge on id without a client-authored placeholder among them.
  const feedback = React.useMemo(() => {
    const stored = [...(feedbackQuery.data?.feedback ?? [])].reverse();
    const seen = new Set(stored.map((item) => item.id));
    return [...stored, ...live.feedback.filter((item) => !seen.has(item.id))];
  }, [feedbackQuery.data, live.feedback]);

  // Destructured rather than kept as objects: reading `.containerRef` off a
  // hook result during render is a ref access as far as the React compiler is
  // concerned, and it is right to flag it.
  const {
    size: statementWidth,
    dragging: draggingStatement,
    containerRef: paneContainerRef,
    dividerProps: statementDividerProps,
    buttonDragProps: statementButtonDragProps,
  } = useSplitPane({
    axis: 'horizontal',
    initial: STATEMENT_PANE.initialPercent,
    min: STATEMENT_PANE.minPercent,
    // Keep the expanded mirror readable without resizing a collapsed pane.
    minPx: !problemDescription.collapsed && live.collaborating ? STATEMENT_CANVAS_MIN_WIDTH : undefined,
    max: STATEMENT_PANE.maxPercent,
  });
  const {
    size: outputHeight,
    dragging: draggingOutput,
    containerRef: editorContainerRef,
    dividerProps: outputDividerProps,
  } = useSplitPane({ axis: 'vertical', initial: 240, min: 96, max: 1_200 });

  const shownLanguage = shown?.exercise.language;
  const arduino = shownLanguage === 'ARDUINO';
  const project = shown?.exercise.project;
  const watchingSketch = arduino && display.isLive && pointerSourceMaterialId === shown?.exercise.materialId &&
    !historyPresentation?.covered && shown?.breadcrumb.lecture.kind !== 'TEST' && !!project;
  const capabilities = shown?.arduinoLive;
  const sketchSession = watchingSketch && capabilities?.status ? live.session : null;
  const status = useArduinoStatus(live.socket, sketchSession, observation?.source ?? null, project?.fingerprint);
  const reveal = React.useRef<((path: string, line: number, column: number) => void) | null>(null);
  const { setProjectFingerprint } = live;
  React.useLayoutEffect(() => {
    setProjectFingerprint(watchingSketch ? project?.fingerprint : undefined);
  }, [setProjectFingerprint, watchingSketch, project?.fingerprint]);
  const courseId = shown?.breadcrumb.course.id;
  React.useEffect(() => {
    if (courseId) onArduinoCourse?.(arduino && capabilities?.follow ? courseId : null);
  }, [arduino, courseId, onArduinoCourse, capabilities?.follow]);
  const sketchVisit = arduino ? sketchSession?.visitId ?? 'preview' : null;
  const [previousSketchVisit, setPreviousSketchVisit] = React.useState<string | null>(null);
  if (previousSketchVisit !== sketchVisit) {
    setPreviousSketchVisit(sketchVisit);
    if (sketchVisit) setOutputTab('student');
  }
  const getCode = React.useCallback(() => previewed ? previewed.studentCode ?? previewed.exercise.starterCode : live.text.toString(), [live.text, previewed]);

  /**
   * The teacher runs the document they are looking at, in their own browser.
   *
   * Nothing about it is published: a run the student did not start must never
   * appear on the student's screen, and a submission is theirs alone to make.
   */
  const canRun = Boolean(shown) && shownLanguage === 'PYTHON';
  const handleRun = React.useCallback(() => {
    if (!canRun) return;
    // Execute the selected snapshot or live document in the monitor's own runtime.
    setOutputTab('you');
    void runner.run(getCode(), {
      banner: [{ text: '$ python solution.py\n', kind: 'meta' }],
    });
  }, [canRun, getCode, runner]);

  const handleRunSample = React.useCallback(
    async (index: number) => {
      const sample = sampleTestCases[index];
      if (!canRun || !sample) return;
      setOutputTab('you');
      setActiveSample(index);
      await runSample(getCode(), sample, index, {
        gradingMode: liveExercise?.exercise.gradingMode,
        inputPromptPolicy: liveExercise?.exercise.inputPromptPolicy,
      });
      setActiveSample(null);
    },
    [canRun, getCode, liveExercise, runSample, sampleTestCases],
  );

  // A run the teacher has not looked at is worth a dot; one they are watching
  // is not. Marking on the switch itself rather than in an effect: whichever
  // way the tab moves, the run on screen at that moment has been seen.
  const handleTabChange = React.useCallback(
    (next: LiveOutputTab) => {
      if (live.run) setReadRunId(live.run.clientRunId);
      setOutputTab(next);
    },
    [live.run],
  );

  const student =
    context.student.displayName ?? context.student.email ?? membershipId;

  const note = useFeedbackDraft(feedbackScope(teacherMembershipRef, academyId, classId, membershipId, selectedMaterialId ?? materialId ?? null));
  return (
    <div className={`flex h-dvh flex-col bg-canvas ${gradingOpen ? "xl:pr-[440px]" : ""}`}
      data-testid="programming-monitor" data-displayed-material={shown?.exercise.materialId}
      data-display-mode={display.display?.mode} data-pointer-source-material={pointerSourceMaterialId}>
      {/* The student's mouse, drawn wherever this teacher's layout puts the
          pane it is over. */}
      <ObservationPresence awareness={observationAwareness ?? null} materialId={shown?.exercise.materialId ?? null} name={student} />
      <RemotePointer name={student} materialId={shown?.exercise.materialId ?? null}
        sourceMaterialId={pointerSourceMaterialId}
        pointer={live.remote.pointer} />

      <div className="shrink-0" {...surfaceProps('header')}>
        <LiveHeader
          canEditProblem={canEditProblem}
          gradingAction={<ProgrammingGradingDrawer academyId={academyId} classId={classId}
            review={submissionResult.review ?? null} active={display.isLive && !historyPresentation?.covered}
            onRegisterGuard={historyPresentation?.setGradingGuard} onOpenStateChange={setGradingOpen} />}
          helpQueue={<LiveHelpQueue academyId={academyId} classId={classId} currentMembershipId={membershipId} prepare={historyPresentation?.beforeNavigate ?? live.prepareStudentSwitch} cancel={live.cancelStudentSwitch} />}
          helpMode={requireExplicitCodeEdit && shown && display.isLive && live.canEdit && shown.breadcrumb.lecture.kind !== 'TEST' ? (
            <button type="button" className={lessonAction} aria-pressed={live.helping}
              onClick={() => void (live.helping ? live.disableHelp() : live.enableHelp())}>
              {t(live.helping ? 'help.edit_on' : 'help.edit_off')}
            </button>
          ) : null}
          studentSwitcher={<StudentSwitcher academyId={academyId} classId={classId} membershipId={membershipId} name={context.student.displayName ?? context.student.email ?? membershipId} className={context.class.name} prepare={live.prepareStudentSwitch} cancel={live.cancelStudentSwitch} />}
          answer={<>
            {observation?.materialId && (observation.materialId !== (selectedMaterialId ?? materialId) || (arduino && followPaused)) && onReturnToObserved
              ? <button type="button" className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-[12.5px] font-bold text-ink" onClick={onReturnToObserved}>{t('preview.return')}</button> : null}
            {display.isLive && live.session && liveExercise && !loadingSelection ? (
              <AnswerCodeModal
                academyId={academyId}
                classId={classId}
                fontSize={preferences.fontSize}
                hasSolution={liveExercise.hasSolution}
                language={liveExercise.exercise.language}
                key={live.session.visitId}
                materialId={live.session.materialId}
                membershipId={membershipId}
                visitId={live.session.visitId}
              />
            ) : <button disabled type="button" className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-[12.5px] font-bold text-ink opacity-45">{t('answer.show')}</button>}
          </>}
          classId={classId}
          connection={selectedCodeIsCurrent
            ? codingConnectionState(live.state, live.canEdit && live.session?.materialId === observation.materialId)
            : previewed || observation?.type !== 'PROGRAMMING_EXERCISE' ? observationConnection ?? live.state : live.state}
          context={context}
          curriculum={
            <CurriculumTrigger onToggle={togglePanel} open={panelOpen} panelId={panelId} path={display.path} ref={triggerRef} />
          }
          exercise={shown}
          liveStatus={
            observation?.state === 'RECONNECTING' ? t('indicator.reconnecting') : observation?.materialId
              ? `${t('live.on_exercise', { title: observation.path?.exercise.title ?? '' })}`
              : !observation && display.live.available
              ? t('live.on_exercise', {
                  title: display.live.path?.exercise.title ?? '',
                })
              : t('live.not_solving')
          }
          unsaved={live.unsaved}
        />
      </div>
      {live.pendingRecovery ? (
        <div role="status" className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border bg-card px-4 py-2 text-sm">
          <span>{t(live.pendingRecovery === 'recovering' ? 'workspace.pending_recovering' : 'workspace.pending_blocked')}</span>
          <button type="button" className="rounded-md border border-border px-2 py-1" onClick={() => {
            const url = URL.createObjectURL(new Blob([live.text.toString()], { type: 'text/plain;charset=utf-8' }));
            const link = document.createElement('a');
            link.href = url; link.download = 'unsynced-teacher-code.py'; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1_000);
          }}>{t('workspace.pending_download')}</button>
          {live.pendingRecovery === 'blocked' ? (
            <button type="button" className="rounded-md border border-border px-2 py-1" onClick={live.follow}>{t('workspace.retry_connection')}</button>
          ) : null}
          {live.pendingRecovery !== 'recovering' ? (
            <button type="button" className="rounded-md border border-border px-2 py-1" onClick={() => {
              if (window.confirm(t('workspace.pending_discard_confirm'))) live.discardPendingEdits();
            }}>{t('workspace.pending_discard')}</button>
          ) : null}
        </div>
      ) : null}

      {!live.pendingRecovery && (live.denied === 'MONITORING_REALTIME_UNAVAILABLE' ||
        (live.denied === 'MONITORING_STUDENT_UNAVAILABLE' && selectedCodeIsCurrent)) ? (
        <div className="flex shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-2 text-[13px] text-sub" role="status">
          <span>{t('workspace.recovery_body')}</span>
          <button className="rounded-md border border-border px-2 py-1 font-semibold" onClick={live.follow} type="button">
            {t('workspace.retry_connection')}
          </button>
        </div>
      ) : null}
      {live.ended && !(live.ended === 'STUDENT_LEFT' && observation?.materialId && observation.state !== 'OFFLINE' && observation.state !== 'RECONNECTING') ? (
        <p className="shrink-0 border-b border-danger/25 bg-danger/5 px-4 py-2 text-[13px] font-semibold text-danger">
          {t('workspace.ended_title')} · {t(`end_reason.${live.ended}`)}
        </p>
      ) : null}
      {live.denied === 'MONITORING_STUDENT_UNAVAILABLE' && !observation?.materialId ? (
        <p className="shrink-0 border-b border-border bg-card px-4 py-2 text-[13px] text-sub">
          {t('workspace.not_solving_body')}
        </p>
      ) : null}

      {display.previewFailed ? (
        <p
          className="flex shrink-0 items-center gap-3 border-b border-danger/25 bg-danger/5 px-4 py-2 text-[13px] font-semibold text-danger"
          role="alert"
        >
          {t('preview.failed')}
          <button
            className="rounded-md border border-danger/30 px-2 py-0.5 text-[12.5px] font-bold transition-colors hover:bg-danger/10"
            onClick={display.retryPreview}
            type="button"
          >
            {t('preview.retry')}
          </button>
        </p>
      ) : null}

      {/* The panel and the panes share one row, so opening the course takes
          width from the workspace rather than covering it. */}
      <div className={`relative ${navigatorRow}`}>
        <MonitoringLiveContent>
        <WorkspaceCurriculumNavigator
          busyMaterialId={display.pendingMaterialId}
          context={display.navigator}
          // A follow in progress owns the display; a second selection during
          // it would race the watch the teacher already asked for.
          disabled={display.following}
          dockAt="lg"
          displayedMaterialId={display.displayedMaterialId ?? ''}
          error={display.navigatorFailed}
          footer={{
            href: `${routes.academy(academySlug)}/teach/classes/${classId}`,
            label: t('navigator.footer_teacher'),
          }}
          // The student's own exercise, marked even while the teacher reads
          // somewhere else.
          liveMaterialId={
            observation ? observation.materialId : display.live.available ? display.live.materialId : null
          }
          onClose={closePanel}
          onRetry={display.loadCurriculum}
          onSelect={selectFromCurriculum}
          open={panelOpen}
          panelId={panelId}
        />

        <div
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex-row"
          ref={paneContainerRef}
        >
          {/* Keep the classic scrollbar gutter even when the mirrored canvas
              fits. Otherwise the scrollbar changes the canvas's measured
              width, which changes its scaled height and toggles overflow. */}
          <div
            id={problemDescription.panelId}
            className={`@container max-h-[32dvh] min-w-0 shrink-0 overflow-x-hidden overflow-y-scroll bg-card lg:max-h-none lg:basis-(--statement-width) ${problemDescription.collapsed ? 'hidden' : ''}`}
            style={{ '--statement-width': `${statementWidth}%` } as React.CSSProperties}
          >
            {shown ? (
              // Every hint is already revealed here: the teacher is the one
              // deciding which of them this student needs to hear. A preview
              // renders through exactly the same presentation, because a public
              // statement is a public statement whichever mode fetched it.
              <ExerciseReferencePane key={shown.exercise.materialId} academyId={academyId} exercise={shown.exercise} teacher
                notice={<GradingNotice exercise={shown.exercise} />}>
                <ExerciseImageProvider academyId={academyId} materialId={shown.exercise.materialId} staff>
                  <ProblemStatement
                    collaborating={live.collaborating}
                    exercise={shown.exercise}
                    // The student's own reading width (QA S-10); 640 until it
                    // arrives, which is also what a not-yet-updated student uses.
                    mirrorWidth={live.remote.statementWidth ?? STATEMENT_CANVAS_WIDTH}
                    revealedHints={shown.exercise.hints.length}
                  />
                </ExerciseImageProvider>
              </ExerciseReferencePane>
            ) : (
              <div className="px-5 py-6">
                <h2 className="text-[15px] font-bold">
                  {t('workspace.not_solving_title')}
                </h2>
                <p className="mt-1 text-[13.5px] text-sub">
                  {t('workspace.not_solving_body')}
                </p>
              </div>
            )}
          </div>

          <ProblemDescriptionDivider
            {...problemDescription}
            dragging={draggingStatement}
            dragProps={statementDividerProps}
            buttonDragProps={statementButtonDragProps}
            stackedOnNarrow
          />

          <section className="flex min-h-0 min-w-0 flex-1 flex-col">
            {shown?.exercise.quiz ? (
              <div className="min-h-0 flex-1 space-y-4 overflow-auto p-5">
                {submissionResult.result?.quiz && display.isLive ? (
                  <QuizFeedback quiz={submissionResult.result.quiz} />
                ) : (
                  <ol className="space-y-3">
                    {shown.exercise.quiz.choices.map((choice, index) => (
                      <li key={choice.id} className="whitespace-pre-wrap rounded-lg border border-border bg-card p-4">
                        {index + 1}. {choice.text}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ) : <div className="flex min-h-0 flex-1 flex-col" ref={editorContainerRef}>
              {/* theme-lint-ignore — editor chrome, dark in both themes */}
              <header data-testid="exercise-editor-toolbar" className="flex shrink-0 items-center gap-2 border-b border-white/10 bg-[#2d2d2d] px-3 py-1.5">
                <LanguageTag language={shownLanguage ?? 'PYTHON'} label={tl(`workspace.${languageLabelKey(shownLanguage)}`)} />
                <div className="ml-auto">
                  <FontSizeControls {...preferences} />
                </div>
              </header>

              <div
                className="flex min-h-0 flex-1 flex-col"
                {...surfaceProps('editor')}
              >
                {loadingSelection ? <p role="status" className="p-4 text-sm text-sub">{t('observation.loading')}</p> : previewed ? (
                  // The live document is never handed to a preview. Incoming
                  // updates keep arriving and keep being applied to it; what
                  // this pane shows is a string that no socket can reach.
                  <PreviewEditor
                    code={previewed.studentCode ?? previewed.exercise.starterCode}
                    fontSize={preferences.fontSize}
                    language={shownLanguage}
                  />
                ) : (
                  <LiveEditor
                    pointerIdentity={live.session ? { draftId: live.session.draftId, material: live.session.materialId } : undefined}
                    fontSize={preferences.fontSize}
                    language={shownLanguage}
                    project={project}
                    onManualSelect={capabilities?.follow ? onPauseFollow : undefined}
                    followPath={capabilities?.follow && status && !followPaused ? project?.files[status.file]?.path : undefined}
                    onRevealReady={fn => { reveal.current = fn; }}
                    readOnly={!live.canEditCode || !display.isLive || (arduino && (!watchingSketch || !capabilities?.edit))}
                    text={live.text}
                    multiFile={isFileBundle(shown?.exercise.starterCode ?? '')}
                  />
                )}
              </div>

              <div
                aria-label={tl('workspace.resize_terminal')}
                className={`relative h-3 shrink-0 cursor-row-resize touch-none select-none bg-editor-bg before:absolute before:inset-x-0 before:top-1/2 before:h-px before:-translate-y-1/2 before:bg-white/15 before:transition-all hover:before:h-0.5 hover:before:bg-brand/60 ${
                  draggingOutput ? 'before:h-0.5 before:bg-brand' : ''
                }`}
                role="separator"
                {...outputDividerProps}
              />

              <div
                className="flex max-h-[48%] shrink-0 flex-col overflow-hidden lg:max-h-none"
                style={{ height: outputHeight }}
                {...surfaceProps('terminal')}
              >
                <LiveOutput
                  arduinoPanel={arduino ? <ArduinoStatus state={status} project={project} onReveal={(path, line, column) => {
                    onPauseFollow?.();
                    reveal.current?.(path, line, column);
                  }} /> : undefined}
                  activeSample={activeSample}
                  // C/C++ compile on the server for the student only; a teacher
                  // follows the student's mirrored runs rather than running their own.
                  canRun={canRun}
                  onRun={handleRun}
                  onRunSample={(index) => void handleRunSample(index)}
                  academySlug={academySlug}
                  classId={classId}
                  membershipId={membershipId}
                  onTabChange={handleTabChange}
                  result={live.result}
                  submission={submissionResult}
                  run={live.run}
                  runner={runner}
                  sampleTestCases={sampleTestCases}
                  studentName={student}
                  tab={outputTab}
                  terminal={live.terminal}
                  unreadStudentRun={
                    live.run !== null && live.run.clientRunId !== readRunId
                  }
                />
              </div>
            </div>}

              {/* A note to a student sitting a test would be help during the exam: watch only. */}
              {shown?.breadcrumb.lecture.kind === 'TEST' ? null : <div className="shrink-0" {...surfaceProps('feedback')}>
                <FeedbackDock
                  canDraft={Boolean(shown) && live.state !== 'revoked'}
                  canSend={Boolean(shown) && live.canEdit && display.isLive}
                  draft={note.text}
                  feedback={feedback}
                  materialId={selectedMaterialId ?? materialId ?? null}
                  onDraftChange={note.edit}
                  onHydrate={note.hydrate}
                  onSend={async (body) => {
                    const ack = await live.sendFeedback(body);
                    if (ack?.ok) note.acknowledge(body);
                    return ack;
                  }}
                  teacherMembershipRef={teacherMembershipRef}
                />
              </div>}
          </section>
        </div>
        </MonitoringLiveContent>
        <MonitoringTutorOutlet />
      </div>
      <MonitoringLessonFooter materials={materials} materialId={display.displayedMaterialId}
        onSelect={selectFromCurriculum} disabled={display.following || display.previewing} />
    </div>
  );
}
