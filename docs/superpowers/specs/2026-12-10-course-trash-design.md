# Course Trash for deleted problems and materials

**Proposed design · December 10, 2026**

Give each Admin library course and each academy course its own Trash. Deleting an individual problem takes it out of the normal course list, but preserves the original problem and student work. The course header gets a visible **Trash** button that opens a modal with the deleted items and restore actions. There is no global Trash and no need to match existing materials again.

## What staff should see

| Action | Admin library course | Linked campus copy |
| --- | --- | --- |
| Admin moves a problem to Trash | The row leaves the normal outline and counts immediately. It appears in that Admin course's Trash. | Nothing changes until Admin clicks **Publish updates**. |
| Admin publishes the removal of a problem the campus has not changed | The problem stays in Admin Trash. | The original local problem leaves the outline and goes to that course's Trash automatically. No decision is needed. |
| Admin publishes the removal of a problem the campus has changed | The problem stays in Admin Trash. | The problem stays in the campus outline while the Manager or Team Lead reviews the notification. **Use admin version** moves it to that course's Trash. **Keep academy version** keeps it in that course's outline. |
| A campus moves a problem to Trash itself | No change. | Only the selected campus course changes, whether the problem was copied, edited locally, or created there. |
| Admin restores a problem and publishes | The original problem is back in the Admin outline. | Automatically restore the original linked rows put in Trash by that Admin removal, including removals a Manager accepted. No campus click is required. Do not create a second row where the campus kept its version, or undo a campus's own deletion. |
| A campus restores a problem from its Trash | No change. | Restore the original row to that course only. Other campuses do not change. |

For example, Admin moves the Python Track's `print()` practice to Trash and publishes. Mapo changed its grading, so the Manager sees a review while students can still use Mapo's version, if it was visible before. If the Manager accepts the removal, the practice moves to Mapo's Trash. Later, Admin restores it and publishes. The same Mapo practice returns with its previous visibility and student history. The video with the same title, if present, is not touched. If the Manager chose to keep the practice instead, one practice remains in Mapo throughout.

Scope is an individual material row in a course, including coding problems, quizzes, written responses, Turtle activities and other individually deletable materials such as explanations, PDFs and videos. Apply the same rules to an independently copied Admin course and its own linked campus copies. Do not change whole-course retirement or add a new delete or restore flow for courses, modules, or lectures. No permanent delete, empty-trash, automatic purge, or retention timer is part of this feature.

## Trash button and modal

Use the shared `CourseBuilder` and `builder-header.tsx` on the Admin library course page and campus staff course page. Place a secondary, consistently labeled **Trash** button with a trash icon beside the course outline controls, not behind a row menu. Opening it is not destructive, so it should look like a regular toolbar action. Keep the label visible on narrow layouts and leave the button available when the bin is empty. Only authorized staff get this action. The learner view does not change.

```text
Python Track                                  [ Trash ]  [ Collapse all ]

┌─ Trash · Python Track ────────────────────────────────────────────────┐
│ Deleted materials are kept here. Student work is preserved.      [×] │
│                                                                      │
│ print() practice                                       [ Restore ]  │
│ Basics › CH01 · Removed by Admin · Dec 10                            │
│                                                                      │
│ Extra loops practice                                   [ Restore ]  │
│ Basics › CH06 · Deleted in this course · Dec 9                       │
│                                                                      │
│ [ Load more ]                                [ Restore all ] [ Done ] │
└──────────────────────────────────────────────────────────────────────┘
```

- Use the existing Studio Radix modal primitives with `ModalTrigger asChild`. Use an internally scrolling list, a stable header and footer, visible keyboard focus, Escape to close, and return focus to the Trash button when closed. Stack actions under row details on narrow screens. Source labels are text, not color alone.
- Show the course title, item title and type, lesson path, date, and whether Admin or staff in this course removed it. Sort newest first with stable cursor pagination. Load the list when the modal opens. Provide loading, retry, empty, and no-more-items states. Load localized strings for English, Korean, and Vietnamese only on the shared builder and keep them within the locale payload budget.
- Provide **Restore** on each eligible row and **Restore all** scoped to the entire selected course, including items beyond the currently loaded page. While an action is pending, prevent repeat submission for that action. After success, refresh the Trash list and the course outline, keep the modal open, and announce what returned. If some items cannot be restored, leave them in Trash with the reason and report the actual number restored. If a request fails, retain the row and allow retry.
- On a material's row menu and in any material editor with a delete action, use **Move to Trash** with a short confirmation that the material leaves the course list and existing work is kept. Do not show the old hard-delete student-work warning for this action. Preserve the separate visibility toggle. Hiding a material is not deleting it. An item that was hidden before deletion returns hidden.
- Keep the existing campus review notification and route. Use removal-specific copy in the comparison, for example, “Admin removed this problem. Review before moving it to Trash.” Explain the effects of **Use admin version** and **Keep academy version** next to the buttons. Do not send a review solely because an untouched item went to Trash or was restored.

