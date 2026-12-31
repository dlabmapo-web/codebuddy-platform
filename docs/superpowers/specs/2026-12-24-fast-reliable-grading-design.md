# Fast and reliable grading

24 December 2026 · Reviewed at `15262eec` (v2.0.95) · Releases A, B and C built and tested locally, not deployed · Release C is off by default

[Implementation plan](../plans/2026-12-24-fast-reliable-grading-implementation.md)

## 1. Goal

When 10 or 20 students press Submit at the same moment, every one of them sees the result in **under 2 seconds**. When something breaks, students are not stuck and the operator is told.

The target applies to ordinary Python exercises: ten tests, short programs, a healthy grader. It is measured from the Submit click to the visible result, for the slowest student, on hardware equal to production.

| Language | 10 students | 20 students | Status |
| --- | --- | --- | --- |
| Python | < 2 s | < 2 s | Release gate |
| C | < 2 s | < 2 s | Goal, confirm on AWS |
| C++ | < 2 s | Measure | Compilation alone may use most of the time |
| Java | Measure | Not promised | Each test starts a JVM; needs more CPU |

A program's own running time always counts. Twenty programs that each compute for 2 seconds cannot finish in 2 seconds on three CPU slots.

**Out of scope:** the one 102-second exercise (마을 왕복), a separate grading server, and a second web server.

## 2. Where the time goes

Measured on 24 December 2026 in a disposable local container: 3 CPUs, three slots, 12 prepared jails, local ARM64 Mac, image `cove-native-node:multi-file` (about four weeks old). Each student had ten short tests. This covers the grader only: no queue, database, API or browser. Two bursts per Python class size, one per compiled size.

| Burst | Slowest student | Grader CPU |
| --- | ---: | ---: |
| Python, 1 student | 0.09–0.13 s | 20–23 ms per test |
| Python, 10 students | 0.52 s | 16 ms per test |
| Python, 20 students | 1.07–1.19 s | 16–17 ms per test |
| Python, 30 students | 1.78–1.84 s | 18 ms per test |
| C, 20 different programs | 0.83 s | 100 ms per student |
| C++, 20 different programs | 1.91 s | 246 ms per student |

Two smaller probes explain the Python cost:

| Way to start one test | CPU |
| --- | ---: |
| New jail and new Python (today) | 16–20 ms |
| New Python process only, no jail | 4.8 ms |
| Fork of a Python that is already running, no jail | 0.9 ms |

The student's own program is a small part. **Most of the CPU goes to building and removing a jail for every test.** Ten students with ten tests need 100 jails, but only 12 are prepared, so 36–46% of tests in the larger bursts had to wait for a new one.

The AWS CPU is probably slower than this Mac. This document assumes 2.5 times slower until Task 0 measures it. Earlier evidence agrees that a gap exists: a two-slot GitHub runner took 2.9 s for ten students, and one browser result took 0.87 s against 0.29 s for the grade itself.

### Expected result

| 20 students, 10 Python tests | Today | After |
| --- | ---: | ---: |
| CPU per student, this Mac | about 165 ms | about 40 ms |
| Grader time on AWS, 3 CPUs (assumed 2.5×) | about 2.8 s | about 0.7 s |
| Grader time on AWS with burst capacity used up (1.6 CPUs) | about 5.2 s | about 1.3 s |
| Queue, database and API | not measured | target 0.3 s |
| Browser and network | about 0.6 s | target 0.5 s |
| **Slowest student** | **over 3 s** | **about 1.5 s** |

These are estimates, not results. With burst capacity used up, the total is about 2.1 s, so the target is then at risk.

## 3. Problems to fix

