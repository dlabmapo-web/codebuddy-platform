# Turn lesson slides with the keyboard

**Improvement · Medium priority** · Pangyo campus, December 12, 2026

**Implemented locally, December 15, 2026** · [Implementation and test plan](../plans/2026-12-15-slide-keyboard-navigation-implementation.md) · [Browser results and screenshots](../../qa/2026-12-15-slide-keyboard-navigation.md)

## What the campus asked for

> 장표를 키보드로 넘길수있게 해줬으면 좋겠습니다.

“I’d like to be able to move through the slides with the keyboard.”

A teacher presenting a lesson should be able to focus the slide once and move forward and backward without reaching for the mouse. The campus requested keyboard navigation. The shortcuts and focus rules below describe Cove's implementation.

**Example.** On slide 1 of 3, press → twice to reach slide 3. Press → again and stay on slide 3. Press ← to return to slide 2. Throughout this sequence the same lesson stays selected, the page number follows the slide, and the teacher can keep presenting in fullscreen.

## Which viewer changes

Cove [converts PPT and PPTX uploads to PDF](../../../packages/api/src/documents/presentation-converter.ts) when the author saves them. A stored slide deck and an uploaded PDF use the same [PdfReader](../../../packages/web/src/components/pdf/pdf-reader.tsx). Its [PdfCanvas](../../../packages/web/src/components/pdf/pdf-canvas.tsx) already has previous and next buttons, a page number field, fit and zoom controls and fullscreen. Previously, a presenter had to focus and activate a button or enter a page number. The slide itself now accepts keyboard shortcuts.

The primary case is [Teaching view](../../../packages/web/src/components/classroom/classroom-page.tsx). The same behavior applies in the [student lesson](../../../packages/web/src/components/pdf/pdf-lesson.tsx), a visible [exercise reference](../../../packages/web/src/components/pdf/exercise-reference-pane.tsx), previews and [live observation](../../../packages/web/src/components/monitoring/observed-material-view.tsx). Page turns stay within the open document. Only the existing course controls change lessons.

## Shortcuts

| Key | Result while the slide or a page arrow has focus |
| --- | --- |
| ← or `Page Up` | Previous slide |
| → or `Page Down` | Next slide |
| `Home` | First slide |
| `End` | Last slide |

- **Enter the reader.** Tab to the slide or click the page. Show a visible keyboard focus ring and expose the shortcuts to assistive technology. Opening a lesson leaves the user's current focus alone. Entering fullscreen explicitly focuses the slide, including when the browser uses Cove's expanded view.
- **Stay in control.** Act once per press and ignore automatic repeats. Stop at the first and last slides without wrapping. On a one-slide deck all six keys leave the slide in place. Keep the surrounding page still. Preserve Fit page, Fit width or manual zoom, and show the start of each newly selected slide.
- **Leave the reader.** Tab and Shift+Tab move normally. When the user focuses a page or zoom field, editor, terminal, lesson outline or reference tab, that control owns its keys. Selecting PDF text and using modifier shortcuts still work. Leave Escape and fullscreen exit to the existing controls and browser.
- **Keep readers independent.** The teacher can browse a different slide while monitoring. A student's page change updates the existing page indicator. The teacher's own page changes only through local navigation or the existing alignment behavior. Never turn a hidden reader or a PDF in another tab.

## Acceptance criteria

1. In a Korean classroom, the teacher can complete the example using only the keyboard after focusing the deck. Repeat in fullscreen and in the student view. The URL, lesson selection and course progress stay unchanged by page turns.
2. At each step the rendered slide, page field, total and disabled arrow buttons agree. Keyboard and mouse can be used interchangeably, including immediately after reaching either end.
3. A learner can switch from a reference PDF to the statement, edit code and return to the same slide. Arrow keys in the editor move the caret. The reference tabs retain their existing arrow, Home and End behavior.
4. [Fit page on open](2026-12-01-pdf-fit-page-default-design.md), narrow layouts, text selection, download, URL renewal and live pointer alignment keep working. A page turn adds no document lookup, database read, polling or new monitoring message type.
