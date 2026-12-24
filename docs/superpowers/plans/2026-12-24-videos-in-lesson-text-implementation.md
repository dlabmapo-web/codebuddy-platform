# Implement videos inside lesson text

24 December 2026 · Base `15262eec` (v2.0.95) · Tasks 1–10 implemented, Task 11 partly done

[Design and acceptance](../specs/2026-12-24-videos-in-lesson-text-design.md) · [Video operations](../../operations/video-lessons.md)

## Order

| Stage | Tasks | Result |
| --- | --- | --- |
| A. Storage and access | 1–4 | Videos in text are saved, kept and protected |
| B. Reading | 5–6 | Every reader shows them |
| C. Writing | 7–8 | The button, in every editor |
| D. Copies and release | 9–11 | Library, rollback guard, full test, rollout |

Stages A, B and D must ship before the button is turned on. Until then, no text can contain a video.

## Status

Tasks 1–10 are implemented. They differ from the text below in these points:

- Uploading happens in the dialog and the block is added afterwards, so Save never has to wait for a video (Tasks 7 and 8).
- The access rules are in `videos/lesson-video.service.ts`, and the save rules in `content/lesson-videos.ts` as `syncLessonVideos` and `assertLessonVideos` (Tasks 3 and 4).
- The rollback guard is `deploy/scripts/check-text-video-floor.sh` (Task 10).

Still open in Task 11: the real encoding worker on a staging copy, Firefox, fullscreen in a test, the 20-student playback check, and both releases.

## Rules for every task

- Write the failing test first. Finish with the package's typecheck and build.
- Use disposable Docker PostgreSQL through `COVE_INTEGRATION_DATABASE_URL`, never the shared Supabase databases.
- Count SQL statements on every changed read path. State the count in the commit message.
- Read the guide in `node_modules/next/dist/docs/` before changing web code.
- Never run `next build` for `@cove/web` while its dev server runs.
- Add every new string in English, Korean and Vietnamese.
- Stop temporary servers afterwards and leave port 4000 free.

---

# Stage A: storage and access

## Task 1. Shared reference format

**Files:** new `packages/shared/src/content/lesson-video.ts` and spec; `explanation.ts`, `statement-text.ts`

- [ ] Add functions to build a block, list uploaded and YouTube references, and split a text into text and video parts.
- [ ] Parse as HTML, not with one loose pattern: a reference shown inside a code example or a comment must not count. It would grant access to a file.
- [ ] Validate UUIDs and reuse `youtubeVideoIdSchema`. Limit a text to 10 videos.
- [ ] Make `hasExplanationContent` accept a video. Make `statementText` print `[video]`.

**Done when** malformed, nested, duplicated and code-example references are covered by tests.

## Task 2. Table and file retention

**Files:** `packages/api/prisma/schema.prisma`, a new migration, `packages/api/src/videos/video-worker.ts`, `video.service.ts`

- [ ] Add `material_videos` as in design section 4, service-only like the existing video tables. Follow the access rules in `20261012110000_video_lessons`.
- [ ] In `cleanup()`, exclude assets with a row in the first query **and** in the check made under the row lock.
- [ ] Make `cancel()` refuse a video that a text uses.

**Done when** an integration test runs cleanup on a two-day-old text video and the file stays, and an unused one is removed.

## Task 3. Save

**Files:** new `packages/api/src/content/lesson-videos.ts`; `course.service.ts` (create and update exercise), `manual.service.ts`, `explanation.service.ts`, `multiple-choice.service.ts` (`sanitizeChoiceHtml`), `explanation-html.ts`

- [ ] Add `saveLessonVideos(tx, …)`. It locks the new assets in ID order, checks them, and writes the rows in the same transaction as the text. Use a fixed number of statements, and none when neither the old nor the new text has a video.
- [ ] Allow the two attributes in both sanitizers. Drop every other attribute on the block.
- [ ] `sanitizeChoiceHtml` also cleans answer options and video lesson descriptions. Give it an option so those two still remove videos.
- [ ] Save short-answer and multiple-choice explanations as `PRIVATE`, everything else as `PUBLIC`. The same video in both places gets two rows.
- [ ] When a video is removed, delete the row, or set `is_current = false` if the material has submissions.
- [ ] Check the flag `EMBEDDED_VIDEOS_ENABLED` only for new references. Existing ones must still save when it is off.

**Done when** another course's video, a deleted video and an eleventh video are refused, and saving unchanged text works with the flag off.

## Task 4. Read and stream

**Files:** new `packages/api/src/videos/lesson-video-access.ts`; `video.controller.ts`, `packages/web/src/lib/video-api.ts`, a new web route beside `app/api/learn/videos/`

- [ ] Add one read that returns state, duration and qualities for **all** videos in a text, in one request.
- [ ] Add a media route for text videos. Share the output-file check, Range handling and headers with the existing one.
- [ ] Apply design section 5. Reuse the rules behind `getExerciseImage`, `choiceImage`, explanation reads and test attempts. Do not write a second version of them.
- [ ] Do not load the description for media requests, except for a past submission.
- [ ] Check the existing limit of 600 media requests a minute per user against a page with several players.

**Done when** each row of the access table has an allowed and a refused test, and the statement count per media request is recorded.

---

# Stage B: reading

## Task 5. Player without tracking

**Files:** `packages/web/src/components/video/video-player.tsx`; new `lesson-video.tsx`

- [ ] Separate playback from watch progress and playhead reporting. Video lessons must behave exactly as before.
- [ ] Add the player for text videos, with the *Preparing* and *Unavailable* messages. Reuse `YouTubePlayer`.
- [ ] Load `hls.js` and the player only when the text contains a video. Do not preload media.
- [ ] While a video is being prepared, check again every 15 seconds at most, and stop when the tab is hidden.
- [ ] Keyboard shortcuts work only when the player has focus, never while typing code.

