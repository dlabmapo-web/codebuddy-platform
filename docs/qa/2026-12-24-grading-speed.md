# Release A: grading speed and reliability

29 December 2026 · Built and tested on a local Mac · Not deployed · amd64 and server checks open

[Design](../superpowers/specs/2026-12-24-fast-reliable-grading-design.md) · [Plan](../superpowers/plans/2026-12-24-fast-reliable-grading-implementation.md) · [Grader operations](../../deploy/native/README.md)

## Result

Release A makes grading recover from faults by itself. It was not meant to make it faster, and it does not: the times are the same as before within the noise of the test. The 2-second goal needs Releases B and C.

| Question | Answer |
| --- | --- |
| Is it slower than before? | No |
| Is any grade lost, wrong or counted twice after a crash? | No, in every rehearsal with the new grader. After a rollback, interrupted submissions show an error, as they do today |
| Can one student's endless loops hold up a classmate? | Before: 19.8 s. Now: 0.3 s |
| What did the reviews find? | Seven reviews found faults. The latest fixes cover preparation, confirmation and the teacher's retry action |
| Is it ready to deploy? | After the amd64 qualification passes. It has not run yet |

## Speed

Measured after the second review. Ten short Python tests per submission, ten bursts per size, 610 submissions for each image, all graded correctly. The time runs from the submit call to the saved result being readable. It leaves out the browser and the network.

| Students at once | Median, before → after | p95, before → after | Slowest of each burst, before → after (median) | Slowest seen, before → after |
| ---: | --- | --- | --- | --- |
| 1 | 180 → 209 ms | 357 → 292 ms | 180 → 209 ms | 357 → 292 ms |
| 10 | 524 → 520 ms | 842 → 854 ms | 860 → 847 ms | 1000 → 1024 ms |
| 20 | 1017 → 986 ms | 2227 → 1637 ms | 1595 → 1629 ms | 2798 → 1840 ms |
| 30 | 1510 → 1522 ms | 2518 → 2701 ms | 2459 → 2476 ms | 2790 → 4478 ms |

The 4,478 ms round had one jail that took 1.6 s to start. Ten more rounds with 30 students stayed between 2.3 and 3.3 s. A second reviewer measured 1.75 → 1.82 s for 20 students, with 2.38 s in the slowest round. So on this Mac the grader alone sometimes needs more than 2 seconds for 20 students.

The final code, after the fifth review, takes the same time. Five bursts each, 300 of 300 correct, slowest student of each burst (median): 864 ms for 10 students, 1694 ms for 20 and 2463 ms for 30. The slowest round took 1787 ms with 20 students and 3747 ms with 30. After the fourth review it was 907, 1790 and 2656 ms, with one of five rounds of 20 over 2 seconds (2316 ms). After the third review it was 909 ms for 10, 1754 and 1980 ms in two runs for 20, and 2605 ms for 30. v2.0.95 in the same hour: 1749 ms for 20 and 2644 ms for 30. The third reviewer measured 2.23 → 1.73 s for 20, with 2 of 10 rounds over 2 seconds.

Apple M2, Docker with 8 CPUs and 3.8 GB, grader limited to 3 CPUs and 2,880 MB with three slots. The images ran in turn, twice each.

**Do not read these as production times.** The server's CPU is different, and a real student also waits for the browser and the network.

### Where the time goes for 20 students (after)

| Step | Median |
| --- | ---: |
| Submit call accepted | 88 ms |
| Redis queue | 2 ms |
| Waiting for a slot | 702 ms |
| Starting ten jails | 136 ms |
| Running the student's program ten times | 33 ms |
| Comparing | 5 ms |
| Saving | 12 ms |
| Saved to visible | 18 ms |

Almost all of the wait is for a free slot, and most of the time in a slot goes to starting jails. This is what Release C changes.

Repeat it with `bash deploy/native/benchmark-local.sh IMAGE NEW_OUTPUT_DIR`.