## Identity, storage and publication

- Never delete or recreate the `Material` or its authored children for an in-scope delete or restore. Retain the original ID, library node key and any existing `LibrarySyncLink.localId`, history, drafts, progress, marks, awarded points, feedback and asset references. Trash and restore do not regrade. Use stable identifiers throughout, not titles or list positions.
- Add course-scoped metadata for direct removals, keyed by `materialId`, with actor, time, prior visibility and placement. Keep the material in its original lesson and mark it unavailable. For upstream removals, reuse the existing `LibrarySyncLink.ARCHIVED` record, timestamp and prior visibility. Present both through one course Trash read. A direct campus removal takes precedence if the source is later removed too. Ordinary changes to visibility do not create either kind of Trash entry.
- Admin publication projects only active materials into the release snapshot. The Admin draft outline, release preview and validation must agree about which items are active. Distinguish active-only master release reads from campus merge reads in the course projection. The latter include retained row identities and trash state so a hidden row is not mistaken for a missing row. Adopting a course continues to use only its latest published snapshot. Restoring the same Admin row before a removal is published simply cancels the draft removal. When a previously published removal is undone, the next release sees the same node key again, not a new problem.
- Extend the campus sync presence logic to recognize a retained direct-trash row separately from a historical `LOCAL_DELETED` tombstone. Never clear the live ID or fall through to the create-new-material path. When an Admin deletion reaches an already locally trashed problem, leave that local choice in place. A later source restoration does not override it. Ordinary Admin edits against a directly trashed campus item follow the existing edited-upstream/deleted-locally review policy, with an acceptance restoring the retained row rather than inserting a new one.
- Reuse the existing comparison base, publish, copy job, rollout gates, and review receipts. Where a campus changed a material that Admin removed, an acceptance authorizes its removal from the outline, not overwriting authored content. Retain the real pre-removal comparison base separately from the acceptance decision and compare against it on restoration. Apply independent upstream changes and send overlapping changes through normal review. For an older archive without a reliable base, preserve the campus value when it differs and use the existing unknown-base review. Keep the existing local ownership decision when the campus explicitly chooses **Keep academy version**.
- If campus staff restore a linked item while it is still absent from the published source, record a copy-scoped exception to that removal. Do not trash it again on an unrelated publication. Keep its existing binding. If Admin later restores the same node, clear the removal exception and reconcile the existing row against the retained comparison base without duplicating it. Restoring a directly trashed campus item also restores the campus's saved version. It does not implicitly accept any pending Admin edit.

## Implementation boundaries

**Active content and history.** Use a shared availability predicate for direct Trash and existing archive state. Exclude individually trashed materials from staff outlines, counts, reorder inputs, learner delivery, course previews and copies, and selectors for active materials. Student-history queries must still find their records. Update show-all, visibility, move, import, and editor-save paths so they cannot reveal a trashed item, overwrite it, or purge it accidentally. Reuse the existing reference-PDF checks, stale editor revision handling and post-commit monitoring revocation. Guard new attempts and saves against a trash change that happens concurrently. Keep the existing structural archive behavior for an archived module or lesson rather than exposing its descendants as independent restores.

**Placement and blocked items.** Restore to the original lesson with the saved order position relative to surviving neighbors. If no saved neighbor remains, fall back to the nearest valid position in that lesson. Keep ordering and the `(lectureId, position)` uniqueness constraint consistent in the same transaction, including when many rows return to the same lesson. Validate Restore all against the final batch so a referenced PDF and its exercise can return together. If the original lesson is still archived or a required dependency would remain unavailable, keep the item in Trash and say what needs to be restored first. Do not move items into a different lesson silently. Lesson, module and bulk content operations must not cascade away a recoverable item. This does not change the existing explicitly confirmed whole-course deletion flow, whose impact must include retained work.

**One course per request.** Provide course-scoped list, move-to-trash, restore-one and restore-all operations. Resolve access and ownership once and check it on the server. Preserve the material's existing write permission, such as `exercises.manage` for problems and the existing curriculum permissions for other types. Show only authorized rows and counts. For a mixed course, Restore all only affects rows that the actor can restore. The Admin workspace retains its existing platform permission checks. A course or material ID from a different scope cannot be read or changed. Use ordinary application audit entries with the course, item, actor or sync origin and release if applicable.

