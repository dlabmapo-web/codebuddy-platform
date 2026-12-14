# Arduino classroom qualification for 50 students

14 December 2026 · Test protocol · **Local capacity check failed**

See the [local results](2026-12-14-arduino-results.md) for the one-class and four-campus tests. Hardware qualification and full staging tests are outstanding.

[Design](../superpowers/specs/2026-12-14-arduino-design.md) · [Implementation checklist](../superpowers/plans/2026-12-14-arduino-implementation.md)

The classroom target is **50 simultaneous students**. The time limits below are proposed acceptance criteria for the pilot. They are not measurements. Test with original sketches, synthetic users and isolated infrastructure. Never generate classroom traffic against the live academy or shared Supabase.

## 1. Establish the environment

- [ ] Record the candidate application release, exact compiler image, core and library digests, worker limits and browser versions. Use a staging host matching the current AWS Lightsail server's **4 vCPUs and 16 GB RAM**, with the same service profiles and quotas. Record available CPU burst capacity before and after sustained runs.
- [ ] Check [production preflight](../../deploy/scripts/preflight.sh) for deployment space of at least 20 GiB, video scratch space of at least 40 GiB when enabled, and the configured memory reserve. The server had **92.20 GiB free** after cleanup on 14 December. Remeasure after pulling images. This is storage evidence only.
- [ ] Begin with one isolated build slot on the staging host, one compiler process at a time and sequential board targets. Trial limits per slot are **1 vCPU, 1 GiB RAM, 128 processes, 512 MiB writable scratch, 64 KiB diagnostics per board and 30 seconds of execution per dual-board job**. Separate queue wait from execution. Measure the actual memory including scratch and the worker supervisor before adjusting any limit.
- [ ] Reserve sufficient capacity for the 50 distinct students in the test queue. Keep one outstanding build per student. Apply bounded per-academy admission, a queue deadline of 90 seconds and clear retry guidance. Record rejected or expired requests as failures in normal classroom runs.

## 2. Exercise the classroom workflows

Use separate student, teacher and staff-preview accounts. Save evidence with anonymous fixture IDs only.

| Scenario | Pass condition |
| --- | --- |
| Mixed lecture | Publish a main explanation, quiz, scored sketch, excluded sketch and practice sketch. Also add a hidden answer and supplementary PDF. Learner sees five main items and three required items. Reading completion never awards points |
| Empty and seeded editor | Open, compile and leave untouched starters. No draft or progress appears. Edit a header, navigate immediately, reopen and confirm the exact file set and text |
| Successful compile | With USB disconnected, build Blink, LCD and a local-header sketch on both targets. Check resolved LCD library, both HEX files, target metadata and diagnostic locations |
| Broken build | Test empty source, syntax error, missing library, incompatible LCD method, a failure on only one board and a timeout. No upload candidate survives. The underlying error remains visible and controls recover |
| Stale state | Edit during compilation, change a header through tutoring, switch materials, expire firmware and change the profile. Late results stay in their own history. A previous build can never flash current work |
| Hand-in | With no board and no successful build, submit nonempty source twice with the same request ID. Expect one pending receipt and no judge job. After an author header change, the teacher sees the original files. Publish zero, correct the grade, resubmit and check history and totals |
| Policy and access | Practice rejects direct Submit. Excluded work can receive feedback. Staff preview affects no learner record. Deny another user's artifact, mismatched class, removed membership and revoked teacher actions |
| Recovery | Kill a test worker mid-build, replay a job, cancel a queued job and interrupt storage during publication. Expect one terminal result, no partial download, released quotas and eventual cleanup |
| Regressions | Repeat Python Run, native C/C++ project grading, Web reading progress, quizzes, library sync and video playback with Arduino enabled and disabled |

## 3. Verify hardware at a desk

Run the following once with a fake transport for repeatability and then on **each physical Uno R3 and Mega 2560** with the classroom OS, USB cable and browser. Test desktop Chrome and Edge separately. Record board model, browser and OS version, upload profile, test fixture and result. Omit device serial numbers and student data.

