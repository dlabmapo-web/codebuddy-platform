# Java acceptance and classroom capacity

18 December 2026 · Local runtime, queue, editor and official grading tests · Classroom load testing pending

[Design](../superpowers/specs/2026-12-18-java-design.md) · [Implementation order](../superpowers/plans/2026-12-18-java-implementation.md)

## Phase 5 Java Submit and scoring

[Full score](assets/java-phase-5-accepted.png) · [Partial credit](assets/java-phase-5-partial.png) · [Compiling](assets/java-phase-5-compiling.png) · [Compiler diagnostics](assets/java-phase-5-compile.png) · [Runtime failure](assets/java-phase-5-runtime.png)

[Earlier attempt](assets/java-phase-5-history.png) · [Teacher review](assets/java-phase-5-teacher.png) · [Single file](assets/java-phase-5-student.png) · [Staff practice](assets/java-phase-5-manager.png)

The local browser exercised the student editor, API, queue, native Java worker and result stream. A two-file solution returning 42 passed the public example worth two points and failed two hidden cases worth one point each. It earned 50/100. Adding the two arguments earned 100/100. Compiler and runtime errors each earned zero. A retry returned the same submission ID, repeated solves earned one reward, and reopening the partial attempt showed the earlier code and score. Staff practice and teacher review were checked separately.

### Time from clicking Submit to the score appearing

A browser event listener started the timer on click. A DOM observer stopped it when the result panel displayed the numeric score. These are individual observations on a running local stack.

| Java attempt | New source | Repeated source |
| --- | ---: | ---: |
| Partial credit | 962 ms | 668 ms |
| Full credit | 1,014 ms | 755 ms |

The compiler error appeared in 408 ms and the runtime failure in 1,523 ms. An earlier first attempt after startup took about 4.4 seconds measured around the whole browser action and assertion. The timing methods differ.

### Scope and limits

The checks covered 181 API tests, 59 web tests, 317 translation checks and four browser scenarios including C and C++ regressions. Prisma recorded 11 SQL statements each for Java and C submission admission. A Java grading test checked that exam scores leave practice progress and rewards unchanged. The database integration test uses disposable PostgreSQL and Redis with a scripted engine for regrading. The browser test uses the real Java engine. Exam and live monitoring coverage comes from existing automated suites. A separate Java exam with a live teacher dashboard remains unverified.

Two cold starts needed a retry before the worker was ready. Under overlapping local workloads a trivial program exceeded the one-second case limit. The isolated browser run passed with that limit unchanged. Measure cold starts and concurrent submissions before enabling Java for a class. These results do not establish AWS capacity.

## Phase 4 Java Run and Test

[Interactive Run](assets/java-phase-4-run.png) · [Public Test](assets/java-phase-4-test.png) · [Multiline input and EOF](assets/java-phase-4-eof.png) · [Compile error](assets/java-phase-4-error.png) · [Runtime exception](assets/java-phase-4-exception.png)

The local browser used the Cove API, Redis, disposable PostgreSQL and the Linux ARM64 native worker. Java eligibility was limited to Run and public sample checks in this fixture. The first worker startup failed its launcher readiness check. A clean restart of the same image succeeded. The cause remains unconfirmed.

| Browser observation | First run | Repeat during other tests |
| --- | ---: | ---: |
| Run click to input field | 880 ms | 918 ms |
| Input field visible through automated entry and result | 337 ms | 902 ms |
| Test click to passing verdict with unchanged code | 232 ms | 863 ms |

These are individual local measurements. They include browser automation time and do not predict AWS capacity or official Submit latency.

- The student ran Main.java and Calculator.java with Scanner. Input 14 28 printed 42. Invalid code in excluded Notes.java did not affect the run. The public case used input 19 23, matched 42 and later reported a deliberate mismatch.
- Removing a semicolon opened Calculator.java at line 3, column 21. A thrown exception showed the Java stack location. Fixing the code and rerunning passed. The progress record remained unchanged and no submission was created.
- The single-file BufferedReader exercise showed a prompt without a newline, accepted three pasted lines and printed 42 after Ctrl+D. Interactive input uses the same replay model as C/C++. Each step repeats execution with all input so far.
- Staff practice recovered a dropped status read without duplicating the job, stopped at an input prompt and ran a new check. This covers a transient connection loss while the page stays open.
- The combined run passed 116 API tests, 71 web tests, 317 translation tests and five browser scenarios, including C terminal input and C++ multi-file Run, Test and Submit. The API suite included Python sample checks and hidden-case access tests.

