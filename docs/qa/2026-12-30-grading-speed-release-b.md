# Release B: fast around the grader

30 December 2026 · Built and tested on a local Mac · Not deployed · amd64 and server checks open

[Design](../superpowers/specs/2026-12-24-fast-reliable-grading-design.md) · [Plan](../superpowers/plans/2026-12-24-fast-reliable-grading-implementation.md) · [Release A report](2026-12-24-grading-speed.md)

## Result

Release B reads the tests before taking a grading slot and usually saves the grade after releasing it. The result arrives with the last event, and a waiting page asks far less often.

It makes grading somewhat faster and the database much quieter. It does not reach the 2-second goal for 20 students on its own.

| Question | Answer |
| --- | --- |
| Does it reach 2 seconds for 10 students? | On this Mac, yes, in most rounds |
| Does it reach 2 seconds for 20 students? | Not reliably. Starting a jail for every test is still the largest part |
| Does it load the database less? | Yes. The summary no longer polls every second. A quiet stream still triggers recovery reads |
| Is any grade lost, wrong or counted twice? | No, in every test |
| Is Release C needed? | Probably. The run on a server equal to production decides |

## What changed

| Before | Now |
| --- | --- |
| A slot was held while the submission was read and its grade was saved | The slot covers the conditional claim and execution. Normal saves follow release. A timed-out program still holds its slot until cleanup |
| Every output went to the Python comparator | Equal text is a match at once |
| After grading, the page asked for the result and for the summary | Both come with the last event of the stream |
| The summary was read every second while waiting | Acceptance and the final event carry the summary. Refresh and returning to the tab can still read it |
| The stream read 3 statements every 2 seconds | 2 statements every 10 seconds |
| A page reloaded during grading did not show the result by itself | It shows it when it is ready |

## Database statements

The original comparison recorded 39 → 16 statements for a quick result and 255 → 20 for a 30-second wait. Those totals did not establish the same start and end points for both versions. In particular, 20 does not cover the full wait when the stream stays quiet.

The repeat test used disposable PostgreSQL and Redis, a request ID and solve session, the actual submission controller and the page's fallback timer with a visible tab simulated. The queue was paused so no progress messages arrived. The table counts every Prisma query event on the API client, including transaction boundaries. Draft writes, worker queries and outline updates are separate.

**From submission to receipt**, the quick result cost **21** statements and the quiet 30-second result cost **37**. Excluding transaction control, the counts were 20 and 36. The quick submission took the same first two steps below and then went straight to the final five statements.

| Milestone | Added statements | Total |
| --- | ---: | ---: |
| Submission accepted | 12 | 12 |
| Stream opened and checked after attaching listeners | 4 | 16 |
| Stream check at 10 s | 2 | 18 |
| Page recovery read at 15 s | 5 | 23 |
| Stream check at 20 s | 2 | 25 |
| Page recovery read at 25 s | 5 | 30 |
| Stream check at 30 s | 2 | 32 |
| Result and summary delivered at 30.5 s | 5 | 37 |

Progress messages restart the 15-second timer. When they arrive frequently enough, both page reads disappear. After a refused stream the page starts checking after two seconds. It makes up to 24 checks ten seconds apart and up to 12 more 30 seconds apart. A hidden tab pauses these checks.

The stream previously cost six statements to open and three every two seconds. A recorded manual result now costs two statements instead of four. Separately, a repeat solve costs the worker eight statements instead of eleven, excluding transaction boundaries. Awarding points for the first solve adds about 20 statements.

## Speed

### Grader, queue and database

Ten short Python tests per submission, every submission graded correctly. The time runs from the submit call to the saved result being readable, without the browser. Each database round trip was slowed to about 1.5 ms, the value known for the production server and its database. Fifteen bursts for each entry, slowest student of each burst.

| Version | 10 students, median | 20 students, median | 20 students, bursts over 2 s |
| --- | ---: | ---: | ---: |
| Release A | 1101 ms | 2005 ms | 8 of 15 |
| Release B, 4 connections | 959 ms | 1731 ms | 4 of 15 |
| Release B, 8 connections | 992 ms | 1862 ms | 3 of 15 |

