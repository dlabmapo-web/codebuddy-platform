'use client';

import type { LearnerProject } from '@cove/shared';
import { ChevronRight, Cpu, History, LoaderCircle, Plug, RotateCcw, Send, Square, Terminal } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { useLayoutTranslation } from '@/i18n';
import { BuildError, active, cancelBuild, observeBuild, startBuild, type ArduinoScope, type Build } from '@/lib/arduino/builds';
import { inspectSketch } from '@/lib/arduino/sketch';
import { BuildOutput, RunHistory, type Reveal } from './build-output';
import { ArduinoGuide } from './arduino-guide';
import { BoardConfirmation, SerialPanel, useDevice } from './serial-panel';

function subscribeNetwork(listener: () => void) {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

const labButton = 'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 disabled:cursor-not-allowed disabled:opacity-55';
type Tab = 'logs' | 'serial' | 'runs' | 'review';
const action = 'inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1.5 font-semibold transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45';
const tabIcons = { logs: Terminal, serial: Plug, runs: History, review: Send };

type Props = {
  scope: ArduinoScope;
  height: number;
  autoWelcome?: boolean;
  editorReady?: boolean;
  code: string;
  starterCode: string;
  reviewing?: boolean;
  onRestore: (code: string) => void;
  project: LearnerProject | null;
  onReveal: Reveal;
  onDiagnostics: (snapshot: string, diagnostics: string) => void;
  onReset: () => void;
  onSubmit: () => void;
  practiceOnly: boolean;
  canSubmit: boolean;
  submitting: boolean;
  showReview: boolean;
  reviewId?: string;
  review: React.ReactNode;
  summary: React.ReactNode;
};

function useCompile(scope: ArduinoScope, code: string, onDiagnostics: Props['onDiagnostics']) {
  const [build, setBuild] = React.useState<Build | null>(null);
  const [failure, setFailure] = React.useState<BuildError['reason'] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [expired, setExpired] = React.useState(false);
  const [snapshot, setSnapshot] = React.useState<string | null>(null);
  // Once edited, even Undo cannot silently re-arm a previous upload.
  if (snapshot !== null && code !== snapshot) setSnapshot(null);
  const job = React.useRef<AbortController | null>(null);
  const replay = React.useRef<{ code: string; id: string } | null>(null);
  React.useEffect(() => () => job.current?.abort(), []);
  React.useEffect(() => {
    if (build?.status !== 'succeeded' || !build.expiresAt) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(build.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [build]);

  async function compile() {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    setFailure(null);
    setBusy(true);
    setExpired(false);
    setBuild(null);
    setSnapshot(code);
    onDiagnostics(code, '');
    function finish() {
      controller.abort();
      job.current = null;
      setBusy(false);
    }
    function fail(error?: unknown) {
      if (signal.aborted) return;
      finish();
      setFailure(error instanceof BuildError ? error.reason : 'unavailable');
    }
    const timer = setTimeout(fail, 150_000);
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    try {
      if (replay.current?.code !== code) replay.current = { code, id: crypto.randomUUID() };
      const initial = await startBuild(scope, code, replay.current.id, signal);
      if (signal.aborted) return;
      replay.current = null;
      observeBuild(initial, signal, next => {
        setBuild(next);
        if (!active(next)) {
          finish();
          onDiagnostics(code, next.targets.map(target => target.diagnostics).join('\n'));
        }
      }, fail);
    } catch (error) { fail(error); }
  }

  async function cancel() {
    const controller = job.current;
    if (!controller || !build) return;
    try {
      const canceled = await cancelBuild(build.id, controller.signal);
      if (controller.signal.aborted || active(canceled)) return;
      controller.abort();
      job.current = null;
      setBusy(false);
      setBuild(canceled);
    } catch {
      // Keep observing while a cancel races completion or the network recovers.
    }
  }

  return { build, busy, failure, compile, cancel, stale: snapshot === null && Boolean(build), expired,
    ready: !failure && !expired && snapshot !== null && build?.status === 'succeeded' ? build : null };
}

export function ArduinoConsole({
  scope, height, autoWelcome = true, editorReady = true, code, project, onDiagnostics, onReveal, onReset, onSubmit, practiceOnly,
  canSubmit, submitting, showReview, reviewId, review, summary, starterCode, reviewing, onRestore,
}: Props) {
  const { t } = useTranslation('arduino');
  const { t: learn } = useLayoutTranslation('learn');
  const sketch = React.useMemo(() => inspectSketch(code, starterCode, project), [code, starterCode, project]);
  const locked = reviewing || !sketch?.matches || !scope.projectFingerprint;
  const run = useCompile(scope, code, onDiagnostics);
  const usb = useDevice(locked ? null : run.ready);
  const [tab, setTab] = React.useState<Tab>(showReview && !practiceOnly ? 'review' : 'logs');
  const [previousReview, setPreviousReview] = React.useState(reviewId);
  if (previousReview !== reviewId) {
    setPreviousReview(reviewId);
    if (reviewId && showReview && !practiceOnly) setTab('review');
  }
  const online = React.useSyncExternalStore(subscribeNetwork, () => navigator.onLine !== false, () => true);
  const [confirmCode, setConfirmCode] = React.useState<string | null>(null);
  function restore() {
    if (!sketch || !scope.projectFingerprint) return;
    if (confirmCode !== code) { setConfirmCode(code); return; }
    if (!sketch.matches) {
      // Save the original, including removed or newly locked files.
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }));
      link.download = 'cove-sketch-backup.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    setConfirmCode(null);
    onRestore(sketch.updated);
  }

  const deviceBusy = usb.busy;
  return <div data-testid="arduino-console" className="@container flex min-h-0 shrink-0 flex-col overflow-y-auto bg-editor-bg text-xs text-white/90" style={{ height }}>
    {locked && <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 bg-amber-400/10 px-3 py-2 text-amber-200">
      <p className="min-w-40 flex-1 leading-4">
        {reviewing && t('historical')} {!sketch || !scope.projectFingerprint ? t('staleProject') : !sketch.matches && t('changedFiles')}
        {reviewing && code === confirmCode && <strong> {t('replaceDraft')}</strong>}
      </p>
      {sketch && scope.projectFingerprint && <>
        {confirmCode === code && <button type="button" className={action} onClick={() => setConfirmCode(null)}>{t('cancel')}</button>}
        <button type="button" className={action} disabled={deviceBusy || submitting || run.busy} onClick={restore}>
          {t(confirmCode !== code ? (reviewing ? 'restoreCopy' : 'updateFiles') : sketch.matches ? 'confirmRestore' : 'backupUpdate')}
        </button>
      </>}
    </div>}
    <BoardConfirmation confirm={usb.confirm} />
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-y border-white/10 bg-[#2d2d2d] px-2 py-2 @min-[640px]:px-4">
      {run.busy ? <button className={action} type="button" onClick={run.cancel} disabled={!run.build}>
        <Square className="size-3.5" />{t('cancel')}
      </button> : <button className={`${labButton} bg-blue-100 text-blue-950 hover:bg-blue-200`}
        type="button" data-testid="arduino-compile" disabled={locked || deviceBusy}
        onClick={() => { setTab('logs'); usb.clearNotice(); void run.compile(); }}>{t('compile')}</button>}
      <button className={`${labButton} bg-brand text-on-brand enabled:hover:bg-brand-deep`} type="button" data-testid="arduino-upload" disabled={locked || !run.ready || deviceBusy}
        onClick={() => { setTab('serial'); void usb.upload(); }}>{t('upload')}</button>
      {!practiceOnly && <button type="button" disabled={locked || submitting || !canSubmit || !sketch?.nonempty}
        className={`${labButton} border border-blue-300/70 bg-blue-400/10 text-blue-200 enabled:hover:bg-blue-400/20`} onClick={() => { setTab('review'); onSubmit(); }}>
        {submitting && <LoaderCircle className="size-3.5 animate-spin" />}{learn('workspace.submit')}
      </button>}
      {!practiceOnly && summary && <div className={`min-w-0 flex-1 px-1 @min-[800px]:block ${tab === 'review' ? '@max-[800px]:order-last @max-[800px]:basis-full' : 'hidden'}`}>{summary}</div>}
      <div className="ml-auto flex max-w-full items-center gap-2 @min-[640px]:gap-4">
        <div className="min-w-0 text-right text-[11.5px] font-semibold leading-[17px] text-white/80" role="status">
          <div><span className={`mr-1 inline-block size-1.5 rounded-full ${online && editorReady ? 'bg-emerald-500' : 'bg-white/50'}`} />
            {!online ? t('editorOffline') : editorReady ? t('editorReady') : t('loading')}</div>
          <div><span className={`mr-1 inline-block size-1.5 rounded-full ${usb.boardName ? 'bg-emerald-500' : 'bg-white/50'}`} />
            {usb.boardName ? t('boardReady', { board: usb.boardName }) : t('disconnected')}</div>
        </div>
        <button className={`${labButton} ${usb.boardName ? 'border border-white/30 text-white hover:bg-white/10' : 'bg-brand text-on-brand enabled:hover:bg-brand-deep'}`}
          type="button" disabled={deviceBusy} onClick={() => { setTab('serial'); void usb.toggle(); }}>
          {usb.boardName ? t('disconnect') : t('connect')}
        </button>
        <ArduinoGuide userId={scope.userId} autoOpen={autoWelcome && !reviewing && !scope.attemptId} practiceOnly={practiceOnly} />
      </div>
    </div>
    <div className="flex shrink-0 items-center gap-4 overflow-x-auto border-b border-white/10 px-3">
      {(['logs', 'serial', 'runs', 'review'] as const).map(name => {
        const Icon = tabIcons[name];
        return practiceOnly && name === 'review' ? null : <button key={name} type="button" aria-pressed={tab === name}
          className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 py-2 font-medium ${tab === name ? 'border-blue-400 text-blue-200' : 'border-transparent text-white/65 hover:text-white'}`}
          onClick={() => setTab(name)}>
          <Icon className="size-3.5" />{t(name)}
        </button>;
      })}
      <button className="ml-auto rounded p-1.5 text-white/70 hover:bg-white/10" type="button" title={learn('workspace.reset')} aria-label={learn('workspace.reset')} disabled={reviewing || deviceBusy || submitting || run.busy} onClick={onReset}><RotateCcw className="size-3.5" /></button>
    </div>
    <div className="min-h-16 flex-1 overflow-y-auto" key={tab}>
      {tab === 'logs' && <>
        <div aria-live="polite">
          {run.failure || !scope.projectFingerprint ? <p className="px-3 py-2 text-rose-300">{t(run.failure ?? 'staleProject')}</p> :
            run.stale || run.expired ? <p className="px-3 py-2 text-amber-300">{t(run.stale ? 'stale' : 'expired')}</p> : null}
          {run.build ? <BuildOutput build={run.build} reveal={run.stale ? undefined : onReveal} /> :
            !run.failure && <p className="flex items-center gap-2 px-3 py-3 text-white/65">
              {run.busy ? <LoaderCircle className="size-4 animate-spin" /> : <Cpu className="size-4 text-blue-300" />}
              {t(run.busy ? 'queued' : 'ready')} <ChevronRight className="size-3" /> Uno R3 · Mega 2560
            </p>}
        </div>
      </>}
      {tab === 'runs' && <RunHistory scope={scope} revision={run.build?.finishedAt} />}
      {tab === 'review' && review}
      {tab === 'serial' && <SerialPanel device={usb} stale={run.stale} />}
    </div>
  </div>;
}
