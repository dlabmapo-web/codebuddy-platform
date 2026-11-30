# Automatic reconnection for classroom monitoring

## Classroom behavior

When a signed-in student’s monitoring connection drops, Cove reconnects on its own. The teacher stays on the same student, the student keeps working, and neither person needs to refresh, click, or type. The same recovery works when the connection drops on the teacher’s side.

For example, the teacher sees a student run `print(5)`. While monitoring is disconnected, the student changes it to `print(8)` and runs it. Once connectivity and authorization return, the teacher sees `print(8)` and the completed output `8`, even if both people have taken their hands off the keyboard. A character typed as the connection returns must also survive.

## Keep the existing watch through login renewal

When Supabase renews a login, each connected monitoring channel sends the new access token to the gateway. The gateway verifies the token and current account access, requires the same account and login session, and accepts only a later expiry. The teacher keeps the same watch, document, terminal, and edit permissions. Input is unnecessary. The server prompts a running idle tab shortly before expiry and ends the channel at the verified deadline if renewal fails. Real network loss and older clients continue to use automatic reconnection. A classroom test must observe successful renewal on the original channels, unchanged watch and connection counts, two-way edits, and the student's actual run output.

## The failure to fix

Six students ran distinct Python programs concurrently in local QA. The teacher could switch through all six and see the correct editor and terminal. The freeze appeared when the browser had already renewed its login and the token used to open the monitoring socket expired. The gateway closed that socket. The new login remained valid, but Socket.IO does not automatically rejoin a namespace after a server-initiated disconnect. In a separate attempt, an edit made immediately after reconnection failed to reach the teacher. Both failures need regression coverage. [Classroom test results](../../qa/2026-11-30-live-monitoring-reconnect.md)

## Reconnect the existing socket

Give each monitoring socket one owner for recovery, alongside its creation and disposal. Keep the student's single academy socket and the teacher's existing class, observation, and workspace channels. A React consumer borrowing a pooled socket shares its recovery attempt. [Socket factory](../../../packages/web/src/lib/monitoring/socket.ts) · [Class transport pool](../../../packages/web/src/lib/monitoring/class-transport-pool.ts)

| Event | Required behavior |
| --- | --- |
| Ordinary transport loss | Let Socket.IO run its existing retry and backoff. After the browser comes online or resumes from sleep, an idle, disconnected socket can start an attempt immediately. |
| Server closes the namespace while the page is online | Automatically read the current browser session and start one fresh authenticated handshake for the same signed-in session. Compare against the session used for the old connection. This must work when token renewal happened *before* the close. |
| Token renewal finishes while disconnected | Wake the pending recovery with the renewed credential. Coalesce simultaneous disconnect, renewal, online, and foreground signals into one attempt. |
| Student types or clicks while disconnected | Allow a throttled retry through the same owner. Connected input follows the normal editing and activity paths. Continuous typing must not open sockets or cause per-keystroke session reads. |
| Sign-out, account change, explicit access revocation, or workspace disposal | Cancel the affected recovery, including delayed callbacks. A class- or student-specific revocation ends only the affected watch. A different login starts its own session. |

An unspecific server close authorizes an attempt to authenticate. The gateway decides whether the new connection and watch may open. Pause attempts offline. Retry transient transport failures with backoff and jitter. If the server refuses a credential or closes the replacement connection again before restoring the watch, suppress repeated attempts with the same rejected credential until the credential renews or the server identifies a retryable outage. A later renewal for the same signed-in session can resolve a credential failure. An explicitly revoked watch stays closed. Release listeners and pending retries when the owning socket closes, including when a pooled socket is between consumers.

The fallback uses the current token at the point of failure. Reopening every healthy watch on each token renewal would interrupt active editing unnecessarily. Relying on user activity alone would leave an idle student invisible. Recovery uses socket and session events, with backoff during an outage. It adds no periodic database or browser session polling. [Browser connection handling](../../../packages/web/src/lib/monitoring/use-monitoring-socket.ts) · [Gateway authentication](../../../packages/api/src/monitoring/monitoring.gateway.ts)

## Restore the editor and execution output

