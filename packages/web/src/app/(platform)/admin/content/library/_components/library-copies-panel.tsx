'use client';

import type { LibraryCourse } from '@cove/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Link from 'next/link';
import { Modal, ModalContent } from '@/components/studio/primitives';
import { useErrorText } from '@/i18n/client/use-error-text';
import { orpc } from '@/lib/orpc';
import { routes } from '@/lib/routes';
import { CustomizedMark } from './library-state-chip';
import { LegacyCopiesPanel } from './legacy-copies-panel';

export function LibraryCopiesPanel({
  course,
  canManage,
  onChanged,
  onClose,
}: {
  course: LibraryCourse | null;
  canManage: boolean;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation('platform-library');
  const errorText = useErrorText();
  const list = useQuery({
    queryKey: ['library-copy-report', course?.id],
    queryFn: () =>
      orpc.platformLibrarySync.linkReport({ courseId: course!.id }),
    enabled: Boolean(course),
    refetchInterval: (query) =>
      query.state.data?.copies.some(
        (copy) => copy.status === 'PENDING' || copy.status === 'RUNNING',
      )
        ? 15_000
        : false,
  });
  async function refresh() {
    await Promise.all([list.refetch({ throwOnError: true }), onChanged()]);
  }
  return (
    <Modal
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={Boolean(course)}
    >
      <ModalContent
        description={t('copies.body')}
        title={t('copies.heading', { title: course?.title ?? '' })}
      >
        <div className="max-h-[60vh] overflow-y-auto px-6 py-5">
          {list.error && <p role="alert">{errorText(list.error)}</p>}
          {list.isLoading && <p>{t('copies.loading')}</p>}
          <ul className="divide-y divide-border">
            {course &&
              list.data?.copies.map((copy) => (
                <li key={copy.courseId} className="space-y-2 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold">{copy.academyName}</p>
                      <p>{copy.title}</p>
                    </div>
                    {copy.customized && (
                      <CustomizedMark label={t('copies.customized')} />
                    )}
                  </div>
                  <p className="text-sm text-sub">
                    {copy.copiedRevision === null
                      ? t('legacy.revision_unknown')
                      : t('copies.at_revision_behind', {
                          revision: copy.copiedRevision,
                        })}{' '}
                    ·{' '}
                    {copy.status
                      ? t('legacy.processed', {
                          processed: copy.processed,
                          published: copy.published,
                        })
                      : t('legacy.disconnected')}
                  </p>
                  {copy.status && (
                    <p className="text-sm">
                      {(copy.status !== 'IDLE' || (!copy.unmatched && !copy.reviews)) && <>{t(`sync.status.${copy.status}`)} · </>}
                      {t('legacy.remaining', {
                        matches: copy.unmatched,
                        reviews: copy.reviews,
                      })}
                    </p>
                  )}
                  {copy.linked && copy.unmatched > 0 && (
                    <Link
                      className="text-brand underline"
                      href={routes.academyCourseLibraryMatches(
                        copy.academySlug,
                        copy.courseId,
                      )}
                    >
                      {t('legacy.match')}
                    </Link>
                  )}
                  {copy.linked && copy.reviews > 0 && (
                    <Link
                      className="ml-2 text-brand underline"
                      href={routes.academyCourseLibraryUpdates(
                        copy.academySlug,
                        copy.courseId,
                      )}
                    >
                      {t('legacy.decisions')}
                    </Link>
                  )}
                  {canManage && (
                    <LegacyCopiesPanel
                      course={course}
                      copy={copy}
                      onChanged={refresh}
                    />
                  )}
                </li>
              ))}
          </ul>
        </div>
      </ModalContent>
    </Modal>
  );
}
