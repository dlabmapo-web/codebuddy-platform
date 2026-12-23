import { Code2 } from 'lucide-react';
import dynamic from 'next/dynamic';

import { useTranslation } from 'react-i18next';
import { useLayoutTranslation } from '@/i18n';
import type { ExerciseLanguage } from '@cove/shared';

import { EDITOR_FONT_FAMILY, registerPaircodeTheme } from '@/lib/monaco/theme';
import { languageLabelKey, monacoLanguageFor } from '@/lib/workspace/exercise-language';
import { LanguageTag } from '@/components/workspace/language-tag';

import { SectionCard } from './authoring-fields';

const MonacoEditor = dynamic(() => import('@/lib/monaco/editor'), {
  ssr: false,
});

export function StarterCodeEditor({
  value,
  onChange,
  editable,
  language = 'PYTHON',
}: {
  value: string;
  onChange: (value: string) => void;
  editable: boolean;
  language?: ExerciseLanguage;
}) {
  const { t } = useTranslation('content');
  const { t: common } = useLayoutTranslation('common');

  return (
    <SectionCard
      description={t('exercise.code_help')}
      icon={Code2}
      title={t('exercise.field.starter_code')}
    >
      <div className="overflow-hidden rounded-xl border border-[#2d2d2d] bg-[#1e1e1e]">
        <div className="border-b border-white/10 bg-[#2d2d2d] px-3 py-1.5">
          <LanguageTag language={language} label={t(`exercise.${languageLabelKey(language)}`)} />
        </div>
        <MonacoEditor
          beforeMount={registerPaircodeTheme}
          loading={<span className="text-[13px] text-white/70">{common('state.loading')}</span>}
          height="280px"
          language={monacoLanguageFor(language)}
          onChange={(next) => onChange(next ?? '')}
          options={{
            automaticLayout: true,
            fontFamily: EDITOR_FONT_FAMILY,
            fontSize: 13,
            lineNumbers: 'on',
            minimap: { enabled: false },
            padding: { bottom: 10, top: 10 },
            readOnly: !editable,
            scrollBeyondLastLine: false,
            tabSize: 4,
            wordWrap: 'off',
          }}
          theme="paircode-dark"
          value={value}
        />
      </div>
    </SectionCard>
  );
}
