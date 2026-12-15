# Keep live monitoring on the student's active Cove tab

**High-priority bug** · Pangyo campus report, December 11, 2026

**Implemented locally** · December 15, 2026 · `feat/cove-studio-v2` at `f60f1e18`

[Implementation plan and verification](../plans/2026-12-15-student-multi-tab-live-monitoring-implementation.md)

## What should happen in class

A student leaves exercise A and the dashboard open in other tabs, then works on exercise B. A teacher who opens Live should see B, the student's edits and the output from B. If the student stops typing to think, the teacher should still see B. Closing A should have no visible effect.

The campus reported unreliable live code with several student tabs open. The [local replay and browser checks](../../qa/2026-12-15-student-multi-tab.md) reproduced the following race in the original v2 gateway and verified the fix. There is no evidence in the report that students lost saved work.

1. Each tab mounts its own [student presence provider](../../../packages/web/src/lib/monitoring/student-presence.tsx). Even a background page initially assumes it is visible. Every connected tab reports its current material or an empty selection on a 15-second timer.
2. The [gateway](../../../packages/api/src/monitoring/monitoring.gateway.ts) orders updates within one socket. The [presence registry](../../../packages/api/src/monitoring/presence.registry.ts) writes one record per academy, class and student. A later heartbeat from A can replace B's socket and material. A dashboard heartbeat can clear the material.
3. [Observation](../../../packages/api/src/monitoring/material-observation.gateway.ts) and student binding recovery check the stored socket and material. B can now fail those checks. Conversely, a watch start or terminal snapshot request sent to the whole student room can reach **both** tabs when A and B open the same exercise.

This fix concerns one student with several tabs. Preserve [independent teacher watches](2026-09-14-multi-tab-student-monitoring-design.md), [quiet students](2026-09-14-quiet-student-monitoring-design.md) and [reconnection without input](2026-11-30-live-monitoring-auto-reconnect-design.md).

## Which tab supplies live work

Select one authenticated student connection per academy and student membership. Each class keeps one roster entry. Only the class in which the selected tab has an authorized material receives that material's identity and work. Other enrolled classes see online presence without course details.

| Student action | Expected result |
| --- | --- |
| Open a background exercise or dashboard, or let it reconnect | The current source stays selected. Background heartbeats only renew that tab's availability. |
| Bring B to the foreground, including a second window | Select B on a visible focus transition, without waiting for typing or a heartbeat. If two windows report focus, the latest genuine focus or deliberate foreground input wins. |
| Give the dashboard focus deliberately | Show Online with no current material. Returning to B restores live work. A background dashboard cannot clear B. |
| Cover the window, switch to another application or read quietly | Keep the last selected connected tab. An open exercise remains Solving. Visibility alone neither ends the watch nor earns learning time. |
| Open the same exercise twice | Reuse the shared draft and each teacher's existing watch. The selected tab supplies the cursor, pointer and terminal. Switching back to the older tab must work. |
| Close or disconnect a background tab | Remove just that connection. Leave the selected student's status, work and learning interval intact. |
| Lose the selected connection | Prefer a remaining focused tab, then a visible tab, then the most recently selected connected tab. Revalidate before publishing its material. With no candidate, use the existing 30-second Reconnecting grace, then Offline. |

Keep the teacher's selected page independent. The live marker follows the student. If the teacher is reviewing a different lesson, keep it open and let **Return to live** take them to the current material. A teacher already viewing B should get live B once its binding is ready. A change of source alone cannot grant edit permission. See the [monitoring workspace](../../../packages/web/src/components/monitoring/all-material-monitor.tsx).

## How to select a source safely

**Report browser state.** Keep the existing academy socket in each tab. Sample visibility and focus on mount, reconnect and page restore. Report focus, blur, visibility and material changes promptly. Distinguish foreground intent from heartbeat, video progress, pointer drift, programmatic editor changes and reconnect. Clear pending activity on hide.

If B reconnects while still visible and focused, it can replace a hidden fallback without waiting for a keystroke. A background reconnect cannot displace a healthy focused tab. When navigating between exercises in one tab, coalesce the previous material's cleanup and the new registration so the teacher never sees a temporary dashboard visit. An actual departure to the dashboard still clears the material.

**Order changes in Redis.** Keep short-lived candidates keyed by the server's socket generation. Store focus, visibility, current location, last foreground intent and expiry. Use a server-assigned order at receipt, before slow authorization reads, and a per-connection sequence to discard duplicate or late signals. A heartbeat updates liveness without advancing intent. Keep the current source on ties. When choosing an initial source without focus, use the same fallback order as on disconnect.

Use an atomic Redis operation to prune expired candidates, select the winner and advance a **source revision** whenever the winner or its class or material changes. Retain the existing presence expiry window of two heartbeats plus recovery grace. Bound candidate storage and expire abandoned entries even while other tabs remain open. Reevaluate on signals, disconnect and expiry. A crashed API must not hold the selection indefinitely.

**Publish only a verified choice.** Resolve the winning tab's actual class, enrollment, course assignment and visible material using the existing server checks. Treat browser location as a hint. Commit the class projections only if the candidate and revision still match. On revocation, clear affected work and exclude the invalid selection. Never restore access from a cached candidate. Redis failure keeps the current degraded monitoring behavior.

Send the selected tab its revision and notify the old tab that it lost selection. Return the current decision on reconnect and heartbeat so a missed notification repairs itself. Keep this separate from teacher watch generations. A switch A → B → A needs a fresh revision even when the original A socket and draft survive. Compare the revision at the point of writing or forwarding work, and discard obsolete replies on receipt. A delayed disconnect, snapshot, run or clear from the first A must have no effect on the second A.

## What moves with the selection

- **Roster and observation.** Derive roster deltas, observation snapshots and live location changes from the same committed state. Compare against the preceding shared selection. A per-socket cache can miss the return to A. Retain class authorization and existing single-row roster reads.
- **Editor.** On selection, recover any existing watch with `student.binding.fetch`, then synchronize the authorized draft using Yjs state vectors. A duplicate tab must not seed a shared document from stale editor text. Preserve pending student and teacher edits on their original drafts across a switch. Keep normal autosave, conflict detection and recovery available independently of live selection. Never treat loss of focus as the last teacher leaving.
- **Terminal and pointers.** Request a full transcript from the new source, including an empty transcript or a run waiting for input. Reset previous transient state. Ignore late deltas and clears even for an identical draft ID. Give the new student pointer a newer generation on every handoff. Keep the teacher's private terminal separate.
- **Other materials.** When switching to a quiz, PDF, video or Turtle exercise, send the latest observation for that selection. Never display retained work from another source as live. Broadcast aggregate watch indicators and access revocations to all relevant tabs.
- **Learning time.** Only real, visible activity on the selected tab earns time. End the previous interval once on hide or course change. A stale tab must neither close a newer interval nor advance the last-activity timestamp.

No new database table, browser polling loop or teacher navigation mode is needed. The [implementation checklist](../plans/2026-12-15-student-multi-tab-live-monitoring-implementation.md) defines the regression tests, query measurements and rollout checks.
