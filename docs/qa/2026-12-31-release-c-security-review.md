# Release C security review

31 December 2026 · [Candidate 4b77515f](https://github.com/dlabmapo-web/codebuddy-platform/commit/4b77515f483b30f73c81eb774ee82002bbe5cbfe) · [Verified amd64 build](https://github.com/dlabmapo-web/codebuddy-platform/actions/runs/52885379937)

**Original decision for 4b77515f — request changes. Keep `NATIVE_JAIL_SESSIONS=false`.** The reuse check can accept memory growth beyond its intended tolerance. The release also lacks evidence of equivalent grades for the full set of exercises. The author of this assessment contributed to the implementation. Independent sign-off is outstanding.

This assessment covers defensive controls in the guest, policies, launcher and worker. It compares the candidate with [the isolation requirements](../superpowers/specs/2026-12-24-fast-reliable-grading-design.md#41-one-jail-per-submission-p1) and checks the saved test results. It does not certify the running server or prove that every form of information transfer is impossible.

## Findings that affect the decision

### 1. The memory check counts existing file cache as new cache

**Priority — fix before enabling.** [The reuse check](../../packages/grading-runtime/src/guest-process.ts#L106-L136) saves the starting total memory and scratch metadata. When memory grows by more than 1 MiB, it subtracts the current amount of file cache excluding shared memory from the growth. That subtracts any cache already present at the start. Linux exposes these as current amounts, as described in the [kernel's cgroup v2 memory documentation](https://docs.kernel.org/admin-guide/cgroup-v2.html#memory).

I called the candidate's `jailState` and `leftAsFound` functions with synthetic counters, unchanged scratch metadata and only the original parent process present. Total usage went from 10 to 12 MiB in each row. Shared memory was zero.

| File cache before and after | Growth outside that cache | Actual decision | Expected decision with the current 1 MiB tolerance |
| --- | ---: | --- | --- |
| 0 → 0 MiB | 2 MiB | Retire | Retire |
| 0 → 2 MiB | 0 MiB | Reuse | Reuse |
| 4 → 4 MiB | 2 MiB | **Reuse** | **Retire** |
| 4 → 6 MiB | 0 MiB | Reuse | Reuse |

This demonstrates an incorrect reuse decision in the accounting logic. It does not show that hidden input was read, that a live student received an incorrect score, or that a process escaped the jail. A later test could start with less usable memory than intended.

**Acceptance criteria.** Compare like-for-like measurements at both boundaries. When growth cannot be explained confidently, retire the jail. Add tests for unchanged pre-existing cache, increasing and decreasing cache, shared memory, incomplete counters and the tolerance boundary. Repeat the memory and cleanup checks on both architectures. Keep the hard memory limits intact.

### 2. The passing memory tests do not establish identical verdicts

**Priority — resolve before enabling.** The [launcher](../../packages/grading-runtime/src/launcher.ts#L1153-L1218) adds 2 MiB for the Python parent. The [memory qualification](../../deploy/native/session-qualification.mjs#L285-L303) requires programs that passed in a fresh jail to pass in a session. It permits the opposite verdict to change. The [compiled memory check](../../deploy/native/session-qualification.mjs#L460-L465) has the same direction.

The amd64 evidence reports a largest successful single allocation of 28 MiB in a fresh jail and 29 MiB in a session at the 32 MiB limit. At 128 MiB, the corresponding figures were 124 and 125 MiB. The session test appends `import os` to the Python source and measures the second case. The fresh-jail test uses the original source. These observations do not establish the cause or a universal upper bound on the difference.

**Acceptance criteria.** Use identical source and inputs for both modes. Compare both directions at the boundary and record the exact affected verdicts for the first and later tests. Either restore equivalent effective limits or obtain an explicit grading-policy decision on the measured difference. Keep the documented requirement for equivalent scores and stopping behaviour open until the cases have been replayed.

### 3. The GitHub application sample ran with the default setting

**Priority — close the verification gap.** The [Linux unit](../../deploy/native/qualify-linux.sh#L93-L96) starts with a clean environment. It omits the session setting consumed by the [application fixture](../../deploy/native/application-fixture.mjs#L98) and [worker](../../packages/api/src/judge/native-worker.ts#L67). The 111 correct application results therefore cover the default path. The [browser step](../../.github/workflows/native-grading-qualification.yml#L117-L122) explicitly turns sessions on. The kernel suite tests sessions directly.

**Acceptance criteria.** Run the same application corpus in both modes with the effective mode recorded and evidence that eligible submissions used sessions. Compare verdicts, scores, stop behaviour and the five comparison rules. Include Python, C and C++ and confirm the Java fallback. Use disposable databases. See [task 10e](../superpowers/plans/2026-12-24-fast-reliable-grading-implementation.md#10e-tests).

## Controls checked

| Control | Evidence and scope |
| --- | --- |
| Submission boundary | [The worker adapter](../../packages/api/src/judge/submission-session.ts#L19-L41) creates one session for eligible tests of a single submission. [Grading](../../packages/api/src/judge/grading.service.ts#L560-L575) closes it before yielding a slot. The Java adapter has no session operation. |
| Input and output ownership | The [Python bootstrap](../../packages/grading-runtime/guest/bootstrap.py#L57-L114) and [compiled gate](../../packages/grading-runtime/guest/exec-gate.c#L215-L249) create a child before reading case input. The child closes its control descriptor before student code starts. The launcher sends the source or compiled artifact separately from test input. Expected answers stay with the comparator. |
| Confinement | [Jail policy](../../packages/grading-runtime/src/policy.ts#L40-L83) configures namespaces, restricted mounts and a clean environment. The [guest filter](../../packages/grading-runtime/guest/confine.h#L54-L93) narrows the parent policy. The [launcher checks](../../packages/grading-runtime/src/guest-process.ts#L14-L54) include identity, capabilities, filter count, process membership and CPU limits. Filter count verifies installation, while policy review and behavioural checks address its contents. See [Linux seccomp guidance](https://docs.kernel.org/userspace-api/seccomp_filter.html). |
| Verdict integrity | The [launcher](../../packages/grading-runtime/src/launcher.ts#L1248-L1292) reads a kernel exit record, checks stream completion and distinguishes limit events. The [session](../../packages/grading-runtime/src/session.ts#L34-L73) retires an uncertain jail before retrying in a fresh one. The [service](../../packages/grading-runtime/src/service.ts#L399-L450) checks cancellation before returning a result and quarantines uncertain cleanup. |
| Disabled mode | [Compose](../../deploy/compose.production.yml#L507) defaults to false. This prevents session selection by the worker. Individual Python runs still use the new second filter. Reverting the guest itself requires reverting the image. |

## Evidence and limits

I matched the GitHub artifact to the published SHA-256 digest and compared its candidate metadata, kernel results, crash results and browser switch record with the local copies.

- The [amd64 artifact](https://github.com/dlabmapo-web/codebuddy-platform/actions/runs/52885379937/artifacts/18298440090) has digest `13b3373c3a88c6f7bfb0d77a8927bbaea5d881b93f67581c967a65cddf71e7e9`. The grader image ID is `sha256:66a69438c9fc04fb9b0376ffecf6f05dd3607a460475945bb90abdfefd88761c`.
- GitHub reported 183 session checks, 39 containment checks, 57 compiler checks, both crash scenarios and 28 browser tests passing. The browser worker recorded sessions enabled.
- The 1,000-session run started and ended with 7 groups and 16 processes, including 7 standbys. Launcher resident memory rose from 218 to 236 MiB. That measurement is separate from the per-jail memory finding.
- The review reran 17 session tests, 148 focused API tests and three qualification-tool tests locally. One API variant only runs with sessions enabled and was skipped for the off configuration. The synthetic counter check above was separate.

**Sign-off remains open.** The next reviewer should check the corrected accounting, review the guest and launcher changes against the two architecture policies, examine the paired grading results and identify the exact commit and image reviewed. Keep the [classroom benchmark](../superpowers/plans/2026-12-24-fast-reliable-grading-implementation.md#task-12-prove-it-with-a-class) separate from the security decision.


## Changes submitted for independent review

The observations above refer to the earlier commit. The follow-up uses the same hard cap in both modes. [The counter checks](../../packages/grading-runtime/src/guest-process.ts) compare the total less file cache at each boundary, keep shared memory charged and reject inconsistent counters. The [session](../../packages/grading-runtime/src/session.ts) waits for disposal before deciding a near-limit test on the original single-test path. The 4 MiB margin is a conservative trigger for verification, twice the removed parent allowance. It adds no memory to the limit. Cases near the cap can take extra time. The submission deadline still applies.

| Required evidence from the candidate | What the check asserts |
| --- | --- |
| `kernel.jsonl` | Identical inputs, programs and limits. Compare full verdicts including output and termination on the first test and after a light test across 72 memory configurations. |
| `grade-parity.jsonl` | Four languages, all five comparators, weighted scores, a timeout with each continuation policy and Java staying on the single-test path. |
| `application-parity.json` | Match the source digest, status, score and ordered case results of 111 saved grades per mode, with 555 session replies when enabled and zero when disabled. |

A passing run applies to its exact commit and image. Record the decision separately with those identities so a documentation commit does not change the candidate under review.

## Independent review follow-up on d9d6d6b9

The independent AI reviewer withheld approval because disconnecting a worker could free CPU capacity while the session was still closing. The memory allocation stayed charged. A blocked-cleanup regression test on that commit showed one available CPU slot when both should have been held.

The follow-up keeps the entire session reservation active until close succeeds. Any failed close quarantines the reservation, even if the backend returns a generic error. The new test checks admission during cleanup, successful release and both failure paths. The regression test and all 103 runtime tests passed locally after the change. This requires fresh candidate qualification and a separate decision.
