"use client";
import { lessonMarkup } from '@/components/studio/lesson-markup';
import { lessonProse } from '@/components/studio/lesson-prose';
import { anchorProps } from '@/lib/monitoring/awareness/surfaces';
import { useEffect, useMemo, useState, useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePrivateImageResolver } from "@/components/editor/private-image-context";
import DOMPurify from "dompurify";
import {
  effectiveManualResult,
  lessonImageUrl,
  type PublicChoiceDefinition,
  type ManualAttempt,
} from "@cove/shared";
import { manualApi } from "@/lib/manual-api";
import { LessonVideoBlock, LessonVideoReads, LessonVideoScopeProvider, manualVideoScope, textAroundVideos } from "@/components/video/lesson-video";
import { useManualTranslation } from "./use-manual-translation";
type ImageScope = {
  academyId: string;
  materialId: string;
  classId?: string;
  submissionId?: string;
  preview?: boolean;
};
type RichProps = { translateProse?: boolean; content: string; scope?: ImageScope };
export function ChoiceRich(props: RichProps) {
  const { content, scope } = props;
  const parts = useMemo(() => textAroundVideos(content), [content]);
  if (!parts) return <ChoiceHtml {...props} />;
  const body = (
    <LessonVideoReads html={content}>
      {parts.map((part, index) => part.kind === "html"
        ? <ChoiceHtml key={index} {...props} content={part.html} />
        : <LessonVideoBlock key={index} video={part} />)}
    </LessonVideoReads>
  );
  return scope ? <LessonVideoScopeProvider scope={manualVideoScope(scope)}>{body}</LessonVideoScopeProvider> : body;
}
function choiceImages({ academyId, materialId, classId, submissionId, preview }: ImageScope) {
  return { kind: 'manual' as const, academyId, materialId, classId, submissionId, ...(preview ? { preview: 'true' as const } : {}) };
}

const richClass = "choice-rich min-w-0 break-words [&_img]:max-w-full [&_pre]:overflow-auto [&_a]:text-brand";

function ChoiceHtml(props: RichProps) {
  const { content, scope, translateProse } = props;
  const html = useMemo(() => translateProse && scope
    ? lessonMarkup(content, { choice: true, images: choiceImages(scope) })
    : null, [content, scope, translateProse]);
  if (html === null) return <BrowserChoiceHtml {...props} />;
  return <div {...lessonProse(true)} className={richClass} dangerouslySetInnerHTML={{ __html: html }} />;
}

function BrowserChoiceHtml({ content, scope, translateProse = false }: RichProps) {
  const [html, setHtml] = useState<string | null>(null);
  const resolvePrivate = usePrivateImageResolver();
  const scopeKey = JSON.stringify(scope);
  useEffect(() => {
    let active = true;
    const safe = DOMPurify.sanitize(content, {
      ALLOWED_TAGS: [
        "p",
        "br",
        "strong",
        "b",
        "em",
        "i",
        "u",
        "s",
        "code",
        "pre",
        "ul",
        "ol",
        "li",
        "blockquote",
        "h1",
        "h2",
        "h3",
        "h4",
        "a",
        "img",
      ],
      ALLOWED_ATTR: ["href", "target", "rel", "src", "alt"],
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|cove-asset:)/i,
    });
    const doc = new DOMParser().parseFromString(safe, "text/html");
    for (const literal of doc.querySelectorAll("code, pre, img")) literal.setAttribute("translate", "no");
    const images = Array.from(doc.querySelectorAll("img"), image => {
      const original = image.getAttribute("src");
      image.removeAttribute("src");
      return { image, original };
    });
    // DOMParser exists only in the browser, so sanitised HTML is set after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHtml(doc.body.innerHTML);
    if (scope || resolvePrivate)
      void Promise.all(
        images.map(async ({ image, original }) => {
          const id = original?.match(/^cove-asset:([0-9a-f-]{36})$/i)?.[1];
          if (id) {
            try {
              const url = scope
                ? lessonImageUrl(id.toLowerCase(), choiceImages(scope))
                : await resolvePrivate!("cove-asset:" + id);
              image.setAttribute("src", url);
            } catch {
              image.replaceWith(doc.createTextNode(image.alt));
            }
          }
        }),
      ).then(() => {
        if (active) setHtml(doc.body.innerHTML);
      });
    return () => {
      active = false;
    };
  }, [content, scopeKey, resolvePrivate]);
  return (
    <div
      {...lessonProse(translateProse)}
      data-choice-loading={html === null || undefined}
      className={richClass}
      dangerouslySetInnerHTML={{ __html: html ?? "" }}
    />
  );
}
export function OrderedOptions({ options, selected, onChange, disabled, scope, translateProse }: {
  translateProse?: boolean;
  options: PublicChoiceDefinition["options"];
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
  scope?: ImageScope;
}) {
  const { t } = useManualTranslation();
  const group = useId();
  const ids = selected.length ? selected : options.map(o => o.id);
  function move(from: number, to: number) {
    if (disabled || from < 0 || to < 0 || to >= ids.length || from === to) return;
    const next = [...ids];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  }
  return (
    <div className="mt-4 space-y-3">
      <p className="text-sm text-sub">{t(disabled ? (selected.length ? 'submitted_order' : 'no_order') : 'order_help')}</p>
      <ol className="space-y-2">
        {ids.map((id, index) => {
          const option = options.find(o => o.id === id);
          if (!option) return null;
          return (
            <li key={id} {...anchorProps(`choice:${id}`)} draggable={!disabled}
              onDragStart={e => e.dataTransfer.setData('text/plain', group + id)}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault();
                const data = e.dataTransfer.getData('text/plain');
                move(ids.findIndex(key => group + key === data), index);
              }}
              className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3 [&[draggable=true]]:cursor-grab">
              <span className="font-bold text-brand">{index + 1}</span>
              <div className="min-w-0 flex-1"><ChoiceRich content={option.content} translateProse={translateProse} scope={scope} /></div>
              {!disabled && ([-1, 1] as const).map(step => (
                <button key={step} type="button" className="size-9 rounded border border-border bg-card disabled:opacity-30"
                  aria-label={`${t(step < 0 ? 'move_up' : 'move_down')} ${index + 1}`}
                  disabled={!ids[index + step]} onClick={() => move(index, index + step)}>
                  {step < 0 ? '↑' : '↓'}
                </button>
              ))}
            </li>
          );
        })}
      </ol>
      {!disabled && !selected.length && <button type="button" className="rounded-lg border border-brand px-3 py-2 text-sm font-semibold text-brand"
        onClick={() => onChange(ids)}>{t('keep_order')}</button>}
    </div>
  );
}

