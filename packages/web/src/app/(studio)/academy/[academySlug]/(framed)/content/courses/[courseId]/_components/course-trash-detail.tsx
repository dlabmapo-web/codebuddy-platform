'use client';

import type { CourseTrashItem } from '@cove/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, Eye, FileText, LockKeyhole } from 'lucide-react';
import { createElement, Fragment, useMemo, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/studio/button';
import { Skeleton } from '@/components/studio/primitives';
import { orpc } from '@/lib/orpc';

import { courseTrashQueryKey } from '../_lib/course-tree';

const previewTags = new Set(['p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'sub', 'sup', 'code', 'pre', 'kbd', 'ul', 'ol', 'li',
  'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td']);
const textWrappers = new Set(['a', 'article', 'main', 'section', 'center', 'font', 'figure', 'figcaption']);

function readPreviewProse(content: string): ReactNode[] {
  if (typeof document === 'undefined') return [];
  // Template contents are inert and are never mounted. Copy only recognized
  // prose as React nodes, not attributes or raw HTML from the saved material.
  const template = document.createElement('template');
  template.innerHTML = content;
  function render(node: Node, key: number): ReactNode {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const source = node as HTMLElement;
    if (source.namespaceURI !== 'http://www.w3.org/1999/xhtml') return null;
    const tag = source.localName;
    if (tag === 'img') return source.getAttribute('alt');
    if (tag === 'br' || tag === 'hr') return createElement(tag, { key });
    if (textWrappers.has(tag)) return createElement(Fragment, { key }, Array.from(source.childNodes, render));
    if (!previewTags.has(tag)) return null;
    const span = (name: string) => {
      const value = Number(source.getAttribute(name));
      return Number.isInteger(value) && value >= 1 && value <= 100 ? value : undefined;
    };
    const props = tag === 'td' || tag === 'th' ? { key, colSpan: span('colspan'), rowSpan: span('rowspan') } : { key };
    return createElement(tag, props, Array.from(source.childNodes, render));
  }
  return Array.from(template.content.childNodes, render);
}

function PreviewProse({ content }: { content: string }) {
  const nodes = useMemo(() => readPreviewProse(content), [content]);
  if (!nodes.some(Boolean)) return null;
  return (
    <div
      className="min-w-0 overflow-x-auto wrap-anywhere whitespace-pre-line text-sm leading-relaxed text-ink [&_blockquote]:border-s-2 [&_blockquote]:border-border [&_blockquote]:ps-3 [&_h1]:font-bold [&_h2]:font-bold [&_h3]:font-bold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:ps-5 [&_p+p]:mt-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-canvas [&_pre]:p-3 [&_pre]:whitespace-pre [&_table]:w-full [&_td]:border [&_td]:border-border [&_td]:p-2 [&_th]:border [&_th]:border-border [&_th]:bg-canvas [&_th]:p-2 [&_ul]:list-disc [&_ul]:ps-5"
    >
      {nodes}
    </div>
  );
}

function PreviewSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2.5">
      <h3 className="text-[13px] font-bold text-ink">{title}</h3>
      {children}
    </section>
  );
}

function CodePreview({ label, text }: { label: string; text: string }) {
  return (
    <pre
      aria-label={label}
      className="max-h-80 min-w-0 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border border-border bg-canvas px-3.5 py-3 font-mono text-[13px] leading-relaxed text-ink focus-visible:outline-2 focus-visible:outline-brand"
      tabIndex={0}
    >
      <code>{text}</code>
    </pre>
  );
}

export function CourseTrashDetailEmpty() {
  const { t } = useTranslation('course-trash');
  return (
    <div className="grid min-h-0 place-items-center px-7 py-10 text-center">
      <div className="max-w-72">
        <span className="mx-auto grid size-11 place-items-center rounded-xl border border-border bg-card text-brand">
          <Eye aria-hidden className="size-5" />
        </span>
        <p className="mt-4 text-[15px] font-bold text-ink">{t('preview_empty_title')}</p>
        <p className="mt-1 text-sm leading-relaxed text-sub">{t('preview_empty_body')}</p>
      </div>
    </div>
  );
}

