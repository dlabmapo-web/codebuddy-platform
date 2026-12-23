# Batch 1 · Security and phone layouts

**Status** · Implemented 23 December 2026, not merged. Part of the [UI and UX review fixes](README.md).

Paths starting with `(framed)/` or `learn/` are inside `packages/web/src/app/(studio)/academy/[academySlug]/`. Other paths are inside `packages/web/src/` unless they start with `packages/`.

## 1. A problem description can run script in the teacher's session

**Severity** · High. Confirmed locally.

**Problem.** The submission review page inserts the problem description into the page as raw HTML. The API stores the description exactly as it was sent. Anyone who can edit a problem can therefore run script as any teacher or manager who opens the Problem tab of a submission.

**How it was confirmed.** An `<img src=x onerror=…>` marker was added to a description in the test database. It ran on the teacher's review page. It did not run on the student exercise page, which shows the same description through `RichTextFrame`.

**Where**

- `(framed)/teach/classes/[classId]/students/[membershipId]/submissions/[submissionId]/_components/submission-review.tsx:230`
- `packages/api/src/content/course.service.ts:1554` stores `input.description` unchanged

**Fix**

- [x] Replace the `dangerouslySetInnerHTML` block with `RichTextFrame` from `components/studio/rich-text-frame.tsx`. Without `translateProse` it uses a sandboxed frame that does not allow scripts.
- [x] Wrap it in the existing `ExerciseImageProvider`, so private lesson images (`cove-asset:`) load. Check that a teacher's access works with it.
- [x] Add a component test with an `onerror` image and a `<script>` tag. Neither may run or appear in the parent document.
- [x] Search for other uses of `dangerouslySetInnerHTML`. The review found three more: the Turtle boot script, `rich-text-frame.tsx` and `choice-options.tsx`. Confirm each only receives fixed or cleaned HTML.

**Follow-up, separate change.** Also clean descriptions in the API when they are saved. `sanitizeDescriptionHtml` in `packages/api/src/content/import/description-html.ts` already does this for Excel imports. Test it against real descriptions first, because it may remove formatting that the editor allows.

**Done when** the test passes and a normal description, including images and code, still looks right on the review page.

## 2. Students cannot open their profile menu on a phone

**Severity** · High. My page and Sign out are both in this menu.

![Student header on a phone, with the avatar missing](images/m-stu-classes.jpg)

**Problem.** The "academy · name" label pushes the avatar off the screen. At widths of 360, 390 and 430 px the avatar starts at 408 px and ends at 444 px. The page clips sideways overflow, so the student cannot scroll to it. On desktop the same label cuts off the student's own name.

**Where** · `(framed)/_components/studio-chrome.tsx:252`

**Fix**

- [x] Hide the label below `md`.
- [x] From `md` up, let the academy name shrink and keep the student's name whole. Use two spans instead of one truncated string.
- [x] Check a long academy name in all three languages.

**Done when** the avatar is fully visible and opens its menu at 360 px, and the student's name is readable at 1440 px.

## 3. The course drawer covers the problem and the code on a phone

**Severity** · High. This happens every time a student opens a problem.

![The course drawer covering the problem](images/m-stu-exercise.jpg)

**Problem.** The drawer always starts open. On desktop it sits beside the work, which is right. Below the docking width it floats on top, and it also stays open when the student switches to the Code tab.

**Where**

- `lib/workspace/use-navigator-panel.ts:15`, where `initiallyOpen` defaults to `true`
- `components/workspace/curriculum-navigator.tsx:152`, which renders the panel when open
- `lib/workspace/navigator-geometry.ts`, which defines docking at `md` for students and `lg` for teachers

**Fix**

- [x] Keep it open by default when docked, and closed by default when it would float.
- [x] Avoid a flash on load. The server cannot know the screen width, so `useIsMobile` alone would show the drawer and then hide it. Instead, keep an "untouched" state and hide the untouched panel with CSS below the docking width. Once the user opens or closes it, follow their choice.
- [x] Make sure the trigger's `aria-expanded` matches what is on screen, and that the first tap opens the drawer.
- [x] Use the right docking width for each caller. The hook is shared by the student, staff, quiz, live, classroom, PDF, video, manual and explanation workspaces.

**Done when** a phone opens on the problem with no flash of the drawer, the desktop view is unchanged, and Escape still returns focus to the trigger.

## 4. Names disappear on a phone for managers

**Severity** · Medium.

| Members list | Course editor |
| --- | --- |
| ![Members list without names](images/m-mgr-people.jpg) | ![Course editor without problem titles](images/m-mgr-course.jpg) |

**Problem.** In the Members list, every column has a fixed width except the name. On a phone the fixed columns use all the space and the name gets none. In the course editor, the icons and badges do the same to the problem title, which shrinks to about 2 px and overlaps the visibility icon.

**Where**

- `(framed)/people/_components/people-directory.tsx:225`
- `components/studio/data-table.tsx:448`, which applies the fixed table layout
- `(framed)/content/courses/[courseId]/_components/lecture-row.tsx:201`

**Fix**

- [x] Give the Members table a minimum width that leaves about 180 px for the name, and let it scroll sideways inside its card.
- [x] Prefer hiding less important columns on a phone (joined, last change, classes) so little scrolling is needed.
- [x] In the course editor, move the visibility, AI and difficulty controls to a second line below `md`, so the title gets the full width.
- [x] Check other tables that use `layout="fixed"` and have one column without a width.

**Done when** names and problem titles are readable at 360 px, and nothing overlaps.

## Verification for this batch

- [x] Add a Playwright check at 390 × 844 that the avatar is inside the viewport, the drawer is closed on load, and the first member's name is visible.
- [x] Check by hand at 360, 390, 768 and 1440 px, in light and dark.
