'use client';

import { lessonProse } from '@/components/studio/lesson-prose';
import * as React from 'react';
import { enhanceCodeExamples, codeExampleFrameStyles, type CodeExampleLabels } from '@/components/explanation/code-example-frame';

import { installHorizontalScrollBoundary } from '@/lib/horizontal-scroll-boundary';
import { iframePointerMoveEvent } from '@/lib/monitoring/awareness/iframe-pointer-capture';
import { isOpenableRichTextLink } from '@/lib/open-rich-text-link';
import { useTheme } from '@/lib/theme/theme-provider';

import { usePrivateImageResolver } from '@/components/editor/private-image-context';
import { useLayoutTranslation } from '@/i18n';
import { privateImageIds, withPrivateImages } from '@/lib/lesson-images';

import { protectLessonLiterals, withAnonymousImageCors } from './rich-text-html';
import { enhanceRichTextContrast } from './rich-text-contrast';

/**
 * The content with its `cove-asset:` images resolved through the page's
 * `PrivateImageContext`. The frame is a separate, script-free document, so
 * the pictures are swapped in before it is built. Without a resolver, or for
 * an image the reader may not see, the alt text stays in a neutral box.
 */
function usePrivateImages(content: string) {
  const resolve = usePrivateImageResolver();
  const ids = React.useMemo(() => privateImageIds(content), [content]);
  const key = ids.join(',');
  const [urls, setUrls] = React.useState<ReadonlyMap<string, string | null>>(new Map());
  React.useEffect(() => {
    if (!key || !resolve) return;
    let active = true;
    void Promise.all(key.split(',').map(async (id) => [id, await resolve(`cove-asset:${id}`).catch(() => null)] as const))
      .then((entries) => { if (active) setUrls(new Map(entries)); });
    return () => { active = false; };
  }, [key, resolve]);
  if (!key) return content;
  return withPrivateImages(content, resolve ? urls : new Map(ids.map((id) => [id, null])));
}

/**
 * Authored HTML stays in an iframe so it can never restyle or script the
 * studio around it. `allow-same-origin` (without `allow-scripts`) keeps script
 * execution blocked while letting us measure the content and size the frame to
 * it — a fixed height would otherwise leave a large blank gap under short
 * descriptions.
 */
