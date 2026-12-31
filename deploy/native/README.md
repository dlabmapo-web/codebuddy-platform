# Native node and disposable qualification

The disposable AMD64 Linux containment, bounded application, actual Next browser
and launcher-crash qualification passed. See the [measured evidence](../../docs/research/2026-11-02-native-grading-linux-qualification.md).
The 200-student classroom/fleet release gates remain unpassed.
Nothing here changes production defaults. No executor port or Docker socket is
exposed to learner execution. An empty eligibility list admits zero new work.

Build locally with `pnpm native:build`. The guest build pins CPython 3.12.12,
Node 22.22.0, NsJail d8415bc8eea43cdd413daba25af63127019a1189 and Debian
snapshot 20260301T000000Z; pnpm 9.15.9 consumes the frozen repository lockfile.
`build-image.sh` records the guest immutable ID and binds it to a digest-derived
local tag, checked before/after BuildKit consumes it. The final image identity
must be recorded separately for each architecture. Never reuse ARM64 hashes on
AMD64. The image contains an exportable `/opt/cove` artifact, with its deployed
worker closure, node binary, separate Python, GCC and OpenJDK roots, NsJail,
policies and operator tools.

Java is packaged for qualification. Leave `JAVA` out of `NATIVE_ELIGIBILITY`
until authoring, grading and target-host qualification are complete. Older
manifests without a Java descriptor remain valid. New images record both JVM
roots, the compiler wrapper and the policy in the Java tree digest. The launcher
verifies this digest and runs a Java 8 stdin probe before the worker publishes
readiness. For a Java-only failure, check the Java health response and restore
the matching image so pending jobs can resume on the same descriptor. Never
route an accepted submission to a different runtime version. See the
[local Java checks](../../docs/qa/2026-12-18-java-classroom.md).

### Java across academies

Set the GitHub Actions variable `JAVA_ALL_ACADEMIES_ENABLED` to `true` for a reviewed production release. The API, Studio and native grader use the same server-side flag. It enables Java for existing and future academies under their normal course permissions. It does not publish courses or grant memberships. The manifest should have exactly one Java grant without organization or academy filters. Verify both queue lanes and test two academies.

Set the variable to `false` and release again to restore the saved pilot configuration. Before narrowing access, drain pending submissions and check active Java courses outside the pilot. Never roll back to a reader that cannot interpret existing Java data.

### Java pilot and rollback

Keep Java disabled until the target node and academy pass the [classroom checks](../../docs/qa/2026-12-18-java-classroom.md). The authoring list and runtime eligibility are independent.

1. Apply the additive migrations and deploy Java-compatible readers across API, Studio, workers and import processes. Keep `JAVA_AUTHORING_ACADEMIES` empty in API and Studio and omit Java from native eligibility. Verify existing Python and C/C++ exercises and the rollback guard before creating a Java course.
2. Certify the candidate image. In the server-owned `deployment.env`, set `JAVA_PILOT_ORGANIZATION_ID` and `JAVA_PILOT_ACADEMY_ID` together using the academy record. Recreate the native grader after draining current work. The worker appends one academy-scoped Java entry to the global Python, C and C++ entry. A partial pair or a second Java grant rejects startup. Verify the shared manifest and both queue lanes.
3. Set `JAVA_AUTHORING_ACADEMIES` in the same `deployment.env` to just that academy UUID. Recreate API and Studio. Verify Run, Test run, Submit, staff practice, regrading and teacher review. Check that a second academy cannot author or execute Java. Expand only after measuring real queue delay and grading accuracy.

4. To pause, remove the academy from the authoring list and withdraw its Java eligibility for new jobs. Keep matching workers, descriptors and artifacts available for pending jobs. Retain any required repair certification until repairs finish. Confirm both queues have drained, including delayed and retry jobs. Check the recorded scores and progress before retiring workers.
5. Preserve all Java data. Run `deploy/scripts/check-language-floor.sh` against the target deployment env while the current API is still running. The check includes empty Java courses and submissions detached from exercises. Also run the project guard. If the target cannot read the stored data, roll forward with a compatible image. Never clear rows or bypass a failed count to force rollback.

### Launcher packaging

`package-launcher.py` sets `$ORIGIN/launcher-lib` RUNPATH on the exported NsJail
binary before measuring it. Bundled non-glibc dependencies are hashed in the
rootfs package manifest, checked by packaging startup and bound by the runtime
descriptor. Supported hosts supply glibc >=2.36 and its matching ELF interpreter.
No host protobuf/libnl installation should be needed. Validate the final exported
ELF linkage with `env -i LD_TRACE_LOADED_OBJECTS=1 /absolute/artifact/nsjail`;
all non-glibc dependencies must resolve inside that artifact's launcher-lib.

