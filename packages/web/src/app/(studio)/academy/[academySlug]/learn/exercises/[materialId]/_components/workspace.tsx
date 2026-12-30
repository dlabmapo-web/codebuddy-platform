'use client';
import { useCompileFeedback } from '../_hooks/use-compile-feedback';
import { isPdfRunOnly } from '@/components/pdf/pdf-practice-mode';
import { trackSharedSketch } from '@/lib/arduino/sketch';
import { GradingNotice } from '@/components/pdf/grading-notice';
import type { InitialReference } from '@/components/pdf/pdf-query';
import { ExerciseReferencePane } from '@/components/pdf/exercise-reference-pane';
import {VideoResourceLinks} from '@/components/video/video-resource-links';

import { QuizWorkspace } from './quiz-workspace';
import { routes } from '@/lib/routes';
import Link from 'next/link';

import { useAcademySlug } from '@/components/studio/academy-route-provider';

import { isCompiledLanguage, workspaceMaterialSequence, toSharedDocumentText, type LearnExerciseBootstrap } from '@cove/shared';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { useLayoutTranslation } from '@/i18n';
import { RemotePointer } from '@/components/monitoring/remote-pointer';
import { BrowserBaselineNotice } from '@/components/workspace/browser-baseline-notice';
import { WorkspaceCurriculumNavigator } from '@/components/workspace/curriculum-navigator';
import { CurriculumTrigger } from '@/components/workspace/curriculum-trigger';
import { ProblemStatement } from '@/components/workspace/problem-statement';
import { ExerciseImageProvider } from '@/components/studio/lesson-image-providers';
import { surfaceProps } from '@/lib/monitoring/awareness/surfaces';
import { useStudentFeedback } from '@/lib/monitoring/use-student-feedback';
import { useStudentMonitoring } from '@/lib/monitoring/use-student-monitoring';
import { navigatorRow } from '@/lib/workspace/navigator-geometry';
import { useNavigatorPanel } from '@/lib/workspace/use-navigator-panel';
import { markErrorLine } from '@/lib/workspace/error-line-decoration';
import { runCommandFor } from '@/lib/workspace/exercise-language';
import { createRunId, runSampleSequence } from '@/lib/workspace/sample-run';
import { examplesAreWrong, readRun, runIsWrong, type AiHelpTarget, type RunReading } from '@/lib/workspace/ai-help-target';
import { useNextMaterialAhead } from '@/lib/workspace/use-load-ahead';
import { usePythonRunner } from '@/lib/workspace/use-python-runner';
import { useSampleRunner, type SampleRun } from '@/lib/workspace/use-sample-runner';
import { STATEMENT_PANE } from '@/lib/workspace/statement-canvas';
import { useSplitPane } from '@/lib/workspace/use-split-pane';

import { canSeedCollaboration } from '../_lib/draft-store';
import { useAiHelp, type AiHelpSubject } from '../_hooks/use-ai-help';
import { useDraftAutosave } from '../_hooks/use-draft-autosave';
import { useSolveSession } from '../_hooks/use-solve-session';
import {
  useExerciseNavigation,
  type ExerciseTransitionLifecycle,
} from '../_hooks/use-exercise-navigation';
import { useSubmission } from '../_hooks/use-submission';
import type { OnMount } from '@monaco-editor/react';

import {
  usePythonErrorHeadline,
  usePythonErrorLines,
} from '../_lib/python-error-lines';
import { EditorPane, type OutputTab } from './editor-pane';
import { FeedbackPanel } from './feedback-panel';
import { AiHelpButton, AiHelpPanel, RunExampleNote } from './ai-help';
import { LearnerHelp } from './learner-help';
import { MonitoringIndicator } from './monitoring-indicator';
import { RequestHelp } from '@/components/monitoring/request-help';
import { WorkspaceHeader } from './workspace-header';
import { LessonFooter } from '@/components/workspace/lesson-chrome';
import { ProblemDescriptionDivider, useProblemDescription } from '@/components/workspace/problem-description-toggle';

export function Workspace(props: React.ComponentProps<typeof ProgrammingWorkspace>) {
  return props.bootstrap.workspace.exercise.quiz
    ? <QuizWorkspace key={props.bootstrap.workspace.exercise.materialId} {...props} />
    : <ProgrammingWorkspace {...props} />;
}