| # | Problem | Evidence |
| --- | --- | --- |
| P1 | A jail is created for every test | `gradeElice` runs cases one by one; `NsJailBackend.runCase` disposes each jail |
| P2 | A CPU slot is held while the worker talks to the database | `native-worker.ts` runs the whole `grade()` inside `gate.run` |
| P3 | The result needs an extra request after grading | The stream sends counts only; the browser then calls `getSubmission` |
| P4 | After a serious internal error the grader stays off | `ResourceBank.quarantine()` is one-way, `gccReady` and `javaFailure` never reset, Docker does not restart an unhealthy container |
| P5 | The health check covers Python and Redis only | `health()` in `native-worker.ts` uses the Python probe |
| P6 | No metrics or alerts cover the main grader | `native-monitor.ts` binds to `127.0.0.1`; `common.sh` never loads `compose.judge-monitoring.yml` |
| P7 | One student, or three slow programs, can hold all three slots | `NativeJobGate` has no owner and no limit on long work |
| P8 | A crash while grading makes the student submit again | `runtime-recovery.ts` marks the row `WORKER_LOST` |
| P9 | Recovery reads only the oldest 100 waiting rows | `take: 100` with no cursor for `QUEUED` |
| P10 | Waiting pages read the database every 1–2 seconds | The stream runs 3 statements every 2 seconds. The page's summary (`use-submission-status.ts`) also calls `getLatestSubmission` every second for up to 2 minutes. After 15 quiet seconds a third loop starts, every 2 seconds |

## 4. Design

### 4.1 One jail per submission (P1)

Keep a fresh **process** for every test, but share one jail between the tests of one submission.

```text
Today:  [jail+Python] test 1 → [jail+Python] test 2 → … ×10
After:  [jail+Python] → fork test 1 → fork test 2 → … ×10
```

1. The launcher claims one prepared jail for the submission.
2. The trusted Python bootstrap stays as the parent and never runs student code.
3. For each test it forks a child. The child applies its own CPU limit, reads that test's input itself, installs a stricter system-call filter, then runs the program.
4. The parent reports that the child has ended. The launcher reads how from the kernel, and records output, time and outcome.
5. After a timeout, memory kill or any unclear ending, the launcher destroys the jail. Remaining tests use a new one.

C and C++ use the same idea: `exec-gate` already forks the program under a second filter, so it can do this once per test. Java keeps its current path.

**Isolation rules.** These are release requirements:

- A jail never serves two submissions, even from the same student.
- The filesystem, network, user, namespace and memory limits stay as they are.
- **The parent never reads a test input.** A forked child inherits the parent's memory, so anything the parent has read, even if freed, could be found by a later test. The launcher sends an input only after that test's child exists, and the child reads exactly its own bytes. Expected outputs never enter the jail.
- **Each test gets its full memory limit.** Memory left by an earlier test must not count against a later one, and a memory kill must be charged to the test that caused it. If memory use does not return to the jail's starting level, use a new jail.
- The child closes every descriptor except its own input, output and error before student code runs.
- The child cannot create processes, install filters, signal the parent or change the parent's limits. The Python policy allows `prlimit64` on any process today; it must be limited to the caller, as `gcc-run` already does.
- No test sees a file from an earlier one. If a test touched `/tmp`, the next test gets a new jail.
- The parent must not import `random` or other modules that keep state. Otherwise every test would see the same random sequence.

**One accepted difference:** Python picks a random hash seed at startup. Tests of one submission will share it, so the order of a set of strings can repeat between tests. Today it can differ in every test. No seed is shared between submissions.

**Changed while building it (30 December 2026):**

| First plan | Built | Why |
| --- | --- | --- |
| The parent reports the exit code | The launcher reads it from `/proc/PID/stat` while the child is a zombie | The next child inherits the parent's memory. One exit code can carry eight bits of a hidden input |
| The parent prepares the output pipes | The child makes its own after the fork, and the launcher opens them through `/proc/PID/fd` | The parent never holds a test's output |
| Empty `/tmp` between tests | Throw the jail away if anything in `/tmp` changed | Emptying is code that a student's files could trick. Most programs write no file |
| A test may start while used time plus its limit is within 10 seconds | A test may start when its limit ends before the jail's lifetime does | Same protection, fewer new jails |
| The memory limit is set before each test | Set and verify the authored limit once for each jail, with no parent allowance | All tests of a submission have the same limit |
| An unclear ending means a new jail for the next test | That test itself also runs again, alone | A student must not get a wrong verdict because of an unclear signal |

