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

The gateway checks the access token from the original handshake every ten seconds. A failed check closes the socket from the server. Socket.IO stops automatic retries for that kind of close. At the tested revision, Cove’s network-online handler could request another connection with the current token. Student input published activity without requesting that connection. [Gateway](../../packages/api/src/monitoring/monitoring.gateway.ts) · [Token checks](../../packages/api/src/auth/supabase-auth.service.ts) · [Browser reconnect handler](../../packages/web/src/lib/monitoring/use-monitoring-socket.ts) · [Student activity](../../packages/web/src/lib/monitoring/student-presence.tsx)

## Recovery checks

Two additional sessions repeated the original-token expiry. In one, refreshing only the student's problem page restored two-way editing and new run output on the teacher's existing page. In the other, the test attached a one-time click listener to invoke Cove's existing network-online reconnect handler. That click recovered the missing code and the already-completed run. Both people then edited and the student ran another program. The teacher received the new output with zero page reloads.

A separate attempt exposed a timing issue. An edit made immediately after the new socket connected reached the student's editor but did not reach the teacher within 30 seconds. The teacher showed the edit made during the outage instead. A repair needs to preserve edits made while the shared document is resynchronizing.

**Baseline recommendation.** When the original token expires and the browser still has a valid session, reconnect monitoring with the current token and restore the document and terminal. A click or keystroke can trigger a retry if monitoring is still disconnected. The click listener was confined to the test browser.

The 29 existing monitoring editor, workspace, and terminal unit tests passed. Confirming whether the 2 PM class encountered this same failure would require production monitoring logs for that session.

## Verification of reconnect after expiry (revision `5ab629cd`)

The regression test signs in six students and an assigned teacher through local SSO. Each has a separate Chromium session. All six open the same exercise, type different Python programs and run them concurrently. The teacher checks each editor and its execution output before and after the selected student's and the teacher's original tokens expire. The test counts full-page navigations while both pages are open.

The first optimized-build run reproduced both server disconnects. A replacement authenticated in 86 ms on the student side and 748 ms on the teacher side. Two-way editing and new Python output worked after each expiry, with zero page reloads. These times measure local handshakes.

On that build the test measured the interval from the first server disconnect to synchronization of the watched document using a renewed credential. The student recovered in **349 ms** and the teacher in **3.819 s**. Both pages were idle until synchronization completed. The browser recorded zero full-page reloads and no clicks to reopen the execution output.

| Forced network outage | Observed result |
| --- | --- |
| Student offline for 32 seconds | The student changed the program to `print(84001)` and ran it offline. After connectivity returned, the teacher saw the code and output `84001`. The exercise API returned the same saved draft. |
| Teacher offline for 32 seconds | The student changed the program to `print(84002)` and ran it. The teacher’s existing page caught up with code and output `84002` and the saved draft matched. |
| Student disconnected while Python waited for input | After automatic document recovery, the teacher saw the waiting prompt, the student entered `95000`, and the teacher saw `95001` once from the same run. |

All four browser tests passed, including student switching as a lab head, instructor, and tutor. The monitoring suites passed 289 web tests and 77 gateway tests. The optimized build and TypeScript checks passed.

In a separate component test, the replacement connection is held at document synchronization. The student types before the drop, during the outage, and while the reply is held. A teacher edit arrives in the same interval. The student editor and server-side Yjs document contain each change exactly once in both the single-file and multi-file cases.

The API logged two PostgreSQL serialization conflicts while the role-based written-response tests ran alongside the Python classroom. The browser trace confirms one failed `POST /api/manual/draft` (HTTP 500), recorded twice with the same timestamp. The endpoint for the second conflict and the eventual outcome of the failed written-response save were unverified. The Python test reads the saved exercise draft separately.

Run the local browser suite with `pnpm e2e:monitoring:reconnect`. It creates disposable PostgreSQL and Redis containers, builds the web app, and starts a local identity provider and API. [Browser test](../../e2e/specs/classroom-monitoring-reconnect.spec.ts) · [Edit synchronization test](../../packages/web/src/lib/monitoring/use-student-monitoring.spec.tsx)

## Keep monitoring live during login renewal

The optimized local browser test signed in an assigned teacher and six students. The teacher and the selected student left their pages alone for **142 seconds** on the final test run and **148 seconds** on the preceding run. Both logins renewed and both original tokens expired. The student kept the same monitoring connection and the teacher kept the same three connections for the roster, observation and shared editor. The gateway acknowledged the new credentials on all four original connections. The teacher could still see the student's code and execution output. A second learner simulating the previous client missed renewal, reached the original expiry, and automatically reconnected.

