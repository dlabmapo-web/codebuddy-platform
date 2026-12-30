# Implement fast and reliable grading

24 December 2026 · Base `15262eec` (v2.0.95) · Releases A, B and C built and tested locally, not deployed · Release C is off by default

[Design, measurements and acceptance](../specs/2026-12-24-fast-reliable-grading-design.md) · [Grader operations](../../../deploy/native/README.md) · [Runtime performance](../../operations/runtime-performance.md)

## Order

Keep Releases A, B and C on `feat/fast-reliable-grading`. Use separate commits for each change so reviewers can follow the work across releases.

| Release | Tasks | Result |
| --- | --- | --- |
| A. Reliable | 0–6 | Alerts, self-recovery, fair slots, a limit on long work, one retry |
| B. Fast around the grader | 7–9 | Less waiting on the database, browser and polling |
| C. Fast grader | 10–12 | One jail per submission, then the class test. Start only if the check after Release B says it is needed |

Release A comes first because Release C changes the sandbox. If C has a problem, alerts and recovery must already work. Each release can be deployed and rolled back alone.

## Rules for every task

- Write the failing test first. Finish with the package's typecheck and build.
- Use disposable Docker PostgreSQL and Redis through `COVE_INTEGRATION_DATABASE_URL`, never the shared Supabase databases.
- Count SQL statements on every changed read path and put the count in the commit message.
- Read the guide in `node_modules/next/dist/docs/` before changing web code.
- Never run `next build` for `@cove/web` while its dev server runs.
- Stop temporary servers afterwards and leave port 4000 free.
- Do not run load tests against production.

Useful commands:

```bash
pnpm --filter @cove/grading-runtime test
pnpm --filter @cove/api exec vitest run src/judge src/learn
bash packages/api/scripts/test-native-application-isolated.sh
bash deploy/scripts/validate-local.sh
bash deploy/native/qualify-local-container.sh sha256:IMAGE_ID   # real jails, local CPU type
```

The amd64 proof is the manual run of `.github/workflows/native-grading-qualification.yml`.

---

# Release A: reliable

## Task 0. Record the starting point

**Files:** `packages/api/scripts/benchmark-native-classroom.mjs` and its test, `deploy/native/application-fixture.mjs`, `execution-telemetry.ts`, `docs/qa/`

- [x] Add `--assert-class`: real browser mode, 10 or 20 clients, ten cases, five bursts, clicks within 250 ms, every result under 2,000 ms. Keep `--assert-slo` unchanged.
- [x] Allow 30 clients in both the benchmark and the fixture. Each has its own list of allowed sizes.
- [x] Report these stages for each submission: click to accepted, queue wait, slot wait, jail start, execution, comparison, save, save to visible. The fixture returns no stages today, and worker telemetry keeps only totals. Return them from the fixture's `/commit` response, only in the isolated fixture. Add a `slot_wait` stage.
- [x] Let the load generator run on another machine. Today both sides require `127.0.0.1`, and the benchmark checks the fixture's process id on its own machine. Keep the loopback rule by using an SSH tunnel, and replace the process check with a signed `/ready` answer in this mode only. Never accept a production address.
- [x] Measure times that cross machines with a clock offset check, or report them only as click to visible.
- [x] Allow a longer run. The fixture's authority ends after 15 minutes and one run is limited to 10, but the acceptance list needs 30 minutes of traffic.
- [ ] Run 1, 10 and 20 students on the amd64 runner with today's code. Save the result in `docs/qa/2026-12-24-grading-speed.md`.
- [ ] Ask the operator for read-only production numbers: `/metrics` on port 4102, and `created_at`, `started_at`, `graded_at` aggregates for native Python by case count. Store no student code or names.

**Done when** the report shows how much slower amd64 is than the local Mac. The design assumes 2.5 times.

**Built (29 December 2026).** The local starting point is in [the test report](../../qa/2026-12-24-grading-speed.md). The amd64 run and the production numbers need a pushed branch and the server, so they are open. `deploy/native/benchmark-local.sh IMAGE NEW_OUTPUT_DIR` repeats the local run.

## Task 1. Report health for each language

**Files:** `packages/api/src/judge/native-worker.ts`, `native-monitor.ts`, `native-integration.spec.ts`

