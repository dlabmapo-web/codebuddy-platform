# PDF + Arduino practice implementation plan

**Implemented and tested locally · 28 December 2026** · [Feature specification](../superpowers/specs/2026-12-28-arduino-pdf-practice-design.md) · [Arduino course guide](README.md)

An instructor should be able to choose **PDF + Arduino Practice** (**PDF + 아두이노 실습**) in a regular Arduino lecture. A student should open one exercise, read the reference PDF on the left and work on the sketch on the right. Use the same PDF controls and problem statement tabs as Python. Keep Arduino's Compile, Connect, Upload and Serial Monitor controls.

## Original blockers

The Platform Library and academy course builder share the same authoring components. Two checks prevented this workflow.

| Location | Previous behavior | Change |
| --- | --- | --- |
| [Material choices](<../../packages/web/src/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/_lib/material-creation.ts>) | The Arduino branch omitted `pdfPractice`. | Offer it alongside standalone Arduino practice and PDF documents. |
| [Exercise editor](<../../packages/web/src/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/lectures/[lectureId]/exercises/_components/exercise-workspace.tsx>) | The Arduino language check hid `ReferencePdfPicker`. | Let authorized authors link a PDF to an Arduino sketch. |

The existing `?referencePdf=required` flow disables Save until the author selects a PDF. Both changes are necessary to let the author finish creating the exercise.

## Implementation checklist

### 1. Offer the combined material

- [x] In `availableMaterialKinds`, add `pdfPractice` between `explanation` and `pdf` for editable Arduino lectures. Keep written responses, feature flags and the `TEST` filter. Leave other course languages unchanged.
- [x] In `new-material-dialog.tsx`, use the Arduino label and a short description about reading a PDF while working on a sketch. Keep the selection value `pdfPractice` and reuse the route in `lecture-row.tsx`. Check that the saved row and student outline identify the combined material.
- [x] Update the [English, Korean and Vietnamese translations](../../packages/i18n/src/locales/) together. Check the picker, practice help and PDF-only statement for Python-specific Run or automatic grading instructions.

### 2. Link the PDF and save the sketch

- [x] In `exercise-workspace.tsx`, allow the [existing picker](../../packages/web/src/components/pdf/reference-pdf-picker.tsx) for regular Arduino programming exercises. Exclude quizzes. Keep the required flow on programming practice so switching to a quiz cannot silently drop the selected PDF.
- [x] Use the academy's existing `canManageContent(roles)` permission for link changes and the Library's authorized editing context. Exercise-only editors must be able to preserve an existing link without replacing or removing it. Keep server authorization and Arduino authoring restrictions in place.
- [x] Support selecting a PDF from the same course or adding a supplementary PDF inline. Keep main-only PDFs disabled until their placement changes. Explain that an uploaded document remains in the lecture if the author cancels the exercise.
- [x] Verify `use-exercise-authoring.ts` defaults new combined exercises to `PRACTICE_ONLY`. Require a PDF for this entry point and allow it to provide all instructions. Keep the Arduino starter project, board profile and file permissions. Allow Save without a separate statement or solution. Keep automatic grading and test cases disabled.
- [x] On edit, restore the saved selection and submission policy. Allow a curriculum manager to replace the PDF or detach it when the remaining exercise has valid instructions. Preserve existing manual-review exercises and ordinary sketches without a PDF.

Use the existing `PROGRAMMING_EXERCISE` with `language = ARDUINO`, `sourceProject` and `referencePdfMaterialId`. The [shared validation](../../packages/shared/src/content/course.ts) and [course service](../../packages/api/src/content/course.service.ts) already represent this combination. No schema migration, new material enum or bulk conversion is planned.

### 3. Verify the student and staff workspaces

- [x] Reuse the [exercise workspace](<../../packages/web/src/app/(studio)/academy/[academySlug]/learn/exercises/[materialId]/_components/workspace.tsx>) and [reference pane](../../packages/web/src/components/pdf/exercise-reference-pane.tsx). Open the PDF tab first. Keep the editor usable while the PDF loads. Switching tabs, zooming and changing pages must preserve unsaved sketch edits and the serial session.
- [x] Preserve the existing authorized media read for students and the separate staff practice path. Verify both with the corresponding roles. If access to the document is lost, show the unavailable message and keep the statement and sketch accessible.
- [x] Check that practice has no submission or score. Compile must work without USB. Upload requires a connected board and a successful build of the current sketch. Editing after a build must require recompilation before upload.

## Verification and acceptance

The following checks ran locally on 28 December 2026. The browser used synthetic accounts, disposable PostgreSQL and Redis, a local document storage fixture and the real AVR compiler.

| Check | Observed result |
| --- | --- |
| Authoring | Created a linked Blink exercise from both the Korean Platform Library and the academy builder. Save required a reference. Reopening the exercise restored the PDF, starter sketch and practice policy. Tests and quizzes exclude the combined choice. |
| Access | The [reference tests](../../packages/api/src/documents/pdf-reference.integration.spec.ts) verified placement, publication, archive and course boundaries. The [material loading tests](../../packages/api/src/learn/material-loading.integration.spec.ts) covered hidden and unavailable documents. |
| Library to academy | The [sync integration test](../../packages/api/src/library-sync/library-sync.integration.spec.ts) verified that the copied exercise points to the academy document. Updating the Library PDF increased the local revision and preserved the Arduino project. |
| Student and staff | The student changed both delays from 500 to 200 ms. The edit survived tab switches, fullscreen and reload. Staff practice retained the original 500 ms starter. At 390 × 844, switching from Materials to Code and back retained page two. |
| Read cost | The student exercise bootstrap used 12 SQL statements with and without a PDF. Opening the linked PDF used three more statements. A standalone PDF used four. All counts came from disposable Docker PostgreSQL. |
| Boards | Blink compiled for Uno R3 and Mega 2560. A simulated Uno accepted the upload and verified firmware readback. Editing the sketch disabled Upload until the next build. |

The [Arduino browser scenario](../../packages/api/scripts/arduino-pdf-practice.mjs) runs as part of `pnpm test:arduino:local`. It uses the Arduino classroom fixture for compilation and simulated USB, and the same two-page document as the [Python PDF practice suite](../../e2e/specs/pdf-practice.spec.ts).

- [ ] Verify LED timing and serial output on a physical board. No board was connected during the local tests.