An initial sustained-editing run exposed a second failure while monitoring was connected. The student's program ended in `print(value + 1)`. The teacher’s copy and the PostgreSQL draft stopped after the plus sign. The student publisher had discarded failed acknowledgements. It now keeps the missing operations and merges them for retry on the original draft. Regression tests verify that the final characters arrive exactly once after a rate-limit response or a lost acknowledgement, including when the student stops typing.

During a second renewal on the same four connections, the teacher wrote an assignment and the student completed and ran the Python program **35 times**. The test checked both editors and the mirrored output on each round. The four original channels each acknowledged two successive renewals. Across both expiries there were **zero monitoring disconnects, replacement connections, watch restarts, page reloads, or observed interruptions of the teacher’s Live status**. The gateway rate-limited 62 student document updates in this sustained-input test. The teacher received the complete program each time.

The test also cut the student's network and the teacher's network separately for 32 seconds each. After each return, both editors, the teacher's terminal and the saved Python draft matched. A run waiting for input survived another interruption and produced its output once. All four browser tests passed in 9.1 minutes. The focused suites passed 295 web tests and 104 API tests, including a disposable PostgreSQL check of one SQL statement per new credential and zero additional statements for duplicate delivery.

Two written-response draft saves returned HTTP 500 during the earlier parallel run that exposed the missing characters. Those requests used the manual-draft endpoint. The final Python run verified its own saved drafts through the exercise API.

## Returning to a problem after the former sign-out deadline

A local teacher and student left the same Python problem open while the test advanced their browser clocks past 15 and 30 minutes. The student resumed typing, moved the mouse in the editor and ran `print(96001)`. The teacher saw the new code, the shared mouse pointer and output `96001`. The authenticated workspace read returned the saved program. Neither page reloaded. This check used simulated time. A sudden clock jump can expire a transport heartbeat, so connection continuity is measured separately using real elapsed time.

In the elapsed-time test, six students and one assigned teacher used separate Chromium sessions. With no clicks or typing on either watched page for **31 actual minutes**, the teacher’s Live view stayed on the same student. The browser counters recorded zero monitoring disconnects, replacement connections, watch restarts or page reloads for the watched pair during the pause and first edit. The student resumed editing and ran Python. The teacher saw the edit, shared mouse pointer and output, and the API returned the saved code. All six students then edited and ran distinct programs, and the teacher viewed all six results. The complete run, including earlier credential renewals and intentional network outages, passed in 40.3 minutes.

Run the elapsed-time check with `COVE_E2E_REAL_IDLE=1 pnpm e2e:monitoring:reconnect --grep 'six live students'`. It uses a local identity provider and disposable PostgreSQL and Redis. [Classroom regression test](../../e2e/specs/classroom-monitoring-reconnect.spec.ts)

## Local classroom with 18 students

Tested the application at `ad0c7376` with 18 independent Chromium student sessions, an assigned teacher, local school sign-in, disposable PostgreSQL and Redis, and real Python execution. All 18 students had the same problem open and entered distinct programs concurrently. The teacher’s roster showed **18 online · 0 offline · 18 solving**, and the code and output matched the selected student on every visit.

The class then left all pages untouched for **31 actual minutes**. At 5, 16 and 31 minutes the roster still showed all 18 students online and solving, and the teacher’s selected view showed Live. The 18 student connections and the teacher’s three monitoring connections all renewed their login credentials. Across the idle period the test counted **zero monitoring disconnects, replacement connections, watch restarts or page reloads**. On return, the selected student received the teacher’s edit and the teacher saw the student’s mouse pointer. All 18 students ran a second set of programs concurrently, and the teacher saw every matching editor and output.

Reproduce the idle check with `COVE_E2E_REAL_IDLE=1 pnpm e2e:monitoring:reconnect --trace off --grep '18 students work concurrently'`. The connection counters attach to fresh problem and teacher pages after sign-in. [Classroom regression tests](../../e2e/specs/classroom-monitoring-reconnect.spec.ts)

### 18 detailed teacher views open together

The same teacher opened a separate monitoring tab for each student. All 18 students typed different programs and ran them concurrently. The test checked all teacher tabs together. On the first run, student 13 ran `print(83013)`, but after 90 seconds the teacher’s editor still showed only `pri`.

The second run also failed. All 18 students initially typed and ran the expected program. After waiting for the teacher views to catch up, the test compared the editors, terminals, connection status and saved drafts.