- [x] Work out the enabled languages from `manifest.eligibility`. An entry without `languages` means Python.
- [x] Keep the latest health of each family in the worker, updated by the existing 5-second pulse.
- [x] Return 200 from `/ready` only when Redis and every enabled family are ready. Include each family's state in the body.
- [x] Add metrics. Labels use fixed values only, never ids:

```text
cove_native_family_enabled{engine}
cove_native_family_ready{engine}
cove_native_family_unready_seconds{engine}
cove_native_queue_waiting{engine,kind}
cove_native_queue_oldest_wait_seconds{engine,kind}
cove_native_slots{state="active|draining|quarantined"}
cove_native_gate_waiting{engine,lane}
cove_native_gate_oldest_wait_seconds{engine,lane}
cove_native_recovery_exit_total
```

- [x] Reuse `JudgeQueue.diagnostics()` for the queue numbers. Do not start a new census while one is running.
- [x] Report the gate's own waiting jobs and longest wait. After Task 4, Redis counts them as active and would show no queue at all.

**Tests:** Python healthy and GCC broken gives 503 and names GCC. Installed but disabled Java does not affect `/ready`. Student admission still depends only on that language's Redis readiness key.

**Behaviour change:** a release with a broken C/C++ runtime now fails `wait-healthy.sh` and rolls back. This is intended.

## Task 2. Monitor and alert

**Files:** `deploy/compose.production.yml`, `deploy/native/container-node.sh`, `deploy/monitoring/prometheus.yml`, `deploy/monitoring/alerts.yml`, `deploy/scripts/preflight.sh`, `deploy/scripts/smoke.sh`, `deploy/scripts/validate-local.sh`, `native-monitor.ts`

- [x] Let the native monitor bind to a configured address. Protect `/metrics` with a bearer token as `judge-monitor.ts` does. Keep `/ready` open for the container health check.
- [x] Attach `native-grader` to the private `monitoring` network. Publish no port.
- [x] Pass the token through `container-node.sh` into the private worker file. It must never reach the launcher or a jail.
- [x] Load native scraping by default in the main Compose file. Do the same for `judge-worker`, whose overlay the deploy script never loads.
- [x] ~~Add the token files to `preflight.sh`~~ Not needed, see below. Original step: add the token files to `preflight.sh` with an error that names the missing file. Prometheus runs as UID 65534 and must be able to read its copy, while preflight requires 0600 for other secrets. Set the owner to 65534 and check it.
- [x] Add these alerts:

| Alert | Condition | Severity |
| --- | --- | --- |
| `NativeGraderDown` | target down or metrics absent for 1 minute | critical |
| `NativeLanguageUnavailable` | enabled and not ready for 1 minute | critical |
| `NativeQueueWaitHigh` | official wait above 5 s for 1 minute, in Redis or at the gate | warning |
| `NativeRecoveryStopped` | recovery limit reached | critical |

- [x] Do not rely on `ContainerRecentlyMissing`. When a container disappears its metric usually disappears too, so the rule may never fire. Check it with `promtool test rules`; use `absent()` for the graders.
- [x] Make `smoke.sh` check the native `/ready` and print the broken language.

**Done when** `promtool` rule tests pass, `validate-local.sh` passes, and a test alert reaches the operator's email.

**Built differently.** The token is made automatically. A one-shot container, `metrics-token`, writes a random token to a private volume and gives Prometheus and the graders a copy each. So there is **no operator step** before the release and nothing for preflight to check. The judge worker's scrape job is part of the main configuration, and its separate overlay is deleted. The email to the operator can only be checked on the server.

## Task 3. Recover without a person

**Files:** `packages/grading-runtime/src/launcher.ts`, `service.ts`, `contract.ts`, `client.ts`, `packages/api/src/judge/native-worker.ts`, `deploy/native/container-node.sh`

