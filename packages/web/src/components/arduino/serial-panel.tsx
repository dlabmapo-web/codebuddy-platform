'use client';

import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Send, Trash2 } from 'lucide-react';

import { Modal, ModalContent } from '@/components/studio/primitives';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/studio/overlays';
import { serialPlot } from '@/lib/arduino/plot';
import { BoardMismatch, isCh340, VerificationError } from '@/lib/arduino/avr';
import { BuildError, firmware, type Build } from '@/lib/arduino/builds';
import { choosePort, Device, SerialTimeout } from '@/lib/arduino/serial';

type Notice = 'serialTimeout' | 'verifyFailed' | 'uploadUnavailable' | 'unsupported' | 'opening' | 'wrongBoard' | 'portError' | 'uploadFailed' | 'verified' | 'writing' | 'verifying'
  | 'expired' | 'unavailable' | 'busy' | 'staleProject' | 'stale' | null;
const scrollback = 32_768;

export function useDevice(build: Build | null) {
  const [confirm, setConfirm] = React.useState<((accepted: boolean) => void) | null>(null);
  const [ending, setEnding] = React.useState('LF');
  const port = React.useRef<Device | null>(null);
  const [boardName, setBoardName] = React.useState<string | null>(null);
  const [baud, setBaud] = React.useState(9600);
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<Notice>(null);
  const [percent, setPercent] = React.useState(0);
  const currentBuild = React.useRef(build);
  const pending = React.useRef<AbortController | null>(null);
  const output = React.useRef('');
  const frame = React.useRef<number | null>(null);

  React.useLayoutEffect(() => { currentBuild.current = build; }, [build]);

  const release = React.useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    const device = port.current;
    port.current = null;
    void device?.disconnect().catch(() => {});
  }, []);

  React.useLayoutEffect(() => {
    const onHide = () => {
      release();
      setBoardName(null);
      setBusy(false);
      setNotice(null);
    };
    window.addEventListener('pagehide', onHide);
    return () => { window.removeEventListener('pagehide', onHide); release(); };
  }, [release]);

  function confirmBridge(signal: AbortSignal) {
    return new Promise<boolean>(resolve => {
      const cancel = () => finish(false);
      function finish(accepted: boolean) {
        signal.removeEventListener('abort', cancel);
        setConfirm(null);
        resolve(accepted);
      }
      signal.addEventListener('abort', cancel, { once: true });
      setConfirm(() => finish);
    });
  }

  function lost(device: Device) {
    if (device !== port.current) return;
    release();
    setBoardName(null);
    setBusy(false);
    setNotice('portError');
  }

  function monitor(device: Device, rate: number) {
    return device.monitor(rate, chunk => {
      if (port.current !== device) return;
      output.current = (output.current + chunk).slice(-scrollback);
      if (frame.current === null) {
        frame.current = requestAnimationFrame(() => { frame.current = null; setText(output.current); });
      }
    }, () => lost(device));
  }

  async function action(kind: 'toggle' | 'upload' | 'baud', rate = baud) {
    if (pending.current || (kind === 'upload' && !build)) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setBusy(true);
    setNotice('opening');
    try {
      if (port.current && kind === 'toggle') {
        const previous = port.current;
        port.current = null;
        setBoardName(null);
        await previous.disconnect();
        setNotice(null);
        return;
      }
      if (!port.current) {
        const selection = choosePort();
        if (!selection) { setNotice('unsupported'); return; }
        const selected = await selection;
        if (signal.aborted) return;
        const bridge = isCh340(selected.getInfo());
        if (bridge) {
          const accepted = await confirmBridge(signal);
          if (signal.aborted) return;
          if (!accepted) { setNotice(null); return; }
        }
        // A shared sketch can change while the browser or board prompt is open.
        if (kind === 'upload' && build !== currentBuild.current) { setNotice('stale'); return; }
        port.current = new Device(selected, bridge ? 'makeware' : undefined);
      }
      const device = port.current;
      if (kind === 'upload' && build) {
        const image = await firmware(build, device.board, AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
        const current = () => !signal.aborted && currentBuild.current === build && Date.parse(build.expiresAt!) > Date.now();
        if (!current()) throw new BuildError('expired');
        await device.upload(image, (phase, value) => {
          if (!signal.aborted) { setNotice(phase); setPercent(value); }
        }, current);
      }
      if (signal.aborted) return;
      await monitor(device, rate);
      if (signal.aborted) return;
      setBoardName(device.label);
      setBaud(rate);
      setNotice(kind === 'upload' ? 'verified' : null);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DOMException && error.name === 'NotFoundError') { setNotice(null); return; }
      const previous = port.current;
      port.current = null;
      setBoardName(null);
      await previous?.disconnect().catch(() => {});
      setNotice(error instanceof BuildError ? (error.reason === 'unavailable' ? 'uploadUnavailable' : error.reason) :
        error instanceof SerialTimeout ? 'serialTimeout' : error instanceof VerificationError ? 'verifyFailed' : error instanceof BoardMismatch ? 'wrongBoard' :
        kind === 'upload' ? 'uploadFailed' : 'portError');
    } finally {
      if (!signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  async function send(value: string) {
    const device = port.current;
    if (!device || pending.current) return;
    try { await device.send(value); }
    catch { lost(device); }
  }

  return {
    boardName, baud, text, busy, notice, percent, send, confirm, ending, setEnding,
    toggle: () => action('toggle'),
    upload: () => action('upload'),
    changeBaud: (rate: number) => action('baud', rate),
    clear: () => { output.current = ''; setText(''); },
    clearNotice: () => setNotice(null),
  };
}

export function BoardConfirmation({ confirm }: Pick<ReturnType<typeof useDevice>, 'confirm'>) {
  const { t } = useTranslation('arduino');
  if (!confirm) return null;
  return <Modal open onOpenChange={open => { if (!open) confirm(false); }}>
    <ModalContent title={t('confirmBoard')} description={t('confirmMakeWare')} portalContainer={document.fullscreenElement as HTMLElement | null}>
      <div className="flex flex-wrap justify-end gap-2 p-4 text-sm font-semibold">
        <button type="button" className="rounded-lg border border-border px-3 py-2" onClick={() => confirm(false)}>{t('cancel')}</button>
        <button type="button" className="rounded-lg bg-brand px-3 py-2 text-on-brand" onClick={() => confirm(true)}>{t('useMakeWare')}</button>
      </div>
    </ModalContent>
  </Modal>;
}

const rates = [300, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 38400, 57600, 115200, 230400, 250000]
  .map(rate => ({ value: String(rate), label: rate + ' baud' }));
const endings: Record<string, string> = { none: '', LF: '\n', CR: '\r', 'CR+LF': '\r\n' };

function SerialMenu({ label, value, options, disabled, onChange }: {
  label: string; value: string; options: { value: string; label: string }[];
  disabled: boolean; onChange: (value: string) => void;
}) {
  const [container, setContainer] = React.useState<HTMLElement | null>(null);
  return <DropdownMenu onOpenChange={open => setContainer(open ? document.fullscreenElement as HTMLElement | null : null)}>
    <DropdownMenuTrigger disabled={disabled} aria-label={label}
      className="inline-flex items-center gap-2 rounded border border-white/20 bg-white/5 px-2 py-1 hover:bg-white/10 disabled:opacity-60">
      {options.find(item => item.value === value)?.label}<ChevronDown className="size-3.5" />
    </DropdownMenuTrigger>
    <DropdownMenuContent portalContainer={container} align="end" aria-label={label}
      className="max-h-[min(18rem,var(--radix-dropdown-menu-content-available-height))] min-w-32 overflow-y-auto border-border bg-card">
      <DropdownMenuRadioGroup value={value} onValueChange={next => { if (next !== value) onChange(next); }}>
        {options.map(item => <DropdownMenuRadioItem key={item.value} value={item.value}
          className="gap-3 text-xs text-ink focus:bg-brand-soft focus:text-brand-deep data-[state=checked]:text-brand">
          {item.label}{item.value === value && <Check className="ml-auto size-3.5" />}
        </DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}

function SerialGraph({ text }: { text: string }) {
  const { t } = useTranslation('arduino');
  const series = React.useMemo(() => serialPlot(text), [text]);
  return <div className="min-h-8 flex-1 overflow-auto rounded bg-black/20 px-3 py-1" dir="ltr">
    {!series.length && <p className="text-white/70">{t('plotHelp')}</p>}
    {series.map(({ label, values }, index) => {
      const low = Math.min(...values);
      const high = Math.max(...values);
      const name = label || t('channel', { number: index + 1 });
      const y = (v: number) => high === low ? 20 : 37 - (v - low) / (high - low) * 34;
      const points = values.map((v, i) => `${values.length === 1 ? 476 : 4 + 472 * i / (values.length - 1)},${y(v)}`).join(' ');
      return <div key={index} className="flex min-h-12 items-center gap-3 text-xs tabular-nums" style={{ height: `${100 / series.length}%` }}>
        <div className="w-24 shrink-0 truncate" title={name}>{name}<br /><strong>{values.at(-1)}</strong></div>
        <svg role="img" aria-label={name} viewBox="0 0 480 40" preserveAspectRatio="none"
          className={`h-full min-w-0 flex-1 ${index % 2 ? 'text-amber-300' : 'text-blue-300'}`}>
          <path d="M0 3H480 M0 20H480 M0 37H480" stroke="white" opacity=".15" />
          <polyline points={points} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="2" />
          <circle cx="476" cy={y(values.at(-1)!)} r="2" fill="currentColor" />
        </svg>
        <div className="flex h-full flex-col justify-between text-right text-white/70"><span>{high}</span><span>{low}</span></div>
      </div>;
    })}
  </div>;
}

export function SerialPanel({ device, stale }: { device: ReturnType<typeof useDevice>; stale: boolean }) {
  const { t } = useTranslation('arduino');
  const [input, setInput] = React.useState('');
  const [graph, setGraph] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const locked = device.busy || !device.boardName || sending;
  const progress = device.notice === 'verifying' || device.notice === 'writing';
  const log = React.useRef<HTMLPreElement | null>(null);
  React.useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [device.text, graph]);

  return <div className="flex h-full min-h-36 flex-col gap-1.5 px-3 py-2">
    <div className="flex flex-wrap items-center gap-2">
      <span role="status" className={device.notice && !device.busy && device.notice !== 'verified' ? 'text-amber-300' : 'text-blue-200'}>
        {device.notice ? t(device.notice) : device.boardName ? `${device.boardName} · ${t('connected')}` : t('serialHint')}
        {progress ? ` ${device.percent}%` : ''}
      </span>
      {stale && device.notice === 'verified' && <span className="text-amber-300">{t('stale')}</span>}
      <button type="button" aria-pressed={graph} onClick={() => setGraph(value => !value)}
        className="ml-auto rounded border border-white/20 px-2 py-1 aria-pressed:bg-brand aria-pressed:text-on-brand">{t('plot')}</button>
      <SerialMenu label={t('baud')} disabled={locked} options={rates} value={String(device.baud)}
        onChange={value => void device.changeBaud(Number(value))} />
      <button onClick={device.clear} type="button" title={t('clear')} aria-label={t('clear')} className="p-1 text-white/65 hover:text-white">
        <Trash2 className="size-3.5" />
      </button>
    </div>
    {graph ? <SerialGraph text={device.text} /> : <pre aria-label={t('serial')} ref={log} dir="ltr" className="min-h-8 flex-1 overflow-auto whitespace-pre-wrap break-words rounded bg-black/20 px-2 py-1.5 font-mono text-white/90">
      {device.text || <span className="text-white/55">{t('baudHelp')}</span>}
    </pre>}
    <form className="flex shrink-0 items-center gap-2" onSubmit={async event => {
      event.preventDefault();
      if (locked) return;
      setSending(true);
      try { await device.send(input + endings[device.ending]); setInput(''); }
      finally { setSending(false); }
    }}>
      <input className="min-w-0 flex-1 rounded border border-white/15 bg-white/5 px-2 py-1.5" aria-label={t('message')} autoComplete="off"
        disabled={locked} placeholder={t('message')} value={input} maxLength={2048} onChange={event => setInput(event.target.value)} />
      <SerialMenu label={t('ending')} disabled={locked} value={device.ending} onChange={device.setEnding}
        options={Object.keys(endings).map(value => ({ value, label: value === 'none' ? t('noEnding') : value }))} />
      <button type="submit" className="inline-flex items-center gap-1 rounded bg-brand px-2 py-1.5 font-semibold text-on-brand hover:bg-brand-deep disabled:opacity-50" disabled={locked}>
        <Send className="size-3.5" />{t('send')}
      </button>
    </form>
  </div>;
}
