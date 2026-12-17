# Implement syntax highlighting in web lesson examples

**Implemented · December 15, 2026** · [Design, visual reference and acceptance criteria](../specs/2026-12-15-web-code-syntax-highlighting-design.md) · [Browser screenshots and results](../../qa/2026-12-15-web-code-syntax-highlighting.md)

Branch `fix/student-multi-tab-live-monitoring` · code baseline `ca8a5684` · original plan `fc5a48af`

## 1. Show the missing colors in a failing test

- [x] Read the installed Next.js guides for client components and lazy loading under `packages/web/node_modules/next/dist/docs/`. Keep the existing server-rendered lesson data.
- [x] Extend [code-example-frame.spec.ts](../../../packages/web/src/components/explanation/code-example-frame.spec.ts) with the source below. Set `data-language="html"` and `data-filename="01-02.html"` on the `pre`. Set the nested `code.textContent` to the source so the sample enters the test as literal code.
- [x] Assert 14 gutter numbers, one header, one copy control and unchanged source. Then assert distinct token classes on the opening tag name, attribute name and quoted value. Confirm the current renderer fails the token assertions.

```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="X-UA-Compatible" content="IE=edge">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Document</title>
</head>
<body>
    <div>
        Hello. HTML.
    </div>
</body>
</html>
```

Use the 14 lines without a trailing newline for this case. Cover the extra empty line from a trailing newline in a separate copy test.

## 2. Add a small, lazy tokenization module

- [x] Add `@lezer/highlight`, `@lezer/html`, `@lezer/css` and `@lezer/javascript` to `@cove/web` and update the workspace lockfile. Record the production bundle change. No editor, CDN or runtime is needed for these static snippets.
- [x] Create `packages/web/src/components/explanation/code-example-tokens.ts`. Use a fixed map of languages to parsers. Use Lezer's [tagHighlighter and highlightTree](https://github.com/lezer-parser/highlight/blob/main/src/highlight.ts) to collect ordered source ranges and fixed Cove classes. Follow the grammar tags for [HTML](https://github.com/lezer-parser/html/blob/main/src/highlight.js), [CSS](https://github.com/lezer-parser/css/blob/main/src/highlight.js) and [JavaScript](https://github.com/lezer-parser/javascript/blob/main/src/highlight.js). Include normal CSS and JavaScript blocks inside HTML through [HTML nesting](https://github.com/lezer-parser/html/blob/main/src/content.js). Preserve other embedded content as text.
- [x] Unit-test the ranges in `code-example-tokens.spec.ts`. Cover repeated tags, comments, quoted `>`, a CSS selector and declaration, JavaScript keywords and strings, embedded styles and scripts, incomplete syntax, Korean and emoji. Reject out-of-bounds or overlapping ranges. Reassembling ranges and unstyled gaps must reproduce the original string.
- [x] Use a limit of 50,000 UTF-16 code units or 5,000 styled ranges per block. Skip parsing over the source limit and skip DOM replacement over the range limit. Measure the limits with a long example. Neither limit may truncate the example or its copied text.

## 3. Apply color in the existing reader

- [x] In [code-example-frame.ts](../../../packages/web/src/components/explanation/code-example-frame.ts), keep corner-only mode untouched. For full examples use `pre[data-language]`, then `code[data-language]`, then the first `language-*` class on `code`. Use [explanationCodeLanguage](../../../packages/shared/src/content/explanation.ts) for the header and the parser decision. A present but unsupported declaration falls back to plain text. Allow only `html`, `css` and `javascript` to trigger the import.
- [x] Capture the source, render the existing controls and enable Copy synchronously. Dynamically import the tokenization module on the first eligible text-only block. Use the nested `code` as the target, or the `pre` for a labeled block containing only text. Preserve blocks with existing child markup. Copy and line numbers must always use the original source.
- [x] Build a fragment in the iframe's own document. Append gaps as text nodes and styled slices as spans using `textContent`. Replace the target's children once, only if the fragment text exactly matches the source. Never insert parser output as HTML or add scripts to the frame. A failed import or parse leaves the original text in place.
- [x] In `codeExampleFrameStyles`, scope the [palette](../specs/2026-12-15-web-code-syntax-highlighting-design.md#code-colors) under `.cove-code-source`. Leave padding, line height, font, selection and overflow alone. The frame has its own stylesheet.
- [x] Keep the synchronous disposer contract. [RichTextFrame](../../../packages/web/src/components/studio/rich-text-frame.tsx) attaches on load and retries several times. Reuse the ready marker, cancel late work on disposal, verify the target still belongs to this block and restore its original nodes on cleanup. Test delayed imports, disposal before completion, theme changes and repeated attachment. Expect one wrapper and one set of tokens.

## 4. Verify behavior and capture evidence

- [x] Extend [web-courses.spec.ts](../../../e2e/specs/web-courses.spec.ts) through its existing author and student flows. Include `01-02.html`, `style.css` and `app.js` on one page and an HTML example in the split reference pane. Verify Preview and saved content match. Reopen the editor and confirm saved HTML contains no generated token spans.
- [x] In Chromium assert computed colors on specific text in each frame. Check a minimum 4.5∶1 contrast against the painted background in both themes after [contrast correction](../../../packages/web/src/components/studio/rich-text-contrast.ts). Resize the divider, scroll a long line at 390 px, and verify gutter alignment and a reachable Copy button. Confirm no lesson-wide horizontal overflow.
- [x] Copy before and after loading. Compare every character, including indentation, blank lines, entities and a final newline. Try escaped script and image tags and verify the example creates no script or image nodes. Check explicit plain text, a missing language, blocked loading and a large example. Verify the existing corner-only mode still preserves its markup.
- [x] Open the same material in Teaching and [live observation](../../../packages/web/src/components/monitoring/observed-material-view.tsx). Verify matching colors, selection, copy and pointer alignment. Confirm a lesson without supported blocks loads no parser chunk and adds no client reads. Keep the existing API and database reads unchanged.
- [x] Save before/after screenshots of the HTML example and desktop, dark, narrow and split views. Record results and bundle size in `docs/qa/`. Stop local servers and verify port 4000 is free.

Run from the repository root. The [web course harness](../../../packages/api/scripts/test-web-courses.sh) uses disposable Docker PostgreSQL and Redis and requires FFmpeg. Keep shared Supabase databases out of these tests. Use a separate screenshot folder to preserve the existing course audit.

```sh
pnpm --filter @cove/web exec vitest run src/components/explanation src/components/editor/code-example.spec.ts src/components/studio/rich-text-frame
pnpm --filter @cove/web typecheck
pnpm typecheck:e2e
COVE_WEB_COURSES_SCREENSHOTS_DIR="$PWD/outputs/web-syntax" pnpm test:web-courses:local
COVE_WEB_COURSES_PRODUCTION=1 COVE_WEB_COURSES_SCREENSHOTS_DIR="$PWD/outputs/web-syntax-production" pnpm test:web-courses:local
```
