'use client';

import type { CourseTrashCursor, CourseTrashItem, MaterialType } from '@cove/shared';
import { displayTimeZone } from '@cove/i18n/settings';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, ChevronRight, Eye, History, Loader2, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/studio/button';
import { Modal, ModalContent, ModalTrigger, Skeleton } from '@/components/studio/primitives';
import { useLocale } from '@/i18n';
import { useErrorText } from '@/i18n/client/use-error-text';
import { orpc } from '@/lib/orpc';

import { courseTrashQueryKey } from '../_lib/course-tree';
import type { MaterialCreationKind } from '../_lib/material-creation';
import { CourseTrashDetail, CourseTrashDetailEmpty } from './course-trash-detail';

type Target = { academyId: string; courseId: string };

const materialKinds: Record<MaterialType, MaterialCreationKind> = {
  EXPLANATION: 'explanation',
  PROGRAMMING_EXERCISE: 'python',
  PDF_DOCUMENT: 'pdf',
  TURTLE_EXERCISE: 'turtle',
  WRITTEN_RESPONSE: 'written',
  MULTIPLE_CHOICE: 'multipleChoice',
  VIDEO_LESSON: 'video',
};

export function CourseTrashDialog({
  courseTitle,
  target,
  refreshOutline,
}: {
  courseTitle: string;
  target: Target;
  refreshOutline: () => Promise<unknown>;
}) {
  const { t } = useTranslation('course-trash');
  const [open, setOpen] = useState(false);

  return (
    <Modal open={open} onOpenChange={setOpen}>
      <ModalTrigger asChild>
        <Button
          className="h-9 gap-1.5 px-3 text-[13.5px] font-bold text-sub"
          type="button"
          variant="outline"
        >
          <Trash2 aria-hidden />
          {t('label')}
        </Button>
      </ModalTrigger>
      <ModalContent
        className="h-[min(88dvh,53rem)] max-h-[calc(100dvh-2rem)] max-w-[70rem] [&>div:first-child]:pr-14"
        title={t('title', { course: courseTitle })}
        description={t('description')}
      >
        <Button
          aria-label={t('close')}
          className="absolute right-3 top-3"
          onClick={() => setOpen(false)}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden />
        </Button>
        {open ? (
          <TrashContents key={`${target.academyId}/${target.courseId}`} target={target} refreshOutline={refreshOutline} onClose={() => setOpen(false)} />
        ) : null}
      </ModalContent>
    </Modal>
  );
}

