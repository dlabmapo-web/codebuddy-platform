import { ChevronsUpDown, School } from 'lucide-react';
import { createContext, forwardRef, useContext, useId } from 'react';
import { useTranslation } from 'react-i18next';

import {
  ResponsiveSelector,
  type SelectorItem,
  type TriggerProps,
} from '@/components/studio/selector';

import { useErrorText } from '@/i18n/client/use-error-text';

import type { SignupAcademiesState } from '../_hooks/use-signup-academies';

/** Ids of the visible label, handed past the selector to its trigger. */
const LabelId = createContext<string | undefined>(undefined);

const AcademyTrigger = forwardRef<HTMLButtonElement, TriggerProps<SelectorItem>>(
  function AcademyTrigger({ className, selectedItem, ...props }, ref) {
    const { t } = useTranslation('auth');
    const labelId = useContext(LabelId);
    const valueId = useId();
    const placeholder =
      props.disabled && !selectedItem
        ? t('field.academy_loading')
        : t('field.academy_choose');
    return (
      <button
        aria-controls={undefined}
        aria-expanded={false}
        // The label, then the choice: a name that says both.
        aria-labelledby={labelId ? `${labelId} ${valueId}` : undefined}
        className={`flex h-12 w-full items-center gap-3 rounded-xl border border-border bg-card px-4 text-left text-[16px] text-ink outline-none transition-colors hover:border-brand/50 focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/20 disabled:cursor-not-allowed disabled:opacity-60 ${className ?? ''}`}
        ref={ref}
        role="combobox"
        type="button"
        {...props}
      >
        <School className="size-5 shrink-0 text-sub" strokeWidth={1.75} />
        <span
          id={valueId}
          className={`min-w-0 flex-1 truncate ${
            selectedItem ? '' : 'text-sub'
          }`}
        >
          {selectedItem?.name ?? placeholder}
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-sub" />
      </button>
    );
  },
);

export function AcademySelectorField({
  academies,
  socialError,
}: {
  academies: SignupAcademiesState;
  socialError?: string;
}) {
  const { t } = useTranslation('auth');
  const errorText = useErrorText();
  const labelId = useId();

  return (
    <div className={`mb-5 ${!academies.academyId ? 'rounded-xl border border-brand/40 bg-brand/5 p-3' : ''}`}>
      <span className="mb-2 block text-[15px] font-semibold text-ink" id={labelId}>
        {t('field.academy')}
      </span>
      <LabelId.Provider value={labelId}>
      <ResponsiveSelector
        disabled={academies.loading || Boolean(academies.error) || academies.locked}
        drawerTitle={t('field.academy_choose')}
        list={academies.academies}
        onSelect={(academy) => academies.selectAcademy(academy.id)}
        placeholder={t('field.academy_search')}
        selectedId={academies.academyId || null}
        TriggerComp={AcademyTrigger}
      />
      </LabelId.Provider>
      {!academies.academyId && !academies.loading && !academies.error ? (
        <p className="mt-2 text-[13px] font-semibold text-brand" role="status">
          {t('signup.choose_academy_first')}
        </p>
      ) : null}
      {academies.error ? (
        <p className="mt-2 text-[14px] text-danger">
          {errorText(academies.error, t('error.academies_unavailable'))}
        </p>
      ) : null}
      {socialError ? (
        <p className="mt-2 text-[14px] text-danger">{socialError}</p>
      ) : null}
    </div>
  );
}