export function CourseTrashDetail({
  item,
  target,
  headingRef,
  onBack,
  restoreAction,
}: {
  item: CourseTrashItem;
  target: { academyId: string; courseId: string };
  headingRef: Ref<HTMLHeadingElement>;
  onBack: () => void;
  restoreAction: ReactNode;
}) {
  const { t } = useTranslation('course-trash');
  const detail = useQuery({
    queryKey: [...courseTrashQueryKey(target.academyId, target.courseId), 'details', item.materialId, item.deletedAt],
    queryFn: ({ signal }) => orpc.academyCourses.getTrashMaterial({ ...target, materialId: item.materialId }, { signal }),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = detail.data;
  const hasDetail = data && Boolean(data.bodyHtml?.trim() || data.sideBodyHtml?.trim() || data.questionHtml?.trim()
    || data.starterCode?.trim() || data.choicesHtml.length || data.samples.length || data.attachment);

  return (
    <>
      <div className="shrink-0 border-b border-border bg-card px-4 py-3.5 sm:px-6">
        <Button
          className="-ms-2 mb-2 text-sub md:hidden"
          onClick={onBack}
          size="sm"
          type="button"
          variant="ghost"
        >
          <ArrowLeft aria-hidden />
          {t('back_to_list')}
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-canvas px-2 py-0.5 text-[11px] font-semibold text-sub">
              <LockKeyhole aria-hidden className="size-3" />
              {t('read_only')}
            </span>
            <h2 ref={headingRef} tabIndex={-1} className="mt-1 wrap-anywhere text-lg font-extrabold tracking-[-0.02em] text-ink outline-none">
              {item.title}
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-1 wrap-anywhere text-xs text-sub md:hidden">
              <span>{item.moduleTitle}</span>
              <ChevronRight aria-hidden className="size-3 shrink-0" />
              <span>{item.lectureTitle}</span>
            </p>
          </div>
          {restoreAction}
        </div>
      </div>
      <div className="min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
        {detail.isPending ? (
          <div aria-busy="true" className="space-y-2.5">
            <span className="sr-only" role="status">{t('preview_loading')}</span>
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : detail.isError ? (
          <div role="alert" className="rounded-lg border border-danger/20 bg-danger/5 p-4">
            <p className="text-sm font-semibold text-danger">{t('preview_error')}</p>
            <Button className="mt-3" onClick={() => void detail.refetch()} size="sm" type="button" variant="outline">{t('retry')}</Button>
          </div>
        ) : !hasDetail ? (
          <div className="rounded-lg border border-dashed border-border bg-card p-4 text-sm text-sub">{t('preview_no_content')}</div>
        ) : null}
        {!detail.isError && data && hasDetail ? (
          <>
            {data.questionHtml?.trim() ? (
              <PreviewSection title={t('preview_question')}><PreviewProse content={data.questionHtml} /></PreviewSection>
            ) : null}
            {data.bodyHtml?.trim() ? (
              <PreviewSection title={t('preview_instructions')}><PreviewProse content={data.bodyHtml} /></PreviewSection>
            ) : null}
            {data.sideBodyHtml?.trim() ? (
              <PreviewSection title={t('preview_notes')}><PreviewProse content={data.sideBodyHtml} /></PreviewSection>
            ) : null}
            {data.choicesHtml.length ? (
              <PreviewSection title={t('preview_choices')}>
                <ol className="list-inside list-[upper-alpha] divide-y divide-border rounded-lg border border-border" aria-label={t('preview_choices')}>
                  {data.choicesHtml.map((choice, index) => (
                    <li key={index} className="px-3 py-2 text-sm marker:font-mono marker:font-semibold marker:text-sub">
                      <div className="inline-block w-[calc(100%-2rem)] min-w-0 align-top"><PreviewProse content={choice} /></div>
                    </li>
                  ))}
                </ol>
              </PreviewSection>
            ) : null}
            {data.attachment ? (
              <PreviewSection title={t('preview_attachment')}>
                <div className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-card p-3">
                  <FileText aria-hidden className="mt-0.5 size-4 shrink-0 text-sub" />
                  <div className="min-w-0">
                    <p className="wrap-anywhere text-sm font-medium text-ink">{data.attachment.name}</p>
                    {data.attachment.pageCount !== null ? <p className="mt-0.5 text-xs text-sub">{t('preview_pages', { count: data.attachment.pageCount })}</p> : null}
                  </div>
                </div>
              </PreviewSection>
            ) : null}
            {data.starterCode?.trim() ? (
              <PreviewSection title={t('preview_code')}>
                {data.language ? <p className="font-mono text-[11px] font-medium text-sub">{data.language}</p> : null}
                <CodePreview label={t('preview_code')} text={data.starterCode} />
              </PreviewSection>
            ) : null}
            {data.samples.length ? (
              <PreviewSection title={t('preview_samples')}>
                <ol className="space-y-3">
                  {data.samples.map((sample, index) => (
                    <li key={index} className="space-y-2 rounded-lg border border-border bg-card p-3">
                      <div className="text-xs font-bold text-sub">{t('preview_sample', { index: index + 1 })}</div>
                      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                        <div className="min-w-0 space-y-1">
                          <p className="text-xs font-semibold text-sub">{t('preview_input')}</p>
                          {sample.input ? <CodePreview label={t('preview_input')} text={sample.input} /> : <p className="text-xs text-sub">{t('preview_empty_input')}</p>}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <p className="text-xs font-semibold text-sub">{t('preview_output')}</p>
                          {sample.expectedOutput ? <CodePreview label={t('preview_output')} text={sample.expectedOutput} /> : <p className="text-xs text-sub">{t('preview_empty_output')}</p>}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              </PreviewSection>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}