A jail is used again only after a program exited by itself, with any exit code, inside every limit, and left nothing. A single Python test now runs behind the second filter too, because the jail's own policy has to let the parent fork.

**Memory accounting update, 31 December.** Compare usage excluding file cache at both boundaries. Shared memory stays charged. Any unexplained growth over 1 MiB or an uncertain reading prevents reuse. The tolerance is for kernel accounting batches and never increases the configured limit. If the kernel reports a memory kill or a completed test peaks within 4 MiB of the limit, retire the jail and decide the test in a fresh one. Remaining tests in that session use the single-test path. Cancellation or unverified disposal prevents replay.

**A second accepted difference:** `os.getpid()` shows which test of the submission is running. The order of tests is not secret.

**Off until proven:** sessions stay disabled until the containment tests, the old/new verdict comparison and a separate security review have all passed.

**Unchanged behaviour:** test order, verdicts, time and memory limits, total budget, stop rules, weights, hidden-test privacy and whole-millisecond runtimes.

**When to use the old path:** one test, Java, more than 1 MiB of total input, or a test limit above 10 seconds. The old path stays in the code and behind a switch.

### 4.2 Use CPU slots only for CPU work (P2)

Load the submission before taking a slot. Mark it `RUNNING` when it gets the slot, run it, release the slot, then save the grade. Waiting in line still does not use the student's time budget.

- **Reading ahead** covers up to six submissions with two reads in parallel. New reads pause when waiting tests exceed 16 Mi characters. Only one background regrade can wait with its tests loaded or loading. This leaves a reader for the reserved student slot. A submission still loading counts as waiting when a long program must give up its slot.
- **Saving** keeps the grade and drops the test text. Saves for the same student run in order so daily points and lecture completion see the previous result. When outstanding saves reach twice the slot count, the worker pauses admission of new submissions and regrades until the count falls. A failed write gets five tries in about four seconds, then the retry rules in section 4.6 apply.
- **Progress** is sent in order and does not hold up the next test. The last message is sent before the grade is saved.

Equal text needs no Python comparison: if output and expected output are the same, `STDOUT` always matches. This includes text that differs only in blank space at the very end, because the comparator removes it from both. Return that directly and send everything else to the Pyodide comparator. A test compares 1,500 random texts with the real comparator.

### 4.3 Send the result with the event (P3)

The stream's final event carries the same student-safe result as `getSubmission`, built by the same `toResult` function, and the page's summary of the latest attempt. The answer to Submit carries that summary too. The browser shows the result at once and refreshes the outline and history afterwards.

`getSubmission` remains the fallback. Both fields are optional and are checked in the browser, so an old page works with a new API and the other way round.

### 4.4 Fair slots (P7)

- One student has at most one official submission running. Others wait in order.
- A submission that has used 3 seconds of slot time is **long**. At most two long submissions run at once, so one slot always serves short work.
- At a test boundary, a long submission gives up its slot when other students are waiting. It continues later in a new jail, and its waiting time does not count against its budget.
- Submissions that are not long go before the long ones that wait. When no long one runs, the order of arrival decides, so a long one always gets its turn.

**Known limit:** a running test is not interrupted. Three programs that start together can still hold all slots until their current test ends. With 1–2 second test limits this is short. Exercises with long test limits can still delay others.

**These rules do not need Release C.** Today each test already has its own jail, so a submission can pause between tests now.

**Compiled programs:** a C, C++ or Java submission holds a lease on its compiled program, and that lease can expire during a pause. Release it when pausing and ask for the program again after getting a slot. Normally it is still cached. If it was removed, compile again without using the student's time.

**Trap:** BullMQ runs only three jobs per language today. If two of them wait at the gate for the same student, classmates stay in Redis. Fetch more jobs than there are slots, and let the gate decide what runs. Redis then calls those fetched jobs "active", so the gate must report its own waiting count and longest wait.

