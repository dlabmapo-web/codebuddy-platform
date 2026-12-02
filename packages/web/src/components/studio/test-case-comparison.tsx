'use client';

import { useTranslation } from 'react-i18next';
import { caseComparators, type SyncValue } from '@cove/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { History } from 'lucide-react';
import type { TFunction } from 'i18next';
import { cn } from '@/lib/utils';
import { compareCaseLines, highlightCaseLine, type CaseDiffLine, type CaseDiffRow } from './test-case-diff';

const settings = [
  'visibility', 'comparator', 'weight', 'timeLimitMsOverride', 'softTimeLimitMs', 'softPenalty',
] as const;
const textKeys = ['input', 'expectedOutput'] as const;
const attributes = ['label', ...settings] as const;
type CaseData = Record<string, unknown>;
type Attribute = typeof attributes[number];
type TextKey = typeof textKeys[number];

export function testCaseData(value: SyncValue) {
  return value.kind === 'json' && value.value && typeof value.value === 'object' && !Array.isArray(value.value)
    ? value.value as CaseData : null;
}

export function testCaseLabel(ours: SyncValue, theirs: SyncValue) {
  for (const version of [ours, theirs]) {
    const label = testCaseData(version)?.label;
    if (typeof label === 'string' && label.trim()) return label.trim();
  }
  return null;
}

function settingValue(key: Attribute, item: unknown, t: TFunction<'library-sync'>) {
  if (item === null || item === undefined || item === '') {
    return t(key === 'timeLimitMsOverride' ? 'compare.case.inherit_limit' : 'compare.case.not_set');
  }
  if (key === 'visibility' && (item === 'SAMPLE' || item === 'HIDDEN')) return t(`compare.case.visibility_${item}`);
  const comparator = caseComparators.find(candidate => candidate === item);
  if (key === 'comparator' && comparator) return t(`compare.case.comparator_${comparator}`);
  if (typeof item === 'number' && (key === 'timeLimitMsOverride' || key === 'softTimeLimitMs')) {
    return t('compare.case.milliseconds', { value: item });
  }
  return String(item);
}

function textValue(value: CaseData, key: TextKey) {
  return typeof value[key] === 'string' ? value[key] : '';
}

/** Literal input/output first; fixed-order settings only when an editor needs them. */
export function TestCaseComparison({ value, previous }: {
  value: Record<string, unknown>;
  previous?: unknown;
}) {
  const { t } = useTranslation('library-sync');
  const before = previous && typeof previous === 'object' && !Array.isArray(previous)
    ? previous as Record<string, unknown> : null;
  const changed = settings.some(key => before && (value[key] ?? null) !== (before[key] ?? null));

  return <div className="space-y-4">
    {typeof value.label === 'string' && value.label.trim() ? <p className="text-[13px] font-semibold text-ink">{value.label}</p> : null}
    {textKeys.map(key => {
      const text = textValue(value, key);
      return <div className="min-w-0" key={key}>
        <h3 className="mb-1.5 text-[12px] font-semibold text-sub">{t(`compare.case.${key}`)}</h3>
        <div className="min-h-16 rounded-lg border border-border bg-card px-3 py-3">
          {text ? <pre tabIndex={0} aria-label={t(`compare.case.${key}`)} className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-[13px] leading-6 text-ink">{text}</pre>
            : <p className="text-[13px] italic text-sub">{t('compare.case.empty')}</p>}
        </div>
      </div>;
    })}
    <details className="border-t border-border pt-3" open={changed}>
      <summary className={`cursor-pointer text-[12px] font-semibold ${changed ? 'text-brand' : 'text-sub'}`}>
        {t(changed ? 'compare.case.settings_changed' : 'compare.case.settings')}
      </summary>
      <dl className="mt-3 space-y-2">
        {settings.map(key => <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-[12.5px]" key={key}>
          <dt className="text-sub">{t(`compare.case.${key}`)}</dt>
          <dd className={`font-medium ${before && (value[key] ?? null) !== (before[key] ?? null) ? 'text-brand' : 'text-ink'}`}>{settingValue(key, value[key], t)}</dd>
        </div>)}
      </dl>
    </details>
  </div>;
}

type Side = 'ours' | 'theirs';
const sideName = { ours: 'compare.case.academy', theirs: 'compare.case.admin' } as const;
const sideTint = { ours: 'bg-draft-soft/65', theirs: 'bg-brand-soft/65' } as const;
const marks = { ours: 'bg-draft/20', theirs: 'bg-brand/20' } as const;

