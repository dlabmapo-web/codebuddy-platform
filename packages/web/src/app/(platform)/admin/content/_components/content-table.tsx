'use client';

import { AcademyCourseImportDialog } from './academy-course-import-dialog';
import type {
  ContentLens,
  ContentSortKey,
  PlatformClass,
  PlatformContentSummary,
  PlatformCourse,
} from '@cove/shared';
import { formatShortDate } from '@cove/i18n/format';
import type { ColumnDef, ColumnFiltersState } from '@tanstack/react-table';
import { Archive, Eye, EyeOff, Plus, RotateCcw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { Panel } from '@/app/(studio)/academy/[academySlug]/(framed)/_components/overview-ui/panel';
import { Button } from '@/components/studio/button';
import { ArchiveClassDialog } from '@/app/(studio)/academy/[academySlug]/(framed)/classes/_components/archive-class-dialog';
import { VisibilityConfirmModal } from '@/app/(studio)/academy/[academySlug]/(framed)/content/_components/visibility-confirm-modal';
import { DataTable } from '@/components/studio/data-table';
import { facetSelection } from '@/components/studio/data-table-state';
import { useLayoutTranslation, useLocale } from '@/i18n';
import { useErrorText } from '@/i18n/client/use-error-text';
import { orpc } from '@/lib/orpc';

import {
  ContentDeleteDialog,
  ContentRowActions,
  type ContentDeleteTarget,
} from '../../_components/content-row-actions';
import {
  countColumn,
  CoursesCell,
  StateBadge,
  TeacherCell,
} from '../../_lib/content-columns';
import {
  useContentQuery,
  useContentState,
  useContentSummaryQuery,
  type ContentPage,
} from '../../_hooks/use-platform-content';
import {
  contentDetailHref,
  lensIcons,
  lensTones,
} from '../../_lib/content-view';
import { ContentSummary } from './content-summary';
import {
  ContentRecordModal,
  type ContentRecordDraft,
} from './content-record-modal';

/**
 * Off until asked for from the Columns menu. With them the table is wider than
 * a laptop, and the row's own actions are what scrolls out of view.
 */
const courseColumnsOff = { modules: false, updated: false };

/**
 * Every academy's curriculum, in the table the rest of the product uses.
 *
 * One component for both pages, because they differ only in their columns: the
 * same search, the same academy facet, the same paging, the same row actions,
 * the same create dialog. The alternative — two tables — would give the academy
 * column two places to drift, and the rule that every Open link stays inside
 * the console is the thing that must never differ.
 *
 * ## What it can do
 *
 * Everything a manager can do to a course or a class, across every academy at
 * once: create, rename, hide or archive, delete, and open. Every write calls
 * the same `academyCourses.*` / `academyClasses.*` endpoint the customer's own
 * Team Lead calls — the console owns discovery and chrome, never a second
 * implementation of a curriculum mutation.
 *
 * Problems are deliberately absent. One is reached by opening the course that
 * holds it, exactly as a manager reaches one; the fault a problem can carry
 * arrives here as `problemsWithoutTests` on its course instead.
 *
 * ## Colour
 *
 * The users directory's rule, one level up (§2.1 of the browser redesign):
 * **hue says what a thing is, loudness says whether it is in trouble.** One
 * kind is on screen at a time, so the hue is a page property rather than a
 * per-row decoration — the rail row, the summary tile and this panel's rail all
 * take `lensTones[lens]`, and moving to Classes turns the page teal.
 *
 * Loudness stays per row and stays rare: a class with nobody teaching it, a
 * course whose problems cannot grade. Those two are what an operator opens
 * these pages to find.
 *
 * ## Where the counts live
 *
 * The summary strip is rendered here rather than by the page above, so it
 * moves with the academy facet — an operator narrowed to one academy is shown
 * that academy's content, not the platform's. It is the contract
 * `UserComposition` establishes, and the reason that component sits inside
 * `UserTable` too.
 */
export function ContentTable({
  initialData,
  initialKey,
  initialSummary,
  initialSummaryKey,
  lens,
  canCopyToLibrary = false,
}: {
  initialData: ContentPage | null;
  initialKey: string;
  /** Null when the server's summary call failed; the client refetches it. */
  initialSummary: PlatformContentSummary | null;
  initialSummaryKey: string;
  lens: ContentLens;
  canCopyToLibrary?: boolean;
}) {
  const { t } = useTranslation('platform-content');
  const { t: libraryT } = useTranslation('platform-library');
  const [copySource, setCopySource] = React.useState<PlatformCourse | null>(null);
  const { t: platform } = useTranslation('platform');
  const { t: coursesT } = useLayoutTranslation('courses');
  const { t: classesT } = useLayoutTranslation('classes');
  const errorText = useErrorText();
  const locale = useLocale();
  const router = useRouter();

  // `path` is this table's own address, handed to every Open link as `from`
  // so the detail page's Back returns here rather than to the academy's index.
  const { query, path, change } = useContentState(lens);
  const result = useContentQuery(lens, query, initialData, initialKey);
  const summaryResult = useContentSummaryQuery(
    query.academyIds,
    initialSummary,
    initialSummaryKey,
  );
  const page = result.data;

  /**
   * Back to the top when the rows underneath are replaced wholesale.
   *
   * Switching type or turning a page swaps every row on screen. Left where they
   * were, the operator is halfway down a table they have not seen the top of —
   * the summary strip, the toolbar and the header row are all above them, and
   * the page reads as though it did nothing. Narrowing a filter is deliberately
   * not in here: that keeps the same question on screen and answers it.
   *
   * Skipped on first paint, so a deep link that the browser restores a scroll
   * position for is left alone.
   */
  const scrollKey = `${lens}:${query.page}`;
  const lastScrollKey = React.useRef(scrollKey);
  React.useEffect(() => {
    if (lastScrollKey.current === scrollKey) return;
    lastScrollKey.current = scrollKey;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [scrollKey]);

  const [deleteState, setDeleteState] = React.useState<{
    academyId: string;
    target: ContentDeleteTarget;
  } | null>(null);
  const [draft, setDraft] = React.useState<ContentRecordDraft | null>(null);
  const [courseToHide, setCourseToHide] = React.useState<PlatformCourse | null>(
    null,
  );
  const [classToArchive, setClassToArchive] =
    React.useState<PlatformClass | null>(null);
  const [statusPending, setStatusPending] = React.useState<string | null>(null);
  const [statusError, setStatusError] = React.useState<{
    kind: 'course' | 'class' | 'problem';
    error: unknown;
  } | null>(null);

  /**
   * Both caches, after any write.
   *
   * `refetch` for the rows this table holds, `router.refresh()` because the
   * server rendered the first page and the academy pages read the same records
   * on their own next visit. The summary is refetched explicitly: deleting a
   * class has to move the number in the strip above, and that is a different
   * query key.
   */
  const refresh = React.useCallback(() => {
    void result.refetch();
    void summaryResult.refetch();
    router.refresh();
  }, [result, router, summaryResult]);

  const setCourseVisibility = React.useCallback(
    async (course: PlatformCourse, isVisible: boolean) => {
      setStatusPending(`course:${course.id}`);
      setStatusError(null);
      try {
        await orpc.academyCourses.setVisibility({
          academyId: course.academyId,
          courseId: course.id,
          isVisible,
        });
        setCourseToHide(null);
        refresh();
      } catch (error) {
        setStatusError({ kind: 'course', error });
      } finally {
        setStatusPending(null);
      }
    },
    [refresh],
  );

  const setClassStatus = React.useCallback(
    async (record: PlatformClass, status: 'ACTIVE' | 'ARCHIVED') => {
      setStatusPending(`class:${record.id}`);
      setStatusError(null);
      try {
        await orpc.academyClasses.setStatus({
          academyId: record.academyId,
          classId: record.id,
          status,
        });
        setClassToArchive(null);
        refresh();
      } catch (error) {
        setStatusError({ kind: 'class', error });
      } finally {
        setStatusPending(null);
      }
    },
    [refresh],
  );

  const columns = React.useMemo(() => {
    const updatedColumn = <T extends { updatedAt: string }>(
      size: number,
    ): ColumnDef<T> => ({
      id: 'updated',
      header: t('table.updated'),
      size,
      // The first column to go when the table runs out of room. It dates a row
      // rather than identifying one, and the columns the operator came for —
      // the name, the academy, the counts — keep their width instead.
      meta: { className: 'max-2xl:hidden', hideable: true },
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-[13.5px] text-sub">
          {formatShortDate(row.original.updatedAt, locale)}
        </span>
      ),
    });

    if (lens === 'courses') {
      return [
        {
          // The one unsized column, so it absorbs the slack and truncates.
          // `layout="fixed"` requires every other column to declare a width,
          // and this one is never hidden — a table of rows you cannot name is
          // not a shorter table, it is a broken one.
          id: 'title',
          header: t('table.course'),
          enableHiding: false,
          cell: ({ row }) => (
            <TitleCell
              subtitle={row.original.description}
              title={row.original.title}
            />
          ),
        },
        academyColumn<PlatformCourse>(t('table.academy')),
        {
          id: 'visibility',
          header: t('table.visibility'),
          enableSorting: false,
          size: 104,
          meta: { hideable: true },
          cell: ({ row }) => (
            <StateBadge
              label={
                row.original.isVisible ? t('table.published') : t('table.draft')
              }
              on={row.original.isVisible}
            />
          ),
        },
        // Four measurements rather than the one mono string this table used to
        // print. "4 modules · 31 problems" dropped lectures entirely and could
        // not be compared down the column, which is the only thing a count is
        // on a table for.
        countColumn<PlatformCourse>(
          'classes',
          t('table.classes'),
          (row) => row.classCount,
          'none',
          104,
          true,
        ),
        countColumn<PlatformCourse>(
          'modules',
          t('table.modules'),
          (row) => row.moduleCount,
          'none',
          104,
          true,
        ),
        countColumn<PlatformCourse>(
          'lectures',
          t('table.lectures'),
          (row) => row.lectureCount,
          'none',
          104,
        ),
        countColumn<PlatformCourse>(
          'problems',
          t('table.problems'),
          (row) => row.exerciseCount,
          'none',
          104,
        ),
        // Beside the count it qualifies, so the pair reads as one sentence:
        // "31 problems, 4 of which cannot grade". This is where the console
        // acts on the summary strip's `cannot grade` number now that there is
        // no page of problems to open.
        countColumn<PlatformCourse>(
          'untested',
          t('table.cannot_grade'),
          (row) => row.problemsWithoutTests,
          'above-zero',
          92,
        ),
        // Off to begin with, so it has no breakpoint: the menu alone decides.
        { ...updatedColumn<PlatformCourse>(88), meta: { hideable: true } },
        {
          id: 'actions',
          header: '',
          enableHiding: false,
          enableSorting: false,
          size: 96,
          cell: ({ row }) => (
            <ContentRowActions
              deleteLabel={platform('content_panel.delete_course')}
              href={contentDetailHref.course(row.original, path)}
              label={row.original.title}
              copyAction={canCopyToLibrary ? {
                label: libraryT('import.action'),
                onSelect: () => setCopySource(row.original),
              } : undefined}
              onRename={() =>
                setDraft({
                  mode: 'edit',
                  academyId: row.original.academyId,
                  id: row.original.id,
                  title: row.original.title,
                  description: row.original.description,
                  updatedAt: row.original.updatedAt,
                })
              }
              onDelete={() =>
                setDeleteState({
                  academyId: row.original.academyId,
                  target: {
                    kind: 'course',
                    id: row.original.id,
                    label: row.original.title,
                  },
                })
              }
              statusAction={{
                disabled: Boolean(statusPending),
                icon: row.original.isVisible ? EyeOff : Eye,
                label: row.original.isVisible
                  ? coursesT('hide')
                  : coursesT('show'),
                onSelect: () => {
                  // Hiding cascades to everything under the course, so it
                  // confirms. Showing is reversible and applies at once.
                  if (row.original.isVisible) {
                    setStatusError(null);
                    setCourseToHide(row.original);
                    return;
                  }
                  void setCourseVisibility(row.original, true);
                },
              }}
            />
          ),
        },
      ] as ColumnDef<PlatformCourse>[];
    }

    return [
      {
        id: 'name',
        header: t('table.class'),
        enableHiding: false,
        // The one unsized column, so it takes what the others leave: the name
        // is how operators tell one class from another, and the widths beside
        // it stay small enough that the row menu needs no sideways scroll.
        cell: ({ row }) => (
          <TitleCell
            subtitle={row.original.description}
            title={row.original.name}
          />
        ),
      },
      academyColumn<PlatformClass>(t('table.academy')),
      {
        id: 'status',
        header: t('table.status'),
        enableSorting: false,
        size: 104,
        meta: { hideable: true },
        cell: ({ row }) => (
          <StateBadge
            label={t(`table.class_status.${row.original.status}`)}
            on={row.original.status === 'ACTIVE'}
          />
        ),
      },
      {
        id: 'courses',
        header: t('table.assigned_courses'),
        enableSorting: false,
        size: 156,
        meta: { hideable: true },
        cell: ({ row }) => <CoursesCell courses={row.original.courses} />,
      },
      {
        id: 'teacher',
        header: t('table.teacher'),
        enableSorting: false,
        size: 136,
        meta: { hideable: true },
        cell: ({ row }) => (
          <TeacherCell
            avatarUrl={row.original.teacherAvatarUrl}
            name={row.original.teacherName}
          />
        ),
      },
      countColumn<PlatformClass>(
        'students',
        t('table.students'),
        (row) => row.studentCount,
        'none',
        116,
        true,
      ),
      updatedColumn<PlatformClass>(88),
      {
        id: 'actions',
        header: '',
        enableHiding: false,
        enableSorting: false,
        size: 56,
        cell: ({ row }) => (
          <ContentRowActions
            deleteLabel={platform('content_panel.delete_class')}
            openInMenu
            href={contentDetailHref.class(row.original, path)}
            label={row.original.name}
            onRename={() =>
              setDraft({
                mode: 'edit',
                academyId: row.original.academyId,
                id: row.original.id,
                title: row.original.name,
                description: row.original.description,
                updatedAt: row.original.updatedAt,
              })
            }
            onDelete={() =>
              setDeleteState({
                academyId: row.original.academyId,
                target: {
                  kind: 'class',
                  id: row.original.id,
                  label: row.original.name,
                },
              })
            }
            statusAction={{
              disabled: Boolean(statusPending),
              icon: row.original.status === 'ARCHIVED' ? RotateCcw : Archive,
              label:
                row.original.status === 'ARCHIVED'
                  ? classesT('restore')
                  : classesT('archive'),
              onSelect: () => {
                if (row.original.status === 'ARCHIVED') {
                  void setClassStatus(row.original, 'ACTIVE');
                  return;
                }
                setStatusError(null);
                setClassToArchive(row.original);
              },
            }}
          />
        ),
      },
    ] as ColumnDef<PlatformClass>[];
  }, [
    classesT,
    coursesT,
    canCopyToLibrary,
    libraryT,
    lens,
    locale,
    path,
    platform,
    setClassStatus,
    setCourseVisibility,
    statusPending,
    t,
  ]);

  const facets = React.useMemo(
    () => [
      {
        columnId: 'academy',
        title: t('table.academy'),
        options: (page?.academyOptions ?? []).map((academy) => ({
          label: academy.name,
          value: academy.id,
        })),
      },
    ],
    [page?.academyOptions, t],
  );

  const columnFilters = React.useMemo<ColumnFiltersState>(
    () =>
      query.academyIds?.length
        ? [{ id: 'academy', value: query.academyIds }]
        : [],
    [query.academyIds],
  );

  const rowCount = page?.total ?? 0;

  /**
   * The single academy the facet is narrowed to, if it is narrowed to one.
   *
   * Read from the same `academyOptions` the facet is built from, so the chip
   * and the summary strip can never name the academy differently. Two or more
   * selected leaves it null: the strip then counts the academies rather than
   * listing them, which is what "across 3 academies" is for.
   */
  const scopedAcademy =
    query.academyIds?.length === 1
      ? (page?.academyOptions.find(
          (option) => option.id === query.academyIds?.[0],
        ) ?? null)
      : null;

  const sortColumnId = sortColumnIdOf(query.sort, lens);

  /**
   * The whole row opens the editor, as it does on the users directory.
   *
   * The arrow in the actions cell stays: a row that is only clickable in its
   * middle is undiscoverable, and a keyboard reader needs a real link. This is
   * the shortcut for the mouse, not the only way in.
   */
  const openRow = React.useCallback(
    (row: PlatformCourse | PlatformClass) => {
      router.push(
        lens === 'courses'
          ? contentDetailHref.course(row as PlatformCourse, path)
          : contentDetailHref.class(row as PlatformClass, path),
      );
    },
    [lens, path, router],
  );

  // A failure that has no dialog to live in. The two that do — hiding a course,
  // archiving a class — show it inside the modal that asked for the action, so
  // this reports only what is left: a failed Show, Restore, or problem toggle.
  const looseError =
    statusError && !courseToHide && !classToArchive
      ? errorText(
          statusError.error,
          statusError.kind === 'class'
            ? classesT('archive_dialog.failed')
            : coursesT('visibility_change_failed'),
        )
      : null;

  return (
    <div className="grid grid-cols-1 gap-5">
      {summaryResult.data ? (
        <ContentSummary
          academy={scopedAcademy}
          active={lens}
          summary={summaryResult.data}
        />
      ) : null}

      <Panel
        icon={lensIcons[lens]}
        // A string, so a filter that matches nothing still states "0". As a
        // number, zero is falsy and the pill vanishes exactly when the
        // operator most needs to be told the count is real.
        meta={String(rowCount)}
        title={t(`lens.${lens}`)}
        tone={lensTones[lens]}
      >
        {/* Above the table, not below it. A row action fails at the top of a
            page of twenty-five rows, and a message under the last one is off
            screen at the moment it is needed. */}
        {looseError ? (
          <p
            className="mx-4 mt-4 rounded-lg border border-danger/25 bg-danger/5 px-3.5 py-2.5 text-[13px] font-semibold text-danger"
            role="alert"
          >
            {looseError}
          </p>
        ) : null}
        <DataTable
          className="p-4"
          columns={columns as ColumnDef<never>[]}
          data={(page?.rows ?? []) as never[]}
          emptyMessage={t('table.empty')}
          facets={facets}
          frameless
          initialColumnVisibility={lens === 'courses' ? courseColumnsOff : undefined}
          layout="fixed"
          loadingLabel={t('table.loading')}
          manual={{
            pageIndex: query.page - 1,
            pageCount: Math.max(1, Math.ceil(rowCount / query.pageSize)),
            rowCount,
            sorting: [{ id: sortColumnId, desc: query.direction === 'desc' }],
            globalFilter: query.query ?? '',
            columnFilters,
            pending: result.isFetching,
            onPageIndexChange: (pageIndex) => change({ page: pageIndex + 1 }),
            onSortingChange: (sorting) => {
              const next = sorting[0];
              change(
                next
                  ? {
                      sort: sortKeyOf(next.id),
                      direction: next.desc ? 'desc' : 'asc',
                    }
                  : { sort: 'updatedAt', direction: 'desc' },
              );
            },
            onGlobalFilterChange: (value) => change({ query: value }),
            onColumnFiltersChange: (filters) =>
              change({ academyIds: facetSelection(filters, 'academy') }),
          }}
          // Cast to match the `never` the columns and rows are widened to
          // above: the table is told one row shape per lens by `lens`, and
          // carrying a discriminant in the payload as well would be the same
          // decision made twice.
          onRowClick={openRow as (row: never) => void}
          searchPlaceholder={t(`table.search_${lens}`)}
          // The operator decides which columns this table is for. Courses alone
          // offers eight, and which four matter depends on whether they are
          // auditing curriculum size or chasing a delivery question.
          showColumnVisibility
          // Where the studio puts it, so a manager and an operator reach for
          // the same corner. The lens chip that used to sit in this toolbar is
          // gone: Courses and Classes are rail rows now, and a second control
          // for the same move dressed as a filter was the thing that made this
          // page read as one screen with a hidden switch.
          toolbarActions={
            <Button onClick={() => setDraft({ mode: 'create' })}>
              <Plus />
              {lens === 'courses'
                ? coursesT('new_course')
                : classesT('new_class')}
            </Button>
          }
        />
      </Panel>

      <ContentRecordModal
        academies={page?.academyOptions ?? []}
        draft={draft}
        from={path}
        kind={lens}
        // The facet has already answered "which academy" when it holds exactly
        // one. Asking again is the form charging the operator for the filter
        // they set.
        lockedAcademyId={
          query.academyIds?.length === 1 ? query.academyIds[0] : null
        }
        onClose={() => setDraft(null)}
        onSaved={() => {
          setDraft(null);
          refresh();
        }}
      />

      {copySource ? (
        <AcademyCourseImportDialog source={copySource} onClose={() => setCopySource(null)} />
      ) : null}
      <ContentDeleteDialog
        academyId={deleteState?.academyId ?? null}
        onClose={() => setDeleteState(null)}
        onDone={() => {
          setDeleteState(null);
          refresh();
        }}
        target={deleteState?.target ?? null}
      />

      <VisibilityConfirmModal
        affected={
          courseToHide
            ? [
                {
                  label: coursesT('column.modules'),
                  value: courseToHide.moduleCount,
                },
                {
                  label: coursesT('column.lectures'),
                  value: courseToHide.lectureCount,
                },
                {
                  label: coursesT('column.exercises'),
                  value: courseToHide.exerciseCount,
                },
              ]
            : []
        }
        error={
          statusError?.kind === 'course'
            ? errorText(statusError.error, coursesT('visibility_change_failed'))
            : null
        }
        itemTitle={courseToHide?.title ?? ''}
        kindLabel={coursesT('kind_course')}
        onCancel={() => {
          if (!statusPending) setCourseToHide(null);
        }}
        onConfirm={() => {
          if (courseToHide) void setCourseVisibility(courseToHide, false);
        }}
        open={Boolean(courseToHide)}
        pending={Boolean(
          courseToHide && statusPending === `course:${courseToHide.id}`,
        )}
      />

      {classToArchive ? (
        <ArchiveClassDialog
          courseCount={classToArchive.courseCount}
          error={
            statusError?.kind === 'class'
              ? errorText(statusError.error, classesT('archive_dialog.failed'))
              : null
          }
          name={classToArchive.name}
          onCancel={() => {
            if (!statusPending) setClassToArchive(null);
          }}
          onConfirm={() => void setClassStatus(classToArchive, 'ARCHIVED')}
          pending={statusPending === `class:${classToArchive.id}`}
          studentCount={classToArchive.studentCount}
        />
      ) : null}
    </div>
  );
}

/**
 * The two names a sort has, and the map between them.
 *
 * TanStack knows a sort by column id; the contract knows it by key. Most agree,
 * two do not — the name column is `name` on classes and `title` elsewhere, and
 * the date column is `updated` against `updatedAt`. Written out in both
 * directions rather than inferred, because getting it wrong in the read
 * direction is silent: the request sorts correctly and the header shows no
 * arrow, so the table looks like it ignored the click.
 */
const sortKeyByColumnId: Record<string, ContentSortKey> = {
  title: 'title',
  name: 'title',
  updated: 'updatedAt',
  classes: 'classes',
  modules: 'modules',
  students: 'students',
};

/**
 * A column id as the contract's sort key.
 *
 * Anything unrecognised falls back rather than being forwarded: the value
 * reaches an `orderBy`, and the allowlist that guards it lives in the contract.
 */
function sortKeyOf(columnId: string): ContentSortKey {
  return sortKeyByColumnId[columnId] ?? 'updatedAt';
}

/** The column a sort key points at, for the lens on screen. */
function sortColumnIdOf(sort: ContentSortKey, lens: ContentLens): string {
  if (sort === 'updatedAt') return 'updated';
  if (sort === 'title') return lens === 'classes' ? 'name' : 'title';
  return sort;
}

type AcademyRow = { academyName: string; academySlug: string };

/**
 * Which academy a row belongs to.
 *
 * The same shape on all three lenses, because on this surface "which academy"
 * is the first thing an operator reads. The slug is their handle for one, as
 * it is on the academies table — mono, so the column scans as one shape.
 */
function academyColumn<T extends AcademyRow>(header: string): ColumnDef<T> {
  return {
    id: 'academy',
    header,
    enableSorting: false,
    size: 156,
    meta: { hideable: true },
    cell: ({ row }) => (
      <div className="min-w-0">
        <span className="block truncate text-[13.5px] font-semibold text-ink">
          {row.original.academyName}
        </span>
        <span className="block truncate font-mono text-[12px] text-sub">
          /{row.original.academySlug}
        </span>
      </div>
    ),
  };
}

/**
 * A row's name, over whatever one line best identifies it.
 *
 * The lifecycle state used to live here as a tinted line. It is a column of its
 * own now — a `StateBadge`, the same one the academy detail page uses for the
 * same fact — which is what lets it be compared down the table and hidden by an
 * operator who does not need it. What sits under the name instead is the
 * academy's own description: already on the wire, previously rendered nowhere,
 * and the thing that tells two courses called "Python" apart.
 */
function TitleCell({ subtitle, title }: { subtitle?: string; title: string }) {
  return (
    <div className="min-w-0">
      <span className="block truncate text-[14px] font-bold text-ink">
        {title}
      </span>
      {subtitle?.trim() ? (
        <span className="block truncate text-[12px] text-sub">{subtitle}</span>
      ) : null}
    </div>
  );
}