| Check on the second run | Students |
| --- | ---: |
| Teacher saw the complete program, correct output and Live status together | 12 of 18 |
| Teacher saw the complete program | 13 of 18 |
| Teacher saw the correct execution output | 18 of 18 |
| Teacher tab displayed “Live updates unavailable” | 6 of 18 |
| Student editor and saved draft still contained the complete program | 17 of 18 |

Student 6 ran `print(83006)`. The output remained visible, but both editors later showed an empty document, and a separate read through the workspace API returned an empty saved draft. For students 9 and 10, the teacher saw only `prin` and `pr` respectively, while the saved drafts contained their full programs.

All six affected teacher tabs restarted their watch. The API also logged failures writing collaboration updates to PostgreSQL and rejected conflicting draft snapshots. The test ran all 36 browser pages and the local services on a single Mac with 8 GB of memory. The cause of the failures and the production capacity remain unverified.

Reproduce the simultaneous-view check with `COVE_E2E_PARALLEL_WATCHES=1 pnpm e2e:monitoring:reconnect --trace off --grep 'one teacher watches 18 student editors'`.

## Student switcher and simultaneous monitoring fixes

The student dropdown now offers **Open live / 실시간 보기** for each other student who has monitorable work open. Selecting it uses the current tab and waits for pending teacher edits before switching. The current student is marked in the list. An offline student shows their status. The separate new-tab control opens an independent watch.

On localhost, an academy Manager and Team Lead each opened a class without a teaching assignment. A Teacher opened their assigned class. Each switched from the first student to the second and back, saw the selected student's new work, and kept the existing classroom connections. Opening the dropdown or selecting the current student also preserved the watch.

A separate Manager test verified the offline student's disabled live action and opened their saved history from Progress. The Manager privately ran historical Python and Turtle submissions. After 125 seconds in an offline student's tutoring view, the Manager returned to the live student and saw their next edit. The student saw the Manager's pointer in the editor.

The first repair stopped teacher tabs from starting a private Python worker just to mirror a student and protected edits made before the student's first shared document arrived. In the next 18-tab stress run all 18 student drafts survived, but only two teacher views showed the complete live result. The API recorded Prisma P2028 errors while saving shared documents. A subsequent run reached all 18 teacher tabs but timed out checking the student's own editor during simultaneous typing, before it could verify the mirrors.

A normal shared draft save now writes the readable program and its versioned Yjs state in one PostgreSQL statement. Two API instances editing the same draft were exercised against disposable PostgreSQL. An uncontested save used **one statement**. Two competing saves used **four statements total**, and the database retained both edits. A teacher tab loads its private Python runtime on demand. Students send the first edit immediately and combine subsequent edits while waiting for its acknowledgement. A watch that encounters a temporary service error retries automatically until it recovers or is closed.

With all fixes present, one assigned Teacher opened 18 live tabs and 18 signed-in students typed and ran two distinct programs each. All **18 of 18** teacher screens matched the student's code, execution output, and Live badge in both rounds. The connection counters stayed unchanged through those checks. All 18 first-round drafts were also read back through the workspace API. During the second-round verification, a request in a simultaneous burst of 18 additional workspace reads timed out after 25 seconds. The second-round save check was incomplete in that run.

The repeat used fresh logins, PostgreSQL and Redis with the same optimized build and standard Chromium settings. It passed in **5.3 minutes**. All 36 browser pages stayed open. Students entered and ran their programs simultaneously. After each round, one independent SQL query checked the 18 drafts together, then each student read their own workspace through the API in groups of three.

| Check | First programs (83001–83018) | Second programs (84001–84018) |
| --- | ---: | ---: |
| Teacher tabs showing complete code, matching Python output and Live | 18/18 | 18/18 |
| Student editors, PostgreSQL drafts and workspace API responses matching the program | 18/18 | 18/18 |
| Monitoring disconnects, replacement connections, watch restarts or page reloads across all participants | 0 | 0 |

The teacher then opened **Your run** in one tab and ran the program privately. That tab loaded its Python worker and produced the expected output. None of the 18 teacher tabs had started a private Python worker during monitoring. The API logged zero collaboration save errors in either final run. During the repeat it logged four transaction timeouts in background learning-time tracking. The test did not measure whether that time was eventually recorded. These measurements cover localhost on the 8 GB Mac. [Browser regression](../../e2e/specs/classroom-monitoring-reconnect.spec.ts) · [PostgreSQL regression](../../packages/api/src/monitoring/collaboration-document.integration.spec.ts)