The version 7 Java policy records the validated project, runtime, comparator and limits for practice. Phase 5 covers official grading, points and submission latency.

## Phase 3 course authoring and multi-file editing

[Course selection](assets/java-phase-3-course.png) · [Authoring](assets/java-phase-3-author.png) · [Student workspace](assets/java-phase-3-workspace.png) · [Teacher workspace](assets/java-phase-3-teacher.png)

The local run passed 2,167 shared tests, 317 translation tests, 79 targeted web tests, 103 API tests and two browser scenarios. Both API and web TypeScript checks passed. The exam test verified that only visible Java files reached the student.

Playwright used separate student and teacher sessions against the local app and disposable PostgreSQL and Redis. The instructor selected Java, opened the starter and switched to a Main.java and Calculator.java project. The student opened a read-only Main.java, edited Calculator.java, added a file and renamed it to Helper.java. The test checked the persisted draft, reloaded the page, then verified a second edit appeared live in the teacher’s editor. Notes.java was excluded from compilation.

Both a fresh installation and an upgrade from the pre-Java schema applied all 105 migrations. Prisma query events showed 23 statements for exercise creation with either 2 or 10 files. The previous commit also used 23. The previous course language change and rename counts were 16 and 15. The regression assertions now reflect those measured baselines. Catalog and preview each used four statements across both fixture sizes. Adoption used 53 for each size.

The browser screenshots show authoring and collaboration. The example result of 42 is supplied with the exercise. Phase 4 covers Java Run and Test. See Phase 5 for submission, scoring and end-to-end timing.

## Phase 2 local service and queue results

[Service screenshot](assets/java-phase-2-local.png) · [Queue and regression screenshot](assets/java-phase-2-queues.png)

On Linux ARM64, a worker client compiled and ran Java through the private service socket. The startup probe read two integers and verified the product, stdout, stderr and successful termination. The suite checked two-file compilation, excluded sources, Java 8 API restrictions, Unicode, interactive input, cancellation, runtime errors and cleanup. GCC could neither run a Java archive nor release its lease. With Java withdrawn, Python and GCC remained ready.

The final local image passed 56 GCC and 39 containment checks. One Java compile took 248 ms with a 39.6 MiB peak. One Scanner case took 45 ms with a 16.2 MiB peak.

A disposable Redis 8 instance held an accepted job while the Java worker was paused. The job returned to waiting with zero failed attempts and completed on recovery. A separate dispatch test rejected a mismatched stored queue. The PostgreSQL 17 fixture measured four reads per idle recovery sweep across all three families, unchanged from the single-family sweep. Individual job updates and accounting are separate from that count. The API suite used local fixtures for admission and readiness. Production eligibility still excludes Java.

| Local suite | Passed |
| --- | ---: |
| Grading runtime | 75 |
| Shared | 2,164 |
| Selected API tests | 38 |
| Additional native application regressions | 3 |
| Deployment contract | 2 |

The three application checks used a deterministic Python backend with real PostgreSQL, Redis and BullMQ. They covered legacy routing, weighted scoring and recovery after lost dispatch. Run the deployment and real-kernel checks on a local Docker host with the freshly built image.

```bash
bash deploy/native/build-image.sh
image=$(docker image inspect -f '{{.Id}}' cove-native-node:qualification)
bash deploy/native/verify-image.sh "$image"
bash deploy/native/qualify-local-container.sh "$image"
node --test deploy/native/deployment-contract.test.mjs
```

These tests cover the service, scheduling and recovery. The editor, persisted Java courses and end-to-end score timing remain in later phases. The screenshots show test output, including single-run timings. They do not establish AWS classroom capacity.

## Phase 1 local runtime results

[Local test output screenshot](assets/java-phase-1-local.png)

OpenJDK 17.0.17 targeted Java 8 in separate compiler and execution roots on Linux ARM64. Both ARM64 and AMD64 policies compiled. Only ARM64 ran on a real kernel. Java admission is disabled. This initial trial called the backend directly using the existing native node's verified artifact store.

