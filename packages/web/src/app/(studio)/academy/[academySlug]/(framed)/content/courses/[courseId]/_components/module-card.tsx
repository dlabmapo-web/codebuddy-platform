import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';

import { useContentSurface } from '@/components/studio/content-base-path-provider';
import { useTranslation } from 'react-i18next';
import { useLayoutTranslation } from '@/i18n';
import { VisibilityConfirmModal } from '../../../_components/visibility-confirm-modal';

import type { CourseBuilderState } from '../_hooks/use-course-builder';
import type { CourseModule } from '../_lib/course-tree';
import { LibraryVisibilityButton } from './library-visibility';
import { ArchivedBadge, RowVisibility } from './builder-controls';
import { DragHandle, DropIndicator, useOutlineRowDnd } from './builder-dnd';
import { DeleteModal } from './delete-modal';
import { MoveModal } from './move-modal';
import { AddTestButton } from './test-builder';
import { LectureRow } from './lecture-row';
import { RenameModal } from './rename-modal';
import { RowMenu } from './row-menu';

export function ModuleCard({
  builder,
  courseModule,
  exercisePath,
}: {
  builder: CourseBuilderState;
  courseModule: CourseModule;
  exercisePath: (lectureId: string, materialId: string) => string;
}) {
  const { t } = useTranslation(['content', 'common', 'material-picker']);
  const visibilityIsReal = useContentSurface() !== 'library';
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [moving, setMoving] = useState(false);
  const siblings = builder.tree.modules;
  const moduleIndex = siblings.findIndex((item) => item.id === courseModule.id);
  const addingLecture = builder.lectureModuleId === courseModule.id;
  const effectivelyVisible =
    (builder.tree.visibility?.master || builder.tree.course.isVisible) && courseModule.isVisible;
  const explanationCount = courseModule.lectures.reduce((total, lecture) => total + lecture.materials.filter(m => m.type === 'EXPLANATION').length, 0);
  const documentCount = courseModule.lectures.reduce(
    (total, lecture) => total + lecture.materials.filter((m) => m.type === 'PDF_DOCUMENT').length,
    0,
  );
  const exerciseCount = courseModule.lectures.reduce(
    (total, lecture) => total + lecture.materials.filter((m) => m.type !== 'PDF_DOCUMENT' && m.type !== 'EXPLANATION').length,
    0,
  );

  const open = !builder.isCollapsed(courseModule.id);
  // Removed by head office and kept for student work: shown, never published again.
  const archived = builder.isArchived(courseModule.id);
  // A chapter header takes a dragged chapter beside it and a dragged lecture
  // into its list, which is how a lecture reaches a collapsed or empty chapter.
  const { dropEdge, handle, isDragging, setNodeRef } = useOutlineRowDnd({
    canDrag: builder.editable && !builder.movePending && siblings.length > 1,
    canDrop: builder.editable && !builder.movePending,
    item: { kind: 'module', id: courseModule.id, title: courseModule.title },
    target: {
      row: { kind: 'module', id: courseModule.id },
      container: archived ? undefined : { accepts: 'lecture', parentId: courseModule.id },
    },
  });

  return (
    <Collapsible.Root
      asChild
      onOpenChange={() => builder.toggleCollapsed(courseModule.id)}
      open={open}
    >
    <article
      className={`overflow-hidden rounded-card border border-border bg-card ${
        isDragging ? 'opacity-40' : ''
      }`}
    >
      {/* The module header is tinted so it reads as the group it owns, never as
          a sibling of the lecture rows beneath it. */}
      <header
        className="relative flex items-center gap-2.5 border-b border-border bg-canvas px-4 py-3.5"
        ref={setNodeRef}
      >
        <DropIndicator edge={dropEdge} />
        <DragHandle className="-ml-2 -mr-1.5" handle={handle} />
        <Collapsible.Trigger asChild>
          <button
            aria-label={t('outline.toggle', { title: courseModule.title })}
            className="grid size-7 shrink-0 place-items-center rounded-md text-sub transition-colors hover:bg-card hover:text-ink"
            type="button"
          >
            <ChevronRight
              className={`size-4 transition-transform duration-200 ${
                open ? 'rotate-90' : ''
              }`}
            />
          </button>
        </Collapsible.Trigger>
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-brand font-mono text-[14px] font-bold tabular-nums text-on-brand">
          {courseModule.position}
        </span>
        <div
          className={`min-w-0 flex-1 ${effectivelyVisible ? '' : 'opacity-55'}`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <p className="truncate text-[16.5px] font-bold tracking-[-0.01em]">
              {courseModule.title}
            </p>
            {builder.isArchivedRoot(courseModule.id) ? <ArchivedBadge /> : null}
          </div>
          <p className="text-[13px] text-sub">
            {t('module.lecture_count', {
              count: courseModule.lectures.length,
            })}
            {explanationCount > 0 ? <span className="text-xs text-sub">{' · '}{t('material-picker:explanation.count', { count: explanationCount })}</span> : null}
            {exerciseCount > 0 ? (
              <span className="text-sub">
                {' · '}
                {t('lecture.exercise_count', { count: exerciseCount })}
              </span>
            ) : null}
          </p>
        </div>
        {builder.tree.visibility?.rows[courseModule.id] ? (
            <LibraryVisibilityButton builder={builder} row={courseModule} effective={effectivelyVisible} />
          ) : visibilityIsReal ? (
          <RowVisibility
            busy={builder.visibilityPending(courseModule.id)}
            editable={builder.editable && !archived}
            effectivelyVisible={effectivelyVisible}
            isVisible={courseModule.isVisible}
            onChange={(next) => {
              if (!next) {
                setHiding(true);
                return;
              }
              builder.setModuleVisible(courseModule.id, true);
            }}
            title={courseModule.title}
          />
        ) : null}
        {builder.editable ? (
          <RowMenu
            kindLabel={t('row.kind_module')}
            label={courseModule.title}
            onDelete={() => setDeleting(true)}
            onMove={siblings.length > 1 ? () => setMoving(true) : undefined}
            onRename={() => setRenaming(true)}
            tone="strong"
          />
        ) : null}
      </header>

      <Collapsible.Content className="cove-collapse">
      <ul className="divide-y divide-border">
        {courseModule.lectures.map((lecture) => (
          <LectureRow
            builder={builder}
            exercisePath={exercisePath}
            key={lecture.id}
            lecture={lecture}
            moduleId={courseModule.id}
            moduleNumber={courseModule.position}
            parentEffectivelyVisible={effectivelyVisible}
          />
        ))}
      </ul>

      {builder.editable && !archived ? (
        addingLecture ? (
          <form
            className="flex flex-wrap gap-2 border-t border-border bg-canvas p-3"
            onSubmit={(event) => {
              event.preventDefault();
              builder.createLecture();
            }}
          >
            <input
              autoFocus
              className="h-11 min-w-40 flex-1 rounded-lg border border-border bg-card px-3 text-[15px] outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/20"
              maxLength={200}
              onChange={(event) => builder.setLectureTitle(event.target.value)}
              placeholder={t('lecture.title_placeholder')}
              value={builder.lectureTitle}
            />
            <button
              className="h-11 rounded-lg bg-brand px-4 text-[14px] font-bold text-on-brand transition-colors hover:bg-brand-deep disabled:opacity-40"
              disabled={
                builder.createLecturePending || !builder.lectureTitle.trim()
              }
              type="submit"
            >
              {t('lecture.add')}
            </button>
            <AddTestButton builder={builder} moduleId={courseModule.id} title={builder.lectureTitle} />
            <button
              className="h-11 px-2 text-[14.5px] font-semibold text-sub transition-colors hover:text-ink"
              onClick={builder.cancelLecture}
              type="button"
            >
              {t('common:action.cancel')}
            </button>
          </form>
        ) : (
          <button
            className="flex w-full items-center gap-1.5 border-t border-border px-4 py-3 text-[14px] font-bold text-brand transition-colors hover:bg-brand-soft/50"
            onClick={() => builder.startLecture(courseModule.id)}
            type="button"
          >
            <Plus className="size-3.5" />
            {t('lecture.add')}
          </button>
        )
      ) : null}
      </Collapsible.Content>

      {renaming ? (
        <RenameModal
          kind="module"
          onCancel={() => setRenaming(false)}
          onSave={(title) => {
            setRenaming(false);
            builder.renameModule(courseModule.id, title);
          }}
          open
          value={courseModule.title}
        />
      ) : null}
      <MoveModal
        currentIndex={moduleIndex}
        kind="module"
        onCancel={() => setMoving(false)}
        onMove={(toIndex) => {
          setMoving(false);
          builder.moveModule(courseModule.id, toIndex);
        }}
        open={moving}
        siblings={siblings.map((item) => ({
          id: item.id,
          isVisible: item.isVisible,
          title: item.title,
        }))}
      />
      <DeleteModal
        cascade={{
          exercises: exerciseCount,
          documents: documentCount, explanations: explanationCount,
          lectures: courseModule.lectures.length,
        }}
        itemTitle={courseModule.title}
        kind="module"
        onCancel={() => setDeleting(false)}
        impact={{ ...builder.target, target: { kind: 'module', id: courseModule.id } }}
        onConfirm={() => builder.deleteModule(courseModule.id)}
        open={deleting}
      />
      <VisibilityConfirmModal
        affected={[
          {
            label: t('visibility_confirm.lectures'),
            value: courseModule.lectures.length,
          },
          {
            label: t('visibility_confirm.problems'),
            value: exerciseCount,
          },
          { label: t('pdf.badge'), value: documentCount },
          { label: t('material-picker:explanation.badge'), value: explanationCount },
        ]}
        itemTitle={courseModule.title}
        kindLabel={t('row.kind_module')}
        onCancel={() => setHiding(false)}
        onConfirm={() => {
          setHiding(false);
          builder.setModuleVisible(courseModule.id, false);
        }}
        open={hiding}
      />
    </article>
    </Collapsible.Root>
  );
}
