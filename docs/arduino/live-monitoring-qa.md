# Arduino live monitoring rehearsal

Use this checklist for the [classroom behavior](live-monitoring.md) and [implementation plan](live-monitoring-plan.md). The checklist covers the full release rehearsal. A partial local check leaves the corresponding box open.

## Local evidence on 17 December 2026

- Two signed-in Chromium sessions used disposable PostgreSQL and Redis, the local compiler and a simulated USB device. The teacher changed the sketch and the student changed a header. The teacher saw the board connect, upload verification, the result after reloading, an earlier build marked stale, and a compile failure on another exercise. Opening its diagnostic navigated to the code. The student retained upload control. The [paired browser test](../../packages/api/scripts/arduino-browser-test.mjs) runs inside the local Arduino suite.
- Separate local Python and C pairs exchanged edits and showed matching program output in the teacher view. The synthetic ten-question Arduino assessment also completed with student and teacher scores.
- The [disposable database spec](../../packages/api/src/monitoring/collaboration-document.integration.spec.ts) counted 12 statements for preview and 15 for live detail after resolving class scope. The projection reuses the exercise read. A cold document load takes two statements and a flush takes one. Each incoming Arduino document update adds one publication check. Status delivery adds no SQL.
- Outstanding checks include a paired physical USB run, multi-academy load and isolation rehearsal, mixed versions, and the actual transferred lessons. The test device cannot confirm physical output. Raw serial sharing is outside this release.

## Set up

Use synthetic accounts and disposable infrastructure. Sign in as the student and teacher in separate browser profiles with different window sizes. Prepare a second teacher, another student, another class and a separate academy. Include a student enrolled in two classes. Provide these fixtures in the [local server](../../packages/api/scripts/arduino-e2e-server.mjs).

- LCD exercise with editable `sketch.ino` and `display.h`, plus a protected header.
- Single-file Blink, a practice lesson, a graded mission and a timed Arduino question.
- A private exercise the teacher cannot access, a PDF, a Python exercise and a multi-file C exercise.

Run the [Arduino browser suite](../../packages/api/scripts/arduino-browser-test.mjs) run by `pnpm test:arduino:local`. Reuse [pointer parity assertions](../../e2e/specs/monitoring-pointer-parity.spec.ts). The existing Arduino command alone does not establish monitoring parity. Use simulated ports in automation. Keep a real USB check separate.

## Core rehearsal

| Done | Student action | Teacher action and expected result |
| --- | --- | --- |
| [ ] | Open LCD and change a string in the sketch. | Watch without editing. The same text arrives without refresh. Typing is blocked until help is active. |
| [ ] | Point at a word in the instructions and a code token. Scroll the editor independently. | Point back at the same targets. In both directions, confirm the arrow stays on the intended word or token. Record offsets. A different file must never show a misplaced arrow. |
| [ ] | Open `display.h` with the keyboard while leaving the mouse still. | Follow to the same header. Pause by opening the sketch. Student stays in the header. **Return to live** restores the header. |
| [ ] | Watch while the teacher enters help. Type in the sketch while the teacher edits the header. | Confirm the help indicator, edit the header, then edit the sketch. Both sessions converge. Refresh and verify both edits persist. Neither side can change the protected header. |
| [ ] | Compile with USB disconnected. Introduce an error in the header, compile again and fix it. | Confirm target-specific progress, success, failure and recovery in the student's run panel. Open the correct error location without moving the student. No extra compiler job is created. |
| [ ] | Compile successfully, then wait while the teacher edits and undoes the change. | Verify old results become stale. Upload stays unavailable until a new valid build. Repeat with an edit while a compile is pending. |
| [ ] | Connect, cancel the chooser, reconnect and upload. Simulate verification failure and retry. | Observe accurate connection and upload states without a permission prompt on the teacher machine. No teacher action can operate the board. No automatic submission. |
| [ ] | Start a simulated upload. Have the teacher edit, then close the watch. | Keep the write uninterrupted. Verify the original revision is identified and stale firmware cannot be reused. |
| [ ] | Switch LCD → Blink → LCD quickly. Switch again while the teacher is browsing history or has pending edits. | Follow the latest exercise when live. Preserve deliberate previews and unsaved work. Return to the latest file. Repeat help on Blink. No edits or output reach the previous draft. |
| [ ] | Submit the graded mission and open the next material. | Verify a single submission with the exact current bundle. Practice stays ungraded. Teacher grading and review still work. |
| [ ] | Open a timed test, PDF, Python and C in turn. | Enforce existing test restrictions. No Arduino telemetry or edit access carries over. Check normal navigation, terminal, pointer and help behavior again. |