/** Compare the two versions the manager can choose, not two independent diffs against the base. */
export function TestCaseReview({ ours, theirs, base }: { ours: SyncValue; theirs: SyncValue; base: SyncValue }) {
  const { t } = useTranslation('library-sync');
  const [full, setFull] = useState(false);
  const [showBase, setShowBase] = useState(false);
  const baseId = useId();
  const left = useMemo(() => testCaseData(ours), [ours]);
  const right = useMemo(() => testCaseData(theirs), [theirs]);
  const prior = testCaseData(base);
  const textFields = useMemo(() => textKeys.map(key => {
    const a = left ? textValue(left, key) : null;
    const b = right ? textValue(right, key) : null;
    return { key, a, b, rows: a !== null && b !== null ? compareCaseLines(a, b) : null };
  }), [left, right]);
  const changedText = textFields.filter(field => field.a !== field.b);
  const changedAttributes = left && right ? attributes.filter(key => (left[key] ?? null) !== (right[key] ?? null)) : [];
  const count = changedText.length + changedAttributes.length;
  const missing = (value: SyncValue) => t(value.kind === 'unknown' ? 'compare.unknown' : 'compare.absent');

  return <div className="@container mt-4 min-w-0" data-testid="test-case-review">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border pb-3">
      <div className="inline-flex gap-0.5 rounded-lg border border-border bg-canvas p-0.5" role="group" aria-label={t('compare.case.view')}>
        {([false, true] as const).map(value => <button key={String(value)} type="button" aria-pressed={full === value}
          className={cn('min-h-8 rounded-md border px-2.5 py-1 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-brand',
            full === value ? 'border-border bg-card text-brand-deep shadow-xs' : 'border-transparent text-sub hover:text-ink')}
          onClick={() => setFull(value)}>{t(value ? 'compare.case.full' : 'compare.case.changes_only')}</button>)}
      </div>
      <button type="button" aria-expanded={showBase} aria-controls={baseId} onClick={() => setShowBase(value => !value)}
        className="inline-flex min-h-8 items-center gap-1.5 rounded px-1 text-[12px] font-semibold text-brand-deep hover:underline focus-visible:outline-2 focus-visible:outline-brand">
        <History aria-hidden className="size-4" />{t(showBase ? 'compare.case.hide_previous' : 'compare.case.show_previous')}
      </button>
    </div>
    <div className="mt-3 space-y-3">
      {left && right && count === 0 && !full ? <p className="text-[13px] text-sub">{t('compare.case.no_differences')}</p> : null}
      {(full || !left || !right ? textFields : changedText).map(({ key, a, b, rows }) => {
        const aligned = a !== null && b !== null && rows && rows.length > 0;
        const large = a !== null && b !== null && rows === null && a !== b;
        const title = t(`compare.case.${key}`);
        return <CompareField key={key} title={title} suffix={left && right && a === b ? t('compare.case.unchanged') : undefined}>
          {large && !full ? <p className="px-3 py-3 text-[13px] text-sub">{t('compare.case.large_diff')}</p> : aligned ? (
            <AlignedLines rows={rows} full={full} title={title} t={t} />
          ) : (
            <div className="grid @xl:grid-cols-2">
              <SideValue side="ours" t={t}><RawCaseText text={a} label={title} missing={missing(ours)} t={t} /></SideValue>
              <SideValue side="theirs" t={t}><RawCaseText text={b} label={title} missing={missing(theirs)} t={t} /></SideValue>
            </div>
          )}
        </CompareField>;
      })}
      {(full ? attributes : changedAttributes).map(key => {
        if (key === 'label' && !left?.label && !right?.label) return null;
        const differs = Boolean(left && right && changedAttributes.includes(key));
        return <CompareField key={key} title={t(`compare.case.${key}`)}>
          <div className="grid @xl:grid-cols-2">
            <SideValue side="ours" t={t} tinted={differs}>{left ? <SettingValue side="ours" changed={differs} value={settingValue(key, left[key], t)} /> : missing(ours)}</SideValue>
            <SideValue side="theirs" t={t} tinted={differs}>{right ? <SettingValue side="theirs" changed={differs} value={settingValue(key, right[key], t)} /> : missing(theirs)}</SideValue>
          </div>
        </CompareField>;
      })}
      {!full && count > 0 && !changedText.length ? <p className="text-[12px] text-sub">{t('compare.case.input_output_unchanged')}</p> : null}
    </div>
    <div id={baseId} hidden={!showBase} className="mt-4 rounded-lg border border-border bg-canvas p-3">
      {showBase ? <><p className="mb-2 text-[13px] font-bold text-ink">{t('compare.base')}</p>
        {prior ? <TestCaseComparison value={prior} /> : <p className="text-[13px] text-sub">{missing(base)}</p>}
      </> : null}
    </div>
  </div>;
}