Eight connections brought no clear gain, so `NATIVE_DATABASE_POOL_MAX` stays at 4.

### Real browser

One real student page, and the other students as API clients that submit at the same moment and follow their own stream. From the click to the visible verdict; for the others, until the result has arrived. Ten short Python tests and the same 1.5 ms for the database. The browser, the website, the API, the grader and the database all ran on one Mac with 8 GB of memory, so these times are longer than the ones above and vary more. Both versions ran from fresh copies and in turn.

| Students at once | Slowest student, median, A → B | Bursts over 2 s, A → B |
| ---: | --- | --- |
| 1 | 504 → 534 ms | 0 → 0 of 16 |
| 10 | 1406 → 1272 ms | 1 → 4 of 16 |
| 20 | 2356 → 2178 ms | 16 → 12 of 16 |

The first of the two Release B runs was slow as a whole (20 students: 2692 ms, then 2060 ms in the second one), which also explains its bursts over 2 seconds with 10 students. The longer comparison with 10 students is the more reliable one:

| 10 students, 130 bursts of A and 170 of B in seven runs | Release A | Release B |
| --- | ---: | ---: |
| Slowest student of a burst, median | 1686 ms | 1374 ms |
| Bursts over 2 s | 34 of 130 (26%) | 24 of 170 (14%) |
| Waiting for a slot, median | 1066 ms | 821 ms |
| From the saved grade to the visible verdict, median | 87 ms | 61 ms |
| Grader CPU per submission, median (90 and 45 bursts) | 316 ms | 247 ms |

Requests from the page for one submission: 8 or 9 before, 4 after (save the draft, submit, stream, refresh the outline).

**Rare long bursts.** A few bursts took 3 to 7 seconds, in both versions: at most 6.4 s with Release A and 6.8 s with Release B. In the recorded ones the grader stayed ready, had free memory and filled every slot at once; the programs themselves ran slower. That points to this Mac and not to one of the versions. Check on the AWS server that it does not happen there.

One page of Release B waited 9.2 s while its nine classmates had their results in 1.7 s. That run used the project folder, whose development web server had an 8 GB cache. A recorded example of the same kind showed the API delivering the result after 1.6 s and the development web server opening the stream after 3.3 s. Production does not use that server.

**Do not read these as production times.** The server's CPU is different, and a real student is not on the same machine.

## Found on the way

| Fault | Fix |
| --- | --- |
| A second endless program kept its slot while the next student's tests were a few milliseconds away. New in this release, found by a test before it was finished | A submission whose tests are still being read counts as waiting |
| After a reload during grading the result arrived, but the page stayed on the terminal and had no way to open it | The Result view opens by itself, unless the student has started something else |
| A program that printed a NUL character could not be saved, because PostgreSQL text cannot hold it. Older than this release | The character is removed from the saved sample output |
| Two results of one student saved at the same moment could both ignore the other in the daily points limit. It would have been new in this release | One student's results are saved one after the other |
| A refused second submission stopped the page from following the first one | It follows the first one again |
| Two large background regrades could leave the reserved student slot idle | Only one background regrade can wait with its test data loading or ready. The student still has a reader |
| A late result replaced a newer score or hid another tab's pending attempt | The page orders summaries by submission time, ID and review version. It keeps the selected result separate |
| A lost stream stopped recovery after 232 seconds while Submit stayed busy | Slower checks cover a five-minute job and queue time. At the limit Submit becomes usable and Refresh reads the same attempt. A completed summary can also recover missing details |
| Finished work held on to large inputs while the database was busy | Normal saves keep the result and drop the test data. With three slots, six pending saves pause new admissions until one finishes |

In a controlled memory test, twelve completed submissions each had a distinct 4 MiB input. With all saves held and garbage collection forced, the original build retained all twelve inputs and heap usage rose from 79 to 127 MiB. The fixed build retained zero inputs and stayed at 79 MiB. All twelve grades saved successfully. This used the built grading service with a deterministic engine and simulated database.