export function RichTextFrame({
  content,
  codeExamples,
  fallbackHeight = 288,
  minHeight = 60,
  openLinksInNewTab = false,
  padding,
  title,
  translateProse = false,
}: {
  content: string;
  codeExamples?: CodeExampleLabels;
  minHeight?: number;
  /** Used until the content is measured, and if measuring is unavailable. */
  fallbackHeight?: number;
  openLinksInNewTab?: boolean;
  padding?: number;
  title: string;
  translateProse?: boolean;
}) {
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const [measured, setMeasured] = React.useState<number | null>(null);
  // The shell is rebuilt when the theme changes, which reloads the frame. That
  // is the point: a separate document cannot be restyled from out here.
  const { theme } = useTheme();
  const html = usePrivateImages(content);

  const srcDoc = React.useMemo(
    () => previewDocument(html, padding, theme, Boolean(codeExamples), translateProse),
    [html, padding, theme, codeExamples, translateProse],
  );

  React.useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    let observer: ResizeObserver | undefined;
    const disposeCode: Array<() => void> = [];
    let cancelled = false;
    let detachPointerBridge: () => void = () => undefined;

    const bridgePointer = () => {
      const innerDocument = frame.contentDocument;
      const innerWindow = frame.contentWindow;
      if (!innerDocument || !innerWindow) return;
      // WebKit can keep the same Document wrapper while replacing about:blank
      // with srcDoc. Reattach on every load/retry instead of using object
      // identity as proof that the live document is already wired.
      detachPointerBridge();
      const forward = (event: MouseEvent) => {
        frame.dispatchEvent(
          new CustomEvent(iframePointerMoveEvent, {
            bubbles: true,
            detail: { clientX: event.clientX, clientY: event.clientY },
          }),
        );
      };
      const detachScrollBoundary = document.documentElement.hasAttribute('data-cove-scroll-boundary')
        ? installHorizontalScrollBoundary(innerDocument) : () => {};
      innerWindow.addEventListener('pointermove', forward, true);
      // WebKit's sandboxed srcDoc path reports Mouse Events consistently even
      // when Pointer Events are absent. The outer throttle coalesces browsers
      // that report both.
      innerWindow.addEventListener('mousemove', forward, true);
      detachPointerBridge = () => {
        detachScrollBoundary();
        innerWindow.removeEventListener('pointermove', forward, true);
        innerWindow.removeEventListener('mousemove', forward, true);
      };
    };

    const measure = () => {
      const body = frame.contentDocument?.getElementById('cove-rich-text-root');
      // An about:blank document reports 0 before srcDoc swaps in; ignore it so
      // the frame doesn't lock to an empty measurement.
      if (!body || cancelled) return false;
      const height = Math.ceil(body.getBoundingClientRect().height);
      if (height <= 0) return false;
      setMeasured(Math.max(minHeight, height));
      return true;
    };

    const attach = () => {
      if (cancelled) return;
      const innerDocument = frame.contentDocument;
      const body = innerDocument?.getElementById('cove-rich-text-root');
      if (!innerDocument || !body) return;
      if (openLinksInNewTab) {
        // Normalize unsaved and imported links as well as API-sanitized links.
        for (const link of body.querySelectorAll<HTMLAnchorElement>('a[href]')) {
          if (!isOpenableRichTextLink(link)) {
            link.removeAttribute('href');
            continue;
          }
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
      }
      if (codeExamples) disposeCode.push(enhanceCodeExamples(innerDocument, codeExamples));
      if (theme === 'dark') enhanceRichTextContrast(frame, body);
      measure();
      bridgePointer();
      // Late-loading images change the height after the initial measure.
      observer ??= new ResizeObserver(() => measure());
      observer.disconnect();
      observer.observe(body);
    };

    frame.addEventListener('load', attach);
    attach();

    /*
     * srcDoc can finish loading before this effect runs, in which case the
     * load event never arrives. Retry a few frames to close that race rather
     * than leaving the frame stuck at its fallback height.
     */
    const retries = [0, 60, 200, 500].map((delay) =>
      window.setTimeout(attach, delay),
    );

    return () => {
      cancelled = true;
      retries.forEach(window.clearTimeout);
      frame.removeEventListener('load', attach);
      observer?.disconnect();
      disposeCode.forEach(dispose => dispose());
      detachPointerBridge();
    };
  }, [srcDoc, minHeight, theme, codeExamples, openLinksInNewTab]);

  return (<>
    <iframe
      // Unmeasured content shows at a generous height rather than collapsing.
      className="w-full border-0 bg-transparent"
      ref={frameRef}
      // Native links work in WebKit's script-free frames, where click listeners do not.
      sandbox={openLinksInNewTab ? 'allow-same-origin allow-popups allow-popups-to-escape-sandbox' : 'allow-same-origin'}
      scrolling="no"
      srcDoc={srcDoc}
      style={{ height: measured ?? fallbackHeight }}
      title={title}
      {...lessonProse(translateProse)}
    />
    {translateProse && <TranslationText key={content} content={content} />}
  </>);
}

// Chrome sometimes finishes translating the page before a streamed iframe
// loads. Let students open a text-only copy in the translated document. Keep
// the normal reader and the original, sandboxed content in place.
function TranslationText({ content }: { content: string }) {
  const { t } = useLayoutTranslation('common');
  // Chrome scans collapsed text during the initial pass. Waiting for a
  // click to insert it can miss that pass entirely. Keep this one text
  // node browser-owned until the keyed source changes.
  const prepare = React.useCallback((paragraph: HTMLParagraphElement | null) => {
    if (!paragraph) return;
    // Template contents are inert. No asset fetches or author HTML in
    // the outer page. Only plain text leaves the template.
    const template = document.createElement('template');
    template.innerHTML = content;
    const root = template.content;
    for (const node of root.querySelectorAll('script,style,template,iframe,pre,code,kbd,samp,img,button,input,textarea,[hidden],[aria-hidden="true"],[translate="no"]')) node.remove();
    for (const node of root.querySelectorAll('p,br,div,li,h1,h2,h3,h4,h5,h6,tr,td,th,blockquote')) node.after('\n');
    paragraph.textContent = (root.textContent ?? '').replace(/\n+/g, '\n').trim();
  }, [content]);
  return (
    <details
      className="mt-2 hidden [html.translated-ltr_&:has(p:not(:empty))]:block [html.translated-rtl_&:has(p:not(:empty))]:block"
      data-testid="translation-text"
    >
      <summary className="cursor-pointer text-sm font-medium text-brand">{t('action.translation_text')}</summary>
      <p ref={prepare} translate="yes" className="mt-2 whitespace-pre-line break-words rounded-md bg-surface p-3 text-base leading-7 text-ink" />
    </details>
  );
}

/**
 * The palette the inner document draws with.
 *
 * The frame is a separate document, so it inherits none of the studio's CSS
 * variables — the theme has to be handed across the boundary and written into
 * the shell as literal values. `color-scheme` matters as much as the colours:
 * without it the browser paints the frame's canvas white before a single rule
 * of ours applies, which is what put a white slab behind every problem
 * statement in dark mode.
 */
