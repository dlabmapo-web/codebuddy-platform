'use client';

import Link from 'next/link';
import { usePracticeTranslation } from '@/components/workspace/use-practice-translation';

import { ManualGradeSummary } from '@/components/manual/manual-grade-summary';
import { routes } from '@/lib/routes';

import { useAcademySlug } from '@/components/studio/academy-route-provider';

import type { LearnCourseOutlineResult, LearningClassContext } from '@cove/shared';
import { ArrowRight, BookOpen, Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';

import { useLayoutTranslation } from '@/i18n';
import { buttonVariants } from '@/components/studio/button';
import { Input } from '@/components/studio/primitives';
import { ResponsiveSelector } from '@/components/studio/selector';
import { useStudentPresence } from '@/lib/monitoring/student-presence';

import { useLessonToolsAhead } from '@/lib/workspace/use-load-ahead';
import { useCourseOutline } from '../_hooks/use-course-outline';
import { ModuleSection } from './module-section';

export function CourseOutline({
  academyId,
  classContext,
  courseId,
  initialOutline,
  canManage = false,
}: {
  academyId: string;
  canManage?: boolean;
  classContext: LearningClassContext;
  courseId: string;
  initialOutline: LearnCourseOutlineResult;
}) {
  const academySlug = useAcademySlug();
  const router = useRouter();
  const { t: tp } = usePracticeTranslation();
  const { t } = useLayoutTranslation('learn');
  const { t: commonT } = useLayoutTranslation('common');
  const { markActive, setOpenMaterial } = useStudentPresence();
  // No class means staff are previewing rather than learning: there is no
  // enrollment to report progress or presence against.
  const isPreview = classContext.classes.length === 0;
  useLessonToolsAhead(initialOutline, !isPreview);
  const outline = useCourseOutline({
    academyId,
    classId: classContext.classId,
    courseId,
    initialOutline,
  });

  React.useEffect(() => {
    const classId = classContext.classId;
    if (!classId) return;
    const release = setOpenMaterial({ materialId: null, courseId, classId });
    markActive();
    return release;
  }, [classContext.classId, courseId, markActive, setOpenMaterial]);

  // The lecture linked to, or come back from, is only in the DOM once its module is expanded, which
  // the hook arranges on first render — so the scroll waits for paint.
  React.useEffect(() => {
    if (!outline.arrivalLectureId) return;
    const target = document.getElementById(
      `lecture-${outline.arrivalLectureId}`,
    );
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [outline.arrivalLectureId]);

  const empty = initialOutline.modules.every((module) =>
    module.lectures.every((lecture) => lecture.exercises.length === 0 && !lecture.explanations?.length && !lecture.documents?.length && !lecture.manualMaterials?.length),
  );

  return (
    <div className="flex flex-col gap-5">
      {isPreview ? <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4"><div><span className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand">{tp('label')}</span><p className="mt-2 text-sm text-sub">{tp('notice')}</p></div>{canManage ? <Link href={routes.academyCourse(academySlug, courseId)} className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold hover:border-brand hover:text-brand">{tp('manage')}</Link> : null}</div> : null}
      {initialOutline.manualAssessment?<ManualGradeSummary grade={initialOutline.manualAssessment}/>:null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/*
         * The way back left this row for `StudioPage`'s `back` slot, above the
         * heading. What is left is the pair a reader actually uses here: how
         * far through they are, and the way to find one problem among forty.
         *
         * Progress is drawn rather than stated. "0 of 4 solved" in grey was the
         * only report of the one thing this page is measuring, and a bar says
         * at a glance what the sentence made you read.
         */}
        {isPreview || outline.progress.total === 0 ? (
          <span />
        ) : (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="tabular shrink-0 text-[13px] font-bold">
              {outline.course.language === 'WEB' ? `${outline.progress.solved} / ${outline.progress.total}` : t('outline.progress', {
                solved: outline.progress.solved,
                total: outline.progress.total,
              })}
            </span>
            <span
              aria-hidden
              className="h-1.5 w-24 overflow-hidden rounded-full bg-accent"
            >
              <span
                className="block h-full rounded-full bg-brand transition-[width] duration-300 motion-reduce:transition-none"
                style={{
                  width: `${
                    outline.progress.total > 0
                      ? Math.round(
                          (outline.progress.solved / outline.progress.total) *
                            100,
                        )
                      : 0
                  }%`,
                }}
              />
            </span>
            {outline.next ? (
              <Link
                className={buttonVariants({ size: 'sm' })}
                href={routes.academyLearnMaterial(
                  academySlug,
                  outline.next.material.id,
                  outline.next.material.type,
                  { classId: classContext.classId ?? undefined },
                )}
              >
                {t('outline.continue')}
                <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            ) : null}
          </div>
        )}

        <label className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-sub/60" />
          <Input
            className="pl-9 pr-9 placeholder:text-sub"
            onChange={(event) => outline.setQuery(event.target.value)}
            placeholder={outline.course.language === 'WEB' ? commonT('state.search_placeholder') : t('outline.search_placeholder')}
            type="search"
            value={outline.query}
          />
          {outline.query ? (
            <button
              aria-label={t('outline.search_clear')}
              className="absolute right-2.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-sub hover:text-ink"
              onClick={() => outline.setQuery('')}
              type="button"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </label>
      </div>

      {isPreview ? null : (
        <label className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
          <span className="text-[12.5px] font-semibold text-sub">
            {t('class_context.label')}
          </span>
          <div className="ml-auto min-w-52">
            <ResponsiveSelector
              align="end"
              drawerTitle={t('class_context.title')}
              label={t('class_context.label')}
              list={classContext.classes.map((item) => ({
                id: item.classId,
                name: item.name,
              }))}
              onSelect={(item) =>
              router.replace(
                `${routes.academy(academySlug)}/learn/courses/${courseId}?classId=${item.id}`,
              )
              }
              selectedId={classContext.classId}
            />
          </div>
        </label>
      )}

      {empty ? (
        <div className="flex flex-col items-center rounded-card border border-dashed border-border bg-card px-6 py-16 text-center">
          <BookOpen className="size-8 text-sub/40" />
          <h2 className="mt-3 text-[15px] font-bold">
            {t('outline.empty_title')}
          </h2>
          <p className="mt-1.5 max-w-md text-[13.5px] leading-6 text-sub">
            {t('outline.empty_body')}
          </p>
        </div>
      ) : outline.modules.length === 0 ? (
        <div className="flex flex-col items-center rounded-card border border-border bg-card px-6 py-14 text-center">
          <Search className="size-7 text-sub/40" />
          <p className="mt-3 text-[13.5px] text-sub">
            {t('outline.no_results')}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {outline.modules.map((module) => (
            <ModuleSection
              academyId={academyId}
              classId={classContext.classId!}
              expanded={outline.isExpanded(module.id)}
              key={module.id}
              module={module}
              courseLanguage={outline.course.language}
              onToggle={() => outline.toggleModule(module.id)}
              isLectureExpanded={outline.isLectureExpanded}
              onToggleLecture={outline.toggleLecture}
              requestedLectureId={outline.requestedLectureId}
            />
          ))}
        </div>
      )}
    </div>
  );
}