## Failure rehearsals

Real jails, PostgreSQL and Redis in disposable containers, with two slots unless noted.

| What was broken | What happened |
| --- | --- |
| Worker killed while grading five submissions | All five graded correctly without a new submit, one award each. Waiting ones took about 28 s, interrupted ones about 78 s |
| C and C++ broken | `/ready` named the broken language. Python kept grading. The language came back 4 s after the fault was removed, with no restart |
| Whole grader jammed | It restarted itself after about 60 s. All five waiting submissions were graded by 83 s |
| Jammed again after three restarts in 30 minutes | It stayed up, took no work, reported `cove_native_recovery_stopped 1` and kept every submission |
| Rollback to v2.0.95 with half-finished retries | All six reached a final state within 71 s, with one award for each pass. The two that were running when the grader was killed show an error, because v2.0.95 has no retry |
| Rollback to a grader with other queue names | `check-native-queues.sh` stops it before anything is turned off |
| Release with another C/C++ runtime, and a teacher who confirms two re-grades during it | Both refused with "temporarily unavailable", nothing written. After the switch the Python one ran with the same confirmation. The C one cannot, see "Found on the way" |
| That release fails and rolls back by itself, one C submission saved after the grader stopped | The student got "already being graded" until the cleanup closed it, 32 s after the restored grader was ready. The next submission passed. Nothing else was closed |
| A release is refused because one C submission still waits | The old grader came back by itself and graded it |
| The rollback names another grader, but that one never started; the failed release's grader still runs with a C submission waiting | Nothing closed, `ERROR` and the alert. The running grader graded the submission |
| The running grader is killed and leaves its file, one C submission waits for it | The file was removed first, then the submission closed as a grader error. The next submission passed on the restored grader |
| Manual rollback, the download of an image fails | Refused after 2 s. Nothing had stopped |
| Manual rollback fails after the grader and the web have stopped | Both started again, the installed release was the old one, and a C submission passed |
| Manual rollback fails after the switch | A grader ran, and C submissions of two students passed. The command said that it had failed |
| The grader is replaced while the cleanup waits its 27 seconds, and a C submission waits for the new one | Nothing closed, `ERROR` and the alert. The new grader graded the submission |
| The cleanup cannot reach the API | 18 tries, then `ERROR` in the log and an email from Alertmanager. The same command later succeeded and ended the alert |
| C and C++ broken, watched by the real Prometheus and Alertmanager configuration | `NativeLanguageUnavailable` fired after 102 s and its email arrived at 132 s |
| Whole grader stopped, same setup | `NativeGraderDown` fired after 75 s and its email arrived at 104 s |
| Three C++ and three Java programs of 5 s each, sharing three slots | Every program stopped between tests, came back and got exactly the expected score (nine of ten tests, 90 points). Waiting did not count against its time limit |
| The same six programs with 3 MB of tests each | Same scores, and one read of the tests for each submission |

The emails went to a local test mailbox, not to a real mail provider. In the pause rehearsal the compiled program was still in the store each time. A program that was removed during the pause is covered by a unit test only.

Interrupted submissions wait longest because a run counts as lost only after 60 seconds. A shorter limit could take a slow but healthy run for a dead one.

### Sharing slots

Three slots. A classmate submits a short program one second after the loops.

| Who is looping | Classmate's wait before | After |
| --- | ---: | ---: |
| One student, three exercises | 19.8 s | 0.3 s |
| Three students, one exercise each | 19.9 s | 3.6 s |

When all work is long, one slot can stay free. That is intended: it is kept for the next short program.

## Second review, 29 December

Another reviewer tested Release A and found four faults. Each was reproduced here, then fixed.

