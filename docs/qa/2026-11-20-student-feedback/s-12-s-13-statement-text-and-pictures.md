# S-12, S-13: problem text size and pictures in the line

Sheet rows (학생, registered 2026-11-11 by Sunny):

- **S-12 (P1).** Cove's text looks smaller than Elice's. On the same problem, Elice's first screen ends at the time limit and Cove's reaches the examples.
- **S-13 (P3).** Cove puts every picture on its own line. Pictures should flow like text.

## Elice, measured 2026-12-08

Read only, in the signed-in Chrome session: `[CH01] 문제집 › 문제1`, 1440px window, 462px problem pane. The values come from `.elicemd` computed styles and Elice's stylesheet.

| | Elice | Cove before | Cove now |
| --- | --- | --- | --- |
| Body text | 16px | 14.5px | 16px |
| h1 / h2 / h3 / h4 | 28 / 24 / 20 / 18px | 20.3 / 17.4 / 15.2 / 14.5px | 28 / 24 / 20 / 18px |
| Practice banner | 18px | 18.1px | 18px |
| Table text | 14px | 13.8px | 14px |
| Pictures | inline, `vertical-align: middle` | `display: block` | inline, `vertical-align: middle` |

## Change

- **Student view.** `previewDocument` ([rich-text-frame.tsx](../../../packages/web/src/components/studio/rich-text-frame.tsx)) is the one shell for problem statements, explanations, quizzes, short answers, exams, monitoring, answer history and author previews. It now uses the sizes above. Cove's line height (1.75) and paragraph spacing are kept. When one picture follows another, the first one gets an 8px gap on its right, so a picture that wraps to the next line stays flush with the text. A picture inside a centred paragraph is now centred; a block picture ignored `text-align`.
- **Editor.** The image node is inline ([RichEditor.tsx](../../../packages/web/src/components/editor/RichEditor.tsx)), so authors see what students see. Opening an imported problem no longer splits a sentence around its picture. A stored picture that stands alone is wrapped in a paragraph on its next save, which looks the same.

No read path changed.

## Verified

- `rich-text-frame.spec.ts` checks the sizes and the inline picture rule. `RichEditor-images.spec.tsx` round-trips HTML through the editor's real extensions; it fails when images are block nodes again.
- In Chromium and WebKit at 462px (light, dark, and frame padding 16 and 0), a sample problem shows:
  - 16px text and a 28px h1
  - two pictures side by side with an 8px gap
  - a small picture inside its sentence
  - a centred picture exactly centred (it was 135px off)
  - wide pictures flush left
  - no sideways overflow
- `@cove/web` typecheck. The full web unit suite passes with the `NEXT_PUBLIC_*` values from `.env.example`. Without them, five files that read `src/lib/config.ts` fail to load before any test runs.

Not checked: the full app on localhost, since no dev server was running. The editor was checked through TipTap under happy-dom, not in a browser.
