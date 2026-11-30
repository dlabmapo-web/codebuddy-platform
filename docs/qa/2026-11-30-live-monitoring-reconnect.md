# Live monitoring disconnect test

Tested on November 30, 2026 against Cove revision `9682584e`. Six students signed in through local SSO in separate Chromium browser contexts and opened the same Python exercise. An assigned teacher watched from a seventh context. The test used an optimized local web build, Cove's API, disposable PostgreSQL and Redis, and a local identity provider. The student programs ran in the exercise's Python runtime.

| Classroom scenario | Observed result |
| --- | --- |
| Six students opened and edited the exercise | The teacher's roster showed **6 online · 0 offline · 6 solving**. |
| Six students typed and ran distinct programs concurrently | The teacher used the student switcher to visit all six. Each editor and terminal matched its student, including runs completed before the teacher opened that student. |
| A student's WebSocket closed | A fresh monitoring connection, the next edit, and the next run output reached the teacher within 2.1 seconds of the cut in this run. Neither page reloaded. |
| The student edited and ran code during a network outage | In separate student-side and teacher-side outage tests, the teacher caught up with both the edit and the completed run after network access returned. |
| The browser renewed its login, then the monitoring connection's original token expired | The server closed monitoring. The student could still type, run Python, and make an authenticated account request. The teacher continued to see old code and old output. |

## Reproducing the stale view

1. Give one local test student's initial access token a three-minute lifetime and issue ordinary long-lived tokens on refresh. Open the exercise and start monitoring before the first token renews.
2. Run `print(86001)` and verify that both terminals display `86001`. Leave both pages open through token renewal and expiry of the original token.
3. After the server disconnects monitoring, click the editor, enter `print(86002)`, and press **Run**. The student saw `86002`. After 25 seconds the teacher still saw `print(86001)` and output `86001`. The browser recorded zero new monitoring connections and zero page reloads during that check.

The gateway checks the access token from the original handshake every ten seconds. A failed check closes the socket from the server. Socket.IO stops automatic retries for that kind of close. Cove's existing network-online handler can request another connection with the current token. Student input currently publishes activity without requesting that connection. [Gateway](../../packages/api/src/monitoring/monitoring.gateway.ts) · [Token checks](../../packages/api/src/auth/supabase-auth.service.ts) · [Browser reconnect handler](../../packages/web/src/lib/monitoring/use-monitoring-socket.ts) · [Student activity](../../packages/web/src/lib/monitoring/student-presence.tsx)

## Recovery checks

Two additional sessions repeated the original-token expiry. In one, refreshing only the student's problem page restored two-way editing and new run output on the teacher's existing page. In the other, the test attached a one-time click listener to invoke Cove's existing network-online reconnect handler. That click recovered the missing code and the already-completed run. Both people then edited and the student ran another program. The teacher received the new output with zero page reloads.

A separate attempt exposed a timing issue. An edit made immediately after the new socket connected reached the student's editor but did not reach the teacher within 30 seconds. The teacher showed the edit made during the outage instead. A repair needs to preserve edits made while the shared document is resynchronizing.

**Recommended change.** When the original token expires and the browser still has a valid session, reconnect monitoring with the current token and restore the document and terminal. A click or keystroke can trigger a retry if monitoring is still disconnected. The click listener was confined to the test browser.

The 29 existing monitoring editor, workspace, and terminal unit tests passed. Confirming whether the 2 PM class encountered this same failure would require production monitoring logs for that session.