**Retries and consistency.** Serialize outline writes with existing course locks, and recheck current entry state, content version, source release, parent and references before acting. Make repeated requests no-ops or return the stored result. Review acceptance and Trash writes commit together. Use bulk reads and updates for Restore all. Restore eligible items transactionally, leave blocked rows unchanged, and return enough information to explain both outcomes. Increment the content revision for a real outline change, not for opening the modal. Refresh the associated course cache and lazy modal read after a successful mutation. Never call legacy destructive per-type handlers for an in-scope delete, including through a stale client.

**Database cost.** Apply active filtering in existing batched tree readers such as `readCurricula` and `withCurriculum`. Do not add a query to the normal outline just to show a badge count. Query Trash only on open or explicit refresh, using one bounded metadata projection per page after access resolution. Return no problem body, source code, student work or private grading content. Use set-based operations as the number of items grows and no reads inside loops. Verify statement counts with the Prisma query-event pattern in `navigation-performance.integration.spec.ts` on disposable Docker PostgreSQL through `COVE_INTEGRATION_DATABASE_URL`. Record measured changes in the implementation commit message.

## Existing copies and rollout

1. Deploy additive storage and the shared projections without changing course IDs, material IDs, sync links, bases, pending reviews, or previous decisions. Already archived individual rows appear in the relevant campus Trash through their existing link. They leave the staff outline and counts, but were already hidden from students. Do not replay historical deletions, publish a release, or enqueue rematching as part of deployment. Previously hard-deleted material is not represented as recoverable merely by enabling this feature.
2. Existing matches, including Mapo's completed matches, keep working. New library adoptions keep creating links at copy time. If a legacy item has no usable link, do not guess or add a matching task because of Trash. Use verified prior copy provenance if available through the existing sync setup. Otherwise leave the item untouched. A paused or unlinked copy does not start syncing because of this feature.
3. Check linked, unmatched, paused and archived counts read-only before rollout. Verify with a disposable course and a linked copy first, then use the existing course-sync rollout controls for campus publication. Keep recoverable data if the feature is rolled back. Do not route a recoverable material back through a binary that would hard-delete it.

## Acceptance checks

| Scenario | Pass condition |
| --- | --- |
| Admin and campus Trash in desktop and mobile layouts | The visible button opens a modal scoped to the current course. Empty, populated, paginated, busy, blocked, and error states work with mouse and keyboard. Another course's rows do not appear. |
| Direct material deletion across supported types | The row and active count change immediately, the item is unavailable, and it appears once in that course's Trash. Restore preserves the material ID, placement, visibility, assets and past work. The irreversible delete path is not called. |
| Admin deletes an untouched linked problem | No campus change before Publish updates. After processing, only that linked material enters campus Trash. A different material with the same title and a separate course remain untouched. |
| Admin deletes a locally changed problem | Only the affected campus gets a review. The problem stays active until the choice. Accepting sends the same row to Trash. Keeping preserves the active campus version, including after a later Admin restore. |
| Admin restores and publishes | Linked rows trashed by Admin, including accepted removals, reappear automatically with no duplicates. A campus's own deletion stays in Trash. A locally restored item remains one item and returns to normal sync when the source returns. Overlapping edits still receive review. |
| Restore all, ordering and safeguards | Restore spans all pages of this course only. Previously hidden rows stay hidden, unavailable dependencies are reported on retained entries, and active ordering has no collisions. Show-all, import, stale saves and direct learner URLs cannot resurrect or access trash. |
| Upgrade, review and history | Seed existing archives, matched and unmatched copies, decided reviews, and historical student records. Trash rollout creates no new releases, matches, jobs or reviews. Staff history stays accessible, and the next real publish respects all prior links and decisions. |
| Authorization, retries and statement counts | Unauthorized/cross-course operations fail without exposing another course's Trash. Duplicate or stale requests cannot duplicate items or effectively change a different release. Outline query counts do not increase and modal/batch reads stay bounded with a larger fixture. |

Extend the existing library sync archive, guards, notifications, and legacy-link integration coverage, plus the material deletion/navigation tests and a shared course-builder browser flow. Use a disposable PostgreSQL fixture for the full publish and restore cycle. Leave local development services, including the Cove API on port 4000, stopped after implementation verification.

Related designs are [Library course synchronization](2026-11-18-library-course-sync-design.md), [Enable library updates for existing academy course copies](2026-11-30-legacy-library-copy-sync-design.md), and the [library sync operations guide](../../operations/library-sync.md).
