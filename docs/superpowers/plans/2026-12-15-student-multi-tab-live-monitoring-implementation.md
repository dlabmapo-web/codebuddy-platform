# Fix live code monitoring across student tabs

**Status** — Planned, December 15, 2026 · [Design and source selection rules](../specs/2026-12-15-student-multi-tab-live-monitoring-design.md)

Work from `fix/student-multi-tab-live-monitoring`. The baseline is `origin/feat/cove-studio-v2` at `f60f1e18`. All checks below are pending.

## 1. Reproduce the campus report

- [ ] Add a case named “student tabs keep the foreground exercise live” to [cross-material-presence.spec.ts](../../../e2e/specs/cross-material-presence.spec.ts). Reuse the local classroom fixture with `includeSecondProgramming: true`. Sign in once as the student and create three pages in that **same browser context**. Use a separate context for the assigned teacher.
- [ ] Open exercise A, exercise B and the dashboard. Identify exercises by material ID because the fixture gives both exercises the same title. Run `print(101)` in A and `print(202)` in B. Focus B. Open Live and verify B's editor, output and pointer.
- [ ] Keep B quiet across two 15-second heartbeats. Observe at least one actual background publish from each other tab. Capture every roster and live-location transition so a brief switch to A or Online also fails the test. Then type and run `print(203)` in B. Check the teacher sees the edit and output once without reloading.
- [ ] Assert the pages' visibility and focus before judging the result. If browser automation emulates focus, drive those signals deterministically in a test fixture and repeat manually with real foreground and background tabs. Record the first failing assertion on the baseline. If the browser race does not occur, force the order B → hidden A → hidden dashboard in a gateway test and document which failure was reproduced.

## 2. Define the contract and choose a source

- [ ] Extend the shared [event schemas](../../../packages/shared/src/monitoring/events.ts) with focus, reason for publication and an increasing connection-local sequence. Add a server decision carrying selection status and a source revision. Validate bounds and test malformed, repeated and reordered messages. Keep membership, socket generation and authority server-derived.
- [ ] Write table-driven tests for the selection rules. Cover duplicate events, two visible windows, a hidden first load, a covered single window, reconnect without input, deliberate navigation to the dashboard and returning to an older socket.
- [ ] Implement selection in [PresenceRegistry](../../../packages/api/src/monitoring/presence.registry.ts) using expiring candidates and an atomic Redis script. Keep the existing class presence keys readable by roster snapshots. Keep the revision monotonic across handoffs and prevent expired owners from being revived by old callbacks.
- [ ] Use two independent Redis clients following [watch-session.redis.spec.ts](../../../packages/api/src/monitoring/watch-session.redis.spec.ts). Race focus with delayed authorization, run updates, submission updates, disconnects and expiry. Verify A → B → A rejects the first A's messages. Include loss of the API process without disconnect cleanup.

## 3. Apply the decision across the API

- [ ] In [MonitoringGateway](../../../packages/api/src/monitoring/monitoring.gateway.ts), separate candidate updates from publishing verified class state. Reuse the selected connection's access checks. Reject stale commits after asynchronous work. On fallback, notify the winning socket through the shared adapter even when another API process owns it.
- [ ] Derive `publishPresence`, `publishWatchContext`, observation changes and binding recovery from the committed choice. Replace per-socket movement deduplication with comparison against that choice. Cover `handleDisconnect`, delayed expiry, revocation and [learning-time accounting](../../../packages/api/src/teach/learning-activity.accumulator.ts). A losing tab cannot clear the winner.
- [ ] Check socket generation, source revision, class, material and applicable draft for live work. Include terminal snapshot recovery, deltas, clears, awareness, run metadata and live verdict notifications. Guard Redis run and submission mutations against restoring an older row. Keep durable grading and draft saves scoped to their original exercise.
- [ ] Update [MaterialObservationGateway](../../../packages/api/src/monitoring/material-observation.gateway.ts) and [observation contracts](../../../packages/shared/src/monitoring/observation.ts) together. Its Lua write checks the presence key directly. Include the source revision in that check and in snapshot ordering, separately from the student's work revision.
- [ ] Direct student binding and transcript requests to the selected source. A membership-wide watch notification or successful draft ownership check alone cannot select a publisher. Preserve aggregate indicators, revocation delivery, teacher watch leases, test restrictions and explicit edit permissions.

## 4. Transfer live work without losing edits