**Done when** the existing video lesson tests pass unchanged.

## Task 6. Show videos in every reader

**Files:** `rich-text-frame.tsx`, `choice-options.tsx` (`ChoiceRich`), `lesson-image-providers.tsx`, `explanation-content.tsx`, `exam-items.tsx`, `observed-material-view.tsx`, `submission-workspace.tsx`, `material-preview.tsx`, `library-updates.tsx`, `problem-translation.tsx`

- [ ] Split inside `RichTextFrame` and `ChoiceRich`, so that every page using them gets videos. A text without a video must produce the same markup as today.
- [ ] Give the readers their scope (material, class, submission, preview or test attempt) through the providers that already supply pictures.
- [ ] Keep the frame's `sandbox` value unchanged.
- [ ] Check that the live-monitoring statement keeps its scaling, pointer and drawing positions around a player.
- [ ] Check coding problems in test mode: `exam.service.ts` returns pictures for manual items but not for `CODE` or `QUIZ`. Confirm whether pictures are missing there today, and do not repeat that gap for videos.

**Done when** every place that uses `RichTextFrame` or `ChoiceRich` for a field in design section 2 is checked with a video.

---

# Stage C: writing

## Task 7. Editor block and dialog

**Files:** `packages/web/src/components/editor/RichEditor.tsx`; new `lesson-video-node.tsx`, `lesson-video-dialog.tsx`; `video-author-dialog.tsx`, `video-upload-field.tsx`; `packages/i18n/src/locales/{en,ko,vi}/`

- [ ] Register the video block in **every** `RichEditor`, also where the button is hidden. An editor that does not know the block deletes it.
- [ ] Allow the block only at the top level of the document.
- [ ] Take the upload steps out of `video-author-dialog.tsx` into a shared hook, and use it in both dialogs.
- [ ] Add the dialog with Upload and YouTube tabs. Show a tab only when its feature is on.
- [ ] Report a running upload through the same path as pictures, so that Save waits. Closing the dialog cancels the upload.
- [ ] Support undo, delete by keyboard, and copy and paste within one course.

**Done when** adding, moving, deleting, undoing and reloading keep the text and the video in place.

## Task 8. Connect the editors

**Files:** `exercise-workspace.tsx`, `basic-information.tsx`, `manual-author-dialog.tsx`, `choice-fields.tsx`, `short-answer-fields.tsx`, `explanation-author-workspace.tsx`

- [ ] Turn the button on for every field in design section 2, and leave it off for answer options and video lesson descriptions.
- [ ] Block Save during an upload in the coding editor too. It does not track picture uploads today.
- [ ] Show an uploaded video in the author's preview before the first save, when the material has no ID yet.
- [ ] Warn before leaving with an unfinished upload.

**Done when** a new, unsaved material of each type can be created with a video in one pass.

---

# Stage D: copies and release

## Task 9. Copy, import and sync

**Files:** `course-tree-copy.ts`, `library-import-validation.ts`, `course-import-preview.ts`, `asset-retention.ts`, `release.ts`, `validate.ts`, `writer.ts`, `academy-sync.service.ts`

- [ ] Course copy: collect text videos with the existing locked video check, then insert all rows in one statement.
- [ ] Import: report an unavailable or unfinished text video with the existing media reasons.
- [ ] `assetRefsOf`: return `VIDEO` references for text values. The database type already has `VIDEO`.
- [ ] Release: require text videos to be ready, together with `video.media`.
- [ ] Sync: write the rows for new and changed text, and allow the library's video when an academy merges a conflict.
- [ ] Search for any other code that writes these texts, such as the workbook import, and handle it or record why not.

**Done when** copy, import, first sync, update and conflict merge each have a test that plays the video in the target academy.

## Task 10. Flags and rollback guard

**Files:** `env.schema.ts`, `web.Dockerfile`, `compose.production.yml`, `release-v2.yml`, `ci.yml`, `set-v2-release.sh`, `rollback.sh`, `deployment.env.example`, `validate-local.sh`, `docs/operations/video-lessons.md`

- [ ] Add `NEXT_PUBLIC_EMBEDDED_VIDEOS_ENABLED` and `EMBEDDED_VIDEOS_ENABLED`, default off, passed the same way as the YouTube flags.
- [ ] Refuse a rollback to a release without `material_videos` support once a text contains a video. Follow `check-language-floor.sh`. Include YouTube blocks: they have no row, so search the texts.
- [ ] Update the video operations guide, including retention and the guard.

**Done when** `bash deploy/scripts/validate-local.sh` passes and the guard is tested both ways.

## Task 11. Full test and rollout

- [ ] Add `e2e/specs/lesson-text-videos.spec.ts`: upload and YouTube for each material type, student view, refused access, past submission, and test mode with fullscreen.
- [ ] Run it in Chromium and WebKit, and check Firefox by hand. Confirm that Python still runs beside a playing video.
- [ ] Play one video as 20 students on an isolated copy. Record API memory, response times and database connections.
- [ ] Run `pnpm typecheck`, `pnpm lint`, the unit tests and the builds.
- [ ] **Release 1:** flags off. Confirm that existing videos, pictures and lessons work.
- [ ] **Release 2:** set the flag variables before creating the tag. Try each material type in one test course, then look again after 25 hours to confirm that cleanup kept the files.

**Done when** all eight acceptance points in the design are recorded in `docs/qa/`.

## Commits

One commit per task. Push only when the owner asks.