function CompareField({ title, suffix, children }: { title: string; suffix?: string; children: React.ReactNode }) {
  return <div className="overflow-hidden rounded-lg border border-border">
    <h3 className="flex flex-wrap items-center gap-x-2 border-b border-border bg-canvas px-3 py-1.5 text-[13px] font-bold text-ink">
      {title}{suffix ? <span className="text-[11px] font-medium text-sub">{suffix}</span> : null}
    </h3>
    {children}
  </div>;
}

function SideValue({ side, tinted = false, t, children }: { side: Side; tinted?: boolean; t: TFunction<'library-sync'>; children: React.ReactNode }) {
  return <div className={cn('min-w-0 px-3 py-1.5 text-[13px] text-ink', side === 'theirs' && 'border-t border-border @xl:border-t-0 @xl:border-l', tinted && sideTint[side])}>
    <p className={cn('text-[11px] font-bold', tinted ? (side === 'ours' ? 'text-draft' : 'text-brand-deep') : 'text-sub')}>{t(sideName[side])}</p>
    {children}
  </div>;
}

function SettingValue({ side, changed, value }: { side: Side; changed: boolean; value: string }) {
  return changed ? <mark className={cn('rounded px-0.5 font-semibold text-ink', marks[side])}>{value}</mark> : value;
}

function RawCaseText({ text, label, missing, t }: { text: string | null; label: string; missing: string; t: TFunction<'library-sync'> }) {
  return text ? <pre tabIndex={0} className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-[13px]" aria-label={label}>{text}</pre>
    : <p className="text-[12px] italic text-sub">{text === null ? missing : t('compare.case.empty')}</p>;
}

function AlignedLines({ rows, full, title, t }: { rows: CaseDiffRow[]; full: boolean; title: string; t: TFunction<'library-sync'> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroll = ref.current;
    if (!full || !scroll) return;
    const firstChange = scroll.querySelector('[data-changed="true"]');
    scroll.scrollTop = firstChange ? firstChange.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 68 : 0;
  }, [full, rows]);
  return <div ref={ref} className={cn(full && 'max-h-72 overflow-y-auto')} tabIndex={full ? 0 : undefined}
    role={full ? 'region' : undefined} aria-label={full ? title : undefined}>
    {rows.map((row, index) => !full && !row.changed ? null : <TextDifference key={index} row={row} t={t} />)}
  </div>;
}

function TextDifference({ row, t }: { row: CaseDiffRow; t: TFunction<'library-sync'> }) {
  const [left, right] = row.changed ? highlightCaseLine(row.ours?.text ?? '', row.theirs?.text ?? '') : [[], []];
  return <div className="grid border-border not-first:border-t @xl:grid-cols-2" data-changed={row.changed}>
    <SideValue side="ours" t={t} tinted={row.changed}><DiffLine side="ours" line={row.ours} fragments={left} changed={row.changed} t={t} /></SideValue>
    <SideValue side="theirs" t={t} tinted={row.changed}><DiffLine side="theirs" line={row.theirs} fragments={right} changed={row.changed} t={t} /></SideValue>
  </div>;
}

function DiffLine({ side, line, fragments, changed, t }: { side: Side; line: CaseDiffLine | null; fragments: ReturnType<typeof highlightCaseLine>[0]; changed: boolean; t: TFunction<'library-sync'> }) {
  if (!line) return <p className="text-[12px] italic text-sub">{t('compare.case.no_line')}</p>;
  return <div className="flex items-baseline gap-2.5">
    <span title={t('compare.case.line', { number: line.number })} className="min-w-5 shrink-0 select-none text-right font-mono text-[11px] text-sub">{line.number}</span>
    <code className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-[13px] leading-5">
      {!line.text ? <span className="font-sans text-[12px] italic text-sub">{t('compare.case.blank_line')}</span> : changed ? fragments.map((fragment, index) => fragment.changed
        ? <mark className={cn('rounded px-0.5 font-semibold text-ink', marks[side])} key={index}>{/^[\r\t ]+$/.test(fragment.text) ? fragment.text.replace(/[\r\t ]/g, char => char === '\r' ? '␍' : char === '\t' ? '⇥' : '·') : fragment.text}</mark>
        : <span key={index}>{fragment.text}</span>) : line.text}
    </code>
  </div>;
}