On ordinary Docker Desktop, run `bash deploy/native/local-gate.sh IMAGE_ID`.
Exit 78 is a failed/unsupported **actual** native gate. Do not grant privileges,
mount host cgroups or change security controls to make it green.
The launcher explicitly requires the pinned NsJail's new mount API
(`open_tree`/`mount_setattr`); it does not fall back to legacy remounts. The
pre-execution gate still verifies the read-only root and writable bounded scratch.

For an approved disposable systemd Linux host only (install Chromium with `PLAYWRIGHT_BROWSERS_PATH=/absolute/fixture-browsers pnpm exec playwright install --with-deps chromium` first and export that same path):

```
pnpm install --frozen-lockfile
pnpm native:build
sudo env PATH="$PATH" HOME=/root PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" \
  bash deploy/native/qualify-linux.sh \
  --isolated-host sha256:ACTUAL_LOCAL_IMAGE_ID /absolute/new-evidence-directory
```

The disposable runner needs an executable filesystem under `/opt` for the
read-only toolchain. The private work directory stays under `/run`, which can
be mounted `noexec`. The job records both mounts in `fixture-mounts.txt`.

This uses private owner-labelled Compose DB/Redis, synthetic loopback URLs and
fixture sentinels, all migrations, a bounded delegated systemd unit, actual
NsJail containment probes (CPython and, when the image carries GCC, the GCC
gate: the unit gets the two native-gcc stores production gets, each its own
tmpfs owned by the unit's UID under the 0711 assets directory, 256 MiB
executable for compiled programs and 128 MiB `noexec` for compile staging,
unmounted on cleanup), actual authorized admission/queues/comparator/atomic
commit, bounded 1/2/4-client application cohorts with 1/5/10 cases, then a running
case launcher-SIGKILL test. It stops growth at the first failure. Cleanup stops
only the generated unit and verifies labels before removing fixture containers.
The crash test proves the known Python source wrote its private marker after GO;
then checks eventual empty cgroups and refused stale restart. Unit-wide shutdown
must independently reap remaining descendants. No Docker-per-case execution is
used. Unsupported kernel/proc protection fails the workflow; it is never a skip.

The unit grants only the trusted launcher/controller CAP_SYS_ADMIN,
CAP_SYS_PTRACE, CAP_SETUID, CAP_SETGID, CAP_SYS_RESOURCE, CAP_DAC_OVERRIDE,
CAP_CHOWN and CAP_SETPCAP. SYS_PTRACE is for inspecting changed-UID jailed /proc
metadata before GO, not for learner code. The worker runs with the same UID so
it can access the 0600 socket in a 0700 directory, but drops every capability and
sets no-new-privileges. Credentials enter only its explicit private environment.
Learner namespaces, capabilities, no-new-privileges and seccomp remain verified
by the actual launcher. No AppArmor/Yama/sysctl/security disable is performed.

The delegated parent enforces 2 CPUs, 2560 MiB/no swap and 256 tasks. Launcher,
worker/comparator and trusted controller live together in its direct `service`
leaf; learner cases are separate child groups of the same parent. There are no
populated sibling service groups. The manifest reserves 1024 MiB service overhead,
128 MiB case overhead, 16 MiB scratch, 512 MiB maximum authored cases and an
official slot/656 MiB reserve. Baseline overhead is a **measured gate**, not an
assumption that this budget is enough for every fleet size. At least 20%/1 GiB
physical RAM must remain outside this parent; fixture DB/Redis/controller budgets
must also fit that headroom on the approved host. Source/rootfs are read-only.
Only the owned work/socket and delegated cgroup paths are writable. Production
needs separately measured API/DB/Redis/OS budgets; this fixture is not sizing proof.

The launcher prewarms jails: from readiness on it keeps up to four fully verified
jails per CPU slot gated before GO, one pool for every exercise, so a case starts
in milliseconds instead of paying NsJail and CPython startup. Every standby starts
for the node's largest memory class and any case up to 10 seconds; a longer case
starts its own jail. A claim then applies that case's limits and reads each back
from the kernel before GO: memory on both case groups (an idle standby is capped
at 32 MiB), normal CPU weight, and the CPU-time rlimit the bootstrap lowers to the
case and acknowledges (`A`) once it holds the request. Standbys are recycled after
15 seconds and replaced at once. A standby's supervisor time limit (startup, wait,
the 10-second case class and cleanup: 40 s) is what ends learner code that
outlives a crashed launcher while its unit keeps running. They hold no CPU slot
and draw on a fixed memory budget: what remains when every slot of either lane
holds a maximum-size case (224 MiB, seven standbys, on the qualification node;
none when slots fill the envelope). A standby stays charged until its cleanup is
proven. Warming uses CPU slots no running case holds; with every slot busy it
starts one jail only while the pool holds fewer than one per slot. A waiting
standby runs at cpu.weight 1 until claimed. NsJail's own namespace setup runs in
the service leaf and is not weighted, so warming still costs some CPU next to
running cases; measure wall-limit outcomes under load. Each result reports
`timings.prewarmed`. Standbys hold `case-*` groups until the service closes; if
the launcher dies their request pipe closes and they exit without running learner
code. The guest rootfs ships unchecked-hash stdlib bytecode, since `-B` on the
read-only root would otherwise recompile the stdlib in every case.