1. Connect before compiling. Cancel the chooser, retry, connect and disconnect. Repeat using Upload after a successful disconnected compile. Verify the selected target and that the other firmware is never written.
2. Flash a visible Blink pattern, verify read-back, change its timing, recompile and upload. Confirm the physical behavior changes as expected. A simulated success screen alone cannot pass this check.
3. Use serial echo to send and receive at two matching baud rates. Check line endings, clear and automatic pause and resume around a second upload. Confirm a teacher watching the workspace sees no serial payload.
4. Exercise unsupported browser, unsupported board, busy port, incorrect identity, invalid checksum, disconnect during writing, verification failure and reconnect. Use a fake transport for injected faults that could damage a device. Verify explicit retry and port release on navigation.
5. Record any untested board variants or browser combinations as unsupported for the pilot.

## 4. Measure classroom capacity

Use separate load generators. Capture a baseline with 50 active lesson sessions, normal saves, teacher monitoring, existing grading and representative GUI and video activity. Repeat with Arduino under the same background load. Use unique sketches so identical source caching cannot mask demand.

| Run | Workload |
| --- | --- |
| Single student | Time each fixture with cold and warm compiler caches. Record worker occupancy per whole two-board Compile |
| Synchronized | Fifty students click Compile within two seconds, producing 50 jobs and 100 target compilations. Run one cold wave and at least three warm waves |
| Staggered | Spread 50 students evenly over one minute. Each edits a header, recompiles after the first result and submits while the class is active |
| Sustained | Repeat class activity for 30 minutes. Add failed sketches, duplicate clicks, cancellations and reconnects. Track admission fairness, queue drainage, cleanup and burst capacity |

Measure click-to-result time in the browser, including admission, queue, both targets and result delivery. Report median, p95 and worst case for each wave, with failures counted separately. Also record queue wait, compiler time, peak CPU and memory, disk, Redis pressure, expired artifacts, API latency, grading latency, errors and restarts. Compare by workload with [Cove's monitoring configuration](../../deploy/compose.judge-monitoring.yml).

**Sizing check.** For 50 equal-cost jobs starting together, the 48th result is the nearest-rank p95. With `k` equal slots and `s` seconds per dual-board job, its ideal time is `ceil(48 / k) × s` before network overhead. A slot is the capacity to process one concurrent job. Measure again under contention. Do not reserve all four host CPUs for the compiler.

| Concurrent build slots | Ideal p95 if each job takes 3 seconds | Maximum job time to meet a 30-second p95 before overhead |
| ---: | ---: | ---: |
| 1 | 144 s | 0.625 s |
| 2 | 72 s | 1.25 s |
| 4 | 36 s | 2.5 s |
| 5 | 30 s | 3 s |

These are hypothetical queue times with no deadline. In the actual test, the 90-second queue cutoff would reject some jobs in the one-slot example. If a single warm dual-board build already exceeds 0.625 seconds, a single slot cannot meet the synchronized warm target under this model. Move to a larger isolated staging configuration before running a full wave that is certain to time out.

## Release decision

Pass only when all supported boards and scenarios pass and the following limits hold.

- [ ] Each normal 50-student wave accepts all 50 requests, returns correct results, and has no lost work, cross-user results, worker faults or timeouts. Expected source errors are valid results.
- [ ] Proposed click-to-result p95 is at most **60 seconds for the cold wave, 30 seconds for each warm wave and 15 seconds for staggered arrivals**. The queue drains between waves. No backlog grows over the sustained run.
- [ ] Core API and existing grading p95 each stay within **10% of baseline** under comparable load. No out-of-memory kill, unexpected restart, Redis write refusal or breach of configured deployment reserves occurs.
- [ ] Expired firmware is inaccessible immediately and removed by the next scheduled sweep. The retention test removes expired Run data without touching submission or review history.

If co-location fails, keep the Cove application on its current server and repeat the same protocol with a dedicated compiler worker host. Increase isolated worker capacity only from measured demand. Do not enable the 50-student pilot until one configuration passes. Record the chosen topology, measured slot count, all wave results, supported hardware and rollback rehearsal in the release evidence.
