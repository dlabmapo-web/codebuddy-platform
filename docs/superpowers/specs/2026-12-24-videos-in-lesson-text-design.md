# Videos inside lesson text

24 December 2026 · Reviewed at `15262eec` (v2.0.95) · Implemented on `fix/v2-issue`, not released

[Implementation plan](../plans/2026-12-24-videos-in-lesson-text-implementation.md) · [Video operations](../../operations/video-lessons.md)

## 1. Goal

A teacher writing a problem or lesson can put a video between paragraphs, the way they already add a picture. A student opens the material and sees the text, pictures and video together.

Today the editor supports pictures only. A video needs a separate video lesson, so a student has to leave the problem to watch it.

## 2. Where it applies

| Material | Fields that get the video button |
| --- | --- |
| Coding problem (all languages) | Problem description |
| Quiz made in the problem editor | Problem description |
| Multiple choice | Instructions, problem description, explanation |
| Short answer | Instructions, explanation |
| Written response | Instructions |
| Turtle | Instructions |
| Explanation lesson | Main text and reference text |

**Not included:**

- **Answer options.** An option is a clickable choice; player controls inside it would conflict with selecting it.
- **Video lesson description.** The material is already a video.
- **PDF materials and plain text boxes** (input format, hints, a written response's model answer). They do not use this editor.

## 3. What people see

### Teacher

One **video button** beside the picture button opens a dialog with two tabs:

1. **Upload:** choose a file, with the existing progress, pause, retry and size limit.
2. **YouTube:** paste a link. The same links are accepted as for YouTube video lessons.

The video becomes its own block. The teacher can write above and below it, move it, or delete it. The block shows *Preparing*, *Ready* or *Unavailable*.

- The file uploads inside the dialog. **Add to text** becomes available when the upload finishes, so a text never holds a half-uploaded file. Closing the dialog cancels the upload.
- Saving is allowed while the video is being prepared. The block says that it will appear when it is ready.
- A file dropped on the editor opens the Upload tab with that file.

### Student

| State | Shown in the text |
| --- | --- |
| Ready | The player. It never starts by itself |
| Preparing | "This video is being prepared" |
| Failed or removed | "This video cannot be played". The rest of the problem works |
| YouTube in a browser without credentialless frames | The existing link to open Cove's video player |

Watching does not affect progress, score or completion. Teachers who need watch tracking should use a video lesson.

### Teacher watching a student

Live monitoring and submission history show the same text with a working player. Playback is not synchronized: the teacher's player is their own.

## 4. How it is stored

The text holds a reference, never a file address:

```html
<div data-lesson-video="0b58577b-f34b-4544-b94d-d2c433695e91"></div>
<div data-lesson-youtube="dQw4w9WgXcQ"></div>
```

The block is allowed only at the top level of the text, not inside a table, list or quote. A text may hold at most **10** videos.

One shared module in `@cove/shared` creates, finds, validates and splits these references. The editor, both sanitizers, the API and the readers all use it.

### New table: `material_videos`

| Column | Purpose |
| --- | --- |
| `material_id` | The material. Deleting it deletes the row |
| `asset_id` | The uploaded video |
| `audience` | `PUBLIC`, or `PRIVATE` for a short-answer or multiple-choice explanation |
| `is_current` | False when the video was removed from the text but submissions still show it |

The key is `(material_id, asset_id, audience)`, with an index on `asset_id`. The table is service-only, like the other private video tables. YouTube videos need no row.

The table is needed for two reasons:

- **Keeping files.** The video worker deletes videos older than 24 hours that no video lesson, watch record or library snapshot uses. Without a new link, a video added to a problem would play for a day and then disappear.
- **Cheap access checks.** Playing one video makes many requests. Each check must not load a description of up to 500,000 characters.

Rows are written in the same transaction as the text. When a video is removed from the text, its row is deleted, or kept with `is_current = false` if the material has submissions.

## 5. Who can watch

The rule is the same as for pictures: **whoever may read the text may watch its videos**.

| Reader | Condition |
| --- | --- |
| Student | The material is reachable for them, and the row is current and `PUBLIC` |
| Student, explanation | Also has a completed attempt that shows the explanation |
| Student or teacher, past submission | The frozen text of that submission contains the video |
| Student in a test | The material is in their attempt. Explanations follow the test's own setting |
| Author or reviewer | `curriculum.review` in that academy |

The original upload is never served. Media goes through the same-origin gateway, which rechecks access on every request, supports Range and is never cached publicly. The API routes are `GET /lesson-videos` (state of all videos in a text) and `GET /lesson-videos/media`.

A test's problems open only through an attempt. Their videos are refused through the ordinary material route.

On save, a **new** uploaded reference must belong to the same academy and course, and must not be failed or deleted. A reference that was already in the text is accepted, because a copied course keeps the library's video.

## 6. Showing the video

There are three readers today: lesson text in the page, a sandboxed frame with scripts disabled, and the multiple-choice reader. A player cannot run inside the sandboxed frame.

So the text is **split at each video**. Every text part uses its current reader unchanged, and the player is placed between the parts by the page itself. This works for all three readers, keeps the sandbox as strict as it is now, and keeps the player away from text the browser translates.

`VideoPlayer` currently also saves watch progress and reports the playhead to teachers. Its playback part is separated so that text videos use the same controls, quality choice and MP4 fallback without tracking.

A player is created only when its block comes near the visible part of the page, so closed sections such as past submissions load nothing. An uploaded video downloads only its poster until the reader presses play.

The library comparison has no course to play from. It shows a labelled placeholder for an uploaded video.

## 7. Copies and library sync

Videos are shared by reference, as video lessons are. No file is duplicated.

- **Course copy and library import:** create the rows for the new materials. An unavailable video blocks an import with a clear reason. A video still being prepared blocks it too, as for video lessons.
- **Library release:** a release needs every text video to be ready, and keeps the file while a snapshot refers to it.
- **Sync to academies:** rows are updated with the text, including when an academy resolves a conflict.
- **Trash:** a material in Trash keeps its rows, so restoring it restores the video.

## 8. Other behavior

- A text with only a video counts as content, so an explanation can be just a video.
- The AI teacher sees `[video]` at that place. It cannot watch the video.
- Translation skips the video block.
- The existing limits apply: file size, 100 GB of originals per course, and three unfinished uploads per teacher.

## 9. Risks

| Risk | Handling |
| --- | --- |
| Rolling back to an older release. Its worker does not know the new table and would delete the files; its sanitizers would remove the blocks on the next save | Refuse a rollback below this release once a text video exists, as is done for C/C++ |
| A browser tab opened before the release saves the text and drops the block | Release with the button off. Turn it on in a later release |
| A private explanation video leaks before completion | `PRIVATE` rows and a test for each reader |
| Many students play one video at once | Media passes through our web and API servers. Test a class of 20 before turning it on |
| YouTube shows related videos, also during a test | Documented. Teachers can upload the file instead |

## 10. Acceptance

1. In every field in section 2, a teacher can add an upload and a YouTube video, save, reload and still see both.
2. A student can watch both in Chrome, Safari and Firefox, on desktop and mobile width. Python still runs on the same page.
3. An uploaded text video still plays after the worker's cleanup has run on assets older than 24 hours.
4. A student outside the class, a signed-out visitor and a student who has not finished the attempt cannot load a video they should not see.
5. A copied or synced course plays the video, and still does after the original material is deleted.
6. A past submission still shows the video that was there when it was submitted.
7. A material without videos uses the same number of SQL statements as before. The number does not grow with the number of videos.
8. Fullscreen video in a test does not end or interrupt the attempt.

## 11. Decisions

| Decision | Choice |
| --- | --- |
| Upload and YouTube | Both |
| Watching counts toward score or progress | No |
| Materials | All materials that use this editor, not only coding problems |
| Answer options and video lesson descriptions | Left out, for the reasons in section 2 |
| Subtitles on text videos | Not in the first version |