| Fault | Before the fix | After |
| --- | --- | --- |
| More slow programs than the grader fetched | 26 endless loops, real jails: a short program sent with them still waited after 59 s | 33.6 s when sent together with them, 0.6 s when sent 45 s later |
| Three long programs could run at once, and a long one could go before a new short one | In a simulated class a short program waited 14 s | At most one running test |
| Redis refuses the grader's name | `/ready` said 200 | 503 and `unregistered` within 5 s, the alert fires, and it recovers by itself without a restart |
| A submission saved just after the rollback check | Left waiting on a queue nobody reads | The check waits 27 s first. An automatic rollback closes what is left, and the student can submit again |
| C or C++ offered without a compiler | The release looked healthy | The grader refuses to start and names the reason |

Found while fixing them: when Redis did not answer at all for a minute, the grader restarted itself, which cures nothing. It now waits for Redis.

## Third review, 29 December

The reviewer repeated the tests on the fixed version, with 800 of 800 submissions graded correctly, and found three more faults.

| Fault | Before the fix | After |
| --- | --- | --- |
| A re-grade confirmed after the deployment check waits on a queue nobody reads | The student could not submit that exercise again | The API cannot choose a grader that is being replaced. The teacher can confirm the same re-grade again after the switch |
| The automatic rollback could close good submissions when the grader image did not answer, and went on silently when the API did not | Both treated as "reads nothing" or "done" | Leftovers are closed only after the switch and only when the queues are known, with retries for about four minutes and then an alert |
| Tests over 256 K characters were read again after every pause | Ten reads for ten tests | One read. Paused submissions share equal tests in memory |

Found while fixing them: a re-grade that could not be written kept its exercise reserved for an hour. It now stays a plan that can be confirmed again, or ends with the students already written.

**Limits that remain.** The grader sees 96 unfinished submissions of each language, not an unlimited number. A program counts as long only after 3 seconds, so a short one sent together with 26 loops still waits for the first turn of each. Holding long work to two slots makes a class of only long programs slower: six 5-second programs took 12.1 s instead of 10.2 s.

## Fourth review, 29 December

600 of 600 submissions graded correctly by the reviewer, who found four more faults. Each new test fails on the code before this review: the two in re-grading with real PostgreSQL, the two in the deployment script with a simulated Docker. The script was then also rehearsed with real graders.

| Fault | Before the fix | After |
| --- | --- | --- |
| The cleanup after a rollback looked at the grader that should run, not at the one that runs | After a failed switch it could close submissions that the running grader was about to grade | It closes nothing unless the intended grader runs and the API chooses it, or no grader runs at all |
| A grader that was killed, or did not answer, left its file behind | The API could still send a re-grade to it | The file is removed whatever state the grader is in, and always before anything is closed |
| The audit entry of a re-grade could not be written | The exercise stayed reserved for an hour | The start, its audit entry and the first 100 repairs are one write. If any part fails, nothing has started |
| Two confirmations of the same re-grade at once | The second could turn the running re-grade back into a plan | Exactly one starts. The other is told that it has already started |

If Docker did not answer, the cleanup also ended at once, without a second try or an alert. Now every ending except success raises the alert, also when somebody interrupts it.

Found while fixing them:

- One student submitting at the wrong moment made the re-grade of the whole class fail. That student is now left out, because their new submission is graded by the current rules anyway.
- A re-grade that could repair nobody, for example after all tests were deleted, stayed "running" for an hour. It now ends at once.

## Fifth review, 29 December

800 of 800 submissions graded correctly by the reviewer, who confirmed the earlier fixes and found four edge cases. The two in re-grading were reproduced with real PostgreSQL before the fix.