- [x] Add a `reprobe` operation for GCC and Java. It runs the same identity checks and test program as startup, one at a time, and only while the node is not quarantined. Do not clear the store while leases are live.
- [x] Try it after 30, 60 and 120 seconds. On success, publish readiness again and resume that family's workers.
- [x] When the whole node is unready for 60 seconds, start a recovery exit: withdraw readiness, finish healthy active work for up to 30 seconds, then exit with an error. `start-node.sh` ends the container and Docker restarts it.
- [x] Give `drain()` a mode and a list of families. Recovery skips broken families. SIGTERM keeps today's 5-minute drain for healthy ones.
- [x] Count recovery exits in the `native_manifest` volume, which survives restarts. After three in 30 minutes, stay up, unready and alerting. Clear the count after 30 healthy minutes.

**Tests:**

- [x] A GCC failure recovers with no Python interruption.
- [x] Uncertain cleanup stops new work, exits once, and queued Python work finishes after restart.
- [x] A GCC queue with waiting jobs does not delay a recovery exit beyond 30 seconds.
- [x] A permanent fault restarts three times and then stops.

## Task 4. Share slots fairly

Build 4a first. Build 4b after Task 5, because a worker can now stop while a submission is paused.

### 4a. One slot per student

**Files:** `packages/api/src/judge/native-job-gate.ts`, `native-worker.ts`, `packages/api/src/judge/native-job-gate.spec.ts` (new)

- [x] Change the gate call to `run({ memoryMb, lane, engine, ownerId }, action)`. Use the student's user id for official work.
- [x] In `dispatch()`, skip a waiting job whose owner already has an active official job. Keep order for everyone else.
- [x] Raise each family's official BullMQ concurrency from 3 to 24. The gate still limits running work to three slots. Without this step the new rule can block classmates.
- [x] Do not claim the submission before the gate admits it. A waiting job must stay `QUEUED`.

**Tests:**

- [x] One student submits three exercises and a classmate submits one: at most one slot belongs to the first student, and the classmate starts at once.
- [x] Twenty students with one job each run in order.
- [x] A regrade never takes the official reserve.
- [x] A worker stopped while jobs wait at the gate leaves every row `QUEUED` and recoverable.
- [x] A connection failure with 24 fetched jobs loses none of them.

- [x] With 3 running and 21 waiting at the gate, the metrics show 21 waiting and the correct longest wait.

### 4b. Limit long work

**Files:** `native-job-gate.ts`, `grading.service.ts`, `native-worker.ts`

This uses today's one-jail-per-test path. It does not need Release C.

- [x] Track slot time per submission. Above 3 seconds it is long.
- [x] Allow at most two long submissions at once.
- [x] At a test boundary, a long submission returns its slot if others wait and joins the end of the line. It then continues with the next test.
- [x] Add its waiting time to the wall deadline. Never add it to the student's execution budget.
- [x] For C, C++ and Java, release the program's lease when pausing and call `compile` again after getting a slot. The cache normally answers without compiling. Exclude any new compile from the student's time. Do not keep the lease through the pause: it could expire, and leased programs cannot be removed when the store is full.
- [x] Keep the row `RUNNING` and the BullMQ job active while it waits, so recovery does not take it for lost.

**Tests:**

- [x] Three students with loops and one with a short program: the short one starts after at most one running test.
- [x] Two long jobs cannot starve each other.
- [x] Total budget and scores match an uninterrupted run.
- [x] A C++ and a Java submission paused beyond their original lease finish correctly, both when the program is cached and when it was removed.
- [x] Killing the worker during a pause follows Task 5.

## Task 5. Retry once after a crash

**Files:** Prisma schema and a new additive migration, `grading.service.ts`, `runtime-recovery.ts`, `judge.queue.ts`, `regrade.runner.ts`, integration specs

- [x] Add two columns to `submissions`:

```sql
ALTER TABLE submissions
  ADD COLUMN execution_attempt INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN execution_id UUID;
```

