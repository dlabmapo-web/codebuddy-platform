# Java acceptance and classroom capacity

18 December 2026 · Local runtime, queue, editor and official grading tests · Local burst tests complete · Staging qualification pending

[Design](../superpowers/specs/2026-12-18-java-design.md) · [Implementation order](../superpowers/plans/2026-12-18-java-implementation.md)

## Native Linux AMD64 qualification

[GitHub Actions run 50237401206](https://github.com/dlabmapo-web/codebuddy-platform/actions/runs/50237401206) passed on 18 December 2026 at commit `b444cc0c` on an AMD EPYC 9V74 runner with Linux `7.0.0-1020-azure`. The Docker daemon reported x86_64 and the candidate image reported amd64. Image ID was `sha256:4842ca8f57deaf40dde45d04a7fa6e709b268afc2a943f0859e9f1533b992be7`.

Both sealed JVMs reported `17.0.17+10-Debian-1deb12u1` and amd64. The compiler reported `javac 17.0.17`. All 13 Java checks passed, including the Java 8 API restriction, multi-file builds, interactive UTF-8 input, cache leases, timeout recovery, isolation and cleanup. The local ARM64 candidate also passed these checks. The CI job measured functional behavior only. AWS image identity, deployed patch level and classroom performance still require separate verification.

## Java startup optimization on the existing CPU budget

[Before and after timings](assets/java-trained-archive.png)

The guest build now profiles a fixed Scanner example with the compiler and runtime separately. Each archive adds only JDK classes to the defaults. The build checks the example output and verifies that the respective archives contain JavaCompiler and Scanner. No learner code enters the archives. Compilation, multi-file handling, Java 8 compatibility, fresh JVMs, case isolation and scoring rules are unchanged. The sealed Java runtime digest changes, so use a matching new manifest and worker for new work. Keep the previous worker available for pending submissions bound to the old digest.

### Matched submission measurements

The old image `f46d0563ed4a` and updated image `d0ea90e23cdd` each ran in a separate clean compact playground on the same local ARM64 Docker host with three CPU slots and 2,880 MiB. Run `node packages/api/scripts/java-classroom.mjs 1 1 1 1 1 30 50 30 50 30 50` for each image. Both returned 490/490 correct grades with ten cases each. Times include API submission, grading, streaming and the final result read. The table shows the median of five single trials or the median p95 of three class bursts. The old image ran first. Host load can vary and small differences may be noise.

| Students | New before | New after | Repeat before | Repeat after |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 898 ms | 837 ms | 591 ms | 580 ms |
| 30 | 9.273 s | 8.559 s | 6.603 s | 5.812 s |
| 50 | 14.511 s | 13.774 s | 9.533 s | 9.636 s |

### Updated image with classroom traffic

Using the six-minute schedule below on a fresh fixture, 320 learners received 640 correct grades across 6,400 cases. All 320 Run and 320 Test operations passed. The last score arrived at 389 seconds from the first wave. No grader errors or OOM events were recorded. The database confirmed 642 passed Java submissions including the two individual probes. All 50 separate exam submissions earned full credit and were visible at the first teacher refresh after 15.53 seconds.

| Students | New p95 for each burst | Repeat p95 for each burst |
| ---: | --- | --- |
| 30 | 10.74, 9.42, 10.36, 10.73 s | 7.18, 6.00, 10.61, 8.03 s |
| 50 | 15.54, 14.76, 18.37, 15.25 s | 10.33, 10.22, 12.55, 11.93 s |

The new guest passed 13 service qualification checks, including multi-file compilation, diagnostics, cache leases, interactive input, timeout recovery and isolation. A mixed Java, Python, C and C++ run returned all 60 expected scores. This update has no new database reads. The 45-minute run below predates this guest. No AWS changes or live load tests were performed. Keep the initial group at 30 or fewer pending production-equivalent testing.

## Saturday classroom qualification before the archive update

**Keep the current deployment unchanged.** The final three-slot local grader met the 15-second p95 target for all four classes of 30. All four classes of 50 took longer. Plan for groups of up to 30 or split 50 into two groups of 25 with the second group submitting after the first clears. The 25-person split is an operational suggestion. This run tested 30 and 50.

[Class-by-class results](assets/java-classroom-load.png) · [Teacher exam screen](assets/java-classroom-exam.png)

### Sustained local workload

On 18 December, eight classes of 30 and 50 alternated over 45 minutes. Each of 320 synthetic students submitted a distinct source and repeated it with a new request ID. The programs differed by a source comment and used Scanner to increment an integer. Each submission ran ten cases. Another process staggered one Run and one Test per student across the session, about one request every 4.2 seconds. This models two submissions per student and does not establish all-day capacity or simultaneous Run by the whole class.

| Class size | New code p95 | Repeat p95 | Slowest score | Correct scores |
| ---: | ---: | ---: | ---: | ---: |
| 30 | 9.47–11.20 s | 5.99–7.89 s | 11.30 s | 240/240 |
| 50 | 15.20–19.79 s | 10.05–11.19 s | 20.79 s | 400/400 |

Ranges cover four class p95s each. The client timed Submit through the result stream and final API read, excluding browser rendering. PostgreSQL independently confirmed 640 passed submissions across 320 learners, 6,400 cases and scores of 100 throughout. All 320 Runs and 320 Tests produced expected output. Worst class p95 was 886 ms for Run and 775 ms for Test. No API error or listener warning appeared. The grader cgroup peak through the end of the session was 782 MiB with zero OOM events. About 6.9% of CPU quota periods saw throttling.

A separate timed assessment used a 50-minute exam with a single ten-case exercise. One smoke attempt preceded the 50 concurrent students shown alongside it in the teacher view. The 45-minute fixture recorded 51 distinct completed submissions worth 100 each. The teacher API showed 42/50 at 15.74 s and 50/50 at 30.80 s. The longest database interval from submission creation to grading was 17.47 s. Refresh samples only bound visibility. The screenshot comes from the earlier equivalent exam on the same fixture design. These checks used real exam routes locally with synthetic students. Live AWS exams remain unverified.

### What changed

- Build and verify separate platform class archives for the compiler and runner before sealing each JDK. Learner code still runs in fresh JVMs. The two-slot probe with archives measured 16.61 s p95 for 30 new submissions versus 18.55 s previously. Separate runs cannot isolate the archive's effect.
- An initial overlapping test timed out one of 50 Runs while all official grades passed. Replace 25 ms admission retries with release-driven ordering. The oldest eligible job starts first. Count background use separately so an active official job can occupy its reserve without consuming the same capacity twice. Total CPU and memory, background limits, draining memory and the official reserve remain enforced.
- A cold compact run with two prewarmed comparator threads exceeded the 896 MiB service budget and withdrew readiness. The local compact profile now warms one comparator. The failed run is excluded from timing comparisons. Production settings are unchanged.
- ARM64 Docker image `0be29915195b` used three slots, one reserved for official jobs, 2,880 MiB total, 512 MiB cases and a 256 MiB artifact store. This leaves no spare Python standby budget. Three fresh two-slot launcher containers passed the Java qualification suite, including multi-file execution, diagnostics, interactive input, timeout recovery, isolation, cleanup and unaffected GCC and Python readiness. These launches used the candidate image with only the qualification entry script replaced.
- 76 grading-runtime tests and 24 native integration tests passed, including the disposable PostgreSQL and Redis checks. Recovery still issued four SQL reads across all three runtime families. The scheduler adds no database reads.

### Cold starts and v2 comparison

One comparator alone did not resolve cold starts. A later restart retained about 375 MiB of inactive file cache and briefly exceeded the service budget. One repeat burst took 63 seconds at p95 before that run was stopped. The container now sets the service cgroup's memory.high to seven eighths of the service budget to encourage earlier cache reclamation. The 784 MiB threshold in compact mode leaves 112 MiB before the readiness cutoff. This is a soft threshold. The existing memory.current guard, hard envelope and learner limits remain in effect.

Three fresh compact starts completed after the change. A separate 640 MiB file read in the disposable service cgroup triggered reclamation, with no OOM events. All 62 Java grades arrived. [The six-minute stress run](assets/java-classroom-dense.png) passed all 640 grades and 640 practice calls, but one 30-student class reached 17.56 s p95. These tests preceded the final heartbeat change.

The first three completed comparisons on that build showed a median repeat p95 of 1.013 s versus 0.842 s on v2. A completed job triggered a readiness sweep for every runtime and multiple Redis writes. During bursts, completions now trigger at most one sweep every 250 ms. Each pre-claim health check, failure withdrawal and the independent five-second heartbeat remain in place.

The control used unchanged v2 application and worker code from `9e1cca87` with only the local harness adapted for the matching roster and non-Java exercises. One control startup failed readiness and another control run ended with 18 HTTP 500 responses on Submit. The cause of those HTTP errors was not confirmed. Timings below include only the three complete runs per build. Each fresh playground received one Python warm-up pair, then four bursts of 30 students with two cases each, split evenly across Python, C and C++. Each burst repeated unchanged source with a new submission ID. Both builds returned 720/720 correct scores excluding warm-ups. These aggregate timings cannot rule out regressions for an individual language.

| Median of 12 class p95 values | v2 control | Final candidate |
| --- | ---: | ---: |
| New code | 2.096 s | 1.939 s |
| Repeated code | 0.842 s | 0.823 s |

The final image `f46d0563ed4a` started three times successfully. After the legacy workload, the first individual ten-case Java scores took 924, 790 and 826 ms. Repeats took 525, 524 and 529 ms. The final exam check showed all 50 expected scores at the first teacher refresh, 15.47 seconds after submission began. These timing samples do not prove cold reliability on AWS.

### Final stress test

[Final class timings](assets/java-classroom-final.png)

On the final build, the same eight classes started across six minutes with practice requests spaced about 0.56 seconds apart. The last grade arrived after 389.84 seconds. All 640 grades and 640 practice operations passed. PostgreSQL recorded 642 successful ordinary submissions including the two individual probes, plus 50 successful exams. No grader errors or OOM events were recorded. The worst class p95 for Run was 2.09 s and for Test was 1.35 s.

| Students | New p95 range | Repeat p95 range | Last score |
| ---: | ---: | ---: | ---: |
| 30 | 10.15–12.90 s | 6.11–7.97 s | 12.90 s |
| 50 | 15.95–19.17 s | 10.69–12.67 s | 19.33 s |

The earlier 45-minute session tested the same scheduler before the cache and heartbeat changes. Repeat the longer test on the final deployment hardware before rollout.

### Reproduce locally

Build the image, start a clean playground, then run the other commands from a second terminal at the repository root. The exam peers can only take the exam once per fixture. Start the two day clients together. For the shorter run set both minute values to 6. Keep the session within the synthetic login lifetime.

```bash
bash deploy/native/build-image.sh cove-native-node:java-pulse
COVE_CLASSROOM_DAY=1 COVE_CLASSROOM_PROFILE=compact COVE_CPP_NATIVE_IMAGE=cove-native-node:java-pulse \
  bash packages/api/scripts/test-c-cpp-local.sh --playground

# Second terminal
node packages/api/scripts/java-classroom.mjs --legacy 1 30 30 30 30
node packages/api/scripts/java-exam.mjs 1
node packages/api/scripts/java-exam.mjs 50
node packages/api/scripts/java-classroom.mjs --day --minutes=45 & grades=$!
node packages/api/scripts/java-classroom.mjs --day --practice --minutes=45 & practice=$!
wait "$grades" && wait "$practice"
bash packages/api/scripts/test-c-cpp-local.sh --stop
```

### AWS decision

The only available server hosts live Cove. Read-only inspection showed four vCPUs, 15,783 MiB RAM and about 60 GiB free disk (81% used). Seven days of existing five-minute CPU measurements showed 13.3% p95 and 63.2% peak. Available RAM stayed at or above 9.84 GiB. These averages can hide short spikes. Historical grader queue, CPU, memory, OOM and CPU credit data were unavailable. No AWS workload, deployment or configuration change was performed.

Before a classroom rollout, repeat the workload on an isolated matching AWS host with the production three-slot, 3,376 MiB profile, database latency and comparator settings. Verify readiness through cold starts, concurrent exam submissions, queue drain, existing languages, resource limits and a full teaching-day workload. Verify the deployed worker and API agree on the Java runtime before opening a pilot. Keep Java off for the full Saturday schedule until the pilot passes. Avoid resizing solely from daily enrollment.

## Phase 6 classroom and project checks

**Pilot on hold.** Local functional checks passed. The 30-student, ten-case target is 15 seconds at p95 for new submissions. The first burst exceeded it. Do not enable the Java pilot based on local timings.

[Uploaded helper and full score](assets/java-phase-6-helper.png) · [Excluded helper](assets/java-phase-6-excluded.png) · [Explorer disabled](assets/java-phase-6-tabs.png) · [Teacher review](assets/java-phase-6-revision.png)

The browser uploaded a working Java helper alongside a case-insensitive duplicate and an invalid C++ file. Only the valid Java files were added. Deleting a temporary file and resetting Calculator.java preserved the helper. The student reopened the draft and scored 100/100 using the hidden Main.java. Turning off learner sources then produced a missing-symbol diagnostic. Re-enabling them passed the sample. After those grading revisions the earlier attempt was still available in student history and teacher review.

The tests caught an upload before Monaco was ready and a duplicate in the same upload batch. File operations now wait for editor initialization and compare against the current file list. Disabled explorers keep every visible tab accessible. The hidden driver test verified redacted compiler messages. Keep secrets and expected answers outside the JVM. A hidden helper is part of the student's classpath.

### Measurements

Local ARM64 Docker, two CPU slots with one reserved for official work, 2,560 MiB node limit, 256 MiB artifact store, OpenJDK 17 with Java 8 source compatibility, disposable PostgreSQL 16 and Redis 8. Playwright 1.62.1 used Chromium. The worker image for the rebuilt grader was `sha256:13bf43ab02f096bdf95dff886b74702d507bb1c42e9cf49d3892794be61ed67b`. One cold start failed the readiness check. Restarting the same image succeeded without changing limits.

Browser timings for a three-case multi-file exercise were 1,781 ms from Submit to full score and 630 ms on the first repeat. Scanner Run took 1,425 ms to reach input. The public sample took 246 ms after Run. These are individual observations.

For the burst test each synthetic student sent a distinct ten-case Java program, awaited the result stream and fetched the persisted verdict. Each group then resubmitted its own unchanged sources with new request IDs. Times include queueing, compilation when needed, execution, persistence, streaming and the final API read. They exclude browser rendering. Repetition does not establish a verified cache hit. The script checks every returned score against 100.

| Students | Source | Scores | p50 | p95 | Last score |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | unique | 1/1 | 1,249 ms | 1,249 ms | 1,249 ms |
| 1 | repeat | 1/1 | 731 ms | 731 ms | 731 ms |
| 10 | unique | 10/10 | 4,143 ms | 6,390 ms | 6,390 ms |
| 10 | repeat | 10/10 | 2,796 ms | 4,327 ms | 4,327 ms |
| 20 | unique | 20/20 | 6,141 ms | 11,630 ms | 11,631 ms |
| 20 | repeat | 20/20 | 4,251 ms | 7,863 ms | 7,866 ms |
| 30 | unique | 30/30 | 9,047 ms | 19,552 ms | 19,552 ms |
| 30 | repeat | 30/30 | 8,358 ms | 14,348 ms | 14,353 ms |
| 50 | unique | 50/50 | 15,050 ms | 28,614 ms | 29,616 ms |
| 50 | repeat | 50/50 | 9,870 ms | 19,267 ms | 20,224 ms |

The table records the first isolated 222 submissions on the phase 5 worker (4860fc60ebd6) before changing event dispatch. The rebuilt phase 6 worker also returned all 222 scores, with the 30-student new-source p95 at 21.28 s. Other case-count probes overlapped the second series, so it is unsuitable as a matched performance comparison.

A classroom burst initially triggered listener warnings because every tab subscribed to queue-wide messages. The API now subscribes to job-specific progress and completion events. This changes event routing without adding SQL statements or polling.

[Classroom timing chart](assets/java-phase-6-classroom.png)

After the event change, all 60 scores arrived in a fresh 30-student test with no listener warnings. New submissions took 10,707 ms at p50, 18,548 ms at p95 and 18,549 ms for the last score. Repeat submissions took 6,121 ms at p50, 11,796 ms at p95 and 11,800 ms for the last score. The new-source p95 exceeded the target by 3.55 seconds. The timings do not isolate the effect of the event change.

The final browser check showed full credit at 979 ms for new code and 438 ms on repeat. A mixed API burst across Java (ten cases), Python, C and C++ (two cases each) returned all 20 expected scores from ten learners across two rounds. The p95 was 3,337 ms for new code and 1,600 ms on repeat.

| Cases for one student | New source | Repeated source |
| ---: | ---: | ---: |
| 1 | 1,120 ms | 194 ms |
| 5 | 1,042 ms | 693 ms |
| 10 | 1,334 ms | 947 ms |
| 20 | 2,029 ms | 1,751 ms |

The selected suites covered 81 shared tests, 51 API unit tests, 19 database integration tests, 20 web tests, 27 deployment tests and ten browser scenarios. The three browser scenarios covering multi-file C++, Java grading and the hidden Java driver passed again after the event change. The rollback guard used one SQL statement on the disposable fixture, returning seven C/C++ rows and sixteen Java rows across courses, exercises and submissions. No application read queries were added.

### Reproduce on an isolated development machine

Build and start the disposable stack in one terminal. The test server generates 50 synthetic learners and a separate exercise for each case count.

```sh
bash deploy/native/build-image.sh cove-native-node:phase6
COVE_CPP_NATIVE_IMAGE=cove-native-node:phase6 DOTENV_CONFIG_PATH=/dev/null DIRECT_URL=postgresql://localhost:1/build bash packages/api/scripts/test-c-cpp-local.sh --playground
```

After the local fixture reports ready, run each measurement separately from the repository root. Use a fresh fixture for browser acceptance. The load script exits on any missed score or HTTP error.

```sh
node packages/api/scripts/java-classroom.mjs 1 10 20 30 50
node packages/api/scripts/java-classroom.mjs --cases=1 1
node packages/api/scripts/java-classroom.mjs --cases=5 1
node packages/api/scripts/java-classroom.mjs --cases=20 1
node packages/api/scripts/java-classroom.mjs --mixed 10
bash packages/api/scripts/test-c-cpp-local.sh --stop
```

### Remaining release checks

The local burst is a capacity smoke test. The staged comparison with unchanged v2, 100 actions per scenario, real cache-hit and resource telemetry, staggered Run and Test traffic, 45-minute soak, restart during grading, live exam and target-host checks remain open. Keep the pilot paused pending those checks and the latency target. See the [pilot and rollback procedure](../../deploy/native/README.md#java-pilot-and-rollback).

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