**Second trap (found in review on 29 December):** a paused submission also stays fetched. With 24 fetched, 24 slow programs kept the next student out. Fetch 32 for each slot. Paused submissions with more than 256 K characters of tests share one copy of equal tests, 32 M characters in all, so a paused class cannot fill the grader's memory. Reading them again after each pause would be a query in a loop; it happens only when there is no room.

### 4.5 Health, alerts and recovery (P4, P5, P6)

Each enabled language reports its own readiness. A language is enabled when the manifest's eligibility names it, so an installed but disabled Java does not raise alarms. A manifest that names a language without its runtime is refused.

Ready means that new work can reach the language: the runtime works **and** Redis has accepted this node on the list that the API reads. A refusal by Redis raises the same alert, but never a restart, which could not cure it.

| Failure | Automatic action | Alert |
| --- | --- | --- |
| C/C++ or Java only | Test that runtime again in place: after 30 s, 60 s, 120 s | After 1 minute |
| Whole grader | Worker exits after 60 s; Docker restarts the container | After 1 minute, critical |
| Third restart in 30 minutes | Stop restarting and stay off | Critical |

A recovery exit waits at most 30 seconds, and only for languages that still work. It must not wait for a broken language's queue: today's drain would spend its full 5 minutes there. A normal deployment keeps the 5-minute drain.

While the grader restarts, new Python work goes to `judge-worker`. C, C++ and Java answer "temporarily unavailable". Work already accepted continues after the restart, because the same image has the same queue names.

### 4.6 One safe retry (P8)

Every claim gets an execution id. Every write of a final result must match it, so an old worker cannot overwrite a newer run.

- Retry once after `WORKER_LOST` or `ENGINE_FAILURE`. After a second failure, show the current error.
- Do not retry wrong answers, timeouts, memory limits, compile errors, `TOTAL_DEADLINE` or version mismatches.
- A retry is the same submission: no new attempt, no extra rate-limit use, no double points.

**The queue must never look finished while a retry is due.** The queue job id is the submission id. Today's code leaves a `QUEUED` row alone when a finished job with that id exists, so after a rollback the student could wait until that job is cleaned up, usually about an hour. Two rules prevent this:

- After an engine failure, the row returns to `QUEUED` and the job **fails** instead of completing. BullMQ then retries the same job, and older code can also handle it.
- After a lost worker, remove the finished job **before** the row returns to `QUEUED`. A `QUEUED` row with no job is repaired by old and new code.

A release or rollback that changes the runtime also changes the queue name, and the other version does not read that queue. Check for unfinished rows before stopping the old version. Check only 27 seconds after the grader has stopped: a submission may have chosen it just before, and is saved up to 10 seconds later.

**A re-grade does not ask whether the grader is ready.** It is meant to wait for it. So the check first removes the grader's manifest, which every API version reads before it chooses a grader. From then on nothing new can choose the old one, and the count after 27 seconds is final.

An automatic rollback cannot refuse. After every switch, what is left on queues that the new grader does not read is closed as a grader error, and the student can submit again. The switch counts only when it has really happened: the grader that runs is the intended one and its manifest is the shared one, or no grader runs and the manifest is gone. Otherwise the running grader still reads its queues, and nothing is closed. However a release or rollback ends, a grader runs afterwards: the intended one if Docker can start it, else the one that exists. "Cannot tell which queues it reads" is not "reads none": then nothing is closed, the check tries again, and finally raises an alert.

**Confirmation covers one revision and a maximum number of students.** Save the revision with the plan. If it changes, the number grows, or the new count exceeds 2,000, close the plan and ask the teacher to review it again. A student submitting new work can still reduce the number. A plan from an older API has no saved revision and needs a new preview.

**The grader waits for preparation to finish.** One transaction takes the plan, writes the audit entry and saves the first 100 repairs. A second confirmation finds no plan. Later repairs are saved in further groups of 100. Each unfinished group sets a ten-minute deadline on the run. Both the recovery sweep and the worker's claim exclude the run until the last transaction clears the deadline. A recoverable interruption such as a deployment can still leave a smaller run, but only after its final count is saved and the deadline cleared in one write.