- [x] Claim in one statement: `QUEUED` to `RUNNING`, a new `execution_id`, and `execution_attempt + 1`.
- [x] Add `execution_id` to the `where` of `finalize`, `abort` and `fail`. If no row changes, write no cases, progress or points.
- [x] On `ENGINE_FAILURE` with `execution_attempt < 2`: set the row to `QUEUED`, clear `execution_id`, then throw so the BullMQ job fails. The queue already allows two attempts, so BullMQ runs the same job again after about 2 seconds. If its attempts are used up, the sweep's existing `job.retry()` handles it.
- [x] On `WORKER_LOST` with `execution_attempt < 2`: remove the finished job first, then set the row to `QUEUED`, then add the job. A stop between any two steps leaves a state that the sweep can repair.
- [x] Otherwise keep `ERRORED`.
- [x] Put the job removal and add in `JudgeQueue`, following `redispatchLibraryCheck`: leave a waiting, active or delayed job alone. Keep the same id, because the live stream listens for it.
- [x] Never leave a `QUEUED` row with a completed job. Older code skips such a row until the finished job is cleaned up, usually about an hour.
- [x] As a second safety net, `if (job) continue` in the sweep must skip only live jobs. Requeue a `QUEUED` row whose job is already completed.
- [x] Do not send the student a final "error" event for the first failure. Show "Checking again".
- [x] Apply the same rules to regrades without counting the run twice.
- [x] Save the preview revision and enforce its student count and the 2,000-student cap again on confirmation.
- [x] Keep partially prepared runs out of recovery and worker claims. Cancel abandoned batches after ten minutes without progress. Refresh the exercise list when the run ends.

**Tests:**

- [x] Kill the worker after the claim: the replacement grades it, with one attempt and one award.
- [x] The old worker returns late: nothing changes.
- [x] Two crashes: one final error and no third run.
- [x] A wrong answer, timeout, compile error or `TOTAL_DEADLINE` is never retried.
- [x] An exam submission keeps its attempt link and gives no points.
- [x] A lost Redis job after the row returns to `QUEUED` is recovered.

**Rollback** keeps both additive migrations. Older code ignores the execution fields and the re-grade fields. Complete or cancel partially prepared re-grades before reverting to a worker that does not check `preparing_until`. The waiting work also needs care.

- [x] Before stopping the old version in any release or rollback, count `QUEUED` and `RUNNING` rows by `execution_queue`. Stop if any belong to a queue the target version does not read. No deploy or rollback script checks this today. Add it to `deploy.sh` and `rollback.sh`. Built as `deploy/scripts/check-native-queues.sh`, which asks both images for their queue names, stops the API from choosing the old grader, and closes leftovers after the switch.
- [x] Rehearse a rollback to v2.0.95 with: a retry waiting for its delay, a retry whose job was removed but not added, a `RUNNING` row whose worker was killed, and a normal waiting row. Every row must reach a final state within 3 minutes, with one attempt and at most one award. Older code may show `WORKER_LOST` for the killed one.
- [x] Repeat with a target that has a different runtime identity. The new check must stop the rollback.

## Task 6. Recover every waiting submission

**Files:** `runtime-recovery.ts` and its integration spec

- [x] Page `QUEUED` rows by `(created_at, id)`, 100 at a time, and return to the start after the last page. Two rows can share a time, so the id is required.
- [x] Do the same for staff practice.
- [x] Keep four SQL statements per idle sweep.

**Tests:** 101 and 250 waiting rows with only the last one missing from Redis. It returns within two and three sweeps. Rows added during a sweep are not lost.

### Release A gate

- [x] All judge, learn and grading-runtime tests pass. One staff-practice test was not run, because it only accepts the shared development database.
- [ ] amd64 qualification passes on the exact commit.
- [x] Failure rehearsal on a disposable host: break GCC, quarantine the node, kill the worker during grading, and roll back with retries waiting.
- [x] The 10- and 20-student times are no worse than Task 0. Measured on the local Mac only.

---

# Release B: fast around the grader

## Task 7. Free the slot during database work

**Files:** `native-worker.ts`, `native-job-gate.ts`, `grading.service.ts`, `comparator-pool.ts`

- [x] Split `grade()` into `read`, `readTests`, `run` (claim and execute) and `save`. Only `run` is inside the gate.
- [x] Merge the worker's first read with `load`; today the row is read twice.
- [x] Load at most six test sets ahead, with two reads at once. Only one waiting background regrade can have tests loaded or loading, so the reserved student slot can get work.
- [x] Release the test text before waiting to save. Pause admission of new submissions and regrades when outstanding saves reach twice the slot count.
- [x] Start the time budget at the claim, as today.
- [x] Do not let the next test wait for the progress message. Send progress in order, and wait for the last one before saving.
- [x] In `ComparatorPool.compare`, return `match` when the comparator is `STDOUT` and both texts are identical apart from trailing spaces, tabs, CR and LF. Release C also returns `no-match` for different single lines containing only printable ASCII and tabs after this trim. Pyodide handles regex and all other differences.
- [x] Try `NATIVE_DATABASE_POOL_MAX` at 4 and 8. Keep the smaller value if there is no clear gain. **Result:** no gain from 8, so it stays at 4. The connection budget check in `native-worker.ts` must still pass.