export function ChoiceOptions({
  definition,
  selected,
  onChange,
  disabled = false,
  scope,
  translateProse = false,
}: {
  translateProse?: boolean;
  definition: PublicChoiceDefinition;
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  scope?: ImageScope;
}) {
  const { t } = useManualTranslation();
  const groupName = useId();
  return (
    <fieldset className="grid min-w-0 gap-4 p-5 sm:p-6">
      <legend className="sr-only">{definition.question}</legend>
      <h2 className="mb-2 flex items-start gap-3 text-base font-bold leading-7"><span aria-hidden className="text-lg font-extrabold text-brand">Q.</span><span key={definition.question} {...lessonProse(translateProse)}>{definition.question}</span></h2>
      {definition.problemDescription ? (
        <ChoiceRich translateProse={translateProse} content={definition.problemDescription} scope={scope} />
      ) : null}
      {definition.selectionMode === 'ORDERED' ? (
        <OrderedOptions translateProse={translateProse} options={definition.options} selected={selected} onChange={onChange} disabled={disabled} scope={scope} />
      ) : <>
      <p className="mb-1 text-xs text-sub">
        {t(definition.selectionMode === "SINGLE" ? "select_one" : "select_all")}
      </p>
      {definition.options.map((o, i) => (
        <label
          key={o.id} {...anchorProps(`choice:${o.id}`)}
          className={`group flex min-h-13 min-w-0 items-start gap-3 rounded-md border px-4 py-3.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${selected.includes(o.id) ? 'border-brand bg-brand-soft/60' : 'border-transparent bg-canvas'} ${disabled ? 'cursor-default' : 'cursor-pointer hover:border-brand/50 hover:bg-brand-soft/30'}`}
          onClick={(e) => {
            if ((e.target as Element).closest("a")) e.stopPropagation();
          }}
        >
          <input
            className="mt-1 size-4 shrink-0 accent-brand"
            aria-label={`${t("option")} ${i + 1}: ${o.content
              .replace(/<img\b[^>]*\balt=["']([^"']*)["'][^>]*>/gi, " $1 ")
              .replace(/<[^>]*>/g, " ")
              .trim()}`}
            name={groupName}
            type={definition.selectionMode === "SINGLE" ? "radio" : "checkbox"}
            checked={selected.includes(o.id)}
            disabled={disabled}
            onChange={(e) =>
              onChange(
                definition.selectionMode === "SINGLE"
                  ? [o.id]
                  : e.target.checked
                    ? [...selected, o.id]
                    : selected.filter((id) => id !== o.id),
              )
            }
          />
          <div className="min-w-0 flex-1 pt-0.5 text-base leading-6"><ChoiceRich translateProse={translateProse} content={o.content} scope={scope} /></div>
        </label>
      ))}
      </>}
    </fieldset>
  );
}
export function ChoiceAttempt({
  attempt,
  scope,
}: {
  attempt: ManualAttempt;
  scope: ImageScope;
}) {
  const choice = attempt.multipleChoiceAssessment;
  if (!choice) return null;
  const options = choice.displayOrder
    .map((id) => choice.definition.options.find((o) => o.id === id)!)
    .filter(Boolean);
  return (
    <ChoiceOptions
      definition={{ ...choice.definition, options }}
      selected={choice.selectedOptionIds}
      disabled
      onChange={() => {}}
      scope={{ ...scope, submissionId: attempt.id, classId: attempt.classId }}
    />
  );
}

export function ChoiceHistoryExplanation({
  attempt,
  scope,
}: {
  attempt: ManualAttempt;
  scope: ImageScope;
}) {
  const { t } = useManualTranslation();
  const completed = effectiveManualResult(attempt)?.completed;
  const query = useQuery({
    queryKey: [
      "choice-history-explanation",
      scope.academyId,
      scope.materialId,
      attempt.classId,
      attempt.id,
      attempt.reviewVersion,
    ],
    queryFn: () =>
      manualApi.explanation({
        ...scope,
        classId: attempt.classId,
        submissionId: attempt.id,
      }),
    enabled: Boolean(
      completed &&
      attempt.multipleChoiceAssessment?.definition.explanationEnabled &&
      !scope.preview,
    ),
    retry: false,
  });
  if (!completed || !query.data?.explanation) return null;
  return (
    <section data-testid="choice-history-explanation">
      <h3 className="font-semibold">{t("explanation")}</h3>
      <ChoiceRich
        content={query.data.explanation}
        scope={{ ...scope, classId: attempt.classId, submissionId: attempt.id }}
      />
    </section>
  );
}
