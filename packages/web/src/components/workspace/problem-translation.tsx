'use client';

import { Languages } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Modal, ModalContent, ModalTrigger } from '@/components/studio/primitives';
import { readingText } from '@/components/studio/lesson-prose';
import { useLayoutTranslation } from '@/i18n';

type Language = 'en' | 'vi';
type Options = { sourceLanguage: 'ko'; targetLanguage: Language };
type DeviceTranslator = {
  availability(options: Options): Promise<string>;
  create(options: Options & { signal: AbortSignal }): Promise<{
    translate(text: string, options: { signal: AbortSignal }): Promise<string>;
    destroy(): void;
  }>;
};

function deviceTranslator() {
  return (window as Window & { Translator?: DeviceTranslator }).Translator;
}

type Instructions = {
  description: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
};

// Each line keeps its inline terms separately. Only prose goes to the model.
function instructions({ description, inputFormat, outputFormat, constraints }: Instructions) {
  const terms: string[] = [];
  const statement = readingText(description, value => {
    terms.push(value);
    return '\0';
  });
  let index = 0;
  const lines = [statement, inputFormat, outputFormat, constraints]
    .map(field => field.trim()).filter(Boolean).join('\n\n').split('\n');
  return lines.map(line => {
    const prose = line.split('\0');
    const literals = prose.slice(1).map(() => terms[index++] ?? '');
    const join = (pieces: string[]) => pieces.map((text, i) => text + (literals[i] ?? '')).join('');
    return { prose, join };
  });
}

async function translateLine({ prose, join }: ReturnType<typeof instructions>[number], translate: (text: string) => Promise<string>) {
  if (!prose.some(text => /[가-힣]/.test(text))) return join(prose);
  if (prose.length === 1) return translate(prose[0]);

  // Keep the sentence together so Chrome can reorder words around an
  // identifier. If it drops a marker, translate the pieces independently.
  const marker = '[[1]]';
  if (prose.length === 2 && !prose.some(text => text.includes(marker))) {
    const translated = await translate(prose.join(marker));
    const pieces = translated.split(/\[\s*\[\s*1\s*\]\s*\]/);
    if (pieces.length === 2) return join(pieces);
  }
  const pieces = [];
  for (const text of prose) {
    if (!/[가-힣]/.test(text)) pieces.push(text);
    else {
      const translated = await translate(text.trim());
      pieces.push(text.replace(text.trim(), () => translated.trim()));
    }
  }
  return join(pieces);
}

// The portal keeps the statement, editor and shared pointer coordinates intact.
// Only the student can request translation. No draft or sample values are read.
export function ProblemTranslation(props: Instructions) {
  const { t } = useLayoutTranslation('learn');
  const [open, setOpen] = useState(false);
  return (
    <Modal open={open} onOpenChange={setOpen}>
      <ModalTrigger type="button" data-testid="translate-problem"
        className="ml-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-brand hover:bg-brand-soft">
        <Languages aria-hidden className="size-4" />
        {t('workspace.translation.translate')}
      </ModalTrigger>
      {open && <TranslationDialog {...props} close={() => setOpen(false)} />}
    </Modal>
  );
}

function TranslationDialog({ description, inputFormat, outputFormat, constraints, close }: Instructions & { close: () => void }) {
  const { t, i18n } = useLayoutTranslation(['learn', 'common']);
  const [lines] = useState(() => instructions({ description, inputFormat, outputFormat, constraints }));
  const source = lines.map(line => line.join(line.prose)).join('\n');
  const target = i18n.language === 'vi' ? 'vi' : 'en';
  const [result, setResult] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'unavailable'>(() => deviceTranslator() ? 'idle' : 'unavailable');
  const [copy, setCopy] = useState<'copied' | 'copy_failed'>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function translate() {
    const api = deviceTranslator();
    if (!api || pending.current) return;
    const task = new AbortController();
    pending.current = task;
    const { signal } = task;
    setStatus('loading');
    try {
      const options: Options = { sourceLanguage: 'ko', targetLanguage: target };
      if (await api.availability(options) === 'unavailable') {
        if (!signal.aborted) setStatus('unavailable');
        return;
      }
      signal.throwIfAborted();
      const translator = await api.create({ ...options, signal });
      try {
        const translated = [];
        for (const line of lines) {
          signal.throwIfAborted();
          translated.push(await translateLine(line, text => translator.translate(text, { signal })));
        }
        const text = translated.join('\n');
        if (!signal.aborted) {
          setResult(text);
          setStatus(text.trim() ? 'idle' : 'unavailable');
        }
      } finally {
        translator.destroy();
      }
    } catch {
      if (!signal.aborted) setStatus('unavailable');
    } finally {
      pending.current = null;
    }
  }

  async function copyOriginal() {
    try {
      await navigator.clipboard.writeText(source);
      setCopy('copied');
    } catch {
      setCopy('copy_failed');
    }
  }

  const message = status === 'unavailable' ? t('learn:workspace.translation.unavailable')
    : status === 'loading' ? t('learn:workspace.translation.loading')
    : result ? t('learn:workspace.translation.ready') : t('learn:workspace.translation.device');
  return (
    <ModalContent title={t('learn:workspace.problem')} translate="no">
      <div className="min-h-0 overflow-auto px-6 py-4">
        <p role="status" className="mb-3 text-sm text-sub">{message}</p>
        <p lang={result ? target : 'ko'} className="select-text whitespace-pre-wrap break-words text-sm leading-6 text-ink">{result || source}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-6 py-4 text-sm font-semibold">
        {status !== 'unavailable' && (
          <button type="button" disabled={status === 'loading'} className="rounded-lg bg-brand px-3 py-2 text-on-brand disabled:opacity-60"
            onClick={result ? () => setResult('') : translate}>
            {result ? t('learn:workspace.translation.original') : target === 'vi'
              ? t('learn:workspace.translation.vietnamese') : t('learn:workspace.translation.english')}
          </button>
        )}
        {!result && <button type="button" className="rounded-lg px-2 py-2 text-brand hover:bg-brand-soft" onClick={copyOriginal}>
          {copy ? t(`learn:workspace.${copy}`) : t('learn:workspace.translation.copy')}
        </button>}
        <button type="button" className="ml-auto rounded-lg px-2 py-2 text-sub hover:bg-accent" onClick={close}>{t('common:action.close')}</button>
      </div>
    </ModalContent>
  );
}
