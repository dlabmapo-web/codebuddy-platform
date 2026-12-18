'use client';
import type { ExerciseLanguage } from '@cove/shared';
import { monacoLanguageFor } from '@/lib/workspace/exercise-language';

import dynamic from 'next/dynamic';
import { useTranslation } from 'react-i18next';

import { isFileBundle } from '@cove/shared';

import { MultiFileEditor } from '@/components/editor/multi-file-editor';
import { EDITOR_FONT_FAMILY, registerPaircodeTheme } from '@/lib/monaco/theme';

const MonacoEditor = dynamic(() => import('@/lib/monaco/editor'), {
  ssr: false,
  loading: () => <EditorFallback />,
});

function EditorFallback() {
  const { t } = useTranslation('monitoring');
  return (
    <div className="flex flex-1 items-center justify-center bg-editor-bg">
      <span className="text-[13px] text-white/50">{t('preview.loading')}</span>
    </div>
  );
}

/**
 * The selected student's saved code (or starter code for untouched problems).
 *
 * Deliberately not `LiveEditor`: that one takes a `Y.Text` and writes every
 * keystroke into a shared document. This takes a string. There is no document
 * here to join, no draft id in the payload that produced it, and no change
 * handler — which is what makes "a preview cannot reach the student" a
 * property of the component rather than a flag somebody has to set.
 */
export function PreviewEditor({
  code,
  fontSize,
  language,
}: {
  code: string;
  fontSize: number;
  language?: ExerciseLanguage;
}) {
  if (isFileBundle(code) && (language === 'C' || language === 'CPP' || language === 'JAVA' || language === 'ARDUINO')) {
    return <MultiFileEditor key={code} code={code} fontSize={fontSize} language={language} />;
  }
  return (
    <div className="min-h-0 flex-1 bg-editor-bg">
      <MonacoEditor
        beforeMount={registerPaircodeTheme}
        height="100%"
        language={monacoLanguageFor(language)}
        options={{
          automaticLayout: true,
          domReadOnly: true,
          fontFamily: EDITOR_FONT_FAMILY,
          fontSize,
          lineNumbers: 'on',
          minimap: { enabled: false },
          padding: { bottom: 12, top: 12 },
          readOnly: true,
          scrollBeyondLastLine: false,
          tabSize: 4,
          wordWrap: 'off',
        }}
        theme="paircode-dark"
        value={code}
      />
    </div>
  );
}
