# Library visibility and campus overrides

**Proposed design · 28 December 2026** · [Library synchronization](2026-11-18-library-course-sync-design.md) · [Operations guide](../../operations/library-sync.md)

## Decision

When a campus copies a course, copy the entire published curriculum, including hidden modules, lectures and materials. **Follow Library** is the default for newly copied items. Publishing a later visibility change updates linked campuses automatically unless a campus has chosen its own setting for that item.

This lets head office release a curriculum week by week. A campus can teach ahead or wait for a class to catch up. A one-time copy would require repeated manual work. Forcing every update would undo campus decisions.

The rule applies to every course language and every material type, including problems, quizzes, PDFs, videos and Arduino practice. A campus is an academy in the code. Each copy of a course has independent settings, even within one academy.

## Example · Release Week 2

Head office publishes **Arduino Basics** with Week 1 visible, Week 2 hidden and Week 3 hidden. Gangnam, Mapo and Bundang each copy the course and assign it to a class. All three receive Week 2 immediately. Authorized staff can prepare it. Students cannot open it yet.

Mapo chooses **Always hidden** because its class needs another week. Bundang chooses **Always visible** because its class is ahead. Gangnam leaves the default.

| Event | Gangnam · Follow Library | Mapo · Always hidden | Bundang · Always visible |
| --- | --- | --- | --- |
| After the campus choices | Hidden | Hidden | Visible |
| Admin saves Week 2 as visible | Hidden | Hidden | Visible |
| Admin publishes and each copy finishes syncing | Visible | Hidden | Visible |
| Admin later publishes Week 2 as hidden and sync finishes | Hidden | Hidden | Visible |

If Mapo selects **Follow Library** after the first update, Week 2 opens immediately there and closes on the next published hide. Week 3 stays hidden throughout. A fourth campus copying between Save and Publish gets the previous published version.

## What each control means

| Control | Who uses it | Effect |
| --- | --- | --- |
| Publish or unpublish the Library course | Platform Library manager | Controls availability for new copies. Existing campuses keep their courses. |
| Show or hide a Library row | Platform Library manager | Edits the draft default for one module, lecture or material. |
| Publish updates | Platform Library manager | Captures a release and queues updates for linked copies. |
| Follow Library | Authorized campus curriculum manager | Uses the latest successfully applied default for this row and follows future releases. |
| Always visible / Always hidden | Authorized campus curriculum manager | Pins the row's own setting until the campus resets it, even if it already matches the Library. |
| Course visibility and class assignment | Campus | Continue to control whether students can reach the course. |

### Parent and child behavior

Student access requires the existing enrollment and class assignment checks plus a visible campus course, module, lecture and material. Other access rules, including test availability, still apply.

- Hiding a module changes only that module. Preserve every child's setting and override.
- A visible lecture cannot bypass a hidden module. Show **Hidden by Week 2** beside the lecture so staff understand why.
- Reopening Week 2 reveals only eligible children. An individually hidden solution or problem stays hidden.
- Apply the same rules to navigation, direct links, document delivery, drafts, execution and submissions. A hidden row stays available to authorized staff through existing preview permissions.

**A Library default is a teaching schedule.** A campus manager can reveal content early. Confidential exams that need a central lock must use separate access restrictions. This feature does not introduce an embargo.

## Authoring experience

**Platform → Library → Course.** Enable the existing eye control on module, lecture and material rows in [ModuleCard](<../../../packages/web/src/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/_components/module-card.tsx>) and [LectureRow](<../../../packages/web/src/app/(studio)/academy/[academySlug]/(framed)/content/courses/[courseId]/_components/lecture-row.tsx>). Label it **Visible by default at campuses** or **Hidden by default at campuses**. Distinguish inherited hiding from the row's own value. Move dialogs show draft settings. The campus copy preview shows published settings. Keep the course listing switch separate.

**Publish updates.** A visibility-only change enables publishing. Count rows made visible and hidden, show their paths, and distinguish these direct edits from affected descendants. Show linked copies and preserved overrides using a batched summary. Label the preview as an estimate because campus choices can change before sync. Saving a draft sends no updates. Reverting the only edit clears the pending change.

