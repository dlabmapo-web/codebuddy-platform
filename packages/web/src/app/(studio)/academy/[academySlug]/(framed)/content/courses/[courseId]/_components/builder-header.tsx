import {
  ArrowLeft,
  ChevronsDownUp,
  ChevronsUpDown,
  FileSpreadsheet,
} from 'lucide-react';
import Link from 'next/link';
import { routes } from '@/lib/routes';
import { useContentAcademySlug } from '@/components/studio/content-base-path-provider';
import { useState } from 'react';

import {
  useContentBasePath,
  useContentSurface,
} from '@/components/studio/content-base-path-provider';
import { useTranslation } from 'react-i18next';

import type { CourseBuilderState } from '../_hooks/use-course-builder';
import { VisibilityConfirmModal } from '../../../_components/visibility-confirm-modal';
import { RowVisibility } from './builder-controls';
import { ContentVisibilityControl } from './content-readiness';
import { CourseTrashDialog } from './course-trash-dialog';

export function BuilderHeader({
  builder,
  canImport,
  courseId,
}: {
  builder: CourseBuilderState;
  canImport: boolean;
  courseId: string;
}) {
  const contentPaths = useContentBasePath();
  // The console shell renders its own `BackLink` above the page heading, and it
  // knows something this one cannot: which list the operator actually arrived
  // from. Two back arrows forty pixels apart, pointing at different places, is
  // a choice nobody asked to make — so under the console the shell's wins.
  const surface = useContentSurface();
  const academySlug = useContentAcademySlug();
  const shellOwnsBack = surface === 'console';
  const { t } = useTranslation(['content', 'material-picker']);
  const [hiding, setHiding] = useState(false);
  const course = builder.tree.course;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {shellOwnsBack ? null : (
        <Link
          className="inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-sub transition-colors hover:text-ink"
          href={contentPaths.courses()}
        >
          <ArrowLeft className="size-3.5" />
          {t('builder.all_courses')}
        </Link>
      )}
      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-3">
        <p className="text-[14px] font-semibold text-sub">
          {t('builder.module_count', { count: builder.tree.modules.length })}
          {' · '}
          {t('module.lecture_count', { count: builder.lectureCount })}
        </p>
        {/*
          §4.1 — offered only to a Team Lead, and only as a convenience: every
          server call the wizard makes checks `content.import` for itself, so
          hiding this saves a Manager a dead end rather than protecting
          anything.
        */}
        {canImport && course.language !== 'WEB' && course.language !== 'ARDUINO' ? (
          <Link
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[13.5px] font-bold text-sub transition-colors hover:border-brand hover:text-brand"
            href={surface === 'academy' ? routes.academyCourseImport(academySlug, courseId) : `${contentPaths.course(courseId)}/imports/new`}
          >
            <FileSpreadsheet className="size-4" />
            {t('builder.import_excel')}
          </Link>
        ) : null}
        {/* A library course has no students to be hidden from; its flag is
            shown read-only, as it was. */}
        <RowVisibility
          busy={builder.visibilityPending(course.id)}
          editable={builder.editable && surface !== 'library'}
          effectivelyVisible={course.isVisible}
          isVisible={course.isVisible}
          onChange={(next) => {
            if (!next) {
              setHiding(true);
              return;
            }
            builder.setCourseVisible(true);
          }}
          title={course.title}
        />
        {builder.editable && course.content.exercises + (course.content.documents ?? 0) + (course.content.explanations ?? 0) > 0 ? (
          <ContentVisibilityControl builder={builder} />
        ) : null}
        {builder.editable || builder.exerciseEditable ? (
          <CourseTrashDialog
            key={course.id}
            courseTitle={course.title}
            target={builder.target}
            refreshOutline={builder.refresh}
          />
        ) : null}
        {builder.tree.modules.length > 0 ? (
          <button
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[13.5px] font-bold text-sub transition-colors hover:border-brand hover:text-brand"
            onClick={builder.toggleAll}
            type="button"
          >
            {builder.anyExpanded ? (
              <ChevronsDownUp className="size-4" />
            ) : (
              <ChevronsUpDown className="size-4" />
            )}
            {builder.anyExpanded
              ? t('outline.collapse_all')
              : t('outline.expand_all')}
          </button>
        ) : null}
      </div>
      <VisibilityConfirmModal
        affected={[
          { label: t('visibility_confirm.lectures'), value: course.content.lectures },
          { label: t('visibility_confirm.problems'), value: course.content.exercises },
          { label: t('pdf.badge'), value: course.content.documents ?? 0 },
          { label: t('material-picker:explanation.badge'), value: course.content.explanations ?? 0 },
        ]}
        itemTitle={course.title}
        kindLabel={t('row.kind_course')}
        onCancel={() => setHiding(false)}
        onConfirm={() => {
          setHiding(false);
          builder.setCourseVisible(false);
        }}
        open={hiding}
      />
    </div>
  );
}
