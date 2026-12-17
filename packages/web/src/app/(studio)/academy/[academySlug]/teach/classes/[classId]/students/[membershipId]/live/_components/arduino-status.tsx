import type { ArduinoState, LearnerProject } from '@cove/shared';
import { Cpu, Upload, Plug } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { boards } from '@/lib/arduino/builds';
import type { Reveal } from '@/components/arduino/build-output';

export function ArduinoStatus({ state, project, onReveal }: {
  state: ArduinoState | null;
  project?: LearnerProject | null;
  onReveal: Reveal;
}) {
  const { t } = useTranslation('arduino');
  const stale = state && state.buildRevision !== null && state.buildRevision !== state.revision;
  const oldUpload = state && state.uploadRevision !== null && state.uploadRevision !== state.revision;
  return <div data-testid="arduino-live" data-history-private className="min-h-0 overflow-auto px-4 py-3 text-[13px] leading-6 text-white/80">
    {!state ? <span>{t('statusUnavailable')}</span> : <>
      <div className="flex items-center gap-2 font-semibold text-white" role="status">
        <Plug className="size-4 text-blue-300" />
        <span className={state.connected ? 'size-2 rounded-full bg-emerald-400' : 'size-2 rounded-full bg-white/40'} />
        {state.connected ? t('boardReady', { board: boards[state.connected] }) : t('disconnected')}
      </div>
      <div className="my-2 border-y border-white/10 py-2">
        <div className="flex flex-wrap items-center gap-x-2"><Cpu className="size-4 text-blue-300" />
          <strong>{t('compile')}</strong>{t(state.phase === 'idle' ? 'ready' : state.phase)}
          {stale && <span className="text-amber-300">{t('oldRevision')}</span>}
        </div>
        <div className="flex flex-wrap gap-x-6 pl-6">
          {state.targets.map(({ board, ok, location }) => {
            const path = location && project?.files[location.file]?.path;
            return <div key={board} className={ok ? 'text-emerald-300' : 'text-rose-300'}>
              {boards[board]} · {t(ok ? 'success' : 'fail')}{' '}
              {!stale && path && location && <button type="button" className="font-mono underline underline-offset-2"
                onClick={() => onReveal(path, location.line, location.column)}>{path}:{location.line}:{location.column}</button>}
            </div>;
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2"><Upload className="size-4 text-blue-300" />
        <strong>{t('upload')}</strong>{state.notice ? t(state.notice) : t('waiting')}
        {oldUpload && <span className="text-amber-300">{t('oldRevision')}</span>}
      </div>
    </>}
  </div>;
}