function TrashContents({
  target,
  refreshOutline,
  onClose,
}: {
  target: Target;
  refreshOutline: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation(['course-trash', 'material-picker']);
  const locale = useLocale();
  const errorText = useErrorText();
  const client = useQueryClient();
  const key = courseTrashQueryKey(target.academyId, target.courseId);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previewTitleRef = useRef<HTMLHeadingElement>(null);
  const selectedButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnToListRef = useRef(false);
  const panelId = useId();
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: displayTimeZone });
  const list = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) =>
      orpc.academyCourses.listTrash(
        { ...target, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: undefined as CourseTrashCursor | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const restore = useMutation({
    mutationFn: (materialId: string | undefined) =>
      orpc.academyCourses.restoreTrash({ ...target, ...(materialId ? { materialId } : {}) }),
    onSuccess: async ({ restoredCount }, materialId) => {
      // The item that held focus can disappear. Give focus a stable home in
      // the dialog, then return to the first page rather than replaying every
      // cursor the author had loaded before the restore.
      closeRef.current?.focus({ preventScroll: true });
      if (restoredCount > 0 && (!materialId || materialId === selectedMaterialId)) setSelectedMaterialId(null);
      await Promise.all([
        client.resetQueries({ queryKey: key, exact: true }),
        restoredCount > 0 ? refreshOutline() : Promise.resolve(),
      ]);
    },
  });
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const selected = rows.find((item) => item.materialId === selectedMaterialId);
  const previewedMaterialId = selected?.materialId;
  const busy = restore.isPending;
  const result = busy ? undefined : restore.data;
  const loadMore = () => void list.fetchNextPage();

  useEffect(() => {
    if (previewedMaterialId) previewTitleRef.current?.focus({ preventScroll: true });
    else if (returnToListRef.current) {
      returnToListRef.current = false;
      const opener = selectedButtonRef.current;
      (opener?.isConnected ? opener : closeRef.current)?.focus({ preventScroll: true });
    }
  }, [previewedMaterialId]);

  const restoreButton = (item: CourseTrashItem) => (
    <Button
      aria-label={t('restore_item', { title: item.title })}
      className="shrink-0"
      disabled={busy || Boolean(item.blockedReason)}
      onClick={() => restore.mutate(item.materialId)}
      variant="outline"
      size="sm"
      type="button"
    >
      {busy && restore.variables === item.materialId ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <RotateCcw aria-hidden />}
      {t('restore')}
    </Button>
  );

  return (
    <>
      <div className="grid min-h-0 min-w-0 flex-1 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:grid-cols-[minmax(0,21.5rem)_minmax(0,1fr)]">
        <div className={`${selected ? 'hidden md:flex' : 'flex'} min-h-0 min-w-0 flex-col md:border-e md:border-border`}>
          <div className="shrink-0 border-b border-border bg-canvas px-4 py-2.5 text-[12px] font-bold text-sub">{t('items')}</div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {list.isPending ? (
              <div aria-busy="true" className="space-y-2 p-4">
                <span className="sr-only" role="status">{t('loading')}</span>
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-20 w-full" />
              </div>
            ) : list.isError && !list.data ? (
              <div role="alert" className="m-4 rounded-lg border border-danger/20 bg-danger/5 p-4">
                <p className="text-sm font-semibold text-danger">{errorText(list.error, t('load_error'))}</p>
                <Button className="mt-3" type="button" variant="outline" size="sm" onClick={() => void list.refetch()}>
                  {t('retry')}
                </Button>
              </div>
            ) : rows.length ? (
              <>
                <ul aria-label={t('items')} className="divide-y divide-border border-b border-border">
                  {rows.map((item) => (
                    <li
                      className={`border-s-2 px-3 py-3.5 sm:px-4 ${selected?.materialId === item.materialId ? 'border-s-brand bg-brand-soft/30' : 'border-s-transparent'}`}
                      key={item.materialId}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-canvas text-sub">
                          <Archive aria-hidden className="size-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="wrap-anywhere text-sm font-bold text-ink">{item.title}</p>
                          <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-[12px] text-sub">
                            <span className="wrap-anywhere">{item.moduleTitle}</span>
                            <ChevronRight aria-hidden className="size-3 shrink-0" />
                            <span className="wrap-anywhere">{item.lectureTitle}</span>
                          </p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-sub">
                            <span className={item.origin === 'ADMIN'
                              ? 'rounded-sm bg-brand-soft px-1.5 py-0.5 font-semibold text-brand'
                              : 'rounded-sm bg-canvas px-1.5 py-0.5 font-semibold text-sub'}
                            >
                              {t(item.origin === 'ADMIN' ? 'origin_admin' : 'origin_direct')}
                            </span>
                            <span>{t(`material-picker:types.${materialKinds[item.type]}.title`)}</span>
                            <time dateTime={item.deletedAt}>{dates.format(new Date(item.deletedAt))}</time>
                          </p>
                          {item.blockedReason ? (
                            <p className="mt-1 text-[12px] font-semibold text-draft">
                              {t(`blocked.${item.blockedReason}`)}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-1.5 ps-10">
                        <Button
                          aria-label={t('view_details_for', { title: item.title })}
                          aria-controls={panelId}
                          aria-current={selected?.materialId === item.materialId ? 'true' : undefined}
                          className="-ms-2 text-brand"
                          disabled={busy}
                          onClick={(event) => {
                            selectedButtonRef.current = event.currentTarget;
                            if (selected?.materialId === item.materialId) previewTitleRef.current?.focus({ preventScroll: true });
                            else setSelectedMaterialId(item.materialId);
                          }}
                          variant="ghost"
                          size="sm"
                          type="button"
                        >
                          <Eye aria-hidden />
                          {t('view_details')}
                        </Button>
                        {selected?.materialId !== item.materialId ? restoreButton(item) : null}
                      </div>
                    </li>
                  ))}
                </ul>
                {list.hasNextPage ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-4">
                    {list.isFetchNextPageError ? (
                      <p className="text-sm text-danger" role="alert">{errorText(list.error, t('load_error'))}</p>
                    ) : null}
                    <Button
                      className="ml-auto"
                      disabled={busy || list.isFetchingNextPage}
                      onClick={loadMore}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      {list.isFetchingNextPage ? t('loading') : t(list.isFetchNextPageError ? 'retry' : 'more')}
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="m-4 rounded-card border border-dashed border-border bg-canvas px-5 py-8 text-center">
                <span className="mx-auto grid size-10 place-items-center rounded-lg border border-border bg-card text-sub">
                  <History aria-hidden className="size-5" />
                </span>
                <p className="mt-3 text-[15px] font-bold text-ink">{t('empty_title')}</p>
                <p className="mt-1 text-[13px] text-sub">{t('empty_body')}</p>
              </div>
            )}
          </div>
        </div>
        <section
          aria-label={t('preview_heading')}
          className={`${selected ? 'flex' : 'hidden md:flex'} min-h-0 min-w-0 flex-col bg-canvas/65 ${selected ? '' : 'justify-center'}`}
          id={panelId}
        >
          {selected ? (
            <CourseTrashDetail
              headingRef={previewTitleRef}
              item={selected}
              key={selected.materialId}
              onBack={() => {
                returnToListRef.current = true;
                setSelectedMaterialId(null);
              }}
              restoreAction={restoreButton(selected)}
              target={target}
            />
          ) : <CourseTrashDetailEmpty />}
        </section>
      </div>
      <footer className="shrink-0 border-t border-border bg-canvas px-4 py-3 sm:px-6">
        {restore.isError ? (
          <p className="mb-2 text-sm font-semibold text-danger" role="alert">{errorText(restore.error, t('restore_error'))}</p>
        ) : null}
        <div aria-live="polite" role="status" className="text-[13px]">
          {result && result.restoredCount > 0 ? (
            <p className="mb-2 font-semibold text-success">{t('restored', { count: result.restoredCount })}</p>
          ) : null}
          {result && result.blockedCount > 0 ? (
            <p className="mb-2 font-semibold text-draft">{t('still_in_trash', { count: result.blockedCount })}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            disabled={busy || !rows.length || list.isFetchingNextPage}
            onClick={() => restore.mutate(undefined)}
            type="button"
            variant="outline"
          >
            {busy && restore.variables === undefined ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <RotateCcw aria-hidden />}
            {t('restore_all')}
          </Button>
          <Button ref={closeRef} onClick={onClose} type="button">{t('done')}</Button>
        </div>
      </footer>
    </>
  );
}
