# Release C: one jail per submission

30 December 2026 · Built and tested on a local arm64 Mac · Off by default · Not deployed · amd64, security review and AWS class run open

[Design](../superpowers/specs/2026-12-24-fast-reliable-grading-design.md#41-one-jail-per-submission-p1) · [Plan](../superpowers/plans/2026-12-24-fast-reliable-grading-implementation.md) · [Release B report](2026-12-30-grading-speed-release-b.md) · [Operations](../../deploy/native/README.md#one-jail-per-submission)

## Result

Eligible Python, C and C++ submissions can share a jail across tests. Each test still has its own new process. In the original run with sessions on, the slowest of 20 students on this Mac waited at most 0.94 seconds for a saved grade. With Release B it was 1.93 to 2.59 seconds. These numbers exclude the browser and network.

| Question | Answer |
| --- | --- |
| Is the grader part under 2 seconds for 10, 20 and 30 students? | With sessions on, yes, in every burst on this Mac. With them off, not always for 20 and never for 30 |
| Are grades the same as before? | Yes, in every comparison. One small memory difference is described below |
| Can one test see another test's data? | No attempt in the checks succeeded |
| Is it on? | No. `NATIVE_JAIL_SESSIONS` is `false` |
| Is it ready to turn on? | No. See [Still open](#still-open) |

## Original speed measurements

Ten short Python tests per submission, four bursts per entry, three grading slots. The time runs from the submit call until the saved grade can be read. It leaves out the browser, the student's network and the production database delay. All 852 submissions were graded correctly.

**Slowest student of each burst, fastest to slowest burst**

| Students at once | Release B | Release C, off | Release C, on |
| ---: | ---: | ---: | ---: |
| 1 | 182–402 ms | 211–331 ms | 97–233 ms |
| 10 | not run | 877–1276 ms | 360–586 ms |
| 20 | 1933–2592 ms | 1734–2173 ms | 586–935 ms |
| 30 | 3021–3110 ms | 3056–3368 ms | 976–1099 ms |

The 20-student entries for Release C cover two runs of four bursts, off and on.

Ten tests in jails of their own cost 187 ms of CPU in one run and 145 ms in another. In one session they cost 49 and 48 ms, so 26% and 33%. The plan's limit for going on was 50%. The class timings are from a Mac, not from the server.

## What changed

| Part | Change |
| --- | --- |
| Guest | The first process of a jail forks a new child for every test. The child makes its own pipes and installs a second filter before the program starts |
| Launcher | A `session` operation. It checks every child, reads how it ended from the kernel, and decides if the jail may be used again |
| Worker | Uses a session for 2 or more tests, up to 1 MiB of input together and up to 10 seconds a test. Java keeps its old path |
| Pause of a long submission | The jail is closed and its cleanup proven before the slot goes to the next student |
| Switch | `NATIVE_JAIL_SESSIONS` in `deployment.env`. No new image is needed to change it |

**With the switch off, one thing is still new:** a single Python test also runs behind the second filter, because the jail's own policy now lets the trusted first process fork.

## Safety rules that were tested

- A jail never serves two submissions.
- The first process never holds a test's input, output or exit code.
- After a time limit, a memory kill, too much output, a signal or a changed `/tmp`, the next test gets a new jail.
- An ending that is not clear is never judged. That test runs again in a jail of its own, and the grader logs it.

## Checks in real jails

One full run through the real container entry passed: 183 session checks, 39 containment checks, 56 compiler checks, and the standby and cold-start checks.

| Session checks | What they try |
| --- | --- |
| Isolation | Find an earlier input in memory with a unique marker; read files, variables, descriptors or the next input; fork, start threads, signal the parent, change limits, write a false result, predict `random` |
| Limits | Time, memory and output limits in the first, middle and last test |
| Verdicts | About 42 Python programs, two prompt policies and four inputs each; about 15 C programs and C++. Output, error text and outcome compared with a jail per test |
| Memory | Programs close to the memory limit |
| Many | 1,000 sessions. Control groups 7 before and after, processes 16 before and after, launcher memory 161 → 165 MB |
| Crash | The launcher is killed during a single test and during a session. No program survives, and a restart is refused until cleanup |

**Original memory observation, superseded on 31 December.** The original one-way check used different Python sources. In that sample, with a 32 MB limit a program could take 29 MB in one block instead of 28, with 128 MB it was 125 instead of 124. The [follow-up review](2026-12-31-release-c-security-review.md) explains the new checks and the removal of the extra Python allowance.

**Accepted differences.** Tests of one submission share Python's hash seed, so the order of a set of strings can repeat between them. `os.getpid()` shows which test is running.

## Other tests from the original run

| Suite | Result |
| --- | --- |
| API grading and learning specs | 665 passed, 148 skipped because they need a database |
| Grading with real PostgreSQL, Redis and queues, stand-in grader | 41 of 41 with sessions on, 41 of 41 off |
| Grading runtime | 95 passed |
| Deployment scripts | 31 passed; the configuration check passed |
| API build, runtime build and type checks | passed |

## Found on the way

| Fault | Fix |
| --- | --- |
| The check with 1,000 sessions stopped at session 217. Killed jails stayed as zombies and filled the container's process limit | The local check now starts an init process, as production already does |
| When a session failed, the worker saw "Native connection ended" and not the real error | Every later use repeats the first error |
| A normal end of a session would have logged a warning for every submission | A normal end is quiet |
| The worker could have used sessions with the switch off | The raw client no longer looks like an engine with sessions |

## Review and retest

The review found two failures that reproduced before the fixes. An overlapping session request could take another test's reply and leave that test waiting. A backend could also return a grade after the service had cancelled the test. The client now rejects a second request while the first is pending, and the service checks cancellation again before accepting the result.

The launcher now requires both output streams to reach a clean end. A pipe error or premature close makes the result uncertain. The existing fallback then repeats the test in a fresh jail. The regression tests cover clean, broken and prematurely closed pipes.

The local and GitHub browser checks now pass the switch through to the worker and verify its value. The production default remains off. On a systemd host, the 1,000-session check counts only the delegated test processes, so unrelated jobs starting on the host do not change the count.

The first container retest stopped after 145 session checks. Cached files from earlier suites left too little space for the new launcher's compiler store. The qualification script now asks the kernel to reclaim file cache before starting another launcher. The production memory checks and budgets are unchanged.

The first browser run exposed two comparison timeouts on wrong numeric answers, including the C++ reload test that should show 0/10. That run was stopped to rebuild. A regression test reproduced the first failure with the comparison worker forced to time out. For `STDOUT`, the grader can now also reject a mismatched single line containing only printable ASCII and tabs after trimming the usual trailing whitespace. It compares the text exactly, so `05` still differs from `5`. Python handles more complex differences. No time limit changed. All 48 comparison tests passed, including 1,500 comparisons against Python.

The final arm64 image `sha256:3f8048d950f7ba950bd263b1d10c43777584d0eaa24da9fea8d499b7dcbb39cd` passed the kernel, crash, browser and comparison checks. It was built from the local working tree on top of `8ac6b2f9`. The timing tables below use this build.

| Check | Local result after the relevant fix |
| --- | --- |
| Runtime, API and deployment | 98 runtime tests, 173 focused API tests with one off-mode skip, 30 benchmark and deployment tests. Type checks and deployment configuration validation passed |
| Disposable PostgreSQL and Redis | 41 grading tests in each mode |
| Browser fixture with sessions on | The worker configuration read back `true`. All 19 compiled-exercise integration tests and all 28 browser tests passed after the rebuild. The grader log contained no comparison timeouts |
| Launcher crash during a single test and during a session | Both passed in the original review run and again on the rebuilt image in isolation. One intermediate run, concurrent with an image build and type checks, failed to connect to the second launcher before the startup deadline. The cause is unconfirmed. The deadline was left unchanged |
| Real jails on arm64 | 183 session, 39 containment and 56 compiler checks passed, plus Java, standby and cold start |
| 1,000 sessions | The final run started and ended with 7 groups, 16 processes and 176 MiB of launcher memory |
| 10 short tests | 159 ms of CPU with separate jails, 45 ms with a session (28%) |
| All five comparison rules | 60/60 expected verdicts. A temporary local check ran Python, C and C++ programs that echoed `학생42` through real jails, with sessions off and on. Each mode and language had a matching and a mismatching case for every rule through `evaluateEnhancedCase` and the real comparator pool |

### Class timings after the fixes

The first repeat produced 600 correct grades. An image build overlapped the beginning of the first run. After the comparison fix, the rebuilt image was measured again on its own. All 600 grades in that repeat were correct too. The table shows only the second run, with five bursts per class size per mode, three slots and ten short Python tests per submission. Each number measures the last saved grade in a burst, in milliseconds.

| Students | Off, median | Off, slowest | On, median | On, slowest |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 1,102 | 2,050 | 377 | 631 |
| 20 | 1,898 | 2,061 | 750 | 838 |
| 30 | 2,816 | 3,211 | 948 | 1,051 |

The 20-student bursts with sessions on took 838, 736, 798, 636 and 750 ms. This local measurement ends when the grade can be read from the disposable database. Only a browser class test on representative infrastructure can establish the two-second goal for students.

### One student in a browser

With `NATIVE_JAIL_SESSIONS=true` and the rebuilt image selected via `COVE_CPP_NATIVE_IMAGE`, `bash packages/api/scripts/test-c-cpp-local.sh` measured from clicking Submit to seeing the grade, excluding the initial page load. Each cell is one local observation in milliseconds.

| Language | New compile, wrong | New compile, correct | Cached, wrong | Cached, correct |
| --- | ---: | ---: | ---: | ---: |
| C, two cases | 899 | 341 | 246 | 229 |
| C++, ten cases | 932 | 1,415 | 889 | 873 |

## Still open

- [ ] Run the amd64 qualification on the exact Release C commit. [GitHub passed for A and B at `8ac6b2f9`](https://github.com/dlabmapo-web/codebuddy-platform/actions/runs/52697989282). That result predates the new session and crash checks.
- [ ] A separate security review of the guest, the policies and the launcher. The author's own checks do not replace it.
- [ ] A class run on a temporary AWS server equal to production, with sessions off and then on, and a real browser for 1, 10 and 20 students (Task 12). It costs money and needs the operator's approval.
- [ ] C and C++ classes with 10 and 20 different programs, and a mixed-language burst. Only Python classes were timed.
- [ ] Complete the wider comparison of final scores and when grading stops on both architectures. The local 60-case comparison covered individual verdicts.

Repeat the checks with `bash deploy/native/qualify-local-container.sh IMAGE_ID [--crash]` and the class run with `bash deploy/native/benchmark-local.sh IMAGE NEW_OUTPUT_DIR`. The class run takes `NATIVE_JAIL_SESSIONS=true` from the environment.
