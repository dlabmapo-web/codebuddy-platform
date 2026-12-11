# Keep untouched exercises Not Started

Date 2026-12-11 (Asia/Seoul)

Status — Proposed

Base — `feat/cove-studio-v2` at `8b71f4a6`

## What the student saw

The student briefly opened Problem 6 without editing, then solved and submitted Problem 4. When grading returned, Problem 4 became **Solved** and Problem 6 showed the amber **In Progress** clock. Opening Problem 6 did not create progress, and Submit only sent Problem 4.

The workspace flushes the outgoing editor before switching exercises. On a fresh exercise, the editor displays starter code but the save queue correctly has no last saved text (`null`). The flush compares the two and sends a draft even if the starter is an empty string. A hidden or closing tab can do the same through the draft beacon. The API treats a draft row as evidence of work, so the sidebar refresh after Problem 4's verdict reveals the false status for Problem 6. [Workspace](../../../packages/web/src/app/%28studio%29/academy/%5BacademySlug%5D/learn/exercises/%5BmaterialId%5D/_components/workspace.tsx) · [Draft autosave](../../../packages/web/src/app/%28studio%29/academy/%5BacademySlug%5D/learn/exercises/%5BmaterialId%5D/_hooks/use-draft-autosave.ts) · [Outline status](../../../packages/api/src/learn/curriculum-outline.service.ts)

## Expected behavior

| Student action | Expected result |
| --- | --- |
| Open a fresh exercise, read it or run unedited starter code, then switch exercises, hide or close the tab, or reload | Untouched starter text remains display-only for autosave. No local draft, save request, or draft beacon is created. The save indicator stays idle and the exercise stays **Not Started**. |
| Edit without submitting, then leave immediately | Save the outgoing work under its own exercise. Once saved, it can appear as **In Progress**. This includes intentional edits that leave the code empty or return it to the starter text. |
| Reopen an exercise with saved or recoverable work | Keep normal server draft and IndexedDB recovery behavior. Opening does not rewrite an unchanged server draft. A newer recovered local draft remains eligible for sync. |
| Submit valid, unchanged starter code where Submit is enabled | Keep the explicit save and submission for the current exercise. The normal verdict determines its graded status. No other exercise changes because of this submission. |
| Open a historical submission without editing it | Keep it read-only as far as autosave is concerned. Passive actions do not replace the current draft with the historical submission. |

## Design

Put the decision in the shared `useDraftAutosave` hook. Track whether the current editor buffer represents work that may be saved, separately from the last confirmed server text and revision. A freshly displayed starter or historical submission is not new work. A real edit, a reset that changes the buffer, a recovered local draft chosen over the server copy, or explicit Submit makes the buffer eligible. Initial editor events, file or cursor movement, and merely loading a neighbor do not. Do not use equality to the starter as an eligibility rule. An edit can legitimately end up with the exact same text.

Use the same eligibility in passive flushes, including the client handoff before collaboration, in `visibilitychange` and `pagehide` handling, and in the save indicator. If an eligible buffer has changed from the last confirmed copy, keep the existing idle save, final flush, beacon fallback, local recovery, and stale-revision conflict behavior. Do not seed the queue with starter text as if the server had saved it. The queue still owns deduplication and revision ordering. Keep an explicit Submit on its existing path, even when the buffer was never edited.

Keep eligibility tied to the current user, academy, exercise, and draft generation. Previous/Next reuses the editor, so the outgoing flush must use its own buffer and generation before the next exercise replaces it. A late IndexedDB read or save acknowledgement must not turn the destination's starter into draft work. The same hook also serves quiz answers and staff practice. Preserve intentional answer selection and existing practice save routing. Do not change grading or the sidebar refresh.

Changing the sidebar alone would hide the status without preventing phantom drafts from appearing elsewhere. Filtering drafts by code text would discard legitimate work and require the outline to load code it does not otherwise need. Keeping the fix in autosave prevents the bad write with no schema or API change, no additional reads, and no change to the SQL statement budget.

## Scope and known limits

This prevents new phantom drafts from passive browser autosave. It does not delete or relabel existing drafts. An old empty draft or one that matches today's starter may contain intentional work, and existing rows do not record how they were created.

The monitoring gateway can independently seed a draft for a teacher's shared document, even in read-only watch mode. The browser should no longer send a redundant draft during that handoff, but the gateway's creation and the resulting status are outside this fix. Making passive teacher watches invisible to progress would require distinguishing collaboration seed records from saved work without deleting documents or edits. [Monitoring draft seed](../../../packages/api/src/monitoring/monitoring.gateway.ts#L1935)

## Acceptance checks

1. **Replay the report.** In a seeded student session with no prior work on A or B, open A with an empty editor, switch to B, edit and submit a correct answer, and wait for the verdict-driven outline refresh. B is **Solved** and A is **Not Started**. Verify no draft save or beacon was sent for A and that a fresh server read still returns `draft: null` for it. Repeat with a nonempty starter on A. Use fresh fixtures in a disposable local database so earlier test runs cannot mask a bad write. [Student journey coverage](../../../e2e/specs/student-journey.spec.ts)
2. **Cover the passive paths at the hook boundary.** Add a real-hook regression spec for `useDraftAutosave`, with IndexedDB, the save request, and the beacon under test control. For untouched blank and nonempty starters, assert no write on navigation, pre-collaboration flush, `visibilitychange` to hidden, and `pagehide`, including a departure before local hydration finishes. Assert idle save state. Exercise the shared hook with an unanswered quiz and verify that selecting an answer still saves.
3. **Protect real work.** Navigate before the idle timer after editing A, and verify A saves without writing anything to B. Cover delayed acknowledgements, a newer recovered local draft, an intentional empty draft, and an edit that returns to starter text. For a real unsynced edit, both page-leave signals should produce only one beacon, and a rejected beacon should still fall back to the existing sync path.
4. **Keep submission and review behavior.** Verify that explicit Submit with unmodified, valid starter code still saves and submits the current exercise. Verify an untouched historical submission never replaces a saved draft on navigation or tab hide.