**Tests:** a slow save does not block the next student's run. A failed save is retried under Task 5's rules and never awards points twice. SQL statements per graded submission do not increase (11 before, 8 after). One student's saves run one after another, so the daily points limit counts both.

## Task 8. Show the result without another request

**Files:** `submission.controller.ts`, `submission.service.ts`, `packages/shared/src/content/submission.ts`, `use-submission.ts`

- [x] Add an optional `submission` field to the final `result` event. Build it with the existing private `toResult`, so hidden inputs and outputs stay hidden.
- [x] Read access, status and result together. Aim for no more statements than today's stream check plus `getSubmission`. **Result:** 5 statements, with the summary included.
- [x] Validate the event in the browser with the shared schema and show it. If the field is missing or invalid, call `getSubmission` as today. This keeps old and new versions compatible during a release.
- [x] Refresh the outline and history after the result is painted.

**Tests:** the event equals `getSubmission` for passed, failed, compile error, quiz and exam submissions. It contains no hidden data. A reconnect after grading shows the result once.

## Task 9. Poll less

**Files:** `submission.controller.ts`, `use-submission.ts`, `_lib/submission-fallback.ts`, `packages/web/src/components/workspace/use-submission-status.ts`, `use-latest-submission.ts`

- [x] Change the stream check from 2 to 10 seconds. Keep the check on open and on every completed or failed event.
- [x] Combine ownership and status into one read, so a check costs 2 statements instead of 3.
- [x] Check every 10 seconds for the first 24 reads, then every 30 seconds for up to 12 more. Pause while the tab is hidden. Leave Refresh available and release Submit at the limit. Never resubmit code during recovery.
- [x] Protect the latest attempt and review against late events. Fetch missing details if a summary refresh sees the grade first.
- [x] Stop the summary's one-second poll while a student's stream is open. It calls `getLatestSubmission`, which makes four separate reads. Set the summary from the accepted submission and then from the final event. Both carry it in an optional `latest` field.
- [x] When the page opens with a submission still in progress, open its stream. Use the same recovery schedule if the stream fails. The Result view opens by itself when the verdict comes, unless the student has started something else.
- [x] Keep the current timing for staff practice and written-response pages. They share this hook but have no such stream. Change them separately if the counts show a need.
- [x] Correct the comment in `use-submission.ts` that says the fallback is not a loop.

**Tests:** a missed queue event still shows the result within 10 seconds. `WORKER_LOST` reaches the page. A reload during grading still shows the result. The summary changes together with the result.

**Measure:** all statements from one complete student page, from click to result and for 30 seconds of waiting, before and after. Count every request, not only the stream.

### Release B gate

- [x] Browser runs for 1, 10 and 20 students show lower "save to visible" and slot-wait times than Task 0. **Local Mac only, compared with Release A:** with 10 students, 87 → 61 ms and 1066 → 821 ms. The slowest of 20 students went from 2.36 to 2.18 s, so the 2-second goal is not reached there. See the [Release B report](../../qa/2026-12-30-grading-speed-release-b.md).
- [ ] Run the design's full speed acceptance list on a temporary AWS server equal to production. It costs money, so get the operator's approval first and delete it afterwards.
- [ ] Decide on Release C from the result:

| Result for 10 and 20 Python students | Decision |
| --- | --- |
| Every result under 2 seconds, also after 30 minutes of traffic | Postpone Release C |
| Slower, and execution or jail start is the largest stage | Start Task 10a |
| Slower for another reason | Fix that stage first |

The estimate says Release C will be needed, but the measurement decides.

---

# Release C: fast grader

## Task 10. Run one submission in one jail

This is the main speed change and the main security change. Get a separate security review before release.

