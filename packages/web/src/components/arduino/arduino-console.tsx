'use client';

import type { LearnerProject } from '@cove/shared';
import { ArrowRight, BookOpen, Check, ChevronRight, CircleHelp, Cpu, History, LoaderCircle, Plug, PlugZap, RotateCcw, Send, Square, Terminal, X } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { useLayoutTranslation } from '@/i18n';
import { BuildError, active, boards, cancelBuild, observeBuild, startBuild, type ArduinoScope, type Build } from '@/lib/arduino/builds';
import { inspectSketch } from '@/lib/arduino/sketch';
import { BuildOutput, RunHistory, type Reveal } from './build-output';
import { SerialPanel, useDevice } from './serial-panel';

const noPreferenceUpdates = () => () => {};
type Tab = 'logs' | 'serial' | 'runs' | 'review';
const action = 'inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1.5 font-semibold transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45';
const tabIcons = { logs: Terminal, serial: Plug, runs: History, review: Send };

type Props = {
  scope: ArduinoScope;
  height: number;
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
  scope, height, code, project, onDiagnostics, onReveal, onReset, onSubmit, practiceOnly,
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
  const guideKey = `cove:arduino:guide:${scope.userId}`;
  // Use the same guide state on the initial server and browser renders.
  const firstVisit = React.useSyncExternalStore(noPreferenceUpdates, () => {
    try { return !window.localStorage.getItem(guideKey); }
    catch { return true; }
  }, () => true);
  const [showGuide, setHelp] = React.useState<boolean | null>(null);
  const help = showGuide ?? firstVisit;
  const toggleHelp = () => {
    setTab('logs');
    setHelp(!help || tab !== 'logs');
  };
  function dismiss() {
    setHelp(false);
    try { window.localStorage.setItem(guideKey, '1'); } catch { /* Optional preference. */ }
  }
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
  return <div data-testid="arduino-console" className="flex min-h-0 shrink-0 flex-col overflow-y-auto bg-editor-bg text-xs text-white/90" style={{ height }}>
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
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-y border-white/10 bg-[#2d2d2d] px-2 py-2">
      <button className={action} type="button" title={learn('workspace.reset')} aria-label={learn('workspace.reset')} disabled={reviewing || deviceBusy || submitting || run.busy} onClick={onReset}><RotateCcw className="size-3.5" /></button>
      {run.busy ? <button className={action} type="button" onClick={run.cancel} disabled={!run.build}>
        <Square className="size-3.5" />{t('cancel')}
      </button> : <button className="inline-flex items-center gap-1.5 rounded-md bg-teal-300 px-3 py-1.5 font-bold text-teal-950 hover:bg-teal-200 disabled:opacity-50"
        type="button" data-testid="arduino-compile" disabled={locked || deviceBusy}
        onClick={() => { setTab('logs'); setHelp(false); usb.clearNotice(); void run.compile(); }}>
        <Check className="size-4" strokeWidth={2.5} />{t('compile')}
      </button>}
      <button className={action} type="button" data-testid="arduino-upload" disabled={locked || !run.ready || deviceBusy}
        onClick={() => { setTab('serial'); void usb.upload(); }}>
        <ArrowRight className="size-4" />{t('upload')}
      </button>
      {!practiceOnly && <button type="button" disabled={locked || submitting || !canSubmit || !sketch?.nonempty}
        className={action} onClick={() => { setTab('review'); onSubmit(); }}>
        {submitting ? <LoaderCircle className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}{learn('workspace.submit')}
      </button>}
      <button className={`${action} ml-auto ${usb.board ? 'text-teal-300' : ''}`}
        type="button" title={usb.board ? boards[usb.board] : t('disconnected')} disabled={deviceBusy}
        onClick={() => { setTab('serial'); void usb.toggle(); }}>
        {usb.board ? <PlugZap className="size-3.5" /> : <Plug className="size-3.5" />}
        {usb.board ? t('disconnect') : t('connect')}
      </button>
      <button type="button" className="p-1 text-white/70 hover:text-white" aria-label={t('help')} title={t('help')} onClick={toggleHelp}><CircleHelp className="size-4" /></button>
    </div>
    <div className="flex shrink-0 items-center gap-4 overflow-x-auto border-b border-white/10 px-3">
      {(['logs', 'serial', 'runs', 'review'] as const).map(name => {
        const Icon = tabIcons[name];
        return practiceOnly && name === 'review' ? null : <button key={name} type="button" aria-pressed={tab === name}
          className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 py-2 font-medium ${tab === name ? 'border-teal-300 text-teal-200' : 'border-transparent text-white/65 hover:text-white'}`}
          onClick={() => setTab(name)}>
          <Icon className="size-3.5" />{t(name)}
        </button>;
      })}
      <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-[11px] text-white/65">
        <span className={`size-1.5 rounded-full ${usb.board ? 'bg-teal-300' : 'bg-white/40'}`} />
        {usb.board ? boards[usb.board] : t('disconnected')}
      </span>
    </div>
    <div className="min-h-16 flex-1 overflow-y-auto" key={tab}>
      {tab === 'logs' && <>
        {help && <div className="mx-3 mt-3 flex items-start gap-2 rounded-lg border border-teal-300/20 bg-teal-300/5 p-3 text-white/80">
          <BookOpen className="mt-0.5 size-4 shrink-0 text-teal-300" />
          <div className="flex-1 leading-5"><p className="font-semibold text-teal-200">{t('help')}</p>
            <p>{t('guide')} {!practiceOnly && t('guideSubmit')}</p>
          </div>
          <button type="button" aria-label={t('dismiss')} className="p-0.5 hover:text-white" onClick={dismiss}><X className="size-4" /></button>
        </div>}
        <div aria-live="polite">
          {run.failure || !scope.projectFingerprint ? <p className="px-3 py-2 text-rose-300">{t(run.failure ?? 'staleProject')}</p> :
            run.stale || run.expired ? <p className="px-3 py-2 text-amber-300">{t(run.stale ? 'stale' : 'expired')}</p> : null}
          {run.build ? <BuildOutput build={run.build} reveal={run.stale ? undefined : onReveal} /> :
            !run.failure && <p className="flex items-center gap-2 px-3 py-3 text-white/65">
              {run.busy ? <LoaderCircle className="size-4 animate-spin" /> : <Cpu className="size-4 text-teal-300" />}
              {t(run.busy ? 'queued' : 'ready')} <ChevronRight className="size-3" /> Uno R3 · Mega 2560
            </p>}
        </div>
      </>}
      {tab === 'runs' && <RunHistory scope={scope} revision={run.build?.finishedAt} />}
      {tab === 'review' && <><div className="px-4 pt-3">{summary}</div>{review}</>}
      {tab === 'serial' && <SerialPanel device={usb} stale={run.stale} />}
    </div>
  </div>;
}
