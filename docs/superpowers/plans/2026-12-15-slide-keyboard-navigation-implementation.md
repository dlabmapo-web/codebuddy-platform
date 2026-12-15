# Implement keyboard navigation for lesson slides

**Implemented locally · December 15, 2026** · [Campus request, shortcut map and acceptance criteria](../specs/2026-12-15-slide-keyboard-navigation-design.md) · [Browser results and screenshots](../../qa/2026-12-15-slide-keyboard-navigation.md)

Branch `fix/student-multi-tab-live-monitoring` · code baseline `c56f7743` · original plan `3763475c`

## 1. Reproduce the missing shortcut

- [x] Before coding, read the installed Next.js guide at `packages/web/node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md`. Keep the change in the existing client reader.
- [x] Extend [pdf-canvas.spec.tsx](../../../packages/web/src/components/pdf/pdf-canvas.spec.tsx) using the existing mocked PDF and query client. Set the page count to three. Send a bubbling, cancelable `ArrowRight` keydown from the slide viewport. Confirm the current reader stays on page 1 when the test expects page 2. Check the existing Next PDF page button works as a control.
- [x] Cover the full sequence 1 → 2 → 3 → 3 → 2, both Page keys, Home, End, a single page and rapid distinct key presses. Compare the rendered page, numeric field, disabled buttons and `pdf-page:N` pointer anchor after each turn.

## 2. Reuse the reader's page state

- [x] In [PdfCanvas](../../../packages/web/src/components/pdf/pdf-canvas.tsx), share a bounded page change between the previous/next buttons and shortcuts. Use the latest page in a functional update and clamp to 1 through `data.pdf.pageCount`. Preserve the existing numeric field validation and the document load check against the actual PDF length.
- [x] Update the existing `page` state only. On a successful turn clear a stale invalid-page warning, reset the reader viewport to the start of the new page and preserve zoom and fit. A boundary press leaves the page and its scroll position unchanged. Keep the file, query key, viewer and surrounding editor mounted.
- [x] Leave `publishObservation`, `initialPage` and `alignmentRevision` in charge of student position and explicit teacher alignment. Extend the existing alignment test with a keyboard turn. Check that repeating the same revision keeps the teacher's page and a new revision restores the student's page. A teacher turn must never publish a student position.

## 3. Give the focused reader the keys

- [x] Make the stable scrollable viewport a named, visibly focusable region with `tabIndex={0}`. Keep focus outside the page element that remounts on each turn. Verify Tab and clicking the canvas or text layer focus the viewport without disrupting text selection. Avoid autofocus when a lesson opens.
- [x] Attach a local React `onKeyDown` to the viewport and the two page buttons. Use `event.key` with `ArrowLeft`, `ArrowRight`, `PageUp`, `PageDown`, `Home` and `End`. Avoid document or window listeners. Keep Enter and Space as native button activation. If the focused page button becomes disabled at an endpoint, move focus to the viewport so the reverse shortcut works immediately.
- [x] Skip already handled events, Ctrl, Meta, Alt, Shift, editable targets and [IME composition](../../../packages/web/src/lib/workspace/terminal-keys.ts) including key code 229. Leave other keys untouched. For a recognized reader key, prevent native scrolling and stop propagation even at the boundaries. Ignore auto-repeat after consuming the event. Add tests for both handled and untouched events.
- [x] Focus the viewport on explicit entry into native or fallback fullscreen. Keep the existing fullscreen button usable for exit and verify Tab can reach it. Keep Escape handling and [outline shortcuts](../../../packages/web/src/lib/workspace/use-navigator-panel.ts) unchanged.
- [x] Use the existing translated page label and expose `aria-keyshortcuts` on the focused region. Advertise the arrow shortcuts in the existing previous/next tooltips, preserving accessible button names and the single bottom toolbar. Verify Korean Teaching view, English student controls and Vietnamese tooltips, including narrow student layouts.

## 4. Verify real classroom use

Add a focused Playwright case named `PDF keyboard navigation in Teaching and Learn` beside the Fit page test in [material-loading.spec.ts](../../../e2e/specs/material-loading.spec.ts). Use the existing [isolated harness](../../../packages/api/scripts/test-material-loading.sh) and separate signed-in teacher and student contexts.

- [x] Seed the [classroom fixture](../../../packages/api/scripts/dlab-e2e-server.mjs) with the student and teacher fixture IDs, `includePdf: true`, **`pdfPageCount: 3`** and `materialLoading: true`. The default count is one. Serve the three-page [PowerPoint export](../../../e2e/fixtures/addition-slides.pdf) through the existing signed-storage stub in both contexts. Keep the real authorized reader requests.
- [x] Open `room.pdfMaterialId` via `routes.academyClassroomMaterial` and `routes.academyLearnMaterial`. Set the teacher's locale to Korean after the English sign-in helper. Tab to the slide and use real keyboard input. Assert the text layer changes from “01 / 03” to “02 / 03”, through “03 / 03” and back, including a blocked turn at each end. Check the URL, selected lesson, document request count and the other reader's page stay stable.
- [x] Repeat after clicking the page and entering fullscreen. Verify native fullscreen where supported and exercise the fallback by making the fullscreen request reject in an isolated test. Check focus, page turns, exit, manual zoom, Fit width and Fit page. Repeat at 390 px with the bottom controls visible.
- [x] Open `room.materialId` with its linked reference. Verify the grading notice and toolbar fit in the same pane, including a hit test on the fullscreen button. Check the [reference tabs](../../../packages/web/src/components/pdf/exercise-reference-pane.tsx), both number fields, code editor and terminal retain their own keys. Switch tabs, type and return to the same reference page. Assert the draft survives. Test a one-page reader, loading failure and retry in the component suite.
- [x] In [all-material-monitoring.spec.ts](../../../e2e/specs/all-material-monitoring.spec.ts), run the dedicated live case with `pdfPageCount: 2` and the [two-page lecture](../../../e2e/fixtures/lecture-material.pdf). Turn a student page by keyboard and check the teacher's position indicator. Turn the teacher's page independently, realign, then verify shared pointers on the same page.

Run from the repository root. The browser wrappers use disposable Docker PostgreSQL and Redis. The material tests require FFmpeg. The monitoring wrapper also requires the local `cove-turtle-trial:dev` image. Run the suites sequentially because they share ports.

```sh
pnpm --filter @cove/web exec vitest run src/components/pdf src/components/workspace/terminal-panel.spec.tsx src/lib/workspace/terminal-keys.spec.ts
pnpm --filter @cove/web exec eslint src/components/pdf/pdf-canvas{,.spec}.tsx
pnpm --filter @cove/web typecheck
pnpm typecheck:e2e
pnpm test:material-loading:local --grep 'PDF keyboard navigation|PDF lessons open in Fit page' --trace off
pnpm e2e:monitoring:materials --grep 'live PDF keyboard navigation' --trace off
```

- [x] Replay the three-slide classroom example with a converted PowerPoint deck in a local test class. Record the original file type and whether the reader passed in normal and fullscreen views. Report any unavailable conversion environment separately from the two-page PDF results.
- [x] Record Chromium and WebKit results separately in `docs/qa/`. Save the Korean teacher's first and second slides, fullscreen and a student reference view using `testInfo.outputPath`. Document the key pressed for each transition and any unsupported fullscreen mode. Stop temporary servers and verify port 4000 is free.