## Verification after review

The initial seven regression checks failed on the submitted build. The fixed code passed those checks plus the follow-up tests for stalled or refused reads, teacher corrections and slow saves. The focused run passed 189 API tests and 39 web tests. The API build and both type checks passed. All 116 integration tests passed across five suites with disposable PostgreSQL and Redis, including the query count for a pending recovery read.

Two additional checks used real browser pages and a local grader.

- With the stream refused, one C++ submission made one detail request, showed 100/100 and re-enabled Submit. There was no second submission.
- In two tabs, the first tab's 100/100 event was held until the other tab finished with 0/100. After Refresh and delivery of the delayed event, the first tab showed 100/100 for the code selected and 0/100 for the latest score.

The longer waits used simulated time in the web tests. A result ready after 330 seconds arrived automatically. When all automatic checks ran out, Refresh retrieved the existing submission. The page cancels a stalled detail request after 15 seconds so the next check can run.

**Browser coverage** included all 28 C, C++ and Java tests across runs. The first pass exposed a short-lived Java compilation heading. The second passed 27 of 28, including Java compilation and the single points award for eight Java attempts. Its reload trace showed the original page opening its stream one millisecond before navigation. The test had already reset the request count, so it attributed that request to the new page. It now waits for the original stream before counting. The corrected test passed twice against the same running fixture, each time with one summary request and one stream after reload.

### Local class timings after review

Each student submitted ten short Python cases. The clock ran from the service call through the read of the committed grade. The browser, network to the student and production database latency were outside this measurement. The Docker fixture used three slots, four worker database connections and real sandboxes. I mounted the compiled worker files read-only. For the middle run I substituted the original Release B scheduler, worker and grading service from the local image. Each row below covers two batches of five rounds.

| Worker in run order | Students | Correct | Median last grade | Slowest round | Rounds ≥ 2 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed, first | 10 | 100/100 | 1.53 s | 3.26 s | 2/10 |
| Fixed, first | 20 | 200/200 | 2.21 s | 3.33 s | 9/10 |
| Original B | 10 | 100/100 | 1.05 s | 1.48 s | 0/10 |
| Original B | 20 | 200/200 | 2.03 s | 2.16 s | 6/10 |
| Fixed, repeat | 10 | 100/100 | 1.01 s | 1.31 s | 0/10 |
| Fixed, repeat | 20 | 200/200 | 1.84 s | 3.09 s | 3/10 |

Across the fixed runs all 600 grades were correct. The median last grade took 1.20 s with ten students and 2.05 s with twenty. With twenty students, 12 of 20 rounds missed the target. The fixed worker was slower than the original in the first run and faster in the repeat. This variation leaves the speed effect of the fixes uncertain.

<details>
<summary>Last grade in each round, milliseconds</summary>

| Worker | Students | Rounds 1–10 |
| --- | ---: | --- |
| Fixed, first | 10 | 2029, 1515, 1633, 1454, 830, 1540, 1380, 888, 1788, 3264 |
| Fixed, first | 20 | 2249, 2874, 2021, 1995, 2215, 2976, 2168, 2092, 2210, 3327 |
| Original B | 10 | 1479, 1260, 918, 930, 817, 1347, 1088, 943, 1017, 1079 |
| Original B | 20 | 2020, 2096, 2065, 1973, 2164, 2106, 1953, 1733, 2032, 1968 |
| Fixed, repeat | 10 | 1115, 851, 895, 1072, 800, 1202, 1310, 955, 919, 1198 |
| Fixed, repeat | 20 | 1970, 1876, 3090, 2085, 1628, 1811, 1578, 1525, 2004, 1544 |

</details>

## Final local verification on the Release A branch

The code and tests through `8a4766bf` on `feat/fast-reliable-grading` passed 2,672 automated checks before the browser suite. These included 189 API, 39 web, 2 deployment, 2,247 shared, 79 grading runtime and 116 integration tests. The integration suites used disposable PostgreSQL and Redis. The API build and both type checks passed.

