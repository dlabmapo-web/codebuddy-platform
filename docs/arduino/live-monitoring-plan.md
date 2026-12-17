# Arduino live monitoring implementation plan

Original design checklist for [live Arduino help](live-monitoring.md). Each phase is independently testable. Check off work only after the corresponding [rehearsal](live-monitoring-qa.md) passes. Event names and limits below are proposals.

## Implemented path and rollout

- For standard lessons, the teacher receives the learner projection and capabilities. Both editors send the published project fingerprint on Arduino edits. A temporary Yjs document validates the full merged file bundle, including locked files, before the shared document changes. A republished project requires reloading. Update the API and web together and reload existing Arduino sessions. Older clients lack the fingerprint and cannot publish live Arduino edits.
- The student's console coalesces full state changes over 120 ms. The teacher requests a fresh snapshot on joining a visit. The gateway checks the active classroom source and watch leases. The teacher matches draft, source, visit identity, fingerprint and increasing sequence. See the [wire schema](../../packages/shared/src/monitoring/arduino.ts) for the implemented fields. Diagnostics carry file indexes and coordinates. The transport excludes compiler logs and serial text.
- Set `ARDUINO_LIVE_EDIT_ACADEMIES`, `ARDUINO_LIVE_STATUS_ACADEMIES` and `ARDUINO_LIVE_FOLLOW_ACADEMIES` on the API to comma-separated academy IDs for a limited pilot. Omitted variables preserve existing authorized access. Empty values disable the corresponding feature. Following requires status. Restart the API and reopen live sessions after changes. These controls grant no new class permissions.
- The optional serial pilot remains unimplemented. The remaining checklist describes the target release checks, including cases beyond the local run.

## 1. Restore teacher editing

The student reader already uses `learnerProjectView`. The monitor's `loadExercise` builds on `loadPublicExercise`, which originally returned starter code without project metadata. In the teacher live route, `live-workspace.tsx` correctly forces Arduino into read-only mode when `shown.exercise.project` is absent. Removing this guard would lose the project's file permissions.

- [x] In [monitoring.service.ts](../../packages/api/src/monitoring/monitoring.service.ts) select the `sourceProject` scalar on the existing exercise detail read. For Arduino, project it with [learnerProjectView](../../packages/api/src/content/exercise-project.ts) as the [student reader](../../packages/api/src/learn/learn.service.ts) does. Check the public preview, live response and client parsing against the shared optional project field. Keep outlines and roster payloads unchanged.
- [ ] Return only learner-visible file rules and the published fingerprint. Keep the existing public starter and authorized draft boundaries. Never return the raw project, hidden paths, solution or grading data. Handle missing, malformed or republished projects with a repair or reload message and no editing. The Arduino mapper can throw on invalid data.
- [ ] Keep the server's watch authorization and [canEditCode](../../packages/web/src/lib/monitoring/use-live-workspace.ts) checks. Require a current acknowledged `HELPING` visit, synchronized matching draft, live view and editable file. Block writes during switching, recovery, revocation, exams, preview and history. Give a clear reason when help is pending or unavailable.
- [x] Use `live-editor.tsx`, [MultiFileEditor](../../packages/web/src/components/editor/multi-file-editor.tsx) and the existing [Yjs bundle binding](../../packages/web/src/lib/monitoring/yjs-bundle.ts). Preserve fixed names, order, read-only files, active model and local undo. Avoid a second document for each tab. Keep the [continuous editing guarantees](../superpowers/specs/2026-11-03-monitoring-continuous-editing-design.md).
- [ ] Verify server enforcement in [the gateway](../../packages/api/src/monitoring/monitoring.gateway.ts) and [collaboration service](../../packages/api/src/monitoring/collaboration-document.service.ts). Bind current project rules to the authorized draft at attachment. Validate candidate Arduino changes before updating the authoritative document, broadcasting, publishing to Redis or saving. Reject malformed bundles, structural changes, edits to protected content and obsolete revisions. Validate the resulting merged state, including previously pending Yjs updates. A rejected change must leave every peer on the last valid document with a recovery path for unsaved local work.
- [ ] Keep [composeArduinoProject](../../packages/shared/src/content/source-files.ts) as a separate compile-time check. It can restore protected content, so successful composition alone cannot validate a live edit. Exercise [trackSharedSketch](../../packages/web/src/lib/arduino/sketch.ts) for remote edits. Invalidate upload readiness on edit, undo or project change. Ignore stale build completions. Preserve an upload already writing and label its result with the original sketch revision.

## 2. Add a scoped live status channel

Use [shared monitoring schemas](../../packages/shared/src/monitoring/monitoring.ts), [student monitoring](../../packages/web/src/lib/monitoring/use-student-monitoring.ts), the existing gateway, [watch leases](../../packages/api/src/monitoring/watch-session.registry.ts) and the teacher hook. Keep normal runner terminal events unchanged. Do not subscribe a teacher to the student's compiler credentials, artifact endpoint or Web Serial port.

### Delivery and authority

- [ ] Negotiate support on both ends. Start only for an active authorized Arduino lesson. Derive academy, class, student membership, material, draft, active source, visit and generation from server state. Validate the active student tab and each recipient independently, including another tab of the same teacher. Preserve anonymous teacher indicators.
- [ ] Route by current authorized watch, including across API instances. A draft room alone is insufficient. Reject stale generations, wrong sources, expired leases, unsupported payloads and oversized events before fan-out. Fail closed on lost authorization or uncertain watch ownership.
- [ ] On watch start or reconnect, request one fresh snapshot from the active student's browser. Bind it to that request and current source generation. Order subsequent updates by monotonically increasing sequence within that generation. Discard duplicates and delayed snapshots. On gaps, request a rate-limited replacement. Clear old data on a context change. A disconnected client shows unavailable until synchronized.
- [ ] Use strict schemas with an allowlist of fields. Limit event sizes and rates at both ends. Coalesce rapid changes, preserve final state and prioritize edits over telemetry. Publish only on change or a targeted snapshot request. No timer-based status polling, database writes per event or retained payload logs.

