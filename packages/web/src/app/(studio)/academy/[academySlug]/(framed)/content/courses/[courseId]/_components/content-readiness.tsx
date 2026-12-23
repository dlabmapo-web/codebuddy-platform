'use client';

import { courseHasNoVisibleContent } from '@cove/shared';
import { AlertTriangle, Eye } from 'lucide-react';

import { useContentSurface } from '@/components/studio/content-base-path-provider';
import { useTranslation } from 'react-i18next';

import type { CourseBuilderState } from '../_hooks/use-course-builder';

/**
 * The warning that ends the quiet failure.
 *
 * A published course with nothing visible inside it is dropped from the student
 * catalogue and from every class it is assigned to, rather than shown empty —
 * so without this the only signal an academy gets is a student saying they
 * cannot find their course. Deliberately silent on a *hidden* course: that is
 * an ordinary draft, and warning about drafts would teach people to look past
 * the one warning that matters.
 *
 * It carries the way out as well: a course that arrives complete is several
 * hundred rows, too many to show one eye at a time.
 */
export function ContentReadinessNotice({
  builder,
}: {
  builder: CourseBuilderState;
}) {
  const { t } = useTranslation('content');
  // A library master has no students to be unreachable to, and its course-level
  // state means "adoptable", not "live".
  const isLibrary = useContentSurface() === 'library';
  if (isLibrary) return null;
  const { course } = builder.tree;
  if (!courseHasNoVisibleContent(course)) return null;
  const hasContent =
    course.content.exercises + (course.content.documents ?? 0) + (course.content.explanations ?? 0) > 0;

  return (
    <div className="flex items-start gap-3 rounded-card border border-warning/25 bg-warning/5 px-4 py-3.5">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="text-[14.5px] font-bold text-ink">
          {t('builder.not_teachable_title')}
        </p>
        <p className="mt-0.5 text-[13.5px] leading-[1.55] text-sub">
          {builder.editable
            ? t('builder.not_teachable_body')
            : t('builder.not_teachable_body_readonly')}
        </p>
        {builder.editable && hasContent ? (
          <button
            className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[13.5px] font-bold text-sub transition-colors hover:border-brand hover:text-brand disabled:opacity-40"
            disabled={builder.setContentVisiblePending}
            onClick={builder.showAllContent}
            type="button"
          >
            <Eye className="size-4" />
            {t('builder.show_all_content')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
