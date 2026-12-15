# Keyboard navigation for classroom slides

**December 15, 2026** · [Campus request and design](../superpowers/specs/2026-12-15-slide-keyboard-navigation-design.md) · [Reproduction steps](../superpowers/plans/2026-12-15-slide-keyboard-navigation-implementation.md)

## What the teacher sees

Tab to the slide until its blue outline appears, or click the page once. Press **←** or **Page Up** to go back and **→** or **Page Down** to advance. **Home** and **End** jump to the first and last slides. Entering fullscreen puts focus on the slide automatically.

The following localhost screenshots show the same Korean Teaching session before and after a single **→** press. The reader advances from **1 / 3** to **2 / 3**. The lesson footer stays at **3 / 6** and the same PDF stays selected in the course outline.

| Before | After pressing → |
| --- | --- |
| [![Teaching view on the first slide](assets/2026-12-15-slide-keyboard-navigation/teacher-1.png)](assets/2026-12-15-slide-keyboard-navigation/teacher-1.png) | [![Teaching view on the second slide](assets/2026-12-15-slide-keyboard-navigation/teacher-2.png)](assets/2026-12-15-slide-keyboard-navigation/teacher-2.png) |

[The third slide in fullscreen](assets/2026-12-15-slide-keyboard-navigation/fullscreen-3.png) shows the disabled right arrow. Another forward press at the end leaves the teacher on the last slide. The reverse shortcut still works.

## Test material

The [three-slide Korean lesson](../../e2e/fixtures/addition-slides.pdf) is a local LibreOffice Impress export of a sample PPTX about adding two numbers in Python. The browser test serves the PDF at the signed storage URL. It exercises the local academy, authorization, classroom and reader. The production upload and conversion service was outside this check.

## Verification

The baseline test reproduced the missing shortcut. Pressing → on a three-page document left the original reader on page 1. With the change, keyboard turns update the same page number, rendered sheet and pointer anchor as the arrow buttons. No additional document metadata requests were observed during page turns. The implementation adds no server reads.

| Surface | Verified behavior |
| --- | --- |
| Teacher and student lessons | All six keys work. The teacher can turn pages without changing the student's page or leaving the lesson. |
| Fullscreen | Chromium and WebKit both entered native fullscreen. A separate check rejected the fullscreen request and tested the expanded fallback. |
| Focus and boundaries | One-page documents, held keys, rapid keys, composition, modifiers and page or zoom input focus are covered. The existing fit modes and manual zoom survive a turn. |
| [390 px wide](assets/2026-12-15-slide-keyboard-navigation/student-narrow.png) | From slide 3 the student pressed ←. The second slide and page field remained visible at the narrow width. |
| [Coding exercise](assets/2026-12-15-slide-keyboard-navigation/student-reference.png) | The student pressed → to open slide 2, switched to the statement, used ← to correct a Python comment, and returned to the same slide. In the terminal, the student edited `2 4` to `2 3` with ←, Delete and 3. The program printed `5`. The PDF stayed on slide 2. |

The [Teaching and Learn browser case](../../e2e/specs/material-loading.spec.ts) used keyboard-only entry in Teaching view, then followed this sequence without refocusing the page.

| From | Key | To |
| --- | --- | --- |
| 1 | → | 2 |
| 2 | → | 3 |
| 3 | → | 3 |
| 3 | ← | 2 |
| 2 | Home | 1 |
| 1 | Page Up | 1 |
| 1 | End | 3 |
| 3 | Page Up | 2 |
| 2 | Page Down | 3 |

Entering fullscreen put focus back on the slide. The teacher pressed ← to return to slide 2 and → to reach slide 3. In fallback fullscreen, Home went back to slide 1.

The exercise initially reserved a full pane for the PDF plus a separate grading notice. This placed the bottom toolbar behind the lesson footer. The [reference pane](../../packages/web/src/components/pdf/exercise-reference-pane.tsx) now includes the notice in its height. A browser hit test confirms that the center of the fullscreen button receives pointer events.

## Live observation

The [live PDF test](../../e2e/specs/all-material-monitoring.spec.ts) used the existing [two-page PDF](../../e2e/fixtures/lecture-material.pdf) and separate staff and learner sessions. Staff advanced to page 2 while the learner stayed on 1. Staff pressed Home, then the learner pressed Page Down. The teacher's indicator switched to 2 while the teacher's own reader stayed on 1. Selecting another material and choosing Return to live aligned the readers on page 2. Mouse pointers in both directions landed within the existing two-pixel tolerance.

## Local results

| Test | Chromium | WebKit |
| --- | --- | --- |
| Teaching and Learn shortcuts, both fullscreen modes, editor and terminal | Passed | Passed |
| Fit page on open and after reload | Passed | Passed |
| Independent live pages, realignment and mouse pointers | Passed | Passed |

- 45 unit tests passed across the PDF viewer, reference pane and terminal keyboard suites. The targeted web lint and the web and end-to-end TypeScript checks passed.
- The material harness ran 68 API checks and one selected library sync check on disposable PostgreSQL and Redis. All 69 passed. The filter skipped ten unrelated library tests.
- The browser checks covered Korean Teaching view, English student controls and Vietnamese page shortcuts. The Vietnamese reader retained its localized button name and showed the arrow in the tooltip.
- The Fit page check now waits for the replacement canvas if WebKit detaches the previous one during resize. It still checks all four edges against the reader viewport.
- The monitoring suite previously expected the old academy landing URL. The sign-in helper now checks the current role-specific landing pages. The results above cover the dedicated PDF scenarios.
- Temporary servers and containers stopped. Ports 3309, 4000, 4029, 4319, 4320 and 4339 were free after the checks.