A result is returned as soon as the jail's supervisor has exited and every output
pipe has closed (policy forbids process creation, so nothing can change it then).
Cleanup continues behind it: the case keeps its memory charged, though no CPU
slot, until the cgroup is proven empty and removed, and an uncertain cleanup
still quarantines the node. The socket's connection cap only bounds descriptors;
admission is the resource bank's busy answer, which clients retry from 5 ms.

`manifest.mjs` produces measured descriptor/config plus deployment intent with
**empty eligibility**. `validate-deployment.mjs` rejects mismatched family/identity,
public ports, host network/root/socket/privileged plans, writable artifacts,
different socket UIDs, missing capability drops and inadequate envelopes.
`start-node.sh` is an executable launcher/worker supervisor for an already
provisioned delegated service, not a host provisioner/deployer. Supply its explicit
config, matching intent and private worker environment JSON. It drains the worker
before stopping the launcher, and ends a launcher that has not stopped after 30
seconds. Set native worker health port to zero (default) or a private port,
which stays on loopback unless `JUDGE_HEALTH_BIND` says otherwise; `/ready` and fixed-cardinality `/metrics` expose no student
identity/code/output. The native family is explicit; the ordinary worker's
`JUDGE_RUNTIME_FAMILY=pyodide` retains compatibility queues. Keep descriptor-bound
workers/images for every accepted native queue until its replay window expires.

## Production node (Compose)

Production runs one node per host as the `native-grader` Compose service
(`deploy/compose.production.yml`, profile `native`, enabled when the release pins
`NATIVE_IMAGE`). `container-node.sh` makes the container's private cgroup
namespace the envelope: it remounts that cgroup2 writable inside the container,
moves every process into `service`, delegates cpu/memory/pids, generates the
manifest from `NATIVE_NODE_RESOURCES` and `NATIVE_ELIGIBILITY`, and starts
`start-node.sh`. Compose's `cpus`, `mem_limit`, `memswap_limit` and `pids_limit`
must equal that sizing; the launcher refuses any other envelope, and
`scripts/validate-local.sh` checks them together.

The container has no published ports or Docker socket. It holds the
capabilities the launcher needs and runs with unconfined AppArmor/seccomp so
NsJail can create each jail's namespaces and mounts; the worker drops every
capability, and each jail applies its own default-deny seccomp policy. It
publishes the manifest (identity, sizing, scope; not secret) to the
`native_manifest` volume, which the API reads, re-reading it when a node release
replaces it. Admission needs that node's current readiness, so new work goes to
`judge-worker` while the node is starting, stopped or unhealthy.

One student holds one slot, however many exercises they submit. A submission that
has used a slot for 3 seconds is long: at most two long ones run at once, and at
the end of a test a long one gives its slot to anyone waiting and continues later.
Its time limit counts only its own running time. When all work is long, the third
slot can stay idle on purpose: it is kept for the next short program.

### One jail per submission

`NATIVE_JAIL_SESSIONS=true` in `deployment.env` runs the tests of one Python, C or
C++ submission in one jail, each in a new process with a second system-call filter.
It is `false` by default. Turn it on only after the session checks pass on the
production architecture and the separate security review is signed off. Recreate the
grader after changing it (`docker compose --profile native up -d native-grader`); no
new image is needed.

Java, a single test, more than 1 MiB of input together and a test above 10 seconds
always use a jail of their own. After a time limit, a memory kill, too much output, a
signal or a file in `/tmp`, the next test gets a new jail. A log line
`A test runs again in a jail of its own` means an ending was not clear and was not
judged. One now and then is harmless. Turn sessions off if it keeps appearing.

Both modes use the same hard memory cap. A memory kill or a completed test
within 4 MiB of the cap triggers a fresh single-test run after verified cleanup.
Only that run supplies the result. Subsequent tests in that session also run
separately. A memory-heavy submission may therefore take longer.

