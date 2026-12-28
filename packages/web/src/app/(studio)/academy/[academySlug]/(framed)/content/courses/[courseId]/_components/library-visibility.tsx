'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '@/i18n/client/use-error-text';
import { Modal, ModalContent } from '@/components/studio/primitives';
import { toApiError } from '@/lib/api-errors';
import { VisibilityToggle } from '../../../_components/visibility-toggle';
import type { CourseBuilderState } from '../_hooks/use-course-builder';
import { previewVisibility } from '../_lib/visibility-plan';

type Builder = { builder: CourseBuilderState };
type Row = { id: string; title: string; isVisible: boolean };

export function LibraryVisibilityButton({ builder, row, effective, hiddenBy }: Builder & {
  row: Row; effective: boolean; hiddenBy?: string;
}) {
  const { t } = useTranslation(['content', 'library-sync']);
  const state = builder.tree.visibility!;
  const change = builder.visibilityChange;
  const locked = !builder.editable || change.isPending || builder.visibilityPending(builder.tree.course.id);
  const inherited = row.isVisible && !effective;
  const parent = t('library-sync:delivery.parent', { title: hiddenBy ?? builder.tree.course.title });

  if (!state.master) {
    const local = state.rows[row.id].localOverride;
    const hint = t(local ? 'library-sync:delivery.local' : 'library-sync:delivery.automatic');
    const status = inherited ? parent : t(row.isVisible ? 'row.state_visible' : 'row.state_hidden');
    return (
      <VisibilityToggle
        busy={change.isPending && change.variables?.ids.includes(row.id)}
        disabled={locked}
        effectivelyVisible={effective}
        isVisible={row.isVisible}
        labels={{
          action: t('library-sync:delivery.action', { title: row.title }),
          visible: t('row.state_visible'), hidden: t('row.state_hidden'),
          hiddenByParent: parent, tooltip: builder.editable ? status + ' · ' + hint : status,
        }}
        onChange={isVisible => change.mutate({ ids: [row.id], isVisible, expectedVersion: state.version })}
      />
    );
  }

  const text = inherited ? parent : t(row.isVisible ? 'library-sync:delivery.defaultShown' : 'library-sync:delivery.defaultHidden');
  const Icon = effective ? Eye : EyeOff;
  return (
    <button type="button" title={text} aria-label={t('library-sync:delivery.action', { title: row.title }) + ' · ' + text}
      disabled={locked}
      onClick={() => builder.openVisibility(row.id)}
      className="inline-flex min-h-8 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold enabled:hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand">
      {inherited ? <span className="max-w-48 truncate text-sub max-md:sr-only">{text}</span> : null}
      <Icon aria-hidden className={effective ? 'size-4 text-success' : 'size-4 text-retired'} />
    </button>
  );
}

export function CourseVisibility({ builder }: Builder) {
  const { t } = useTranslation('library-sync');
  const errorText = useErrorText();
  const state = builder.tree.visibility!;
  const change = builder.visibilityChange;
  if (state.master) return builder.visibilityTarget
    ? <DraftDialog key={builder.visibilityTarget} builder={builder} target={builder.visibilityTarget} />
    : null;

  // Normal campus use needs only the eye. Explain a blocked change in place.
  if (change.isError && change.variables) {
    const { ids, isVisible } = change.variables;
    const preview = previewVisibility(builder.tree, ids[0], isVisible);
    const code = toApiError(change.error).code;
    const message = preview.exam ? t('delivery.exam') :
      code === 'PDF_REFERENCE_NOT_READY' && preview.pdfConflict ? t('delivery.pdf', preview.pdfConflict) :
      errorText(change.error);
    return <p role="alert" className="text-sm text-danger">{message}</p>;
  }
  if (state.paused) return <p className="text-sm text-warning">{t('delivery.paused')}</p>;
  if (state.blocked === 'ACTIVE_TEST' || state.blocked === 'PDF_REFERENCE_NOT_READY') {
    return <p role="alert" className="text-sm text-warning">{t(state.blocked === 'ACTIVE_TEST' ? 'delivery.exam' : 'delivery.blocked')}</p>;
  }
  return null;
}

function DraftDialog({ builder, target }: Builder & { target: string }) {
  const { t } = useTranslation(['content', 'common', 'library-sync']);
  const errorText = useErrorText();
  const [tree] = useState(builder.tree);
  const [selected, setSelected] = useState<boolean>();
  const change = builder.visibilityChange;
  const preview = previewVisibility(tree, target, selected);
  const item = preview.item;
  const visible = item?.ownAfter ?? false;
  const stale = builder.tree.visibility?.version !== tree.visibility!.version;
  const close = () => builder.openVisibility(null);
  return (
    <Modal open onOpenChange={open => { if (!open) close(); }}>
      <ModalContent title={item?.title ?? t('library-sync:delivery.heading')} description={t('library-sync:delivery.draft')}>
        <div className="max-h-[60dvh] space-y-4 overflow-auto px-6 py-5">
          <fieldset className="grid gap-2">
            <legend className="sr-only">{t('library-sync:delivery.heading')}</legend>
            {[true, false].map(option => (
              <label key={String(option)} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm font-semibold ${option === visible ? 'border-brand bg-brand-soft text-brand' : 'border-border text-ink'}`}>
                <input type="radio" name="visibility" checked={visible === option} onChange={() => setSelected(option)} className="size-4 accent-brand" />
                {t(option ? 'library-sync:delivery.defaultShown' : 'library-sync:delivery.defaultHidden')}
              </label>
            ))}
          </fieldset>
          <div aria-live="polite" className="rounded-lg bg-canvas px-4 py-3 text-sm text-sub">
            {t('library-sync:delivery.result', { value: t(item?.after ? 'row.state_visible' : 'row.state_hidden'), affected: preview.affected })}
            {item?.ownAfter && item.hiddenBy ? <p>{t('library-sync:delivery.parent', { title: item.hiddenBy })}</p> : null}
          </div>
          {stale || change.isError ? <p role="alert" className="text-sm text-danger">
            {stale ? t('library-sync:delivery.stale') : errorText(change.error)}
          </p> : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-border bg-canvas px-6 py-4">
          <button type="button" onClick={close} disabled={change.isPending} className="h-10 rounded-lg border border-border bg-card px-4 text-sm font-semibold">{t('common:action.cancel')}</button>
          <button type="button" className="h-10 rounded-lg bg-brand px-5 text-sm font-bold text-on-brand disabled:opacity-40"
            disabled={stale || !preview.changed || change.isPending}
            onClick={() => change.mutate({ ids: [target], isVisible: visible, expectedVersion: tree.visibility!.version })}>{t('library-sync:delivery.apply')}</button>
        </div>
      </ModalContent>
    </Modal>
  );
}