1. **Restore the selected watch.** On reconnect, republish the student’s current presence and open material. Rejoin the teacher’s current class and watch through the existing authorization and snapshot paths. Retain the teacher tab’s watch identity. Scope every response to the still-selected student, material, draft, and connection attempt. Switching students or leaving the page retires the old attempt.
2. **Keep the student’s edits during synchronization.** For the same draft, retain the local Yjs document and its editor binding across the gap so insertions and deletions continue to enter the document. Gate outgoing collaboration updates until the new connection owns the draft. Exchange state vectors and send missing changes, including edits made while the reply was in flight. Merge concurrent teacher edits through Yjs. A late snapshot must not replace a newer local edit. For a different draft or a retired watch, complete the existing draft handoff and scope any pending edits to their original draft. If a student update is rate-limited or its acknowledgement times out, retain the Yjs operation and retry it on the same authorized draft. Combine outstanding operations into bounded updates so the final edit reaches the teacher even when typing stops. Preserve the ordinary local autosave path.
3. **Show accurate status.** Use the existing reconnecting and synchronizing states while the interruption is known. Teacher editing resumes once the new watch has synchronized its selected draft. A connected socket alone cannot establish that fact.
4. **Restore the terminal from the student’s transcript.** On authorized rejoin, use the existing terminal snapshot request and publisher to recover a completed run or a run waiting for input. Preserve run identity and sequence so subsequent output is appended once. The student's runner continues locally throughout the interruption. Switching students clears the previous student's displayed output. [Student collaboration](../../../packages/web/src/lib/monitoring/use-student-monitoring.ts) · [Teacher workspace](../../../packages/web/src/lib/monitoring/use-live-workspace.ts) · [Terminal publisher](../../../packages/web/src/lib/monitoring/use-terminal-mirror-publisher.ts)

## Acceptance tests

Use isolated local SSO, disposable PostgreSQL and Redis, independent browser contexts, and the actual Python runner. Run the expiry journey on the optimized web build so development reloads cannot make it pass. Count top-level navigations and monitoring joins, and assert the contents of both editors and terminals.

| Test | Passing result |
| --- | --- |
| Original token expires on an older client that cannot send its renewal | Give one student a short-lived first token and a normal renewed token. Observe renewal and the actual server close. With both pages idle, an authenticated connection and the same watch recover automatically. Verify a subsequent edit in each direction and a fresh run on the teacher’s screen. For current clients, repeat on both sides and verify that the original connections stay open throughout expiry. |
| Edits on the boundary | Hold the replacement document-sync reply. Type before disconnect, during the outage, and immediately after the new socket connects. Make a concurrent teacher edit when authorized. Release the reply and verify both editors and the saved draft converge with each intended change exactly once. Exercise the single-file and multi-file bindings. |
| Output during a network gap | Interrupt each side separately, including an outage longer than the existing recovery grace. Run a program on the student’s page while the teacher cannot receive it. Restore connectivity and leave both pages idle. Observe its exact output on the teacher’s screen. Repeat with a program waiting for input and verify it can finish the same run. |
| Six students in one class | Sign in six students, run distinct programs concurrently, and expire one student's monitoring credential. Switch among all six before and after recovery. Each student appears once in the roster and each selected editor and terminal belongs to that student. |
| Repeated signals, navigation, and access loss | In focused lifecycle tests, combine typing, clicks, online events, and renewal during one pending attempt. Assert a single in-flight handshake per socket. Switch students during sync and deliver the old reply. Sign out, revoke a watch, or dispose the pool while retrying. Verify stale callbacks cannot reopen a retired watch or publish into another draft. |

Run the existing network recovery, student-switching, and terminal mirror coverage alongside the new tests. Record the actual browser recovery times and test results when implementing the change.

## Students returning after a long pause

Students can leave a problem open for longer than 30 minutes and resume typing and running code under their existing login. Remove the inactivity warning, automatic sign-out and Redis deadline checks across student pages. An authorized teacher watching a connected student continues to see edits, the shared mouse pointer and output. Normal token validation, membership checks, explicit sign-out and learning-time accounting continue to apply.

Deploy the API before the web client. During rollout, older clients can request a deadline using the previous authenticated API. The response must satisfy their existing date format without creating a Redis entry or imposing a new classroom timeout. An old tab that already holds an earlier deadline can still reach it before contacting the updated API. Opening the updated web app removes that timer. Verify a pause past the former cutoff with signed-in student and teacher browsers and an authenticated coursework read.