const framePalettes = {
  light: {
    scheme: 'light',
    warning: '#B45309',
    text: '#16181d',
    link: '#1b64da',
    codeBackground: '#f1f5f9',
    rule: '#e5e8ec',
    quote: '#5a6270',
    tableHeader: '#f6f7f9',
  },
  dark: {
    scheme: 'dark',
    warning: '#E3A008',
    text: '#e6e9ef',
    link: '#5b93f5',
    codeBackground: '#1e2532',
    rule: '#262d3a',
    quote: '#99a1b0',
    tableHeader: '#12161f',
  },
} as const;

export type FrameTheme = keyof typeof framePalettes;

/**
 * The document shell authored HTML renders inside. Styling lives with the
 * component that injects it rather than with the draft model, so the two
 * features sharing this frame cannot drift apart.
 */
export function previewDocument(
  content: string,
  padding = 16,
  theme: FrameTheme = 'light',
  codeExamples = false,
  translateProse = false,
) {
  const html = content.trim().length > 0 ? withAnonymousImageCors(content) : '';
  const body = translateProse ? protectLessonLiterals(html) : html;
  const palette = framePalettes[theme];
  return `<!doctype html><html translate="${translateProse ? 'yes' : 'no'}"><head><meta charset="utf-8"><style>
:root{color-scheme:${palette.scheme};--lesson-practice:#fc5004;--lesson-mission:#f6cc44;--on-lesson-callout:#0b1017;--warning:${palette.warning}}
div[data-callout]{margin:1em 0;padding:6px 16px;border-radius:6px;text-align:center;font-size:1.125em;font-weight:500;line-height:1.5}
div[data-callout="practice"]{background:var(--lesson-practice);color:var(--on-lesson-callout)}
div[data-callout="mission"]{background:var(--lesson-mission);color:var(--on-lesson-callout)}
div[data-callout="note"]{background:${palette.tableHeader};color:${palette.text}}
div[data-callout="warning"]{background:color-mix(in srgb,var(--warning) 14%,transparent);color:${palette.text}}
*{box-sizing:border-box}
html,body{margin:0;background:transparent}
body{padding:0;font-family:"Pretendard Variable",Pretendard,system-ui,sans-serif;color:${palette.text};font-size:16px;line-height:1.75;letter-spacing:-0.006em;word-break:break-word}
#cove-rich-text-root{display:flow-root;padding:${padding}px;min-width:0}
#cove-rich-text-root>:first-child{margin-top:0}
#cove-rich-text-root>:last-child{margin-bottom:0}
p{margin:0 0 0.75em}
h1,h2,h3,h4{margin:1.25em 0 0.5em;font-weight:700;line-height:1.35}
h1{font-size:1.75em}h2{font-size:1.5em}h3{font-size:1.25em}h4{font-size:1.125em}
ul,ol{margin:0 0 0.75em;padding-left:1.35em}
li{margin:0.2em 0}
a{color:${palette.link};text-decoration:underline;text-underline-offset:2px}
strong,b{font-weight:700}
em,i{font-style:italic}
s{text-decoration:line-through}
img{max-width:100%;height:auto;border-radius:8px;vertical-align:middle;margin:0.25em 0}
img:has(+img){margin-right:0.5em;max-width:calc(100% - 0.5em)}
.cove-image-missing{display:inline-block;margin:0.5em 0;padding:0.5em 0.75em;border:1px dashed ${palette.rule};border-radius:8px;color:${palette.quote};font-size:0.9em}
code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:0.9em;background:${palette.codeBackground};padding:0.15em 0.35em;border-radius:4px}
pre{margin:0 0 0.75em;padding:12px 14px;background:#0f172a;color:#e2e8f0;border-radius:8px;overflow-x:auto;white-space:pre-wrap;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:0.85em;line-height:1.6}
pre code{background:none;padding:0;color:inherit;font-size:1em}
blockquote{margin:0 0 0.75em;padding:0.1em 0 0.1em 0.9em;border-left:3px solid ${palette.rule};color:${palette.quote}}
table{border-collapse:collapse;width:100%;margin:0 0 0.75em;font-size:0.875em}
th,td{border:1px solid ${palette.rule};padding:6px 9px;text-align:left}
th{background:${palette.tableHeader};font-weight:700}
hr{border:0;border-top:1px solid ${palette.rule};margin:1.2em 0}
${codeExamples ? codeExampleFrameStyles : ''}
</style></head><body><div id="cove-rich-text-root"${translateProse ? ' translate="yes"' : ''}>${body}</div></body></html>`;
}