- [ ] Update [StudentPresenceProvider](../../../packages/web/src/lib/monitoring/student-presence.tsx) and add a mounted provider test. Sample actual visibility and focus before the first publish. Coalesce focus, blur, visibility, page restore and navigation events. Preserve the heartbeat and rate limits. Remove listeners on disposal. Keep pending observation work locally while unselected and send the latest value on selection.
- [ ] In [useStudentMonitoring](../../../packages/web/src/lib/monitoring/use-student-monitoring.ts), recover the binding on selection using the existing fetch and sync path. Ignore stale watch starts and sync acknowledgements. Keep unsent Yjs operations recoverable before resetting the [publisher](../../../packages/web/src/lib/monitoring/student-document-publisher.ts). Reconcile them against the original draft. Never replace the shared document with an old tab's entire buffer.
- [ ] Test a stale autosave beacon arriving after an authorized teacher edit. Preserve the [draft coordinator's revision checks](../../../packages/api/src/drafts/draft-coordinator.service.ts) and [untouched exercise behavior](../specs/2026-12-11-untouched-exercise-progress-design.md). Verify that hiding a tab neither promotes an untouched starter to a draft nor discards an intentional edit.
- [ ] Scope the [terminal publisher](../../../packages/web/src/lib/monitoring/use-terminal-mirror-publisher.ts) and student pointer publishers to the decision. In [useLiveWorkspace](../../../packages/web/src/lib/monitoring/use-live-workspace.ts) and [useObservationWatch](../../../packages/web/src/lib/monitoring/use-observation-watch.ts), ignore obsolete transcripts, snapshots and clears. Refresh the same-draft mirror without restarting a healthy teacher watch. Follow a different exercise through the existing authorized transition.

## 5. Verify before release

| Regression case | Pass condition |
| --- | --- |
| Switch B → A → B, then close the dashboard | One student in the roster throughout. The live marker changes once per deliberate switch. A teacher preview stays put. Return to live opens B. |
| Duplicate exercise, pending student edit and authorized teacher edit | Delay an acknowledgement across the switch. Both edits reach the shared document and saved draft exactly once. Stale terminal output and pointer clears are ignored. |
| Close the foreground tab or interrupt a socket | Another eligible tab takes over without a reload. A late disconnect cannot undo it. With all tabs gone, the roster passes through Reconnecting to Offline. |
| Two classes, two teachers, or an exam | Material details stay in the authorized class. Independent teacher visits survive. Revoked access stays revoked and exam code stays read-only for staff. |
| Code → written response → code, then login renewal | The correct work, pointer and output resume. No extra teacher watch starts on ordinary heartbeats. No duplicate learning time. |

Run focused checks from the repository root after implementing the change.

```sh
pnpm --filter @cove/shared test src/monitoring
pnpm --filter @cove/shared build
pnpm --filter @cove/api test src/monitoring/presence.registry.spec.ts src/monitoring/monitoring.gateway.spec.ts src/monitoring/material-observation.gateway.spec.ts
pnpm --filter @cove/web test src/lib/monitoring
bash packages/api/scripts/test-cross-material-presence.sh --grep 'student tabs|presence follows the displayed material'
pnpm e2e:monitoring:reconnect
```

- [ ] Add a query-count integration spec following [navigation-performance.integration.spec.ts](../../../packages/api/src/content/navigation-performance.integration.spec.ts). Extend the [disposable harness](../../../packages/api/scripts/test-class-feedback.sh) to run it and the new Redis tests with `COVE_INTEGRATION_DATABASE_URL` and `MONITORING_TEST_REDIS_URL` mapped to the harness's local PostgreSQL and Redis containers. Never use shared Supabase. Check the new suites ran without skips.
- [ ] Measure setup, steady heartbeat and handoff separately with one and three tabs, then with multiple enrollments. Target zero SQL for a known, unselected tab's unchanged heartbeat, no new SQL on the selected heartbeat and a fixed query count per handoff. Batch class reads outside loops. Record actual before and after counts in the implementation commit if they change.
- [ ] Verify mixed client versions before rollout. Gate incompatible sessions through the existing protocol refresh mechanism. An older tab must never bypass selection. Test staggered deployment and rollback on disposable instances. Preserve unsaved work across any required refresh.
- [ ] Record the baseline failure, passing cases, observed switch times and any untested scenarios. Stop temporary services and verify port 4000 is free. Keep unrelated user processes running.
