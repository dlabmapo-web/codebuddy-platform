'use client';
import { decodeFileBundle, isFileBundle, type ExerciseLanguage, type ExerciseSolutionEntry } from '@cove/shared';
import { MultiFileEditor } from '@/components/editor/multi-file-editor';
import { CopyButton } from '@/components/studio/copy-button';
import dynamic from 'next/dynamic';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { EDITOR_FONT_FAMILY, registerPaircodeTheme } from '@/lib/monaco/theme';
import { monacoLanguageFor } from '@/lib/workspace/exercise-language';
const MonacoEditor = dynamic(() => import('@/lib/monaco/editor'), { ssr: false });

/** `language` is the exercise's; a solution is always written in it. */
export function SolutionAnswerBlock({ solution, index, fontSize, language }: { solution: ExerciseSolutionEntry; index: number; fontSize: number; language?: ExerciseLanguage }) {
  const { t } = useTranslation('solutions');
  const { t: tm } = useTranslation('monitoring');
  const ref = React.useRef<HTMLElement>(null);
  const [visible, setVisible] = React.useState(index === 0);
  const [copied, setCopied] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  // A multi-file answer copies the file on screen, never the whole bundle.
  const files = React.useMemo(() => decodeFileBundle(solution.code), [solution.code]);
  const [activePath, setActivePath] = React.useState<string | null>(null);
  const shownFile = files ? (files.find((file) => file.path === activePath) ?? files[0] ?? null) : null;
  const copyText = shownFile ? shownFile.content : solution.code;
  const showFile = React.useCallback((path: string) => {
    setActivePath(path);
    setCopied(false);
    setFailed(false);
  }, []);
  React.useEffect(() => {
    if (visible || !ref.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '200px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);
  return <section ref={ref} aria-label={t('answer', { number: index + 1 })} className="min-w-0 space-y-2">
    <h3 className="min-w-0 break-words font-semibold">{t('answer', { number: index + 1 })}{solution.title ? ` · ${solution.title}` : ''}</h3>
    <div className="relative flex h-[304px] flex-col overflow-hidden rounded-xl border border-border bg-editor-bg pt-6">
      <CopyButton corner
        aria-label={shownFile ? tm('answer.copy_file', { file: shownFile.path }) : t('copy', { number: index + 1 })}
        onClick={async () => {
          try { await navigator.clipboard.writeText(copyText); setCopied(true); setFailed(false); }
          catch { setCopied(false); setFailed(true); }
        }}>{copied ? tm('answer.copied') : tm('answer.copy')}</CopyButton>
      {visible && isFileBundle(solution.code) && (language === 'C' || language === 'CPP' || language === 'JAVA' || language === 'ARDUINO') ? <MultiFileEditor code={solution.code} fontSize={fontSize} language={language} onActivePathChange={showFile} /> : visible && <MonacoEditor beforeMount={registerPaircodeTheme} height="280px" language={monacoLanguageFor(language)} theme="paircode-dark" value={solution.code}
        options={{ ariaLabel: t('answer', { number: index + 1 }), automaticLayout: true, fontFamily: EDITOR_FONT_FAMILY, fontSize, lineNumbers: 'on', minimap: { enabled: false }, readOnly: true, scrollBeyondLastLine: false, tabSize: 4, wordWrap: 'off' }} />}
    </div>
    {failed && <p role="alert" className="text-sm text-danger">{tm('answer.copy_failed')}</p>}
  </section>;
}