**Campus → Course.** On linked rows, open a three-choice menu from the eye control. Show the applied Library value and a **Campus override** badge when pinned. Allow a manager to pin an already hidden row. Resetting to **Follow Library** shows the resulting state before confirmation. A paused copy uses its last applied release and indicates that updates are pending.

Keep the ordinary eye toggle on campus-created content. An explicit bulk **Show all** or **Hide all** action must preview how many linked rows it will pin. Provide a separate reset for selected linked rows. Changing a parent alone never performs a bulk edit. Use existing permissions, keyboard controls and English, Korean and Vietnamese translations.

## Implementation contract

### 1. Capture visibility in the release

This revises decisions D3 and D8 in the [current sync design](2026-11-18-library-course-sync-design.md) and the visibility exclusion in the [merge catalog](2026-11-18-library-course-sync-merge-units.md). Today the [writer](../../../packages/api/src/library-sync/writer.ts) gives new sync additions a visible flag. Initial adoption hides videos, multiple-choice and short-answer materials. The [release preview](../../../packages/api/src/library-sync/release-preview.ts) also derives visibility from type. Enabling the eye icons alone would leave both paths unchanged.

Use these proposed fields in the [Prisma schema](../../../packages/api/prisma/schema.prisma). Keep visibility outside the three-way merge for lesson content.

| Storage | Meaning |
| --- | --- |
| Library module, lecture and material · nullable `libraryDefaultVisible` | Draft choice on the master. A missing choice uses the existing adoption default. Ignore this field on campus rows. |
| `LibraryReleaseNode.defaultVisible` | Immutable resolved boolean for each published module, lecture and material. Older releases may contain null. Exclude the course root. |
| `LibrarySyncLink.visibilityMode` | `FOLLOW_LIBRARY`, `ALWAYS_VISIBLE` or `ALWAYS_HIDDEN`. Null protects pre-existing local settings until a manager opts in. |
| Campus row · existing `isVisible` | The resolved setting of this row alone. Student reads continue to use the existing ancestor checks. |

Use one resolver for draft display, release comparison, preview, adoption and sync. For legacy rows without a published default, derive the same adoption default from the snapshot's kind, material type and short-answer rule. Modules, lectures and other materials default to visible. Historic master flags were never a reliable indication of author intent. Never read an unpublished master to fill a missing release value.

Update [release capture and comparison](../../../packages/api/src/library-sync/release.ts), [draft summary and publish checks](../../../packages/api/src/library-sync/library-release.service.ts) and the initial release path together. Include the resolved default in change detection. Increment the master's revision on a real draft change so a stale publisher must refresh. Compare normalized values for old releases to avoid marking every row changed. A campus visibility change must leave content customization and grading revisions untouched.

Handle the [legacy initial release fallback](../../../packages/api/src/library-sync/release-access.ts) before accepting drafts. For an already listed master with no snapshot, capture its existing published state under the course lock before the first visibility edit. For a new master, capture the first snapshot when the admin first publishes it. Previewing or copying must never promote a pending visibility edit.

### 2. Apply the campus decision

1. [Adoption](../../../packages/api/src/content/library/academy-library.service.ts) reads the latest published release. Write all rows and links in the existing transaction. Set each new link to follow and copy its own default, including hidden children. The published preview and resulting copy must agree.
2. A [sync run](../../../packages/api/src/library-sync/sync-run.ts) uses the target release and stable node keys. For a following row, write the target default. For a pinned row, keep its explicit value. For a protected legacy row, keep its current value. An override applies only to visibility. Ordinary content changes still merge normally.
3. New additions follow their published default from their first insert. A hidden addition must never be briefly student-visible. Evaluate parents using the final campus tree, including local moves. Keep local-only content, removed items, trash and archive rules intact. A visibility change cannot restore deleted work.
4. On a campus mode change, resolve against the copy's applied release under the same course lock used by sync. Check the actor, copy, linked row, expected applied release and link version. Store mode and value together, including when only the mode changed. Reject stale edits with a refresh prompt. Audit the actor, copy, row, release and old and new settings.
5. Route existing row, material-specific and bulk writes through the same policy. Saving unrelated lesson text or a sketch must never pin visibility. Keep permissions enforced in the API. A campus manager cannot modify the master or another campus's copy.