Repeat the primary flow in Korean and English, at a narrow laptop width and with keyboard navigation. Capture paired screenshots for the same file, different scroll positions, locked file, failed build and return to live. Use fixture identities only.

## Failure and privacy checks

- [ ] Try forged writes from an observer, expired visit and wrong draft. Try renaming files, replacing protected content and replaying a stale Yjs update. Verify the last valid document survives in both browsers, the API cache, database and a fresh session.
- [ ] Republish a header while watching. Test missing and invalid project metadata. Refuse unsafe edits or uploads, explain recovery and preserve unsaved student work.
- [ ] Open two student tabs and two teacher tabs. Switch active student source. Revoke one teacher while the other remains authorized. Repeat across API instances. Verify isolation across classes, students, memberships and academies.
- [ ] Drop the network, reconnect, deliver reordered or duplicate events and expire a watch lease. Verify immediate loss of write access on disconnect, old-state cleanup and a fresh authorized snapshot. Test an old client and an unavailable lease registry.
- [ ] Send oversized events and diagnostics containing synthetic secret markers, source excerpts, paths and identifiers. Inspect authorized and unauthorized socket traffic and logs. Confirm filtering and bounded memory. Confirm no device output leaves the student browser with sharing disabled.
- [ ] Verify that stopping a watch or disabling the feature does not erase a draft, interrupt student USB writes or change submission state.

## Optional serial pilot only

- [ ] With the pilot off, attempt to grant and send directly over the socket. Expect rejection. With it on, decline consent and confirm zero shared lines.
- [ ] Print a marker before consent, another split across consent, then a third complete line after consent. Only the third reaches the authorized helper. Test CRLF, UTF-8, control characters, sustained bursts and long lines. Confirm local plotting and serial input still work.
- [ ] Stop sharing during a burst. Repeat with a new helper, expired lease, port change, tab switch, navigation, permission loss and reconnect. Confirm pending frames are dropped, the teacher view clears and a new grant is required. No replay or second recipient.
- [ ] Search persistence, terminal history, analytics, traces, logs and AI inputs for the synthetic marker. Any exposure blocks the pilot.

## Real kit and staging

- [ ] With permission to overwrite a spare Uno, have the student upload a known LCD sketch from Cove. Compare the teacher's report to the student's verification and separately read both physical lines. If the pilot is enabled, use synthetic serial text. Record physical results separately from simulated results. Never flash hardware in CI.
- [ ] Count SQL statements before and after the change with Prisma query events against disposable Docker PostgreSQL through `COVE_INTEGRATION_DATABASE_URL`, following the [integration example](../../packages/api/src/content/navigation-performance.integration.spec.ts). Measure preview, live detail, attachment and reconnect separately. Target zero additional detail statements and zero SQL per pointer, file, build-status or serial frame. Compare small and large rosters. Batch reads and document any changed count in the commit. Never test against shared Supabase.
- [ ] Run [classroom qualification](../qa/2026-12-14-arduino-classroom.md) on isolated staging with 200 active students across campuses and 50 simultaneous compiles. Compare monitoring off, normal watching, active help and the optional pilot separately. Include multiple watchers and record their count. Measure edit-to-render, pointer delivery, file switch, status delay and compile times at p50, p95 and p99. Record missing updates, socket traffic, memory, queue depth and errors. Use agreed staging targets before cutover. The three local edit timings are not a classroom guarantee.
- [ ] Rehearse disabling each feature and returning to manual navigation and read-only observation. Any permission leak, lost edit, wrong-draft write, remote hardware action or stale upload blocks rollout.

## Evidence per run

Record revision, date, environment, browser versions and viewport sizes, fixture IDs, flags, simulated or physical kit, expected and observed results, SQL counts, timing distribution, sanitized evidence links, reviewer and remaining issues. Mark untested cases pending. Link the run from the [course release checklist](release.md).
