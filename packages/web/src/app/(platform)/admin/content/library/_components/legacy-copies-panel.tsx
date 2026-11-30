'use client';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/studio/button';
import { useErrorText } from '@/i18n/client/use-error-text';
import { orpc } from '@/lib/orpc';

type Copy = Awaited<
  ReturnType<typeof orpc.platformLibrarySync.linkReport>
>['copies'][number];
type Preview = Awaited<ReturnType<typeof orpc.platformLibrarySync.linkPreview>>;
export function LegacyCopiesPanel({
  course,
  copy,
  onChanged,
}: {
  course: { id: string; title: string };
  copy: Copy;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation('platform-library');
  const errorText = useErrorText();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function run(
    action: 'preview' | 'link' | 'pause' | 'resume' | 'retry',
  ) {
    setBusy(true);
    setError(null);
    const target = { copyCourseId: copy.courseId };
    try {
      if (action === 'preview')
        setPreview(await orpc.platformLibrarySync.linkPreview(target));
      else {
        if (action === 'link' && preview)
          await orpc.platformLibrarySync.linkCopy({
            ...target,
            courseId: course.id,
            expectedHash: preview.hash,
          });
        else if (action !== 'link')
          await orpc.platformLibrarySync[action](target);
        setPreview(null);
        await onChanged();
      }
    } catch (e) {
      setError(e);
      setPreview(null);
      if (action === 'link') {
        await onChanged().catch(setError);
        try {
          setPreview(await orpc.platformLibrarySync.linkPreview(target));
        } catch (refreshError) {
          setError(refreshError);
        }
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      {error ? <p role="alert">{errorText(error)}</p> : null}
      {copy.linked ? (
        <div className="flex gap-2">
          {copy.status === 'FAILED' && (
            <Button disabled={busy} onClick={() => void run('retry')}>
              {t('sync.retry')}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(copy.status === 'PAUSED' ? 'resume' : 'pause')
            }
          >
            {t(copy.status === 'PAUSED' ? 'sync.resume' : 'sync.pause')}
          </Button>
        </div>
      ) : preview ? (
        <div className="space-y-2 rounded border border-border p-3">
          <p>
            {t('legacy.destination', {
              source: preview.sourceTitle,
              campus: preview.academyName,
              title: preview.destinationTitle,
              release: preview.releaseNumber,
            })}
          </p>
          <p className="text-sm">
            {t('legacy.review', { count: preview.nodeCount })}
          </p>
          <Button
            disabled={busy || !preview.releaseId}
            onClick={() => void run('link')}
          >
            {t('legacy.link')}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => setPreview(null)}
          >
            {t('legacy.cancel')}
          </Button>
        </div>
      ) : (
        <Button
          disabled={busy || !copy.releaseId}
          onClick={() => void run('preview')}
        >
          {t('legacy.setup')}
        </Button>
      )}
    </div>
  );
}