In the Linux qualification artifact, `grade-parity.jsonl` compares weighted
scores and stop decisions for identical programs. `application-parity.json`
covers the saved Python grades and counts actual test replies over the session
protocol. The memory sweeps in `kernel.jsonl` record standalone, first and
later verdicts. Keep the switch off if any comparison fails.

For browser checks, run `NATIVE_JAIL_SESSIONS=true bash packages/api/scripts/test-c-cpp-local.sh`
with `COVE_CPP_NATIVE_IMAGE` set to the candidate image. The script checks the
worker's configuration and records the switch in `test-results/c-cpp-local/session-mode.txt`.
GitHub runs the compiled exercise browser suite with sessions on. The local
script defaults to off, as does production.

Alerts, self-repair and the metrics token are in
[runtime performance](../../docs/operations/runtime-performance.md#the-native-grader).

Production sizing on the 4 vCPU / 16 GB Lightsail host: 3 CPU slots, one
reserved for official grading, 512 MiB cases, a 3,376 MiB envelope (1,024 MiB
service, 3 x 656 MiB cases, 384 MiB for twelve standbys). The scope is every
academy; exercises above 512 MiB or with a case over 60 s stay on `judge-worker`.

- Stop admitting native work: `NATIVE_GRADING_ENABLED=false` in
  `deployment.env`, then `docker compose up -d api`. Accepted native work still
  finishes on the node.
- Containment checks on the real host, beside the running node (a separate
  envelope): `docker compose --profile native run --rm native-grader qualify`.
  It checks sessions as well, whatever the switch says. Only on a test machine, add
  `--crash`: it kills the launcher during a single test and during a session.
- On stop (each release replaces the node), the worker withdraws readiness,
  finishes queued native work for up to five minutes, then closes
  (`stop_grace_period` 6 minutes). A rollback to a release without
  `NATIVE_IMAGE` stops the node the same way.

## Bounded measurement

`pnpm --filter @cove/api benchmark:native-classroom --fixture /private/authority.json
--output /new/report.json` defaults to two clients, ten cases and a 60-second
budget. Cohorts 1/2/4/5/10/20/30/50/100/200, cases 1/5/10, one to five bursts and a
5..2400-second budget are supported. `--burst-gap-seconds` allows up to 60 bursts,
for half an hour of class traffic. More than two clients/concurrency or one burst
requires `--authorize-isolated-load`; authorization means an owned isolated
fixture, never permission for production. Generator concurrency is finite (max200),
with a 512 MiB Node heap in the package entrypoint. Record OS/container generator
budgets and saturation independently before accepting fleet numbers.

Application mode starts the timer before service admission and ends at a
committed read. It executes short valid Python using the actual launcher/worker,
real authorization/snapshots/BullMQ/comparator and commit. Managed token-provider
verification is replaced by synthetic fixture identities only in this isolated
boot. Application mode is **not browser timing** and cannot pass `--assert-slo`.
The mixed corpus contains correct/wrong-output/Unicode/input/prompt/runtime-error
and short curriculum programs; expected FAILED grades are correct observations.
Wrong case outcomes, infrastructure ERRORED, admission errors, timeouts and missing
results stay in the denominator. All-result five-second acceptance uses maximum
latency, never p95. Prewarm, preparation, replenishment and measured stages are
reported separately; unknown stage splits remain explicitly unmeasured.

To compare two grader images on one computer, run
`bash deploy/native/benchmark-local.sh IMAGE NEW_OUTPUT_DIR` for each, twice and in
turn. It uses throwaway containers and reports, for 1, 10, 20 and 30 students, the
last result of each burst and where the time went.

Each report row has `stages`: queue, slot wait, jail start, execution, comparison
and save, summed over the tests, and the time from save to visible.

## Actual Next browser driver

An explicitly prepared isolated **real Next application** can use
`--mode next-browser`. It must supply the owned fixture authority described below.
The driver loads real `/academy/.../learn/exercises/...` pages with distinct
synthetic students' private storageState, edits the actual Monaco model, clicks
the real Submit button, observes a changed visible result heading and separately
verifies that submission's committed grade, case outcomes and runtime identity.
There are no intercepted/mock Next/BFF/SSE routes and no production auth bypass.
A standalone fixture UI cannot pass this mode. Chromium is visible; use Xvfb on
Linux. CDP applies 80 ms latency and 20 Mbps up/down. The independent fixture read
is outside browser latency; cross-machine commit-to-display remains unmeasured.

`qualify-linux.sh` now produces the whole isolated path: a tracked-source Next
copy excluding dotenv/auth state, a real Next production build, its measured
BUILD_ID digest, a real Nest/oRPC API bound to loopback and a small synthetic
Supabase-compatible provider in the fixture process. `/cohort` returns newly
seeded authorized users together with matching URLs and SSR cookie storageState;
there is no stale prepared-ID/material mismatch. All 1/5/10-case materials and
fixture-only eligibility are created before cached API admission starts. The
provider validates only its generated sessions. The installed real Supabase SSR
SDK's getClaims path is tested against it; production auth code is unchanged.
The scripts install no production auth bypass. The API fixture redirects only
its reserved synthetic HTTPS provider name to this owned loopback provider.

Authority JSON is an owned 0600 regular file with a live fixture PID and short
expiry. The benchmark validates exact loopback origins, distinct users, matching
exercise URLs, reviewed corpus sources and the independently committed grade.
The fixture's `/ready`, `/cohort`, `/submit`, `/result` and `/commit` endpoints
are implemented in `application-fixture.mjs`; operators do not need to author
another server. The qualifier runs the actual Next two-client/ten-case smoke
under Xvfb after application cohorts. The bounded actual Linux/Next execution passed on the disposable AMD64 runner.
Docker Desktop remains unsupported when its delegated kernel prerequisites fail;
that local refusal is not skipped or repaired. See the linked evidence for the
exact tested counts and remaining classroom gates.

The frozen application profile currently enforces an 8 MiB output ceiling. This
fixture records that actual ceiling and its separate <=128-byte generated-output
bound, along with authored 512 MiB memory, source-character and aggregate-stdin
bounds. It does not invent a 16 KiB enforced ceiling. Every SLO cohort checks the
512 MiB authored reservation and <=16 KiB workload output constraint.

`--assert-class` is the goal for a normal class: 10 or 20 students, ten tests, at
least five bursts, clicks within 250 ms, and **every** correct result visible in
under 2 seconds.

The browsers may run on another machine. Forward the fixture, Next and API ports
with `ssh -L` to the same loopback ports, copy the authority file (mode 0600), and
add `--tunnel`. The fixture must then sign a fresh number with a key from that
file before the token is sent. The same exchange measures the clock difference;
the report shows how far off it can be. Only `127.0.0.1` is ever accepted.

Actual Submit click events provide the arrival window and monotonic latency start,
with `performance.timeOrigin + performance.now()` clock alignment recorded within
five milliseconds on the same generator. Driver task-dispatch times cannot pass
the one-second arrival gate. Percentiles/max include failed elapsed observations;
unattempted work remains explicitly failed in the overall denominator.

For an owned running fixture:



```
xvfb-run -a node --max-old-space-size=512 packages/api/scripts/benchmark-native-classroom.mjs \
 --mode next-browser --fixture /private/authority.json --output /new/browser.json \
 --clients 2 --cases 10 --max-seconds 120
```

`--assert-slo` refuses anything except actual Next mode, 200 distinct clients,
ten cases, five complete mixed-corpus bursts, 200 generator concurrency, every
expected committed result displayed within five seconds and <=1-second arrival
window per burst. It requires explicit isolated-load authorization. **Do not run
this locally or against production.** It still does not by itself certify fleet
background/reference/drawing load, <=10% regression, generator saturation, node
failure, deploy/cold readiness or higher-memory availability; those remain
separately measured release gates in the approved spec.

## Bridge, rollback and a later VPS window

Native admission stays OFF while deploying the new **filtered compatibility
worker first**. Verify every old worker/sweeper is retired; old `0ae56bc6` sweepers
query all queued submissions and can send native IDs to legacy queues. Only after
inventory verification may an operator assert
`NATIVE_GRADING_BRIDGE_ACK=filtered-compatibility-workers-v1` and enable explicitly
certified scope. No coexistence promise is made for unmodified old sweepers.
This bridge deployment is not authorized by these scripts.

For a separately agreed future VPS maintenance test, first record exact original
image digests, configuration checksums, queue pause states and stopped/running
services. Provision an independent systemd watchdog **outside the test unit**
with a fixed deadline and an already reviewed restore script. The restore script
must disable new native admission, stop load generation, restore original image
references/configuration and each recorded queue pause state, restart prior
services and verify application health. It must not re-execute accepted native
snapshots under Pyodide; retain matching native workers for drain/recovery. Test
that watchdog on a disposable fixture first, and keep an independent operator
session. Restore in `finally` as well; cancel the watchdog only after independent
health verification and the restoration record. No previous/cancelled maintenance
window authorizes such a test now. No broad unattended deployment manager,
production connection discovery, blanket prune, purchase, push or deployment is
included here.