The local arm64 image passed all 39 containment checks and 56 compiler checks, plus the standby and cold-start checks.

With the development web server, the full browser rerun passed 27 of 28 tests, including the corrected reload and Java points tests. The first interactive Java program using `Scanner` reached its one-second execution limit before the input box appeared. This happened on Run, before any submission. On a fresh grader the first repeat failed the same way and the next two passed. The two Playwright traces show the API returning `TIME_LIMIT` after 1,077 and 1,733 ms of execution, with 70 and 47 ms in the queue respectively. The test kept the same one-second exercise limit.

The production web build ran from a temporary copy of the committed source with local test URLs. The default Node heap ran out of memory during TypeScript checks. With `NODE_OPTIONS=--max-old-space-size=4096` the build passed. The temporary copy linked to the workspace's dependencies, so Next.js excluded 27 files outside its tracing root from the standalone output. The browser run used `next start` with the dependencies present. Deployment packaging remains unverified.

The initial run with the compiled site stopped after course selection showed three languages instead of four. In production mode the test academy must explicitly enable Java authoring. With `COVE_JAVA_PILOT_TEST=1` for a fresh disposable academy, **all 28 browser tests passed in one run**, including Java input, official grading, teacher review and reload during grading. The one-second limit stayed unchanged. The cause of the intermittent Java timeout remains open.

The same image graded all 300 submissions correctly. Each class size ran twice for five rounds each, with ten short Python tests per student, three grading slots and four worker database connections. These times end when the saved grade can be read. They exclude the browser and the student's network.

| Students | Correct | Median last grade | Slowest round | Rounds ≥ 2 s |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 100/100 | 1.09 s | 2.55 s | 1/10 |
| 20 | 200/200 | 2.14 s | 3.35 s | 7/10 |

The local grader still misses the two-second target for 20 students in most rounds. The production-sized browser test remains open.

## Original Release B test run

| Suite | Result |
| --- | --- |
| API unit tests | 2,105 passed |
| Grading with real PostgreSQL and Redis | 41 passed |
| Other database suites: weighted grading, compiled exercises, sample checks, reviews, exams, Arduino, AI help, course reads, class pages | passed |
| Grading runtime | 79 passed |
| Web | 2,310 passed |
| Translations | 321 passed |
| Shared package | 2,247 passed |
| API and web typecheck, API build, grader deployment contract | passed |

One other database test fails, and it fails in the same way on Release A: `platform-library-import.integration.spec.ts` expects `PDF_REFERENCE_NOT_READY` when a copied course is published and gets `CONTENT_VALIDATION_FAILED`.

The original run skipped `staff-practice.integration.spec.ts` because it only accepts the shared development database. The production web build and local sandbox qualification ran later, during [final verification](#final-local-verification-on-the-release-a-branch).

### Original browser run

The original run passed 27 of 28 tests. The Java points test depended on a shared student who had already earned the daily limit of 100 points. The repeat run uses a separate learner for this test and checks that learner's progress, award and teacher review. A short compilation can end between two browser checks, so the test records whether the page displayed the compiling heading during that specific attempt.

The first full run had one more failure: the first Java program took longer than its 1-second limit while the Mac was short of memory. It passed in three of three repeats on a fresh grader. Release B does not change that path.

## Compatibility during a release

The two new fields in the stream and the one in the answer to Submit are optional. An old page ignores them and asks as before. A new page with an old API asks for the result as before. There is no database migration, and the queue names are the same as in Release A, so Release B can be rolled back alone.

## Still open

- [ ] amd64 qualification on the exact commit.
- [ ] The speed acceptance list on a temporary AWS server equal to production, with a real browser for 1, 10 and 20 students, also after 30 minutes of traffic. It costs money and needs the operator's approval.
- [ ] The decision on Release C from that run.

Repeat the grader measurement with `bash deploy/native/benchmark-local.sh IMAGE NEW_OUTPUT_DIR`, and the browser suite with `packages/api/scripts/test-c-cpp-local.sh`.