| Final local trial | Time | Cgroup peak memory | Maximum sampled tasks |
| --- | ---: | ---: | ---: |
| Compile Main.java | 316 ms | 39.1 MiB | 13 |
| First Scanner case | 46 ms | 14.5 MiB | 14 |

The case time starts at the execution gate and includes JVM startup. These single samples exclude API calls, queue wait and score delivery. The local cap was 32 tasks per Java jail. Task counts were sampled every 5 ms. Interactive checks detected a blocked read and replayed accumulated input in a fresh JVM.

The trial passed two inputs on one build, cache reuse and lease expiry by release, a two-file build, an excluded helper, Java 8 API rejection, diagnostics, Korean text, held stdin, exceptions, timeout, cancellation, isolation smoke checks and cleanup. Python, C and C++ readiness probes passed. All 74 grading-runtime and 2,164 shared tests passed.

### Reproduce on a local Docker host

Use the guest and native node images built by `deploy/native/build-image.sh`. The local trial used the pre-existing `cove-native-guest:qualification` and `cove-native-node:multi-file` tags with the current runtime compiled into a disposable qualification image. For a fresh build use the default qualification tags.

```bash
bash deploy/native/build-image.sh
bash deploy/native/qualify-java-local.sh
pnpm --filter @cove/grading-runtime test
pnpm --filter @cove/shared test
```

The script runs an offline, disposable container with the native qualification controls. The build may download dependencies. Never deploy the trial image. It replaces the normal qualification entry script with the Java suite.

## Baseline and assumptions

The Seoul Lightsail host reported 4 vCPU, 16 GB nominal RAM and about 60 GB free disk on 18 December. The seven-day minimum available RAM was 9.84 GiB. The 95th percentile of five-minute CPU utilization was 13.4% and the peak was 63.2%. These historical measurements predate Java load. Burst capacity was unverified. Begin on equivalent staging hardware before deciding whether to upgrade.

Match the native node's three CPU slots, one reserved official slot, 3,376 MiB total envelope, 512 MiB maximum case memory and 256 MiB artifact cache. Measure the impact of the Java filesystem, compiler and JVM against that same total. Existing case and compile PID caps of 8 and 16 require independent JVM qualification.

An exploratory local ARM64 Docker test used one CPU, 512 MiB and OpenJDK 17.0.17. Each input reader had five builds and twenty runs per configuration. The tuned trial used a single active processor, serial GC, tiered compilation stopped at level 1, 8 MiB initial heap and 128 MiB maximum heap. These measurements exclude NsJail, queues, network, database and browser rendering.

| Input reader | Default median compile | Tuned median compile | Default median run | Tuned median run |
| --- | ---: | ---: | ---: | ---: |
| Scanner | 416 ms | 285 ms | 34 ms | 37 ms |
| BufferedReader | 505 ms | 287 ms | 21.5 ms | 19 ms |

Recheck defaults and tuning on the target architecture, including compute-heavy programs. Choose flags from the complete distribution. Scanner execution was slightly slower in the tuned local trial.

## Required functional evidence

| Scenario | Pass condition |
| --- | --- |
| Course lifecycle | Academy and library authors can create, copy, publish and reopen Java. Existing course language restrictions and quizzes remain intact. |
| Input and output | Scanner and BufferedReader accept separate lines, pasted blocks, negatives, blank lines and UTF-8. A prompt without a newline appears once. EOF and Stop terminate cleanly. |
| Language level | Both forms of Main compile. Java 8 lambdas work. A newer unsupported API is rejected. Missing Main and missing main method produce actionable feedback. |
| Cache | Run, changed stdin, Test and Submit on the same node reuse one eligible build. Editing any source or changing the toolchain forces a rebuild. Expired leases fail closed. |
| Isolation | Fresh case state, no data carried between students, bounded threads, no outbound network, no host secrets, no lingering process, writable mount or live lease after cleanup. |
| Projects | Exercise helper classes, nested classes, inheritance, read-only files and a teacher driver. Reject edits to protected paths. Confirm hidden source, expected outputs and private inputs stay out of responses. |
| Errors | Exercise syntax errors, missing symbols, invalid input, division by zero, recursion, infinite loops, memory exhaustion and excessive output. Check line markers and terminal messages. |
| Weighted grading | Six cases with weights 10, 10, 20, 20, 20, 20. One failed 20-point case yields 80% and 16/20 under proportional scoring. Verify zero and full credit, rounding, soft penalties and comparator variants. |
| Persistence | Double-click, retry, disconnect, refresh and delayed events preserve one accepted submission and correct final score. Run, Test and staff practice leave learner progress unchanged. |
| Recovery | Withdraw Java readiness, restart during a job, change exercise revision and regrade. No infrastructure failure becomes a learner zero. Python and GCC remain available. |
| Other surfaces | Verify exams, live teacher view, saved drafts, review, solutions, progress and localized messages. Run existing Python, C, C++, Arduino and Web regression suites. |