Reuse the [existing job worker](../../../packages/api/src/library-sync/sync-job.service.ts), rollout gates, pauses, retries and per-copy transactions. Publish queues work. Student access changes when that copy commits. Retry against the latest target without duplicate effects. Invalidate affected outlines and previews after a change in either direction. Revoke affected live monitoring sessions on hide. Preserve drafts, submissions, progress, grades, points and attempt history.

### 3. Protect dependencies and ongoing work

| Situation | Required behavior |
| --- | --- |
| Visible practice depends on a hidden PDF or hidden PDF ancestor | Validate the complete proposed tree, including campus-only dependents. Reject invalid publication or local edits with the affected paths. If a campus override causes the conflict during sync, keep that copy on its prior release and show the conflict for review. |
| A change would interrupt an active test | Reject a direct campus change or defer the affected copy's sync until the attempt ends. Check ancestor changes too. Recheck on retry without consuming the normal failure budget. |
| A copy is paused, disabled or fails validation | Preserve its last applied access and show pending or blocked status. Other campuses continue independently. Resume or retry against the newest release after resolution. |
| An archived item returns through the existing restore process | Preserve its mode. Following rows use the current published value. Pinned and legacy rows retain their saved local choice. Revalidate access before restoring. |

Use the same proposed visibility calculation in PDF dependency checks and the writer. The current assumption that every added row is visible must be removed. A blocked transaction must leave student access and the applied release number unchanged. Record the reason separately so staff can resolve it and retry.

## Existing campuses and rollout

1. Add nullable fields without rewriting published releases or campus visibility. Existing linked rows start with **Keep current campus setting** as a migration status. Do not infer intent by comparing two equal booleans.
2. Offer **Enable Library visibility sync** with a preview of the applied release, current and proposed values, affected descendants and any blockers. Allow selection by subtree. Confirm only reviewed rows, preserving explicit overrides unless individually reset. Reject a stale preview. Unselected rows retain their current behavior.
3. Newly added linked items follow their published default even in an older copy. Existing rows connected through [legacy matching](2026-11-30-legacy-library-copy-sync-design.md) retain their local settings. A title match alone never authorizes a change. Offer **Follow Library** only after the link has an applied release containing the row.
4. Enable publishing only once all active readers and workers understand the new fields. Pilot with one Library course and two campuses. To pause rollout, stop new visibility publications and processing for affected copies. Keep applied values and overrides intact. Avoid running an older writer against releases with hidden additions.

## Verification before release

| Check | Expected result |
| --- | --- |
| First copy and week-two release | Reproduce the three-campus example, including a copy made while the admin has an unpublished draft. Repeat with a listed master that initially has no snapshot. |
| Visibility-only publish | Save, revert, publish, retry and skip an intermediate release. The final state matches the latest applicable release, including explicit same-value pins. |
| Hierarchy and access | A hidden parent blocks student navigation and direct requests. Showing the parent preserves hidden children. Verify mobile, desktop and staff preview. |
| Material coverage | Exercise every supported type, including a hidden addition, an explicitly visible video and a PDF linked to Arduino practice. Preview matches adoption. |
| Migration and isolation | Existing settings survive upgrade, selective opt-in, duplicate course copies, local moves, archive and restore. Unauthorized and cross-campus writes fail. |
| Concurrency and recovery | Race an override with sync, reject stale previews, defer an active exam and resolve a PDF conflict. No partial release, lost override or changed grade. |
| Performance | Compare small and large courses on disposable Docker PostgreSQL through `COVE_INTEGRATION_DATABASE_URL`. Count SQL statements for outline, preview, adoption and sync. Record before and after counts. |

Extend the [sync integration tests](../../../packages/api/src/library-sync/library-sync.integration.spec.ts), [dependency tests](../../../packages/api/src/library-sync/library-sync-guards.integration.spec.ts) and [navigation statement-count tests](../../../packages/api/src/content/navigation-performance.integration.spec.ts). Add a browser scenario with a Library manager, campus managers and students. Load control metadata with the existing staff outline during server rendering. Batch reads and writes by kind. Student requests need no new Library queries, per-row requests or polling.
