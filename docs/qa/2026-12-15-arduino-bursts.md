# Arduino compile bursts for 50 students

15 December 2026 · Local service benchmark · **Keep classroom rollout disabled**

[Reproduce the tests](../operations/arduino-exercises.md) · [Release criteria](2026-12-14-arduino-classroom.md) · [Previous tests](2026-12-14-arduino-results.md)

## Repeated comparison with two active slots

The clearest comparison uses one class, **two concurrent builds** and 50 students clicking together. The original service and worker from `024f8033` ran with the original image and no standby, against the same migrated database schema as the new code. The updated supervisor had one additional empty container on standby. Both used the same validation and timing harness. Values below are seconds from service entry to a persisted result. The nearest-rank 95th percentile (p95) is the time by which 48 of the 50 requests had a result.

| Workload | Passed | Admission p95 | Queue p95 | Median total | Total p95 | Last result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original, 50 edits | 50/50 | 0.37 | 12.00 | 7.40 | 12.85 | 13.36 |
| Updated, 50 edits, wave 1 | 50/50 | 0.19 | 9.02 | 5.19 | 9.62 | 9.96 |
| Updated, 50 edits, wave 2 | 50/50 | 0.22 | 9.24 | 5.58 | 9.79 | 10.12 |
| Updated, 50 edits, wave 3 | 50/50 | 0.21 | 9.14 | 5.17 | 9.70 | 10.04 |
| Updated, 50 edits, wave 4 | 50/50 | 0.26 | 9.08 | 5.31 | 9.68 | 10.02 |
| Original, shared starter | 50/50 | 0.58 | 11.14 | 6.74 | 12.18 | 12.73 |
| Updated, shared starter | 50/50 | 0.16 | 0.61 | 0.70 | 0.76 | 0.76 |
| Updated, 25 starters and 25 edits | 50/50 | 0.34 | 5.10 | 3.40 | 5.60 | 6.45 |
| Updated, 50 different LCD greetings | 50/50 | 0.19 | 14.86 | 8.49 | 15.65 | 16.29 |

The updated p95 for 50 Blink edits was **24–25% lower** than the single baseline wave. Each updated wave used 50 fresh compilations, with 50 distinct digests on each board. The worker stayed online between waves. The harness used new synthetic classes each time and waited for the previous wave to drain. Docker and the host were already running, so these are service measurements with a warm environment.

## Three-slot variability

The first six runs below preceded the two-slot comparison. The final row is a later repeat on the same machine. Values are in seconds.

| Code and configuration | Passed | Admission p95 | Queue p95 | Median total | Total p95 | Last result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Starter, original worker, separate rerun | 50/50 | 2.85 | 74.42 | 37.62 | 80.81 | 85.05 |
| Starter, new admission and reuse, original compiler image | 50/50 | 0.32 | 1.40 | 1.49 | 1.70 | 1.73 |
| 25 starters and 25 edits, updated image, no standby | 50/50 | 3.29 | 27.86 | 16.16 | 31.02 | 34.63 |
| 50 edits, original worker | 50/50 | 1.26 | 65.73 | 33.88 | 70.05 | 74.95 |
| 50 edits, updated image, no standby | 50/50 | 0.38 | 69.78 | 30.44 | 73.48 | 78.19 |
| 50 edits, updated image, one standby | 50/50 | 0.49 | 61.23 | 24.52 | 63.07 | 65.71 |
| 50 edits, final image, one standby, later repeat | 50/50 | 0.23 | 6.65 | 4.08 | 7.57 | 7.79 |

The first baseline starter wave ran immediately after the original 50-edit wave. **22 requests failed at admission** with Prisma P2028 transaction errors and only 28 finished. The successful baseline starter row above was a separate rerun. Comparing only the 28 successful requests would understate the original problem.

