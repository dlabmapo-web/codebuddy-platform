'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, BookOpen, Bot, Info } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

export function ArduinoGuide({ userId, autoOpen, practiceOnly }: {
  userId: string;
  autoOpen: boolean;
  practiceOnly: boolean;
}) {
  const { t } = useTranslation('arduino');
  // Old inline tips were dismissed on compile, which was never an opt-out.
  const key = 'cove:arduino:hide-welcome:' + userId;
  const hidden = React.useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) === '1'; }
    catch { return false; }
  }, () => true);
  const [open, setOpen] = React.useState<boolean>();
  const [skip, setSkip] = React.useState<boolean>();
  const [details, setDetails] = React.useState(false);
  const tips = React.useRef<HTMLUListElement>(null);
  React.useEffect(() => {
    if (details) tips.current?.scrollIntoView({ block: 'nearest' });
  }, [details]);
  const [initial] = React.useState(autoOpen);
  const visible = open ?? (initial && !hidden);
  const steps = [
    [t('guideConnect'), t('guideUsb')],
    [t('guideCompile'), t('guideCheck')],
    [t('guideUpload'), t('guideReplace')],
    ...(practiceOnly ? [] : [[t('guideHandIn'), t('guideSubmit')]]),
  ];

  function change(next: boolean) {
    setOpen(next);
    setDetails(false);
    if (!next && skip !== undefined) {
      try {
        if (skip) localStorage.setItem(key, '1');
        else localStorage.removeItem(key);
      } catch { /* Allow closing even if storage is blocked. */ }
    }
  }

  return <Dialog.Root open={visible} onOpenChange={change}>
    <Dialog.Trigger asChild>
      <button type="button" className="grid size-8 shrink-0 place-items-center rounded-md text-white/75 hover:bg-white/10 hover:text-white"
        aria-label={t('help')} title={t('help')}><Info className="size-4" /></button>
    </Dialog.Trigger>
    <Dialog.Portal container={visible ? document.fullscreenElement : null}>
      <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/50" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[81] flex max-h-[calc(100dvh-2rem)] w-[min(600px,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-3xl border border-border bg-card text-sm text-ink shadow-2xl">
        <div className="min-h-0 overflow-y-auto overscroll-contain p-5 focus:outline-none" tabIndex={0}>
          <Dialog.Title className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight sm:text-2xl">
            <Bot aria-hidden className="size-7 shrink-0 text-brand" />{t('welcome')}
          </Dialog.Title>
          <Dialog.Description className="my-5 leading-5 text-ink">{t('guideIntro')}</Dialog.Description>
          <ol className="space-y-3">
            {steps.map(([title, body], index) => <li className="flex gap-3" key={title}>
              <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-brand font-bold text-on-brand">{index + 1}</span>
              <div><h3 className="font-bold leading-6">{title}</h3>
                <p className="text-[13px] leading-5 text-sub">{body}</p></div>
            </li>)}
          </ol>
          <button type="button" aria-expanded={details} onClick={() => setDetails(!details)}
            className="mt-5 flex w-full items-center gap-3 rounded-xl border border-brand/15 bg-brand-soft p-3.5 text-left text-brand-deep hover:border-brand/50">
            <BookOpen aria-hidden className="size-5 shrink-0" />
            <span className="flex-1 font-semibold">{t('guideMore')}
              <span className="block text-xs font-normal leading-5 text-sub">{t('guideTips')}</span>
            </span>
            <ArrowRight aria-hidden className={`size-5 shrink-0 transition-transform ${details ? 'rotate-90' : ''}`} />
          </button>
          {details && <ul ref={tips} className="mt-3 list-disc space-y-2 pl-5 text-[13px] text-sub marker:text-brand">
            {[t('guide'), t('unsupported'), t('portError'), t('baudHelp'), t('stale')].map(tip => <li key={tip}>{tip}</li>)}
          </ul>}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 p-5">
          <label className="flex cursor-pointer items-center gap-2.5 text-ink">
            <input type="checkbox" className="size-4 accent-brand" checked={skip ?? hidden}
              onChange={event => setSkip(event.currentTarget.checked)} />{t('dontShow')}
          </label>
          <Dialog.Close className="h-10 rounded-lg bg-brand px-4 font-semibold text-on-brand hover:bg-brand-deep">{t('close')}</Dialog.Close>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