| Proposed payload | Source and fields | Teacher behavior |
| --- | --- | --- |
| `arduino.location` | Student active visible path and project fingerprint | Follow only a known path in the current project. Ignore stale locations. |
| `arduino.status` | Current source revision, build revision, opaque operation key, target, phase and safe diagnostic fields | Show build state per target. Replace superseded operations and mark stale results. |
| `arduino.device` | Board family, connection phase, upload phase, original build revision and normalized failure code | Show what the student browser reports. Keep connection independent of compile state. |
| `arduino.snapshot` | Latest location, build and device state, generation and sequence | Initialize a watch or repair a gap. Exclude all serial lines and prior transcripts. |

Use distinct identities for the published project, current source and each operation. An undo may restore identical text. Preserve a change counter so an old success cannot re-enable upload. Scope operation keys to the session. They grant no API access.

### Student and teacher integration

- [x] Read state from [ArduinoConsole](../../packages/web/src/components/arduino/arduino-console.tsx) and the existing upload lifecycle. Reuse the student's build subscription. Monitoring must never open the port, start an extra build, reset a board, send input or trigger a submission.
- [ ] Prefer diagnostic category, target, visible file, line and column with localized wording. Exclude compiler output that can contain source, secret values, hidden names or host paths. Exclude USB identifiers, port names, firmware bytes, download links, tokens and device commands. Render safe text only.
- [x] In the teacher live route's `live-output.tsx` and `student-run-panel.tsx`, select an Arduino view when the watched language is Arduino. Show builds, board and upload separately. Preserve ordinary terminal, review and scratch behavior for all other languages. Treat telemetry as informational. It cannot grant access, mark completion or award points.

## 3. Follow without moving the student's view

- [x] In [AllMaterialMonitor](../../packages/web/src/components/monitoring/all-material-monitor.tsx), separate the latest authorized live location from the teacher's displayed location. Default to following on entry to a current Arduino exercise. Explicit previews start paused. A teacher's manual tab, curriculum or history selection pauses following. Ordinary scrolling or pointer movement leaves the mode unchanged.
- [ ] Publish the active tab on attachment and real tab changes, including keyboard selection with a stationary mouse. Apply path changes through a controlled selection in the existing editor. Do not infer the tab from pointer traffic. Suppress echoes from programmatic navigation. Preserve per-file scroll and cursor positions.
- [x] Reuse `select`, `prepareMaterialChange`, the pending-edit transition and `onReturnToObserved` for exercise changes. Replace automatic history entries to avoid flooding Back. Keep deliberate preview history. If the transition is blocked, preserve work, pause and expose **Return to live**. Do not overwrite teacher notes or discard pending edits.
- [ ] Stop writes and clear obsolete pointers and results as soon as the active context changes. Coalesce rapid A → B → C changes while navigation is pending. Only the latest valid destination can attach a fresh watch. Wait for the new project and file models before selecting a tab. A late response for A or B must never become editable.
- [ ] Resume from the latest authorized location on **Return to live**, even when only the file differs. Preserve existing behavior for non-Arduino materials. Respect tests, unpublished content, permission loss and student departure. Never carry a grant from one exercise to the next.

## 4. Optional serial text pilot

Keep this phase off by default on the server and client. It requires the [privacy decision](live-monitoring.md#serial-sharing-is-a-separate-decision). Build and USB status must work when this feature is absent.

- [ ] Offer **Share serial text** only during a normal lesson with one unambiguous active helper. Explain what new text the helper will receive and that sensitive text may be printed. Require a student action and server acknowledgment for the exact watch, source, port session and material. Preserve anonymous watcher identity. Deny additional recipients.
- [ ] Copy only new complete decoded lines after consent from the existing [serial reader](../../packages/web/src/lib/arduino/serial.ts). Discard any partial line begun earlier. Exclude outbound commands, escape sequences and control characters. Warn that device echoes can still contain sensitive information. Never mirror raw bytes, the chart buffer or earlier output.
- [ ] Use a separate transient event with grant generation and sequence. Recheck the grant at delivery. Initial bounds for testing are 512 UTF-8 bytes per line, 4 KiB per second per grant, five batches per second and 100 displayed lines. Drop excess with a visible count. Keep the local serial monitor responsive. Never backfill dropped lines.
- [ ] **Stop sharing**, a second helper, leaving help, expiry, disconnect, port change, new visit, source change, navigation or revocation must invalidate the grant, discard pending batches and clear the teacher display. Ignore late frames and never resume automatically. Keep the student's local monitor independent.
- [ ] No serial content in the standard terminal, persistence, replay, tutoring history, logs, metrics, traces, analytics, AI context or error reports. No teacher-to-device channel. Keep the student graph local.

## Delivery order and rollback

Ship the compatible API projection and authorization checks before enabling teacher editing. Add status delivery before automatic following. Gate each behavior independently during the academy pilot. Older clients must fall back to manual navigation and unavailable indicators. Leave the optional serial path disabled until separately accepted.

If an isolation or stale-write check fails, disable the affected feature server-side, revoke affected sessions, clear transient state and restore read-only observation and manual navigation. Preserve drafts, submissions, running builds and active device writes. Rehearse the downgrade with mixed client versions before expanding.