If the API disappears during preparation, either grader can mark the expired run as lost and cancel its waiting repairs in one statement. This frees the students to submit again. A late API cannot commit another group against the failed run.

**One re-grade uses one set of tests.** Every group must find the grading revision that the run started with. If an author saved in between, the repairs already saved are cancelled, the run ends as `EXERCISE_CHANGED`, and the teacher is told to refresh and try again. If an author saves later, while the repairs are being graded, the run also ends as `EXERCISE_CHANGED` instead of "finished", because every student needs the newer tests. One transaction for the whole class was rejected: with large tests it would hold the exercise too long.

When the run history shows that a re-grade ended, the page refreshes the affected exercise list once. The teacher can request a new preview without reloading. A run that has no unfinished repair after 10 minutes is given up.

**A re-grade never replaces newer work.** Each group locks the course and then the exercise, in the order that authors use, and only then decides who still needs a repair. Every submission holds the exercise until it is saved, so it is either visible to that decision or it waits. Students wait for this lock, so a group costs about 20 statements, however many students and tests it has.

### 4.7 Recovery and polling (P9, P10)

- Recovery walks all waiting rows in pages of 100 and remembers its place.
- The stream checks the database every 10 seconds instead of 2. The check stays, because a lost worker sends no queue event.
- The page checks the same submission after 15 quiet seconds or two seconds after a refusal. It spaces the first 24 reads ten seconds apart, then makes up to 12 more reads 30 seconds apart to cover five-minute programs and queue time. A hidden tab pauses these reads. At the limit the page releases Submit and keeps Refresh available for this attempt.
- A final event updates the summary only if it is still current. An older attempt or teacher review cannot replace a newer one. A refresh that sees a finished grade first retrieves its details. After a page reload during grading, the page opens the stream again and shows the verdict when it comes, unless the student has started something else.

For a student with a solve session and a request ID, accepting the submission and opening the stream cost 16 Prisma query events together. Each regular stream check adds two, each fallback read of a pending submission adds five, and normal completion adds five. See the [measurement windows](../../qa/2026-12-30-grading-speed-release-b.md#database-statements) for a quiet wait.

## 5. Rejected options

| Option | Why not |
| --- | --- |
| More slots on the same server | The work is CPU-bound; slots would only share the same CPUs |
| More prepared jails only | Helps the first moments of a burst, costs memory and keeps the CPU cost |
| Reuse one jail for different students | Breaks isolation between students |
| Run a submission's tests in parallel | Takes slots from classmates and complicates budgets |
| Bigger AWS plan now | Costs more and leaves the waste; reconsider if the class test fails |

## 6. Acceptance

Speed, on an AWS server equal to production, not the live one:

- Five bursts each of 10 and 20 students, all clicks within 250 ms, ten-test Python exercises, real browser, 80 ms network delay.
- **Every** result visible in under 2 seconds. Report median, p95 and slowest.
- Bursts of 30 and 50 students: no lost or wrong grades. Report the times.
- Repeat the 20-student burst after 30 minutes of class traffic, and record remaining burst capacity.

Reliability:

- Verdicts, scores and points are identical between the old and new paths for the whole test corpus.
- All existing containment checks pass on amd64, plus the new ones in the plan.
- Killing the worker during grading gives a correct grade without a new submit.
- Breaking one language raises an alert within 2 minutes, and the other languages keep working.
- One student with three looping programs does not delay a classmate's short program by more than one running test.

**Decision after Release B:** run the same speed test before starting the jail change. If every result is under 2 seconds, including after 30 minutes of traffic, postpone Release C. The estimate in section 2 suggests it will still be needed, because the grader alone takes about 2.8 seconds for 20 students today.

If the 20-student gate fails after Release C, the stage measurements show whether the missing time is CPU. Only then compare a compute-optimized grading server.