**Status, 30 December 2026:** built, and tested on a local arm64 Mac. The switch is off. The amd64 run, the security review and Task 12 are open. Results: [Release C report](../../qa/2026-12-30-grading-speed-release-c.md). Reasons for each "Built differently": [design 4.1](../specs/2026-12-24-fast-reliable-grading-design.md#41-one-jail-per-submission-p1).

### 10a. Prove it first

- [x] Build a small prototype of the forked child with the real filter, control messages and cleanup. The 0.9 ms probe in the design had none of these.
- [ ] Continue only if ten short tests cost less than half of today's CPU per submission on amd64. The design expects about a quarter. **On arm64: 26% in one run (187 → 49 ms of CPU) and 33% in another (145 → 48 ms).** The amd64 run checks the same rule in the `cost` part and stays open.

### 10b. Guest

**Files:** `packages/grading-runtime/guest/bootstrap.py`, a small C extension beside it, `python.*.policy`, `build-rootfs.py`, `exec-gate.c`, `gcc-run.*.policy`

- [x] Add a session loop to the bootstrap. For each test: fork, let the child read its input, wait, report the ending, empty `/tmp`, signal ready. **Built differently:** the parent only says that the child has ended. The launcher reads how from the kernel. A jail whose `/tmp` was touched is thrown away, not emptied.
- [x] The parent must never read a test input. The launcher sends the next input only after it has confirmed the new child. The child reads the exact length without buffering ahead, then closes the channel.
- [x] Use a C extension for the child: fork, close descriptors from 3 up, set the CPU limit, set no-new-privileges, install the filter. `python-gate.c`. It shares `confine.h` with `exec-gate`, so there is one filter and one protocol to review. NsJail already sets no-new-privileges.
- [x] The jail policy must now allow the parent to fork and install a filter. The child's filter denies fork, clone, `memfd_create`, `seccomp` and `prctl`. Copy the approach in `gcc-run.amd64.policy`, including `pid == 0` for `prlimit64` and `sched_getaffinity`.
- [x] Give each child its own output pipes. The launcher must know which test each byte belongs to. The child makes them itself, after the fork, so the parent never holds them.
- [x] Import nothing new in the parent. Add a test that fails if `random` is loaded.
- [x] Extend `exec-gate run` in the same way for C and C++. Leave the Java gate unchanged. A separate mode, `exec-gate session`.

### 10c. Launcher and protocol

**Files:** `contract.ts`, `service.ts`, `client.ts`, `launcher.ts`, `policy.ts`

- [x] Add a `session` operation: open, run a test, close. One session holds one slot and one memory reservation. Keep `run`.
- [x] Before each test, set its memory limit and read it back from the kernel. Confirm the child's filter count, CPU limit and user before it starts. **Built differently:** all tests of a submission have the same memory limit, so it is set and read back once for each jail. The child is checked before every test.
- [x] Account for memory per test. In 10a, compare a separate cgroup for each child with a shared one that must return to its starting level. Choose the shared one only if near-limit verdicts match today's. **Shared cgroup, with 2 MiB more for the Python parent.** Never stricter than a jail of its own, and at most 1 MB more generous.
- [x] Measure each test's CPU as a difference in the cgroup counter, and its wall time from GO. Enforce output limits per test.
- [x] On timeout, memory kill, excess output, protocol error or unexpected ending: destroy the jail and use a new one for the next test. A student's failure must never mark the node unhealthy. An ending that is not clear is never judged: that test runs again in a jail of its own, and the grader logs it.
- [x] A prepared jail lives for 40 seconds at most. Allow a test in it only while used time plus the test's limit is within 10 seconds; otherwise take a new jail. **Built differently:** a test is allowed when its full time limit ends before the jail's own lifetime does. This protects the same thing and wastes fewer jails.
- [x] If the worker disconnects, kill the jail and release the slot only after cleanup is proven.

### 10d. Worker

**Files:** `grading.service.ts`, `case-evaluator.ts`, `execution-engine.ts`, `native-telemetry.ts`, `native-worker.ts`

- [x] Add an optional session to the engine interface. Pyodide and Java do not implement it and keep today's path.
- [x] Keep all scoring in `evaluateEnhancedCase`, so both paths share one set of rules.
- [x] Use a session for 2 or more tests, at most 1 MiB of total input and test limits up to 10 seconds.
- [x] Add `NATIVE_JAIL_SESSIONS`, default `false`. It can be turned off without a new image. It is a line in `deployment.env`; recreate the grader after a change.

### 10e. Tests

**Built** in `deploy/native/session-qualification.mjs`, which `kernel-qualification.mjs` calls. A tick means: passed in real jails on arm64. The amd64 run is still open. A test program must fail to:

- [x] read a file or variable left by an earlier test
- [x] find an earlier test's input anywhere in its own memory, including freed memory, using a unique marker in each input
- [x] read any control descriptor or the next test's input
- [x] fork, start a thread, or stay alive after its test
- [x] signal the parent, or change its limits or scheduling
- [x] write a fake result to the control channel
- [x] use the output or memory allowance of another test, or fail because an earlier test used a lot of memory
- [x] predict `random` values from an earlier test

Also:

- [ ] Compare old and new paths, on amd64 too (`deploy/native/corpus.mjs`). Cover correct, wrong, Unicode, prompts, exit codes, exceptions, recursion, memory near the limit, timeouts in the first, middle and last test, and all five comparators. Verdicts, scores and stop behaviour must match. **On arm64**, output, error text, outcome and exit matched for the Python, C and C++ programs in the session checks. A separate run through real jails checked a match and a mismatch for each comparator in each language with sessions off and on. All 60 case verdicts matched expectations. Full score and stop behaviour parity on both architectures remains open.
- [x] Repeat the launcher-crash test in the middle of a session.
- [x] Run 1,000 sessions and check for leftover cgroups, processes and memory growth.

## Task 11. Join sessions with the long-work limit

**Files:** `native-job-gate.ts`, `grading.service.ts`, `native-worker.ts`

Task 4b already limits long work. A session adds one new case: the jail is still open when the submission pauses.

- [x] Close the session and prove its cleanup before returning the slot. Open a new one after the pause.
- [x] Never keep a paused jail. It would hold memory that the gate believes is free.

**Tests:** repeat all of Task 4b's tests with sessions on. A paused submission holds no jail, slot or memory reservation. Both suites run with sessions on and off.

## Task 12. Prove it with a class

**Not started on AWS.** A local class run on arm64 is in the [Release C report](../../qa/2026-12-30-grading-speed-release-c.md#speed).

- [ ] Use the same kind of temporary AWS server as the check after Release B, with the operator's approval. Delete it afterwards.
- [ ] Use synthetic students and a disposable database. Run the load generator on another machine.
- [ ] Run the design's acceptance list with sessions off, then on.
- [ ] Also run C and C++ with 10 and 20 different programs, and a mixed-language burst.
- [ ] Record all results in `docs/qa/2026-12-24-grading-speed.md`, including failures.

| Measured cause of a miss | Next step |
| --- | --- |
| Grader CPU | Profile the session, then compare a compute-optimized grading server |
| Burst capacity | Change the plan, not the number of slots |
| Slot or queue wait | Check Tasks 4 and 7 |
| Save to visible | Check Task 8, then Caddy and Studio CPU |
| C++ compilation | Report it separately; do not weaken the Python gate |

### Rollout

- [ ] Deploy with `NATIVE_JAIL_SESSIONS=false`. The new bootstrap changes the runtime identity and its queue name, so the old queues must be empty before the old image stops.
- [ ] Keep sessions off until 10e passes on amd64, verdicts match on the whole corpus, and the separate security review is signed off.
- [ ] Turn sessions on for one small class outside lesson hours, then for everyone after two normal teaching days.
- [ ] Turn sessions off if verdicts differ, the node becomes unready, cleanup fails or the error rate rises.
- [x] Update `deploy/native/README.md`, `docs/operations/runtime-performance.md` and the isolation comments in `compose.production.yml`. They all say every case has a new jail.

## Finished when

- [ ] Every student in five bursts of 10 and five bursts of 20 sees the Python result in under 2 seconds, with or without Release C.
- [ ] No submission is lost, graded wrongly or paid twice in any test.
- [ ] Each language failure raises an alert and recovers, or stops safely.
- [ ] One student cannot occupy more than one slot.
- [ ] The rollback of each release has been rehearsed.
