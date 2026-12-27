'use client';

import { BookOpen, FileText, ListChecks, Play, Shapes, type LucideIcon } from 'lucide-react';
import { Skeleton } from '@/components/studio/skeletons';
import { useLayoutTranslation } from '@/i18n';

/** The one moving mark of a loading screen; the outline around it stays quiet. */
export function LoadingBadge({ icon: Icon, label, detail }: { icon: LucideIcon; label: string; detail?: string }) {
  return (
    <div className="cove-loading-badge flex flex-col items-center gap-3 rounded-2xl border border-border bg-card px-6 py-5 shadow-sm">
      <span className="cove-loading-float grid size-12 place-items-center rounded-xl bg-brand-soft text-brand">
        <Icon aria-hidden className="size-6" />
      </span>
      <span className="text-sm font-semibold text-ink" role="status">{label}</span>
      {detail ? <span aria-hidden className="-mt-2 text-xs font-semibold tabular-nums text-sub">{detail}</span> : null}
    </div>
  );
}

const icons = { document: FileText, question: ListChecks, turtle: Shapes, video: Play, reading: BookOpen } as const;
export type MaterialLoadingKind = keyof typeof icons;

/**
 * A learner material while its content is on the way: the real page's header,
 * body and footer in outline, so nothing jumps when it arrives.
 */
export function MaterialLoading({ kind }: { kind: MaterialLoadingKind }) {
  const { t } = useLayoutTranslation('common');
  return (
    <main aria-busy="true" className="relative flex h-dvh flex-col overflow-hidden bg-canvas text-ink" data-testid="material-loading">
      <div aria-hidden className="cove-loading-bar" />
      <div className="flex min-h-16 shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-2.5">
        <Skeleton className="size-9 rounded-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Skeleton className="h-3 w-40 max-w-full" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <Skeleton className="h-9 w-20 rounded-lg" />
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden p-5 sm:p-8">
        <Outline kind={kind} />
        <div className="absolute inset-0 grid place-items-center">
          <LoadingBadge icon={icons[kind]} label={t('state.loading')} />
        </div>
      </div>
      <div className="flex min-h-14 shrink-0 items-center justify-center gap-3 border-t border-border bg-card px-3 py-2">
        <Skeleton className="h-9 w-24 rounded-lg" />
        <Skeleton className="h-4 w-10" />
        <Skeleton className="h-9 w-24 rounded-lg" />
      </div>
    </main>
  );
}

function Lines() {
  return <>
    <Skeleton className="h-6 w-2/3" />
    <Skeleton className="h-3.5 w-full" />
    <Skeleton className="h-3.5 w-full" />
    <Skeleton className="h-3.5 w-3/5" />
  </>;
}

function Outline({ kind }: { kind: MaterialLoadingKind }) {
  if (kind === 'turtle') return (
    <div className="flex h-full flex-col gap-5 md:flex-row">
      <div className="flex flex-1 flex-col gap-3"><Lines /></div>
      <Skeleton className="min-h-40 flex-1 rounded-xl" />
    </div>
  );
  if (kind === 'video') return <div className="mx-auto flex h-full max-w-5xl flex-col gap-4"><Skeleton className="aspect-video max-h-[75%] w-full rounded-xl" /><Skeleton className="h-4 w-1/2" /></div>;
  if (kind === 'document') return <div className="mx-auto flex h-full max-w-4xl flex-col gap-4 rounded-lg border border-border bg-card p-8 shadow-sm"><Lines /><Skeleton className="min-h-0 w-full flex-1 rounded-lg" /></div>;
  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col gap-3">
      <Lines />
      {kind === 'question'
        ? Array.from({ length: 4 }, (_, index) => <Skeleton className="mt-2 h-14 w-full shrink-0 rounded-xl" key={index} />)
        : <><Skeleton className="mt-3 h-48 w-full shrink-0 rounded-xl" /><Skeleton className="h-3.5 w-full" /><Skeleton className="h-3.5 w-4/5" /></>}
    </div>
  );
}
