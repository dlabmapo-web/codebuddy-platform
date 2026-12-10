'use client';

import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/studio/button';
import { Modal, ModalContent } from '@/components/studio/primitives';
import { useErrorText } from '@/i18n/client/use-error-text';

export function MoveToTrashDialog({
  dependencyTitles,
  itemTitle,
  onClose,
  onConfirm,
}: {
  dependencyTitles: string[];
  itemTitle: string;
  onClose: () => void;
  onConfirm: () => Promise<unknown>;
}) {
  const { t } = useTranslation(['course-trash', 'common', 'pdf-practice']);
  const errorText = useErrorText();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (caught) {
      setError(caught);
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal open onOpenChange={(next) => { if (!next && !pending) onClose(); }}>
      <ModalContent title={t('move_title')} description={t('move_body', { title: itemTitle })}>
        {dependencyTitles.length ? (
          <div className="px-6 py-3 text-sm text-danger" role="alert">
            <p>{t('pdf-practice:in_use')}</p>
            <ul className="mt-1 list-disc pl-5">{dependencyTitles.map((title, index) => <li key={index}>{title}</li>)}</ul>
          </div>
        ) : null}
        {error ? (
          <p className="px-6 py-3 text-sm font-semibold text-danger" role="alert">
            {errorText(error, t('move_error'))}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2 bg-canvas px-6 py-4">
          <Button disabled={pending} onClick={onClose} type="button" variant="outline">{t('common:action.cancel')}</Button>
          <Button disabled={pending || dependencyTitles.length > 0} onClick={() => void confirm()} type="button" variant="danger">
            <Trash2 aria-hidden />{t(pending ? 'moving' : 'move')}
          </Button>
        </div>
      </ModalContent>
    </Modal>
  );
}