The starter wave with reuse launched one isolated compiler. Two students joined that build and 47 received a completed result. All 50 had individual Runs and private firmware files. The 50-edit waves produced 50 distinct application digests on each board. The mixed wave produced 26. With 50 different programs the queue still accounts for most of the wait. The later three-slot repeat finished much faster with the same slot and standby counts. The earlier 70-second baseline and the later 7.57-second result are unsuitable for estimating the effect of the code changes. Use the adjacent two-slot measurements for that comparison.

## Two campuses

With **two active slots and one standby**, two synthetic academies each sent 25 requests. The service interleaved the two campuses. Every wave had 50 successes, no timeouts and no admission errors.

| Workload | Fresh compilations | Median total | Total p95 | Last result | Campus 1 p95 | Campus 2 p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Identical starter within each class | 2 | 0.68 s | 0.73 s | 0.74 s | 0.74 s | 0.73 s |
| 50 different Blink delays | 50 | 4.82 s | 9.05 s | 9.67 s | 8.39 s | 9.05 s |
| 26 starters and 24 edits | 26 | 2.99 s | 5.16 s | 5.28 s | 4.97 s | 5.16 s |

Even when the two classes used identical starters, the worker built each class separately. No edited program reused another student's result. The 50 different sketches produced 50 distinct digests for each board. The large difference from the earlier three-slot runs warrants testing the actual host under normal load. Both the slot count and host conditions changed.

## Measurement limits

- The local host was an 8-core Apple Silicon Mac with 8 GB RAM. Docker Desktop had eight virtual CPUs and approximately 4 GB of memory. Each active compiler had a one-CPU quota, a 1 GiB memory limit and one disposable filesystem. The original code was from `024f8033`. All tests used the locked avr-v1 profile.
- All image IDs below are abbreviated. The original local image ID started with `sha256:1db1a02d741d`. The repeated two-slot tests used `sha256:5510d723890c` for the updated worker. The earlier image with prepared libraries started with `sha256:d7204f87c089`.
- The [runner](../../packages/api/scripts/arduino-classroom.mjs) calls the actual service with authenticated fixture identities. Timings begin at service entry and end at the worker's persisted finish timestamp. Queue estimates use the claim notification. Admission, queue and compiler percentiles are computed independently and should not be added. The 15-second evidence collection interval is excluded.
- The fixtures use loopback PostgreSQL and Redis, BullMQ, Docker, Arduino CLI, and private local storage. Each edit changes an LED delay or a displayed greeting. Earlier comment-only load fixtures could compile to identical firmware. Every successful result is checked against its private file, board constraints, length and digest. Digest counts detect accidental reuse across different programs. These checks do not measure electrical behavior.
- These are individual waves on a shared development machine. Host contention varied. The figures exclude browser rendering, HTTP, the campus network, normal background class activity and USB. They do not establish AWS capacity.

## Regression checks

All 61 selected API and integration tests and 34 web tests passed. The disposable PostgreSQL integration test counted **4 Prisma statements for a new admission**, down from 8. Listing and reading individual Runs stayed at 4. These counts held from one to 32 files and with 40 additional historical Runs. One SQL function performs the lock, receipt, rate and capacity checks and insertion server-side. The last-slot race admitted one requester and rejected the other as busy.

The browser tests covered fresh and repeated LCD builds, separate Run IDs, byte-identical authorized downloads, rejection of superseded and peer downloads, syntax errors, simulated uploads for both boards, manual review and authoring. No physical board was connected.

## Release decision

All four two-slot Blink waves and the LCD wave stayed under the 30-second warm threshold at the service level. The earlier three-slot 50-edit run with standby exceeded the proposed **60-second cold** and **30-second warm** limits before browser overhead. The fast starter result applies only to the exact published exercise within a class. The number of enrolled students alone cannot predict queue time.

Keep the feature gated. On isolated staging with the intended worker hardware, repeat one cold and three warm waves of 50 unique sketches, plus LCD, staggered arrivals and sustained usage. Measure normal API and grading latency with and without Arduino traffic. If the queue remains dominant, use more dedicated compiler capacity with shared private artifact storage and repeat the same checks. Do not increase slots on an already saturated web host.
