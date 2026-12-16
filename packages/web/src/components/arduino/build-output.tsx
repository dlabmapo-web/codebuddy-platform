'use client';

import { CheckCircle2, Circle, CircleX, LoaderCircle, ChevronRight, ChevronLeft, FileCode2 } from 'lucide-react';
import { decodeFileBundle } from '@cove/shared';
import { useTranslation } from 'react-i18next';
import * as React from 'react';

import { active, boards, getBuild, listBuilds, type Build, type ArduinoScope } from '@/lib/arduino/builds';
import { useLocale } from '@/i18n';
import { formatDateTime } from '@cove/i18n/format';

export type Reveal = (path: string, line: number, column: number) => void;
const location = /(?:^|[\\/])([a-zA-Z0-9_.-]+\.(?:ino|h)):(\d+)(?::(\d+))?:/;

function Diagnostics({ text, reveal }: { text: string; reveal?: Reveal }) {
  return <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs leading-5 text-white/70">
    {text.split(/\r?\n/).map((line, index) => {
      const match = reveal && location.exec(line);
      return match
        ? <button type="button" key={index}
            className="block w-full whitespace-pre-wrap break-words text-left text-rose-300 underline decoration-rose-300/40 underline-offset-2 hover:text-rose-100"
            onClick={() => reveal(match[1], Number(match[2]), Number(match[3] || 1))}>{line}</button>
        : <React.Fragment key={index}>{line}{'\n'}</React.Fragment>;
    })}
  </pre>;
}

export function BuildOutput({ build, reveal }: { build: Build; reveal?: Reveal }) {
  const { t } = useTranslation('arduino');
  const elapsed = build.finishedAt ? Date.parse(build.finishedAt) - Date.parse(build.createdAt) : null;
  return <div className="px-3 py-2">
    <div role="status" className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
      {active(build) ? <LoaderCircle className="size-4 animate-spin text-blue-300" /> :
        build.status === 'succeeded' ? <CheckCircle2 className="size-4 text-emerald-400" /> :
        <CircleX className="size-4 text-rose-400" />}
      {t(build.status)}
      {elapsed !== null && <span className="ml-auto font-mono text-xs font-normal text-white/55">
        {elapsed < 100 ? '<0.1' : (elapsed / 1000).toFixed(1)} s
      </span>}
    </div>
    {build.error && <p className="mb-2 text-xs text-rose-300">{build.error}</p>}
    {(['uno', 'mega'] as const).map(board => {
      const target = build.targets.find(item => item.board === board);
      const log = target?.diagnostics.trim();
      const flash = log?.match(/Sketch uses ([0-9]+) bytes/i)?.[1];
      const ram = log?.match(/Global variables use ([0-9]+) bytes/i)?.[1];
      return <div key={board} className="border-t border-white/10 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex min-w-28 items-center gap-2 font-medium">
            {!target ? <Circle className="size-3.5 text-white/40" /> : target.ok ?
              <CheckCircle2 className="size-3.5 text-emerald-400" /> : <CircleX className="size-3.5 text-rose-400" />}
            {boards[board]}
          </span>
          {target && <span className={target.ok ? 'text-emerald-300' : 'text-rose-300'}>{t(target.ok ? 'success' : 'fail')}</span>}
          {flash && ram && <span className="text-white/65">{t('memory', { flash: `${flash} B`, ram: `${ram} B` })}</span>}
          {target && <span className="ml-auto font-mono text-white/55">
            {target.cached ? t('reused') : `${(target.durationMs / 1000).toFixed(2)} s`}
          </span>}
        </div>
        {log && (target?.ok ? <details className="mt-1">
          <summary className="w-fit cursor-pointer text-white/55 hover:text-white">{t('logs')}</summary>
          <Diagnostics text={log} reveal={reveal} />
        </details> : <Diagnostics text={log} reveal={reveal} />)}
      </div>;
    })}
  </div>;
}

/** History has no link to the live buffer or permission to upload. */
export function RunHistory({ scope, revision }: { scope: ArduinoScope; revision?: string }) {
  const { t } = useTranslation('arduino');
  const locale = useLocale();
  const [id, select] = React.useState<string | null>(null);
  const [page, setPage] = React.useState<{ builds: Build[]; next: string | null } | null>(null);
  const [cursors, setCursors] = React.useState<string[]>([]);
  const cursor = cursors.at(-1);
  const rows = page?.builds;
  const [detail, setDetail] = React.useState<Build | null>(null);
  const [error, setError] = React.useState(false);
  const { academyId, materialId, classId, practice, preview } = scope;
  React.useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    const read = id ? getBuild(id, signal).then(row => { if (!controller.signal.aborted) setDetail(row); }) :
      listBuilds({ academyId, materialId, classId, practice, preview }, signal, cursor)
        .then(list => { if (!controller.signal.aborted) setPage(list); });
    void read.catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [id, academyId, materialId, classId, practice, preview, revision, cursor]);
  const files = decodeFileBundle(detail?.code ?? '');
  return <div className="p-2">
    {id && <button type="button" onClick={() => { select(null); setDetail(null); setError(false); }}
      className="inline-flex items-center gap-1 px-2 py-1 text-blue-300 hover:underline">
      <ChevronLeft className="size-4" />{t('allRuns')}
    </button>}
    {error ? <p role="alert" className="p-2 text-rose-300">{t('unavailable')}</p> :
      id && detail ? <>
        <BuildOutput build={detail} />
        {files?.map(file => <details key={file.path} className="border-t border-white/10 px-3 py-2" open>
          <summary className="cursor-pointer font-mono text-blue-300"><FileCode2 className="mx-1 inline size-3.5" />{file.path}</summary>
          <pre className="mt-2 whitespace-pre-wrap break-words font-mono leading-5">{file.content}</pre>
        </details>)}
      </> : id || !rows ? <p className="p-2">{t('loading')}</p> :
        rows.length === 0 ? <p className="p-2 text-white/65">{t('empty')}</p> :
        rows.map(row => <button type="button" onClick={() => select(row.id)} key={row.id}
          className="flex w-full items-center gap-3 rounded px-2 py-2 text-left hover:bg-white/10">
          <span className={row.status === 'succeeded' ? 'text-emerald-300' : 'text-white/85'}>{t(row.status)}</span>
          <time className="ml-auto text-white/65" dateTime={row.createdAt}>{formatDateTime(row.createdAt, locale, true)}</time>
          <ChevronRight className="size-4" />
        </button>)}
    {!id && (cursor || page?.next) && <div className="mt-1 flex justify-between border-t border-white/10 pt-1">
      {cursor && <button type="button" className="inline-flex items-center gap-1 p-2 text-blue-300 hover:underline"
        onClick={() => { setPage(null); setError(false); setCursors(cursors.slice(0, -1)); }}>
        <ChevronLeft className="size-4" />{t('newer')}
      </button>}
      {page?.next && <button type="button" className="ml-auto inline-flex items-center gap-1 p-2 text-blue-300 hover:underline"
        onClick={() => { setPage(null); setError(false); setCursors([...cursors, page.next!]); }}>
        {t('older')}<ChevronRight className="size-4" />
      </button>}
    </div>}
  </div>;
}
