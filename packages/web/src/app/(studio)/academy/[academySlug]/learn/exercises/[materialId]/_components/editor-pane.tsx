'use client';

import dynamic from 'next/dynamic';
import type { ArduinoScope } from '@/lib/arduino/builds';
import { isCompiledLanguage, isProjectLanguage, type ExerciseLanguage, type LearnerProject, type LearnSampleTestCase } from '@cove/shared';
import { useReviewTranslation } from '@/components/programming-review/use-review-translation';
import { Clock3, RefreshCw } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { useLayoutTranslation } from '@/i18n';
import { SubmissionSummary } from '@/components/workspace/submission-summary';
import { FontSizeControls } from '@/components/workspace/font-size-controls';
import { ExerciseActions } from '@/components/workspace/exercise-actions';
import { RunControls } from '@/components/workspace/run-controls';
import { TerminalPanel } from '@/components/workspace/terminal-panel';
import { ResetConfirmDialog } from '@/components/workspace/reset-confirm-dialog';
import { languageLabelKey, monacoLanguageFor } from '@/lib/workspace/exercise-language';
import { LanguageTag } from '@/components/workspace/language-tag';
import { surfaceProps } from '@/lib/monitoring/awareness/surfaces';
import { useEditorPreferences } from '@/lib/workspace/use-editor-preferences';
import { revealInRegion, revealRegionAttribute } from '@/lib/workspace/reveal-in-region';
import type { SampleRun } from '@/lib/workspace/use-sample-runner';
import type { PythonRunnerState } from '@/lib/workspace/use-python-runner';
import { useSplitPane } from '@/lib/workspace/use-split-pane';

import type { SubmissionState } from '../_hooks/use-submission';
import type { OnMount } from '@monaco-editor/react';

import { MultiFileEditor } from '@/components/editor/multi-file-editor';
import type { BundleHost } from '@/lib/monitoring/yjs-bundle';

import { CodeEditor } from './code-editor';
import { compiledLesson } from '../_lib/compiled-lesson';
import { markCompileDiagnostics } from '@/lib/workspace/exercise-language';
import { CompiledCoachPanel, ErrorCoachPanel } from './error-coach-panel';
import { ResultPanel } from './result-panel';

const ArduinoConsole = dynamic(() => import('@/components/arduino/arduino-console').then(module => module.ArduinoConsole));

export type OutputTab = 'terminal' | 'result';