function ProgrammingWorkspace({
  academyId,
  bootstrap,
  initialReference,
  classId,
  returnTo,
  submissionRequested = false,
  userId,
}: {
  academyId: string;
  bootstrap: LearnExerciseBootstrap;
  initialReference?: InitialReference;
  classId: string;
  /**
   * The signed-in learner.
   *
   * Local drafts are addressed by them as well as by the problem: IndexedDB is
   * per browser profile, and two students sharing a school machine would
   * otherwise open each other's buffers.
   */
  userId: string;
  /**
   * The validated Answer records location to return to, or null when the
   * student arrived through My Courses. Never a caller-supplied URL: the
   * server has already reduced it to this academy's own records path.
   */
  returnTo: string | null;
  /** The route asked for an attempt. It may still have failed to load. */
  submissionRequested?: boolean;
}) {
  const academySlug = useAcademySlug();
  const { t } = useLayoutTranslation('learn');
  // The monitoring copy is mounted by this page for the indicator; the peer
  // labels come from the same namespace.
  const { t: tp } = useTranslation('pdf-practice');
  const { t: tpractice } = useTranslation('practice');
  const { t: tm } = useTranslation('monitoring');
  const { t: ta } = useTranslation('arduino');
  const { t: tsample } = useTranslation('sample-check');
  const [activeSample, setActiveSample] = React.useState<number | null>(null);
  const [sampleResults, setSampleResults] = React.useState<SampleRun[]>([]);
  const [testingSamples, setTestingSamples] = React.useState(false);
  const [sampleRunFailed, setSampleRunFailed] = React.useState(false);
  const sampleBatchRef = React.useRef(false);
  React.useEffect(() => () => { sampleBatchRef.current = false; }, []);
  const problemDescription = useProblemDescription();
  const mobileTab = problemDescription.collapsed ? 'code' : 'problem';
  // Entering on a historical attempt opens on its verdict. Ordinary entry opens
  // on the terminal, and null until the student does something there.
  const [chosenTab, setOutputTab] = React.useState<OutputTab | null>(
    bootstrap.selectedSubmission || bootstrap.workspace.latestResult ? 'result' : null,
  );
  const [revealedHints, setRevealedHints] = React.useState(0);
  const beforeTransitionRef =
    React.useRef<ExerciseTransitionLifecycle | null>(null);

  // Held so the coach's location chip can put the caret where Python pointed,
  // and so a failed run can mark the line it stopped on.
  const editorRef = React.useRef<Parameters<OnMount>[0] | null>(null);
  const [editorReady, setEditorReady] = React.useState(false);
  const handleFocusLine = React.useCallback((line: number, column: number) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.revealLineInCenterIfOutsideViewport(line);
    editor.setPosition({ lineNumber: line, column });
    editor.focus();
  }, []);
  const formatError = usePythonErrorLines();
  const headline = usePythonErrorHeadline();
  // C and C++ run on the server: no Pyodide download for a C/C++ page. A later
  // Python problem reached in-page still loads it on its first Run.
  const runner = usePythonRunner({
    formatError,
    browserRuntime: bootstrap.workspace.exercise.language === 'PYTHON',
  });
  const { runSample, runInteractive, serverCheck } = useSampleRunner(runner);
  const navigation = useExerciseNavigation({
    academyId,
    bootstrap,
    classId,
    beforeTransitionRef,
  });
  const { workspace, navigating } = navigation;
  // Destructured rather than kept as an object: reading `.open` off a hook
  // result that also carries a ref is a ref access as far as the React
  // compiler is concerned, and it is right to flag it.
  const {
    close: closePanel,
    open: panelOpen,
    panelId,
    toggle: togglePanel,
    triggerRef,
  } = useNavigatorPanel('workspace-curriculum');

  const { exercise } = workspace;
  const compiled = isCompiledLanguage(exercise.language);
  const sequence = workspaceMaterialSequence(navigation.navigator);
  const nextId = workspace.neighbors.next?.materialId;
  // After Python, which this page's own Run button waits for.
  useNextMaterialAhead(sequence.find((item) => item.materialId === nextId), { academyId, classId }, {
    enabled: runner.ready,
    problem: () => nextId ? navigation.prefetched(nextId)?.exercise : undefined,
  });
  // A transition inside the workspace leaves the reviewed attempt behind: it
  // described the problem the student entered on, not the one they moved to.
  const selected =
    navigation.workspace.exercise.materialId ===
    bootstrap.workspace.exercise.materialId
      ? (bootstrap.selectedSubmission ?? null)
      : null;

  const solveSession = useSolveSession({
    academyId,
    classId,
    materialId: exercise.materialId,
  });
  const submission = useSubmission({
    academyId, userId,
    classId,
    materialId: exercise.materialId,
    projectFingerprint: exercise.project?.fingerprint,
    // Seed from the exercise on screen. After an in-workspace transition the
    // bootstrap still describes the exercise the page was loaded on, and its
    // settled result would be cached as the new exercise's (QA-001b).
    initialResult: selected?.result ?? workspace.latestResult ?? null,
    initialCode: selected?.code ?? null,
    initialLatest: workspace.latestSubmission,
    solveSessionId: solveSession.solveSessionId,
    reopenSolveSession: solveSession.reopen,
  });
  // An attempt that was still being graded when the page opened shows its
  // verdict when it comes, but never over output the student has asked for since.
  const outputTab = chosenTab ?? (submission.result ? 'result' : 'terminal');
  const draft = useDraftAutosave({
    academyId,
    classId,
    userId,
    materialId: exercise.materialId,
    serverDraft: workspace.draft,
    starterCode: exercise.starterCode,
    historicalCode: selected?.code ?? null,
  });

  /**
   * AI help (the campus courses design, §6): the latest Run, Test run or
   * Submit that showed something wrong, and the AI teacher's answer. Decided
   * in the browser from results it already has, so nothing is sent until the
   * student presses the button; the server then checks the code itself.
   */
  const aiHelp = useAiHelp({ academyId, userId, scope: exercise.materialId, history: workspace.aiHelpHistory });
  const { clear: clearAiHelp } = aiHelp;
  const [aiTarget, setAiTarget] = React.useState<AiHelpTarget | null>(null);
  const [aiOff, setAiOff] = React.useState<'off' | 'own-input'>('off');
  const [runReading, setRunReading] = React.useState<RunReading | null>(null);
  const [aiScope, setAiScope] = React.useState(exercise.materialId);
  if (aiScope !== exercise.materialId) {
    setAiScope(exercise.materialId);
    setAiTarget(null);
    setAiOff('off');
    setRunReading(null);
  }

  // The student's own half of monitoring: signals out, a generic indicator
  // back. It publishes nothing the student cannot already see, and learns
  // nothing about who is watching.
  // The width the statement is read at here, sent to watching teachers so
  // they copy this layout; the student's own layout never changes (QA S-10).
  const [statementReadingWidth, setStatementReadingWidth] = React.useState<number | null>(null);
  const monitoring = useStudentMonitoring({
    projectFingerprint: exercise.language === 'ARDUINO' ? exercise.project?.fingerprint : undefined,
    classId,
    statementWidth: statementReadingWidth,
    courseId: workspace.breadcrumb.course.id,
    materialId: exercise.materialId,
    // Persists, but promotes nothing: a teacher opening a student who is
    // reading an old attempt must not turn that attempt into their draft.
    onBeforeCollaborate: draft.flushWithoutPromoting,
    hasLocalEdits: draft.hasLocalEdits,
    draftBase: draft.draftBase,
    onDraftConflict: draft.reportConflict,
    onAfterCollaborate: draft.acceptCollaborationSnapshot,
    // Not flushing a reviewed attempt is not enough on its own: the first
    // bind seeds the shared document from the editor. See
    // `canSeedCollaboration`.
    ready: canSeedCollaboration({
      hydrated: draft.hydrated,
      reviewing: draft.reviewing,
    }),
    // Never a name: the student is told a teacher is here, not which one.
    teacherLabel: tm('peer.teacher'),
    // The terminal the student is looking at, as its own events. The mirror is
    // fed from here rather than from a run's final `stdout`, which is why the
    // teacher sees banners, submitted input, tracebacks, and sample verdicts
    // instead of only what `print` happened to produce.
    terminal: {
      readTranscript: runner.readTranscript,
      subscribeTerminal: runner.subscribeTerminal,
    },
  });

  // The written half of monitoring, on the same connection: a second socket
  // would rejoin the student's rooms and double every event this page sees.
  const feedback = useStudentFeedback({
    academyId,
    materialId: exercise.materialId,
    socket: monitoring.socket,
  });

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
    initial: exercise.hasReferencePdf ? 45 : STATEMENT_PANE.initialPercent,
    min: STATEMENT_PANE.minPercent,
    // No collaborating minimum: being watched must not re-split the student's
    // panes. The teacher mirrors whatever width the student chose.
    max: STATEMENT_PANE.maxPercent,
  });
  /**
   * The editor's code now. A server check snapshots the code at the click,
   * and a result that comes back after the student kept typing says so.
   */
  const { begin: beginCompile, clear: clearCompile, feedback: compileFeedback } = useCompileFeedback(exercise.materialId, draft.code);
  const latestCodeRef = React.useRef(draft.code);
  React.useEffect(() => {
    latestCodeRef.current = draft.code;
  }, [draft.code]);

  const handleRunSample = React.useCallback(
    async (index: number) => {
      if (exercise.language === 'ARDUINO') return;
      const sample = exercise.sampleTestCases[index];
      if (!sample) return;
      setOutputTab('terminal');
      setActiveSample(index);
      const clientRunId = createRunId();
      monitoring.publishRun({
        clientRunId,
        lifecycle: 'STARTED',
        sampleCount: exercise.sampleTestCases.length,
        passedCount: 0,
        output: '',
      });

      // One id for both halves of the report: the presence summary and the
      // mirrored terminal describe the same execution, so a teacher cannot see
      // a transcript from one run beside a verdict from another.
      const finishCompile = compiled ? beginCompile() : null;
      const result = await runSample(draft.code, sample, index, {
        clientRunId,
        sampleCount: exercise.sampleTestCases.length,
        gradingMode: exercise.gradingMode,
        inputPromptPolicy: exercise.inputPromptPolicy,
        // Judged on the server, by Submit's rules, where the academy has it
        // on. Otherwise the browser runs it and says nothing it cannot back.
        server: exercise.serverSampleChecks
          ? {
              academyId,
              classId,
              materialId: exercise.materialId,
              workspaceRevision: exercise.gradingRevision,
              currentCode: () => latestCodeRef.current,
            }
          : undefined,
      });
      const { outcome, verdict, report } = result;
      setActiveSample(null);
      finishCompile?.(result);
      // A server check that ended without judging the program — stopped,
      // timed out, unavailable — reports as cancelled, never as a wrong answer.
      if (report && (report.lifecycle === 'CANCELLED' || !outcome)) {
        setSampleRunFailed(true);
        monitoring.publishRun({
          clientRunId,
          lifecycle: 'CANCELLED',
          sampleCount: exercise.sampleTestCases.length,
          passedCount: 0,
          output: outcome?.stdout ?? '',
        });
        return;
      }
      if (!outcome || !verdict) {
        setSampleRunFailed(true);
        monitoring.publishRun({
          clientRunId,
          lifecycle: 'CANCELLED',
          sampleCount: exercise.sampleTestCases.length,
          passedCount: 0,
          output: '',
        });
        return result;
      }

      // Counts and the output the student is already looking at. There is no
      // field here a hidden case could travel in.
      monitoring.publishRun({
        clientRunId,
        // A run whose verdict is left to Submit completed; it did not fail.
        lifecycle:
          report?.lifecycle ??
          (verdict.kind === 'match' || verdict.kind === 'unchecked'
            ? 'COMPLETED'
            : 'FAILED'),
        sampleCount: exercise.sampleTestCases.length,
        passedCount: report?.passedCount ?? (verdict.kind === 'match' ? 1 : 0),
        output: outcome.stdout,
      });
      return result;
    },
    [
      academyId,
      classId,
      draft.code,
      exercise.gradingMode,
      exercise.inputPromptPolicy,
      exercise.gradingRevision,
      exercise.materialId,
      exercise.language,
      exercise.sampleTestCases,
      exercise.serverSampleChecks,
      compiled,
      beginCompile,
      monitoring,
      runSample,
    ],
  );

  const handleRunAll = async () => {
    if (sampleBatchRef.current || runner.running || submission.submitting) return;
    sampleBatchRef.current = true;
    setTestingSamples(true);
    setSampleResults([]);
    setSampleRunFailed(false);
    const ran: SampleRun[] = [];
    try {
      await runSampleSequence(
        exercise.sampleTestCases.length,
        handleRunSample,
        () => !sampleBatchRef.current,
        (result) => {
          ran.push(result);
          setSampleResults((previous) => [...previous, result]);
        },
      );
    } finally {
      sampleBatchRef.current = false;
      setTestingSamples(false);
    }
    settleExamples(ran);
  };

  /**
   * A plain run, reported to whoever is watching.
   *
   * The teacher's copy of this workspace shows the student's terminal, so a
   * run that published nothing would leave them looking at an empty pane while
   * the student stares at a traceback. The output sent is the text already on
   * the student's screen — stdout, and the error if the program raised one.
   */
  const handleRun = React.useCallback(async () => {
    if (exercise.language === 'ARDUINO') return;
    setSampleResults([]);
    setSampleRunFailed(false);
    setOutputTab('terminal');
    setRunReading(null);
    const ranCode = draft.code;
    const clientRunId = createRunId();
    monitoring.publishRun({
      clientRunId,
      lifecycle: 'STARTED',
      sampleCount: 0,
      passedCount: 0,
      output: '',
    });

    if (compiled) {
      // Compiled and run on the server, as Python's Run behaves: it starts at
      // once, and when the program waits for input the terminal takes it
      // (Enter). The terminal narrates the run, and teachers mirror it.
      const finishCompile = beginCompile();
      const result = await runInteractive(
        draft.code,
        runCommandFor(exercise.language, exercise.project ? { project: exercise.project, code: draft.code } : null),
        {
          academyId,
          classId,
          materialId: exercise.materialId,
          workspaceRevision: exercise.gradingRevision,
          currentCode: () => latestCodeRef.current,
        },
        { clientRunId },
      );
      finishCompile(result);
      monitoring.publishRun({
        clientRunId,
        lifecycle: result.report?.lifecycle ?? 'CANCELLED',
        sampleCount: 0,
        passedCount: 0,
        output: result.outcome?.stdout ?? '',
      });
      return;
    }
    const outcome = await runner.run(draft.code, {
      banner: [{ text: '$ python solution.py\n', kind: 'meta' }],
      clientRunId,
    });
    // A dropped request still has to be closed out, or the teacher's mirror
    // sits on "Running" for a run that never happened.
    if (!outcome) {
      monitoring.publishRun({
        clientRunId,
        lifecycle: 'CANCELLED',
        sampleCount: 0,
        passedCount: 0,
        output: '',
      });
      return;
    }

    if (exercise.aiAssistant) {
      // An error, or an example's input with the wrong output, turns AI help
      // on; the student's own input leaves it off, as nobody here knows the answer.
      const reading = readRun({
        typed: runner.readTranscript().lines.filter((line) => line.kind === 'in').map((line) => line.text),
        stdout: outcome.stdout, failed: outcome.failed || Boolean(outcome.error), stopped: outcome.stopped,
        samples: exercise.sampleTestCases, gradingMode: exercise.gradingMode, inputPromptPolicy: exercise.inputPromptPolicy,
      });
      setRunReading(reading);
      setAiTarget(runIsWrong(reading) ? { source: 'RUN', code: ranCode } : null);
      setAiOff(reading.kind === 'own-input' ? 'own-input' : 'off');
      // An example now right: an answer about the wrong code is put away.
      if (reading.kind === 'match') clearAiHelp();
    }

    monitoring.publishRun({
      clientRunId,
      lifecycle: outcome.stopped
        ? 'CANCELLED'
        : outcome.failed
          ? 'FAILED'
          : 'COMPLETED',
      sampleCount: 0,
      passedCount: 0,
      // The contract for this field is "already-visible output": the student no
      // longer sees a traceback, so publishing one would describe a screen that
      // does not exist. What goes out is what the terminal wrote.
      output: outcome.error
        ? outcome.stdout +
          formatError(outcome.error, draft.code)
            .map((line) => line.text)
            .join('')
        : outcome.stdout,
    });
  }, [academyId, classId, clearAiHelp, beginCompile, compiled, draft.code, exercise.aiAssistant, exercise.gradingMode, exercise.gradingRevision, exercise.inputPromptPolicy, exercise.language, exercise.materialId, exercise.project, exercise.sampleTestCases, formatError, monitoring, runInteractive, runner]);

  /**
   * The mark lives exactly as long as the error does: a new run clears
   * `lastError` and the cleanup takes the red line with it.
   */
  const marks = compiled && outputTab === 'result'
    ? submission.submittedCode === draft.code ? submission.result?.compileDiagnostics ?? null : null
    : compileFeedback?.diagnostics ?? null;

  const runnerError = runner.lastError;
  React.useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !editorReady) return;
    return markErrorLine(
      editor,
      runnerError?.line ?? null,
      runnerError ? headline(runnerError) : undefined,
    );
  }, [editorReady, headline, runnerError]);

  /** A finished Test run, or one example's run: any failure turns AI help on. */
  const settleExamples = (results: ReadonlyArray<SampleRun | undefined>) => {
    if (!exercise.aiAssistant) return;
    const ran = results.filter((result): result is SampleRun => Boolean(result));
    if (!ran.length) return;
    const wrong = examplesAreWrong(ran);
    setAiTarget(wrong ? { source: 'TEST_RUN', code: latestCodeRef.current } : null);
    setAiOff('off');
    if (!wrong) clearAiHelp();
  };

  // A graded Submit, once each: a failed one turns AI help on, a passed one
  // off. Decided while rendering, as React advises, not in an effect.
  const submittedCode = submission.submittedCode;
  const gradedId = submission.submitting ? null : submission.result?.submissionId ?? null;
  const gradedFailed = submission.result?.status === 'FAILED';
  const gradedKey = exercise.aiAssistant && gradedId ? `${gradedId}:${gradedFailed}` : null;
  const [seenGraded, setSeenGraded] = React.useState<string | null>(null);
  if (gradedKey !== seenGraded) {
    setSeenGraded(gradedKey);
    if (gradedKey && gradedId) {
      setAiTarget(gradedFailed ? { source: 'SUBMIT', submissionId: gradedId, code: submittedCode ?? '' } : null);
      setAiOff('off');
      if (!gradedFailed) clearAiHelp();
    }
  }

  const pressAiHelp = () => {
    if (!aiTarget) return;
    // The graded code still in the editor: that submission, every test. Any
    // other code: the server runs it on the examples first.
    const subject: AiHelpSubject = aiTarget.source === 'SUBMIT' && aiTarget.code === draft.code
      ? { kind: 'submission', submissionId: aiTarget.submissionId, code: aiTarget.code }
      : {
          kind: 'code', materialId: exercise.materialId, classId, code: draft.code,
          source: aiTarget.source === 'SUBMIT' ? 'TEST_RUN' : aiTarget.source, workspaceRevision: exercise.gradingRevision,
        };
    aiHelp.ask('analyze', subject);
  };

  const handleSubmit = React.useCallback(() => {
    // The submitted code is the draft, so it is persisted before grading
    // starts rather than relying on the idle timer having fired.
    draft.flushNow();
    clearCompile();
    setOutputTab('result');
    void submission.submit(draft.code);
  }, [clearCompile, draft, submission]);

  /**
   * A watching teacher hears about a submission twice: when it is accepted,
   * so their result tab says it is being graded, and again when the verdict
   * is in. Only an id either time; the server reads the status itself.
   */
  const pendingSubmissionId = submission.submitting ? submission.submissionId : null;
  const { publishResult } = monitoring;
  React.useEffect(() => {
    if (pendingSubmissionId) publishResult(pendingSubmissionId);
  }, [pendingSubmissionId, publishResult]);

  const resultId = submission.result?.submissionId ?? null;
  const { refreshProgress } = navigation;
  React.useEffect(() => {
    if (!resultId) return;
    monitoring.publishResult(resultId);
    // The badge in the curriculum panel answers to the verdict that just
    // arrived, not to the next full page load.
    refreshProgress();
  }, [monitoring, refreshProgress, resultId]);

  /**
   * When the workspace is not the reader's to move.
   *
   * A run in progress owns the worker and a submission owns the verdict panel;
   * both would be discarded by a transition, so the rows are disabled rather
   * than allowed to silently throw the work away. Stopping a local run is
   * still available — that control belongs to the terminal.
   */
  const busy =
    testingSamples ||
    navigating ||
    submission.submitting ||
    runner.running ||
    activeSample !== null;

  React.useEffect(() => {
    beforeTransitionRef.current = {
      canStart: () => !busy,
      beforeCommit: () => {
        // Order matters, and this is the whole of the second reported fault.
        //
        // The outgoing buffer is enqueued first, under the identity it was
        // written with. Collaboration is then detached — while it is attached,
        // the destination's code arriving in the controlled `value` is an
        // ordinary local edit as far as the binding can tell, and is published
        // into the problem the student has just left. Only then may anything
        // replace what is in the editor.
        void draft.flushWithoutPromoting();
        monitoring.retire();
        serverCheck.abandon();
        runner.stop();
        clearCompile();
        runner.clear();
        submission.reset();
        setActiveSample(null);
        setRevealedHints(0);
        setSampleResults([]);
    setSampleRunFailed(false);
        setOutputTab('terminal');
      },
    };
    return () => {
      beforeTransitionRef.current = null;
    };
  }, [busy, clearCompile, draft, monitoring, runner, serverCheck, submission]);

  const handleNavigate = navigation.navigate;

  // One activation, one hint, never past the end of what this exercise
  // authored.
  const hintCount = exercise.hints.length;
  const handleRevealHint = React.useCallback(() => {
    setRevealedHints((current) => Math.min(hintCount, current + 1));
  }, [hintCount]);

  return (
    // Student navigation swaps the workspace in memory. The server page's
    // materialId stays at the entry problem, so resolve private images against
    // the displayed exercise without remounting the editor or its runtime.
    // Exactly one viewport, and a clip for anything that escapes its own
    // scroller: a document even one pixel taller than `h-dvh` scrolls the whole
    // page, sliding the header off the top and leaving a band of background
    // under the workspace. `relative` is what lets `overflow-hidden` clip
    // absolutely positioned descendants that have no nearer positioned
    // ancestor. Remote pointers are `fixed` in a portal and are unaffected.
    <ExerciseImageProvider academyId={academyId} materialId={exercise.materialId}>
    <div className="relative flex h-dvh flex-col overflow-hidden bg-canvas">
      <BrowserBaselineNotice />

      {/* Every watching teacher's mouse, drawn over whichever pane each of
          them is pointing at. One arrow per peer rather than one in total:
          two teachers reading the same exercise point at two different
          things, and collapsing them into a single marker made the arrow
          jump between their positions. Keyed by the server-assigned peer id,
          so a teacher leaving removes their own arrow and nobody else's. */}
      {monitoring.peers.map((peer) => (
        <RemotePointer
          key={peer.peerId}
          name={peer.label ?? tm('peer.teacher')}
          materialId={exercise.materialId}
          sourceMaterialId={monitoring.pointerMaterialId}
          pointer={peer.pointer}
        />
      ))}

      <VideoResourceLinks academyId={academyId} materialId={exercise.materialId} classId={classId}/>
      <div className="shrink-0" {...surfaceProps('header')}>
        <WorkspaceHeader
          leaveHref={returnTo ?? routes.academyLearnCourse(academySlug, workspace.breadcrumb.course.id, { classId, mode: "student" })}
          feedback={
            <FeedbackPanel
              isHighlighted={feedback.isHighlighted}
              messages={feedback.messages}
              onOpenChange={feedback.setOpen}
              open={feedback.open}
              unreadCount={feedback.unreadCount}
            />
          }
          participationSwitch={bootstrap.access?.canPractice ? <Link href={routes.academyLearnExercise(academySlug, exercise.materialId)} className="rounded-lg border border-border px-2 py-1 text-xs text-brand">{tpractice('return_practice')}</Link> : null}
          helpRequest={<RequestHelp key={`${userId}:${academyId}:${classId}`} userId={userId} academyId={academyId} classId={classId} materialId={exercise.materialId} socket={monitoring.socket} onNavigate={handleNavigate} />}
          indicator={<MonitoringIndicator state={monitoring.indicator} />}
          curriculum={
            <CurriculumTrigger compact onToggle={togglePanel} open={panelOpen} panelId={panelId} path={navigation.path} ref={triggerRef} />
          }
          reviewing={selected && (exercise.language !== 'ARDUINO' || draft.reviewing) ? { createdAt: selected.createdAt } : null}
          saveState={draft.saveState}
          solveStartedAt={solveSession.startedAt}
          workspace={workspace}
        />
      </div>

      {monitoring.editRejected && (
        <p role="alert" className="shrink-0 border-b border-warning/25 bg-warning/5 px-4 py-2 text-[13px] font-semibold text-warning">
          {ta('editRejected')}
        </p>
      )}

      {/* Asked for, and not loaded. The ordinary workspace below is intact,
          including whatever draft was already saved, so this is a focused
          message rather than a failed page. */}
      {submissionRequested && !bootstrap.selectedSubmission ? (
        <p
          className="shrink-0 border-b border-warning/25 bg-warning/5 px-4 py-2 text-[13px] font-semibold text-warning"
          role="status"
        >
          {t('workspace.submission_unavailable')}
        </p>
      ) : null}

      {/* A destination that would not open. Said here, above work that is
          still entirely intact, rather than by routing away to an error page
          and taking the draft and the running worker with it. */}
      {navigation.failedDestination ? (
        <p
          className="flex shrink-0 items-center gap-3 border-b border-danger/25 bg-danger/5 px-4 py-2 text-[13px] font-semibold text-danger"
          role="alert"
        >
          {t('navigator.transition_failed')}
          <button
            className="rounded-md border border-danger/30 px-2 py-0.5 text-[12.5px] font-bold transition-colors hover:bg-danger/10"
            onClick={navigation.retry}
            type="button"
          >
            {t('navigator.transition_retry')}
          </button>
        </p>
      ) : null}

      {/* Below `md` the panes stack behind tabs: a split pane on a phone gives
          neither side enough room to be usable. */}
      <div className="flex shrink-0 gap-1 border-b border-border bg-card px-3 py-1.5 md:hidden">
        {(['problem', 'code'] as const).map((tab) => (
          <button
            className={`rounded-md px-3 py-1 text-[12.5px] font-semibold transition-colors ${
              mobileTab === tab
                ? 'bg-brand-soft text-brand'
                : 'text-sub hover:text-ink'
            }`}
            key={tab}
            aria-pressed={mobileTab === tab}
            onClick={() => problemDescription.setCollapsed(tab === 'code')}
            type="button"
          >
            {tab === 'problem' && exercise.hasReferencePdf ? tp('materials_tab') : t(`workspace.tab_${tab}`)}
          </button>
        ))}
      </div>

      {/* The panel and the panes share one row, so opening the course takes
          width from the workspace rather than covering it. */}
      <div className={navigatorRow}>
        <WorkspaceCurriculumNavigator
          busyMaterialId={navigation.navigatingTo}
          context={navigation.navigator}
          disabled={busy}
          displayedMaterialId={exercise.materialId}
          error={navigation.navigatorFailed}
          onClose={closePanel}
          onRetry={navigation.loadCourse}
          onSelect={handleNavigate}
          open={panelOpen}
          panelId={panelId}
        />

        <div
          className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
          ref={paneContainerRef}
        >
          <section
            id={problemDescription.panelId}
            className={`@container min-w-0 overflow-x-hidden overflow-y-auto bg-card ${
              problemDescription.collapsed ? 'hidden' : 'flex-1 md:flex-none'
            }`}
            // Inline deliberately: older Safari releases can discard the
            // Tailwind arbitrary-value selector that carried this custom
            // property, leaving `flex: none` with an auto basis and crushing
            // the statement against Monaco's intrinsic width.
            style={{ flexBasis: `${statementWidth}%` }}
          >
            <ExerciseReferencePane key={exercise.materialId} academyId={academyId} exercise={exercise}
              initialReference={exercise.materialId === bootstrap.workspace.exercise.materialId ? initialReference : undefined}
              notice={<GradingNotice exercise={exercise} />}>
              <ProblemStatement
                translateProse={!selected}
                collaborating={monitoring.collaborating}
                exercise={exercise}
                onReadingWidth={setStatementReadingWidth}
                onRevealHint={handleRevealHint}
                revealedHints={revealedHints}
              />
            </ExerciseReferencePane>
          </section>

          <ProblemDescriptionDivider
            {...problemDescription}
            dragging={draggingStatement}
            dragProps={statementDividerProps}
            buttonDragProps={statementButtonDragProps}
          />

          <section
            className={`min-w-0 flex-1 flex-col ${
              mobileTab === 'code' ? 'flex' : 'hidden'
            } md:flex`}
          >
            {exercise.inputPromptPolicy === 'IGNORE' && (
              <p className="px-4 py-2 text-sm text-sub" role="note">{tsample('input_prompts_notice')}</p>
            )}
            <EditorPane
              reviewingSketch={exercise.language === 'ARDUINO' && draft.reviewing}
              onRestoreSketch={code => {
                draft.resetTo(code);
                // An exact copy still needs promotion from a historical buffer.
                if (draft.reviewing) void draft.flushNow();
                monitoring.replaceDocument(code);
              }}
              arduinoWatch={{ socket: monitoring.socket, draftId: monitoring.boundDraftId }}
              arduino={exercise.language === 'ARDUINO' ? {
                academyId, classId, userId, materialId: exercise.materialId,
                projectFingerprint: exercise.project?.fingerprint ?? '',
              } : undefined}
              onReset={() => {
                // Confirmed in the editor pane's dialog. The output always
                // clears; the code goes back to the starter when it changed.
                const starter = toSharedDocumentText(exercise.starterCode);
                setSampleResults([]);
                setSampleRunFailed(false);
                clearCompile();
                runner.clear();
                submission.reset();
                setOutputTab('terminal');
                if (draft.code === starter) return;
                // The one whole-buffer replacement a bound editor is allowed. It
                // goes through the shared document rather than around it, so a
                // watching teacher's editor follows instead of diverging — and
                // through the ordinary edit pipeline, so it is written locally and
                // saved rather than relying on Monaco reporting back a change it
                // was told to make.
                draft.resetTo(starter);
                monitoring.replaceDocument(starter);
              }}
              sampleRunFailed={sampleRunFailed}
              testingSamples={testingSamples}
              sampleResults={sampleResults}
              onRunAll={() => void handleRunAll()}
              onStop={() => { sampleBatchRef.current = false; if (serverCheck.active) serverCheck.stop(); else runner.stop(); }}
              onSubmit={handleSubmit}
              activeSample={activeSample}
              code={draft.code}
              collaborating={monitoring.collaborating}
              onCodeChange={(value) => {
                monitoring.markActive();
                draft.setCode(value);
              }}
              onEditorMount={(editor, host) => {
                editorRef.current = editor;
                setEditorReady(true);
                monitoring.registerEditor(editor, host && exercise.language === 'ARDUINO'
                  ? trackSharedSketch(host, draft.setCode) : host);
              }}
              project={exercise.project ?? null}
              starterCode={exercise.starterCode}
              compileDiagnostics={marks}
              compileFailed={compileFeedback?.failed}
              onFocusLine={handleFocusLine}
              onRun={() => void handleRun()}
              onRunSample={(index) => void handleRunSample(index).then((result) => settleExamples([result ?? undefined]))}
              // A C/C++ program waiting for input is still running, as in Python.
              serverCheck={{ ...serverCheck, active: serverCheck.active || runner.serverInputWaiting }}
              language={exercise.language}
              runner={runner}
              practiceOnly={isPdfRunOnly(exercise)} canSubmit={!isPdfRunOnly(exercise) && exercise.submissionAvailability !== "INVALID_GRADING"}
              sampleTestCases={exercise.sampleTestCases}
              submission={submission}
              tab={outputTab}
              aiHelpButton={exercise.aiAssistant ? (
                <AiHelpButton
                  busy={aiHelp.asking !== null}
                  enabled={aiTarget !== null && !runner.running && !testingSamples && !submission.submitting}
                  onPress={pressAiHelp}
                  reason={aiTarget ? null : aiOff}
                />
              ) : null}
              aboveOutput={exercise.aiAssistant && outputTab === 'terminal' && runReading?.kind === 'mismatch' ? (
                <RunExampleNote reading={runReading} />
              ) : null}
              aiPanel={exercise.aiAssistant ? (
                <AiHelpPanel
                  academyId={academyId}
                  classId={classId}
                  currentCode={draft.code}
                  help={aiHelp}
                  onFocusLine={handleFocusLine}
                  userId={userId}
                />
              ) : null}
              renderHelp={(result, graded) => (
                <LearnerHelp key={result.submissionId} academyId={academyId} aiAssistant={exercise.aiAssistant} classId={classId} userId={userId} result={result}
                  code={graded.code} onFocusLine={graded.onFocusLine} />
              )}
            />
          </section>
        </div>
      </div>
      <LessonFooter previous={workspace.neighbors.previous ? { onClick: () => handleNavigate(workspace.neighbors.previous!.materialId) } : null}
        next={workspace.neighbors.next ? { onClick: () => handleNavigate(workspace.neighbors.next!.materialId) } : null}
        index={sequence.findIndex(item => item.materialId === exercise.materialId) + 1}
        total={sequence.length} disabled={busy} />
    </div>
    </ExerciseImageProvider>
  );
}
