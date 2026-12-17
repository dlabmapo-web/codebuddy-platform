# Syntax highlighting for web lesson examples

**Medium priority · Improvement** · Pangyo campus feedback, December 12, 2026

**Implemented December 15, 2026** · [Implementation and test plan](../plans/2026-12-15-web-code-syntax-highlighting-implementation.md) · [Browser screenshots and results](../../qa/2026-12-15-web-code-syntax-highlighting.md)

## What students should see

The campus asked for the same visual cues students used in Elice web classes. In the original Cove screenshot of the `div` practice lesson, the 14 lines of `01-02.html` have a single foreground color. Beginners have to pick out the tag, attribute, quoted value and page text by punctuation alone.

The [course audit](../../research/2026-11-16-elice-web-courses-parity-audit.md) identifies [Elice course 793620](https://dlab.elice.io/lxp/courses/793620/lectures/all) as DM-WB-1. The [archived screenshot of that same exercise](../../research/assets/2026-11-16-elice-web-courses/02-text-practice-html.jpg) shows pink tag names, amber attributes, green values and light body text on a dark background. That November 16 capture is the visual reference for the implementation.

For `<html lang="en">`, a student should be able to distinguish `html`, `lang` and `"en"` at a glance. For `<div>Hello. HTML.</div>`, the two tag names should match and the text between them should remain neutral. **Copy must still put the exact original source on the clipboard.**

## Scope

- Highlight HTML, CSS and JavaScript blocks in read-only explanation lessons. Use the same rendering in student view, Teaching view, live observation and the author's Preview. Include both the main and reference panes.
- Use each block's language. A lesson may contain an HTML file, a stylesheet and a JavaScript file. Existing labeled examples should gain color on the next visit without anyone editing or resaving them.
- Keep the dark code surface in both site themes. Preserve Cove's filename and language header, line numbers, indentation, horizontal scrolling, text selection and localized Copy button.
- Leave inline code, ordinary prose, problem statements with a corner-only Copy button, the editable Tiptap surface and the runnable programming editor unchanged. Other languages retain their current appearance. No new author settings or translations are needed.

## Code colors

These are Cove palette choices inspired by the reference. The ratios below are calculated against the existing `#1E1E1E` background. Verify the rendered colors in both themes, including after dark-mode contrast correction.

| Meaning | Examples | Foreground | Contrast |
| --- | --- | --- | --- |
| HTML tags and CSS selectors | `div`, `h1`, `.card` | `#E88F97` | 6.99∶1 |
| Attributes and CSS properties | `lang`, `class`, `color` | `#E5B580` | 8.93∶1 |
| Attribute values and strings | `"en"`, `"안녕"` | `#A8CF89` | 9.49∶1 |
| HTML declarations, numbers and CSS values | `DOCTYPE`, `42`, `12px` | `#86BDF2` | 8.40∶1 |
| JavaScript keywords | `const`, `return` | `#C6A0F6` | 7.75∶1 |
| Comments | `<!-- 설명 -->`, `// note` | `#9AA5B1` | 6.66∶1 |
| Ordinary text, punctuation and unstyled source | `Hello. HTML.`, `<`, `>` | `#E2E8F0` | 13.52∶1 |

Apply color alone. Keep the existing font metrics so the line gutter, text selection and shared pointer positions stay aligned. The source must remain legible with all color removed.

## Rendering decisions

The [editor](../../../packages/web/src/components/editor/code-example.tsx) already emits language metadata and escaped source. The [sanitizer](../../../packages/api/src/explanations/explanation-html.ts) preserves those fields. [ExplanationContent](../../../packages/web/src/components/explanation/explanation-content.tsx) passes each pane to [RichTextFrame](../../../packages/web/src/components/studio/rich-text-frame.tsx). Its [code example enhancer](../../../packages/web/src/components/explanation/code-example-frame.ts) builds the header, gutter and Copy button. It previously applied one foreground color to the whole block. The [tokenizer](../../../packages/web/src/components/explanation/code-example-tokens.ts) now supplies ranges for each supported language.

Extend the full example path in that enhancer. Read the source once and show it immediately. Load the web language parsers in the parent application only when an eligible block exists. Use token offsets to wrap original text slices in fixed, locally styled spans inside the iframe. Keep its script restrictions and the saved lesson HTML intact. The example must never create live elements from the code it displays.

Use the [shared language list](../../../packages/shared/src/content/explanation.ts) and prefer the explicit block language. If absent, read the code element's language metadata. Explicit plain text, unknown or missing languages keep the ordinary display. Filenames are labels only. On a failed parser load, invalid ranges or an oversized example, keep the source visible and copyable. One failed block must leave the rest of the lesson usable.

## Acceptance criteria

1. In the Korean practice example, tag, attribute and value colors are visibly distinct. All 14 lines, the filename when provided, and the 복사 control remain present.
2. CSS and JavaScript examples on the same page receive their own colors. A literal `<script>` or `<img>` in the source stays readable as text.
3. Copy before and after highlighting produces the same string, including tabs, blank lines, Korean text, literal entities and any final newline. It excludes the header, line numbers and button.
4. Theme changes, pane resizing, lesson navigation and slow loading produce no duplicated controls, stale tokens or clipped lines. On a narrow screen only the code block scrolls sideways.
5. The fix adds no API calls, SQL statements, polling, stored markup or runtime sessions. Plain lessons load no highlighting code.