export function EditorPane({
  onRunAll,
  onStop,
  sampleResults,
  testingSamples,
  sampleRunFailed,
  onReset,
  onSubmit,
  canSubmit = true,
  canRun = true,
  practiceOnly = false,
  code,
  collaborating = false,
  onCodeChange,
  runner,
  submission,
  sampleTestCases,
  activeSample,
  onRun,
  onRunSample,
  tab,
  onEditorMount,
  onFocusLine,
  serverCheck,
  language = 'PYTHON',
  arduino,
  arduinoWatch,
  reviewingSketch = false,
  onRestoreSketch,
  project = null,
  starterCode,
  compileDiagnostics = null,
  compileFailed = false,
  renderHelp,
  aiHelpButton = null,
  aboveOutput = null,
  aiPanel = null,
}: {
  onRunAll: () => void;
  onStop: () => void;
  sampleResults: SampleRun[];
  testingSamples: boolean;
  sampleRunFailed: boolean;
  onReset: () => void;
  onSubmit: () => void;
  canSubmit?: boolean;
  canRun?: boolean;
  practiceOnly?: boolean;
  code: string;
  collaborating?: boolean;
  onCodeChange: (value: string) => void;
  /**
   * Lets live collaboration bind to the very model the student is typing in;
   * a multi-file exercise adds the host its files bind through.
   */
  onEditorMount?: (editor: Parameters<OnMount>[0], host?: BundleHost) => void;
  runner: PythonRunnerState;
  submission: SubmissionState;
  sampleTestCases: LearnSampleTestCase[];
  activeSample: number | null;
  /** Owned by the workspace, which reports the run to a watching teacher. */
  onRun: () => void;
  onRunSample: (index: number) => void;
  tab: OutputTab;
  /** Puts the editor caret on the line the coach is pointing at. */
  onFocusLine?: (line: number, column: number) => void;
  /** A sample check judged on the server, which Stop must reach too. */
  serverCheck?: { active: boolean; stopping: boolean; stop: () => void };
  language?: ExerciseLanguage;
  arduino?: ArduinoScope;
  arduinoWatch?: import('@/lib/monitoring/arduino-live').ArduinoWatch;
  reviewingSketch?: boolean;
  onRestoreSketch?: (code: string) => void;
  /** A multi-file exercise: `code` is then its file bundle. */
  project?: LearnerProject | null;
  /** The starting code, for resetting one file of a project. */
  starterCode?: string;
  /** GCC's latest messages, which a multi-file editor marks per file. */
  compileDiagnostics?: string | null;
  compileFailed?: boolean;
  /** A learner's help for a failed attempt; only the student's own workspace passes it. */
  renderHelp?: React.ComponentProps<typeof ResultPanel>['renderHelp'];
  /** The AI help button, last in the toolbar (the campus courses design, §6). */
  aiHelpButton?: React.ReactNode;
  /** Shown first in the output, whichever tab: what a Run with an example's input showed. */
  aboveOutput?: React.ReactNode;
  /**
   * The AI teacher's box, between the toolbar and the output, whichever tab:
   * it scrolls inside itself and takes at most part of the pane, so the
   * output keeps its own place below it.
   */
  aiPanel?: React.ReactNode;
}) {
  const compiled = isCompiledLanguage(language);
  const [loadedMaterial, setLoadedMaterial] = React.useState<string>();
  const [resetMaterial, setResetMaterial] = React.useState<string>();
  if (resetMaterial && arduino?.materialId !== resetMaterial) setResetMaterial(undefined);
  const [resetCount, setResetCount] = React.useState(0);
  const revealFile = React.useRef<((path: string, line: number, column: number) => void) | null>(null);
  const [singleEditor, setSingleEditor] = React.useState<Parameters<OnMount>[0] | null>(null);
  React.useEffect(() => {
    if (compiled && !project && singleEditor) return markCompileDiagnostics(singleEditor, compileDiagnostics);
  }, [compiled, project, singleEditor, compileDiagnostics]);
  const [markers, setMarkers] = React.useState<{ code: string; source: string; diagnostics: string } | null>(null);
  const [activePath, setActivePath] = React.useState('');
  const source = arduino ? [arduino.userId, arduino.academyId, arduino.classId, arduino.materialId,
    arduino.projectFingerprint, arduino.preview, resetCount].join('/') : '';
  const onDiagnostics = React.useCallback((snapshot: string, diagnostics: string) => {
    setMarkers({ code: snapshot, source, diagnostics });
  }, [source]);
  const { t } = useLayoutTranslation(['learn', 'common']);
  const { t: tc } = useTranslation('sample-check');
  const preferences = useEditorPreferences();
  const {
    size: outputHeight,
    dragging,
    containerRef,
    dividerProps,
  } = useSplitPane({ axis: 'vertical', initial: 260, min: arduino ? 174 : 80, max: 1_200 });

  /**
   * The coach exists only while an error is the latest thing that happened.
   * Explaining the previous failure while new output streams in would describe
   * the wrong program, so a run takes it away again.
   */
  const coached = runner.running ? null : runner.lastError;
  const failed = tab === 'result'
    ? !submission.submitting && !submission.error && submission.result?.compileFailed && submission.submittedCode === code
    : compileFailed && !runner.running && !serverCheck?.active && !testingSamples;
  const issue = React.useMemo(() => failed && compileDiagnostics && isCompiledLanguage(language)
    ? compiledLesson(language, code, compileDiagnostics, Boolean(project)) : null,
    [failed, compileDiagnostics, language, code, project]);
  const compiledCoach = issue ? (
    <CompiledCoachPanel issue={issue} onReveal={(path, line, column) => {
      if (project) revealFile.current?.(path, line, column);
      else if (onFocusLine) onFocusLine(line, column);
      else if (singleEditor) {
        singleEditor.revealLineInCenterIfOutsideViewport(line);
        singleEditor.setPosition({ lineNumber: line, column });
        singleEditor.focus();
      }
    }} />
  ) : null;
  // A new error: its explanation is what the student needs next, so the output
  // scrolls to it instead of leaving it below the terminal's last line.
  const coachRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (coached || issue) revealInRegion(coachRef.current, 'start');
  }, [coached, issue]);
  // A program that just finished: its last lines stay in view, as the
  // terminal's own scrolling kept them while it ran.
  const terminalEndRef = React.useRef<HTMLDivElement>(null);
  const [wasRunning, setWasRunning] = React.useState(runner.running);
  const [finishedRuns, setFinishedRuns] = React.useState(0);
  if (wasRunning !== runner.running) {
    setWasRunning(runner.running);
    if (!runner.running) setFinishedRuns((count) => count + 1);
  }
  React.useEffect(() => {
    if (finishedRuns && !runner.lastError && !issue) revealInRegion(terminalEndRef.current);
  }, [finishedRuns, runner.lastError, issue]);
  // Reset asks in Cove's dialog, not the browser's; in a fullscreen workspace
  // the dialog has to render inside it to be seen.
  const [resetDialog, setResetDialog] = React.useState<{ container: HTMLElement | null } | null>(null);
  // A C/C++ program waiting for input does no work: Reset may end it.
  const serverBusy = Boolean(serverCheck?.active) && !runner.serverInputWaiting;
  const pendingReview = submission.result?.status === 'RECORDED' &&
    submission.result.manualAssessment?.state === 'AWAITING_REVIEW' ? submission.result.manualAssessment : null;
  const openReset = () => setResetDialog({ container: document.fullscreenElement as HTMLElement | null });
  // The Arduino receipt already refreshes the pending assessment and feedback.
  const summary = (
    <SubmissionSummary latest={submission.latestSubmission} loading={submission.summaryLoading}
      failed={submission.summaryError} onRefresh={arduino && pendingReview ? undefined : submission.refreshSummary} refreshing={submission.summaryRefreshing} dark />
  );
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      ref={containerRef}
    >
      <header data-testid="exercise-editor-toolbar" className="flex shrink-0 items-center gap-2 border-b border-white/10 bg-[#2d2d2d] px-3 py-1.5">
        <LanguageTag language={language} label={t(`workspace.${languageLabelKey(language)}`)} />
        <div className="ml-auto">
          <FontSizeControls {...preferences} />
        </div>
      </header>

      {/* Named so a watching teacher's pointer can be drawn over the same
          pane on their screen, whatever size they have dragged it to. */}
      <div className="flex min-h-0 flex-1 flex-col" {...surfaceProps('editor')}>
        {project && isProjectLanguage(language) ? (
          <MultiFileEditor
            onActivePathChange={arduino ? setActivePath : undefined}
            key={arduino?.materialId}
            readOnly={reviewingSketch}
            code={code}
            diagnostics={arduino ? (markers?.source === source && markers.code === code ? markers.diagnostics : null) : compileDiagnostics}
            onRevealReady={(reveal) => { revealFile.current = reveal; }}
            documentManaged={collaborating}
            fontSize={preferences.fontSize}
            language={language}
            onChange={onCodeChange}
            onMount={arduino ? (editor, host) => {
              setLoadedMaterial(arduino.materialId);
              onEditorMount?.(editor, host);
            } : onEditorMount}
            project={project}
            starterCode={starterCode}
          />
        ) : (
          <CodeEditor
            code={code}
            documentManaged={collaborating}
            fontSize={preferences.fontSize}
            language={monacoLanguageFor(language)}
            onChange={onCodeChange}
            // Monaco's mount passes its namespace second; only a multi-file
            // editor hands over a host, so the single file passes the editor alone.
            onMount={(editor) => {
              if (compiled) setSingleEditor(editor);
              onEditorMount?.(editor);
            }}
          />
        )}
      </div>

      <div
        aria-label={t('workspace.resize_terminal')}
        className={`relative h-3 shrink-0 touch-none select-none cursor-row-resize bg-transparent before:absolute before:inset-x-0 before:top-1/2 before:h-px before:-translate-y-1/2 before:bg-border before:transition-all hover:before:h-0.5 hover:before:bg-brand/60 ${
          dragging ? 'before:h-0.5 before:bg-brand' : ''
        }`}
        role="separator"
        {...dividerProps}
      />

      {arduino ? (
        <ArduinoConsole
          key={source}
          scope={arduino}
          arduinoWatch={arduinoWatch}
          activePath={activePath}
          autoWelcome={arduino.materialId !== resetMaterial}
          editorReady={!project || loadedMaterial === arduino.materialId}
          height={outputHeight}
          code={code}
          starterCode={starterCode ?? ''}
          reviewing={reviewingSketch}
          onRestore={onRestoreSketch ?? onCodeChange}
          project={project}
          onDiagnostics={onDiagnostics}
          onReveal={(path, line, column) => revealFile.current?.(path, line, column)}
          onReset={openReset}
          onSubmit={onSubmit}
          canSubmit={canSubmit}
          practiceOnly={practiceOnly}
          submitting={submission.submitting}
          showReview={tab === 'result'}
          reviewId={submission.result?.submissionId}
          review={pendingReview
            ? <ArduinoReceipt includeInScore={pendingReview.includeInScore} refreshing={submission.summaryRefreshing} />
            : <ResultPanel submission={submission} currentCode={code} />}
          summary={summary}
          aiHelpButton={aiHelpButton}
          aiPanel={aiPanel}
        />
      ) : (
      <div
        className="flex shrink-0 flex-col overflow-hidden bg-editor-bg"
        style={{ height: outputHeight }}
        {...surfaceProps('terminal')}
      >
        <ExerciseActions
          resetDisabled={testingSamples || runner.running || serverBusy || submission.submitting}
          onReset={openReset}
          practiceOnly={practiceOnly}
          submitDisabled={!canSubmit || testingSamples || runner.running || submission.submitting}
          onSubmit={onSubmit}
          aiHelpButton={aiHelpButton}
          summary={summary}
        >
          {canRun ? <RunControls
            activeSample={activeSample}
            onRun={onRun}
            onRunSample={onRunSample}
            onRunAll={!practiceOnly && sampleTestCases.length > 0 ? onRunAll : undefined}
            onStop={onStop}
            ready={runner.ready && !submission.submitting}
            running={runner.running || testingSamples || Boolean(serverCheck?.active)}
            stopping={Boolean(serverCheck?.stopping)}
            sampleTestCases={practiceOnly ? [] : sampleTestCases}
          /> : null}
        </ExerciseActions>
        {aiPanel}
        <div
          aria-label={t('workspace.tab_result')}
          className="min-h-0 flex-1 overflow-y-auto"
          id={`workspace-${tab}-panel`}
          role="region"
          {...{ [revealRegionAttribute]: '' }}
        >
          {aboveOutput ? <div className="pt-3">{aboveOutput}</div> : null}
          {tab !== 'result' && (testingSamples || sampleResults.length > 0) ? (
            <div className="space-y-4 p-3 font-mono text-[12px] text-[#d4d4d4]" aria-live="polite">
              {sampleResults.map((result, index) => {
                const comparator = sampleTestCases[index]?.comparator;
                return (
                <section key={index} className="space-y-2 border-b border-white/10 pb-3">
                  <h3 className="font-bold">{t('workspace.sample_n', { number: index + 1 })}</h3>
                  <dl className="space-y-2">
                    <dt>{t('workspace.stdin')}</dt><dd><pre className="whitespace-pre-wrap">{sampleTestCases[index]?.input}</pre></dd>
                    <dt>{comparator && comparator !== 'STDOUT' ? t(`workspace.sample_rule.${comparator}`) : t('workspace.expected')}</dt><dd><pre className="whitespace-pre-wrap">{sampleTestCases[index]?.expectedOutput}</pre></dd>
                    <dt>{t('workspace.actual')}</dt><dd><pre className="whitespace-pre-wrap">{result.outcome?.stdout}</pre></dd>
                  </dl>
                  {result.serverDetails ? result.serverDetails.map((line, lineIndex) => (
                    'message' in line ? (
                      <p key={lineIndex} className={line.kind === 'err' ? 'text-red-400' : line.kind === 'meta' ? 'text-green-400' : 'text-amber-300'}>
                        {line.mark ? `${line.mark} ` : ''}{tc(line.message, { number: index + 1 })}
                      </p>
                    ) : 'text' in line && line.kind === 'err' ? (
                      <pre key={lineIndex} className="whitespace-pre-wrap text-red-400">{line.text}</pre>
                    ) : null
                  )) : <p className={result.verdict?.kind === 'match' ? 'text-green-400' : result.verdict?.kind === 'unchecked' || result.verdict?.kind === 'warning' ? 'text-amber-300' : 'text-red-400'}>
                    {result.verdict?.kind === 'unchecked' ? tc('workspace.sample_checked_on_submit', { number: index + 1 }) : result.verdict?.kind === 'warning' ? tc('workspace.sample_check_warning', { number: index + 1 }) : t(result.verdict?.kind === 'match' ? 'workspace.sample_match' : result.verdict?.kind === 'mismatch' ? 'workspace.sample_mismatch' : 'workspace.sample_skipped', { number: index + 1 })}
                  </p>}
                  {result.outcome?.error ? (
                    <ErrorCoachPanel code={code} error={result.outcome.error} onFocusLine={onFocusLine} />
                  ) : null}
                </section>
                );
              })}
              {testingSamples || sampleRunFailed ? (
                <TerminalPanel awaitingInput={false} lines={runner.lines} onEndInput={runner.endInput} onSubmitInput={runner.submitInput} supported={runner.supported} />
              ) : null}
            </div>
          ) : tab !== 'result' ? (<>
            <TerminalPanel
              awaitingInput={runner.awaitingInput}
              fit={!runner.running}
              lines={runner.lines}
              onEndInput={runner.endInput}
              onSubmitInput={runner.submitInput}
              supported={runner.supported}
            />
            <div ref={terminalEndRef} />
            {coached ? (
            <div ref={coachRef}>
              <ErrorCoachPanel
                code={code}
                error={coached}
                onFocusLine={onFocusLine}
              />
            </div>
            ) : null}
          </>) : (
            <ResultPanel compiledCoach={compiledCoach} compiled={compiled} currentCode={code} onFocusLine={onFocusLine} renderHelp={renderHelp} submission={submission} />
          )}
          {tab !== 'result' && compiledCoach ? <div ref={coachRef}>{compiledCoach}</div> : null}
        </div>
      </div>
      )}
      <ResetConfirmDialog
        copy={{
          title: t('workspace.reset'),
          body: t('workspace.reset_confirm'),
          cancel: t('common:action.cancel'),
          confirm: t('workspace.reset'),
        }}
        onCancel={() => setResetDialog(null)}
        onConfirm={() => { setResetDialog(null); if (arduino) { setResetMaterial(arduino.materialId); setResetCount(count => count + 1); } onReset(); }}
        open={resetDialog !== null}
        portalContainer={resetDialog?.container}
      />
    </section>
  );
}

/** The standard review card is taller than the Arduino console. Show the
 * receipt and one refresh action together, even on a small screen. */
function ArduinoReceipt({ includeInScore, refreshing }: { includeInScore: boolean; refreshing: boolean }) {
  const t = useReviewTranslation();
  return <section data-testid="programming-assessment" role="status"
    className="mx-3 my-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300/20 bg-amber-300/5 p-3 text-white/85">
    <Clock3 className="size-5 shrink-0 text-amber-300" />
    <div className="min-w-0 flex-1 basis-48">
      <h3 className="text-[13px] font-semibold text-white">{t('pending')}</h3>
      <p className="mt-1 leading-4 text-white/65">{t('submitted')} · {t(includeInScore ? 'included' : 'excluded')}</p>
    </div>
    <button className="inline-flex items-center gap-1.5 rounded border border-white/20 px-2 py-1.5 hover:bg-white/10 disabled:opacity-50"
      type="button" disabled={refreshing} onClick={() => window.dispatchEvent(new Event('cove:assessment-changed'))}>
      <RefreshCw className="size-3.5" />{t('refresh')}
    </button>
  </section>;
}
