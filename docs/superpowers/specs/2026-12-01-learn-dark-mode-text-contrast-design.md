# Readable text in Learn dark mode

Date 2026-12-01 · Feedback 3

Several campuses reported difficulty reading in dark mode. Chromium measurements across 13 local Learn views showed that saved lesson colors can produce very low contrast, even when the default text in the same pane is readable. A task-authored example reproduced the issue in a coding problem and an explanation lesson. The affected campus content has yet to be verified.

| Text | Measured or calculated contrast | Evidence |
| --- | ---: | --- |
| Default text on a dark lesson card | 14.03:1 | Local rendering |
| Saved charcoal, blue, and gray text on the same card | 1.35:1, 3.15:1, and 4.32:1 | Local rendering |
| Course search placeholder | 3.25:1 | Local rendering |
| Written and short-answer placeholders | 3.37:1 | Local rendering, including Korean mobile |
| Monaco inactive line numbers and read-only lesson code gutters | 2.42:1 and 3.79:1 | Calculated from their source palettes |
| White on orange Practice and yellow Mission callouts | 3.34:1 and 1.54:1 | Calculated from the frame stylesheet |

Use **4.5:1 or better** for normal readable text, including placeholders, status labels, links and line numbers. Large text may use the WCAG AA threshold of 3:1 where its rendered size and weight qualify. Calculate against the effective background after color transparency is applied. [WCAG 2.2 contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

## 1. Adapt authored lesson text in the shared reader

Apply the correction in `RichTextFrame`. It serves coding problem statements, explanations, written and short-answer instructions, quiz explanations and exam content. The same renderer is used in tutoring and author previews wherever they embed those lessons. The iframe already receives a theme palette. Explicit colors in stored HTML can override it. [Shared renderer and palettes](../../../packages/web/src/components/studio/rich-text-frame.tsx#L166) · [Programming statements](../../../packages/web/src/components/workspace/problem-statement.tsx#L90) · [Explanations](../../../packages/web/src/components/explanation/explanation-content.tsx#L182) · [Quiz feedback](../../../packages/web/src/components/workspace/quiz-feedback.tsx#L15)

- Apply dark-mode corrections to the rendered document. Read the effective color and solid background for authored text, including inherited colors, nested highlights and translucent colors over the reader surface. Preserve author colors that meet the target. For a failing emphasis color, choose a readable accent where practical, then use the theme foreground or a contrasting neutral when needed. Keep the original text, emphasis, link underline, and legible highlight combinations.
- When an authored text block has no reliably measurable solid background, give the text a readable theme-colored backing. PDF pages, diagrams and other raster content use their original asset colors. Apply the text contrast checks to HTML captions and the reader controls around them.
- Run the correction for each newly rendered lesson document or theme change, using the existing parent-side frame lifecycle. Keep rendering script-free, retain the iframe sandbox and use DOM color and style properties for the adjustment. Keep the pass idempotent and limited to rendered authored content. Theme changes should settle at the correct reading colors without waiting for scroll, resize, or mouse movement. Switching to light mode uses the original authored colors in the rebuilt frame.

The reader makes the correction from the stored content each time it opens. Existing lessons receive it immediately on the client. The work uses the content already loaded for the page and introduces zero database statements, API calls or polling. [Frame load and theme lifecycle](../../../packages/web/src/components/studio/rich-text-frame.tsx#L117)

## 2. Correct contrast for controls and code surfaces

| Surface | Change |
| --- | --- |
| Course search and answer fields | Use a readable secondary foreground for placeholder text in course search and the common written/short-answer field. Review placeholders in other Learn filters and the embedded tutoring picker against their actual backgrounds. Verify focused, filled and empty states. [Course outline search](../../../packages/web/src/app/(studio)/academy/%5BacademySlug%5D/(framed)/learn/courses/%5BcourseId%5D/_components/course-outline.tsx#L125) · [Shared answer field](../../../packages/web/src/components/manual/assessment-ui.tsx#L44) |
| Practice and Mission callouts | Pair each existing orange or yellow fill with a foreground that meets the normal-text threshold. Apply the same pairs in the lesson renderer and author editor so preview and reading agree. [Frame styles](../../../packages/web/src/components/studio/rich-text-frame.tsx#L215) · [Author editor styles](../../../packages/web/src/components/editor/RichEditor.tsx#L462) |
| Code and terminal | Lift the inactive Monaco line numbers and the line numbers in read-only lesson code examples. Check active and inactive line numbers, comments, output, errors and terminal instructions on their own editor surfaces, including highlighted lines. [Monaco theme](../../../packages/web/src/lib/monaco/theme.ts#L39) · [Lesson code styles](../../../packages/web/src/components/explanation/code-example-frame.ts#L110) · [Terminal palette](../../../packages/web/src/components/workspace/terminal-panel.tsx#L21) |
| Buttons and navigation | Pair theme-colored fills with their matching foreground tokens. Inspect remaining solid-brand buttons with a fixed white label, including the older quiz and staff-practice submit paths. Check task and navigation labels in selected course-outline rows, grading states, feedback and tutoring. [Quiz submit](../../../packages/web/src/app/(studio)/academy/%5BacademySlug%5D/learn/exercises/%5BmaterialId%5D/_components/quiz-workspace.tsx#L199) · [Lesson navigation styles](../../../packages/web/src/components/workspace/lesson-chrome.tsx#L11) |

## 3. Acceptance checks

1. Use the existing isolated material-loading browser flow with authored fixtures for charcoal, dark blue, gray, an already-readable accent, explicit light and dark highlights, nested inherited colors, tables, and callouts. Measure the text as rendered inside the iframe with its actual background. Verify the failing examples clear the threshold, readable authored colors are retained, and changing dark → light → dark restores the expected styling each time. [Browser fixture flow](../../../e2e/specs/material-loading.spec.ts) · [Frame tests](../../../packages/web/src/components/studio/rich-text-frame.spec.ts)
2. Test representative Learn views in Chromium and WebKit, including the course outline, problem statements and hints, code and terminal, written and short answers, quiz and feedback, explanation text, Turtle instructions and exam items. Include English and Korean, desktop and a 390 px viewport, and enabled, selected, focused, and error states. Check the PDF and video controls separately from the asset pixels. Confirm shared palette and paired foreground tests pass. [Theme palette tests](../../../packages/web/src/lib/theme/theme-tokens.spec.ts)
3. Compare screenshots before and after for the problem body and answer placeholder. Confirm a teacher and student can still read and point at the same statement after collapsing and reopening the description. Verify a reference PDF still opens in Fit page mode and its controls remain clear in dark mode.