| Fault | Before the fix | After |
| --- | --- | --- |
| A student submits while a re-grade is being confirmed | The re-grade of the whole class failed, or used the student's older code when the new submission was already graded | The re-grade holds the exercise while it is saved. A submission is either saved first, and that student is left out, or it waits and hears "already being graded" |
| The grader is replaced while the cleanup waits its 27 seconds | A good waiting submission could be closed | The cleanup looks again just before it closes anything. A release, a rollback and a cleanup by hand can no longer run at the same time |
| A manual rollback fails halfway | The grader stayed stopped | Images are downloaded before anything stops. If a later step fails, everything that was stopped starts again |
| A re-grade that repairs nobody loses its last write | The exercise stayed reserved for an hour | The end is part of the same write. In addition, a run without unfinished repairs is given up after 10 minutes, whatever went wrong |

The first fix makes students wait while a re-grade is saved, so that had to be short. The reviewer had counted 912 database statements for 100 students, because the exercise was read again for each one. Counted here from the confirmation to the answer:

| Students | Statements, before → after | Time on this Mac, before → after |
| ---: | --- | --- |
| 1 | 23 → 25 | 48 → 34 ms |
| 100 | 1112 → 26 | 696 → 108 to 212 ms |

Found while fixing them: the automatic rollback of a failed release could also stop early with the grader off, for example when the browser drain failed. It now starts the grader first.

**A limit that remains.** The alert is sent through Docker. When Docker itself does not run, no email can be sent: the command says `ERROR`, and `state/native-queues-unchecked` stays on the server.

## Sixth review, 29 December

600 of 600 submissions graded correctly by the reviewer, who confirmed the earlier fixes and found three edge cases. Each was reproduced by a test that failed before the fix.

| Fault | Before the fix | After |
| --- | --- | --- |
| An author changes the tests while a class of more than 100 is being re-graded | The first 100 students were graded by the old tests and the others by the new ones | Nobody is graded. The teacher reads that the problem was updated, and the exercise can be re-graded again at once |
| The automatic rollback of a failed release cannot start the old release, or the release is cancelled or loses its connection | The grader could stay stopped | A grader runs afterwards, the old one or the one that exists, and the rollback finishes without the connection |
| A manual rollback fails or is interrupted just after its check stopped the grader | The grader stayed stopped | The protection starts before the check, and the configuration is saved first |

Found while fixing them:

- When an author changed the tests while a re-grade was already being graded, the page said "Finished", although every student needed a new one. It now says that the exercise was changed.
- When the automatic rollback had to stop early, or could not start the old release, the student website stayed off. It starts again.
- The grader qualification failed when the computer's disk cache was empty, with "Service overhead cannot hold a full artifact store". The files that its own checks had read counted as memory. It now gives them back before it tests C and Java, and passes with an empty cache. A normal grader was never affected: with an empty cache it used 602 MB at that check in both measured starts, and 767 MB are allowed.

The speed did not change: in two runs one after the other, the slowest of 10 students took 1.05 s before this review and 0.92 s after it, and of 20 students 1.90 s and 1.80 s (medians of five rounds).

The real scripts were then run with Docker Compose and real graders, with a new grader that uses another runtime. The other services were empty stand-ins. After each case the grader answered and graded a C program.

| Case | How it ended |
| --- | --- |
| A release that works | The new grader runs |
| The new release fails its last check, and Docker cannot start the old one | The old grader and the web run, and the log names the cause |
| The release is stopped between the two graders | The old release runs again |
| The connection is lost between the two graders | The old release runs again; `state/recovery.log` says what happened |
| A manual rollback is stopped just after its check | The grader starts again, nothing else changed |

**A limit that remains.** Nothing can protect against a server that is switched off, or a script that is killed with `kill -9`, between the two graders. The grader then stays stopped and the alert `NativeGraderDown` fires. `scripts/rollback.sh` or a new release starts it.

## Seventh review, 29 December

The recovery worker also reads the database. Waiting to enqueue the class in the API alone was insufficient. In a 101-student test with a pause between batches, five old-test results were saved and four solve awards remained after a retry.

