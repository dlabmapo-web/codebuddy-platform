# Fit page by default when opening a PDF

Date 2026-12-01 · Feedback 1

## Expected behavior

When a PDF opens in Cove’s reader, **Fit page** (`페이지 맞춤`) is active on the toolbar. Once the PDF page and reader viewport are measured, all four edges of the starting page are visible inside the reader, including when the course outline is open as shown in the feedback screenshot. The zoom percentage reflects the fitted scale. Each fresh opening, including a reload or navigation to another PDF lesson, starts in Fit page mode.

Fit width and manual zoom remain available for the current open document. Page turns retain the selected mode. While Fit page is active, the reader recalculates the scale when the page dimensions or available space change, including during resize and fullscreen.

## Code location and proposed change

The screenshot shows `/academy/[academySlug]/learn/documents/[materialId]`. The route renders `PdfLesson`, which mounts the shared `PdfReader` with the material ID as its key. `PdfReader` loads `PdfCanvas`, where the fit state currently starts at `'width'`. The existing `'page'` mode uses the smaller of the available width and height ratios and drives both the selected toolbar button and the PDF scale. [PDF lesson route](../../../packages/web/src/app/(studio)/academy/%5BacademySlug%5D/learn/documents/%5BmaterialId%5D/page.tsx#L26) · [PdfLesson](../../../packages/web/src/components/pdf/pdf-lesson.tsx#L49) · [PdfReader](../../../packages/web/src/components/pdf/pdf-reader.tsx#L8) · [PdfCanvas fit state and scaling](../../../packages/web/src/components/pdf/pdf-canvas.tsx#L81)

Initialize the existing fit state in `PdfCanvas` to `'page'`. This gives course lessons, coding references, author previews, monitoring and student-history previews the same default on a fresh reader mount. Fit mode is local to the open reader. Monitoring continues to use its supplied starting page and fits that page on open. [Earlier inventory of shared reader surfaces](../../qa/2026-11-20-student-feedback/s-09-pdf-page-controls.md)

## Verification

1. Extend the canvas component spec to assert that `pdf.fit_page` is pressed and `pdf.fit_width` is unpressed on a fresh mount, before any toolbar interaction. Confirm that selecting Fit width or entering a zoom percentage still changes the active mode and that turning a page preserves it. [Canvas component spec](../../../packages/web/src/components/pdf/pdf-canvas.spec.tsx)
2. In the existing PDF lesson browser flow, check the initial toolbar state and verify that the full rendered page fits inside the reader viewport. Use a height-constrained desktop viewport so this check distinguishes Fit page from Fit width. Repeat at a narrow viewport and after opening the course outline. [PDF lesson browser spec](../../../e2e/specs/pdf-materials.spec.ts)
3. Select Fit width, then reopen the PDF or open a second PDF from the course. Verify that Fit page is active again before touching the toolbar.