Use disposable PostgreSQL and Redis with synthetic users and no shared Supabase connections. Verify query counts against the v2 baseline for every changed read path. Record the counts and fixture sizes. Do not log source, private tests or student identities.

## Multi-file editor release checks

Run the following in a browser against the real isolated grader before enabling Java. Repeat the shared editor checks with C and C++.

1. Create a project with read-only Main.java and editable Calculator.java. Open Calculator.java by default. Test each explorer mode. Confirm the learner cannot change or remove Main.java, even through a forged bundle.
2. Create, upload, rename and delete learner files. Reject duplicate names differing only by case, invalid paths and non-Java uploads. Reset one starter file and verify other changes remain. Close and reopen tabs, reload the draft and check the teacher's live view.
3. Introduce a syntax error in Calculator.java, switch to Main.java and run. Selecting the diagnostic must open Calculator.java at the right line. Fix the helper only. Test and submit from different tabs and verify the new output and score.
4. Reference a learner-created helper with learner sources disabled. Confirm the editor marks it excluded and compilation fails. Enable inclusion and verify success. Disable it again and check that cached classes cannot satisfy the reference.
5. Submit a project with a hidden driver. Verify the learner sees no hidden source in the editor, terminal, diagnostic, solution or review payload. Change the starter after submission and reopen the original attempt in student history and teacher review.

## Performance protocol

1. Use an isolated staging node and run the same browser workload on v2 and the candidate. Record image digests, host architecture, quotas, browser, network location and CPU burst balance where available.
2. Time from the browser click to visible output or the committed score. Capture queue wait, cache hit, compile, jail launch, JVM execution, comparison, persistence and stream delivery separately.
3. Measure 1, 5, 10 and 20 simple cases with unique source per learner. Repeat with unchanged source after Run on the same node. Verify the actual cache state. Include cold starts after worker restart.
4. For each group of 1, 10, 20, 30 and 50 simultaneous students, test staggered Run and Test traffic, synchronized Submit, and mixed Python, C, C++ and Java traffic. Collect at least 100 actions per key scenario across repeated rounds.
5. Sustain a representative classroom session for 45 minutes. Track queue depth, oldest job, CPU throttling, burst capacity, memory peaks, PID counts, cache evictions, timeouts and cleanup. Stop on isolation failure, OOM affecting other services or runaway queue growth.

### Proposed pilot targets

Apply these p95 targets to short addition programs under light load. Report cold and cached results separately. They are goals to validate, not promises about arbitrary code or simultaneous classes.

| Browser action | Target |
| --- | ---: |
| First Run or visible compilation diagnostic | ≤ 1 s |
| Repeat Run with cached build | ≤ 300 ms |
| One cached sample test | ≤ 500 ms |
| Five-case Submit | ≤ 1 s |
| Ten-case Submit | ≤ 1.5 s |

For classroom bursts, report p50, p95, maximum and time until the last student sees a score. Start with a proposed 30-student pilot gate of p95 ≤ 15 seconds for ten simple cases and no lost results. Investigate any repeatable regression above 10% in existing language p95 at matched load. Do not widen rollout with unresolved grading mismatches, leaked data or unexplained judge faults.

| Build and scenario | Students | Cases | Cache hit % | p50 | p95 | Last result | Peak memory | Faults | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Pending staging run | | | | | | | | | |