| Check after the fix | Result |
| --- | --- |
| Pause for about 34 seconds after the first 100 repairs, run recovery, then change the expected answer | No early grades or awards. All 100 pending repairs were cancelled. The next run graded 101 students with the new answer. Each received the expected 70 and nobody earned solve points |
| Deliver a job before preparation finishes, including through the ordinary submission path | No claim, execution, progress or award |
| Simulate a crashed API by expiring its deadline, run both workers' sweeps and let the API resume | All 100 pending repairs cancelled. The late batch rolled back. All 101 students were eligible again |
| Confirm a preview for one student after a revision change affecting 101 or 2,001 students | No repairs written or dispatched |
| Keep the revision but let more students become eligible | A new preview was required at 101. The 2,000-student limit was enforced at 2,001 |
| History reports that the exercise changed | The React component refreshed the list once and restored the action without a page reload |

The two new nullable fields on `platform_operation_runs` record the preview revision and the deadline for the next batch. Apply `20261229100000_regrade_preparation` before starting the updated API and workers. A preview left open by the old API must be planned again. A ten-minute gap between committed batches makes a partial run eligible for cancellation on the next recovery sweep. Prepared runs waiting for a grader have no such deadline.

The integration tests used disposable PostgreSQL and Redis, the real worker and a deterministic execution service. The UI tests used a local DOM with simulated API responses. Confirmation took 25 database statements for one student and 26 for 100 students (100 ms for 100). An idle recovery sweep still takes four statements.

The rebuilt arm64 worker graded 450 of 450 ordinary Python submissions correctly in real jails. The earlier image graded another 150 of 150 correctly in the comparison. Each entry is the median time to the last saved score in five rounds of ten short tests per student.

| Local run | 10 students | 20 students | 30 students |
| --- | ---: | ---: | ---: |
| First run after rebuilding | 2.53 s | 2.72 s | 3.21 s |
| Comparison, previous image | 1.19 s | 1.78 s | — |
| Comparison, rebuilt image | 1.06 s | 1.82 s | — |

For 20 students, the comparison measured median slot waits of 926 ms and 764 ms, and median save times of 11 ms on each image. The first run has no paired baseline. Four of the ten rounds with the rebuilt image met two seconds. These local timings exclude the browser and internet.

## Automated tests

| Suite | Result |
| --- | --- |
| API: judge, learn, config, points, platform | 756 passed |
| Grading with real PostgreSQL and Redis | 36 passed |
| Other judge and learn database tests | 146 passed |
| Grading runtime | 79 passed |
| Web exercise pages, maintenance page and languages | 200 passed |
| Translations | 321 passed |
| Shared package | 2,247 passed |
| Deploy scripts, alert rules, `validate-local.sh` | passed |
| Sandbox qualification with real jails, arm64 | 39 of 39 checks |
| API, web and grading-runtime typecheck, API build | passed |

Not run: `staff-practice.integration.spec.ts`, because it only accepts the shared development database, and the production web build.

### Browser suite for C, C++ and Java

26 of 27 tests pass. The same test fails on the same line with the unchanged v2.0.95 grader, so Release A did not cause it.

`c-cpp-execution.spec.ts:761` expects one points award. All tests share one student, who has already earned the daily limit of 100 points by then, and an award of zero points is not saved. The test passes when it runs alone. It needs its own student.

## Found on the way, not changed

- **Re-grading after a runtime change.** A re-grade must run on the runtime that graded the original. After a release with another C/C++, Java or Python runtime, older submissions in that language can no longer be re-graded, and the teacher sees a general error. This rule is older than Release A. Release A itself keeps the queue names of v2.0.95, so it does not cause it.

## Still open

These need a pushed branch or the server.

- [ ] amd64 qualification on the exact commit, and the 1, 10 and 20 student run on that machine. Until then nobody knows how much slower the server is than this Mac. The design assumes 2.5 times.
- [ ] Browser timing for 10 and 20 students on a server like production.
- [ ] Production numbers from `/metrics` and the submission times.
- [ ] One test alert that reaches the operator's real mailbox.
