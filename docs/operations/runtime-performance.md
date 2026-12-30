# Runtime performance diagnostics and local verification

The implementation follows the [October 27 design](../superpowers/specs/2026-10-27-platform-runtime-performance-design.md).
Production CPU/memory limits, grading deadlines, animation defaults and Turtle
warm enablement are unchanged. Local tests do not establish classroom capacity.

## Grading diagnostics

The sandbox retains network isolation and protocol v3 execution messages. Its
private health reply optionally carries version-1 diagnostics: bounded pool
counts, stage histograms and direct cgroup measurements. Old clients ignore this
extension; a new client reports an old peer's diagnostics as unavailable.

The judge polls every five seconds, keeps one health poll and one queue census
in flight, and treats samples older than 15 seconds as stale. A stalled queue
census cannot consume unlimited Redis commands or make an otherwise healthy
runtime unready. Histograms are cumulative snapshots; scrapes do not add the
same observations again. Process generations reset counters without becoming
metric labels.

Optional `JUDGE_TRACE_TIMINGS=true` enables correlated, restricted worker and
sandbox timing logs through Compose. The existing server-generated protocol
request UUID joins `judge.engine` and `sandbox.run` records; worker logs also
carry an opaque job ID, fixed kind and case-count bucket. Logs contain neither
programs nor program output. The flag defaults to false and must follow the
same retention/access controls as existing judge logs. Aggregate metrics never
carry these IDs.

The judge listener offers:

- `GET /health`: process liveness, retaining the existing healthcheck contract.
- `GET /ready`: Redis/sandbox compatibility, freshness and pool readiness. A
  busy pool executing legitimate long programs is healthy. Empty, starved pools
  and exhausted replacements are degraded.
- `GET /metrics`: requires an independent, at least 32-character bearer secret.
  Without a configured secret this endpoint returns 404. It can read metrics
  only; it cannot execute code or inspect submissions. Unknown paths are 404 and
  non-GET requests are 405.

Both graders are scraped by default, over the private monitoring network. No
port is published and Caddy has no route. Prometheus is not attached to the
application backend or given a Docker socket.

The token needs no operator step. The `metrics-token` container makes a random
one on the first start and keeps it in the `metrics_token` volume, as two files:
one that only Prometheus can read and one that only the graders can read. It
opens counters, nothing else. Neither grader waits for this container: without a
token they still grade, `/metrics` answers 404 and `NativeGraderDown` follows.
To replace the token, remove the volume's two files and start `metrics-token`
again. Prometheus and the graders read the new files by themselves.
`JUDGE_METRICS_SECRET` is only for running the judge outside Compose.

The dashboard separates grading after claim/load from interpreter acquisition,
queue wait and browser feedback. Direct worker/sandbox cgroup counters avoid
assuming that cAdvisor exposes Docker container-name labels. Missing counters
are absent, not zero. `cpu_throttled_periods_total / cpu_periods_total` measures
the fraction of scheduling periods that throttled, not total host CPU usage.

`JUDGE_READINESS_GUARD=false` is the default. Enable it only after both upgraded
peers and recovery tests pass. A supported but degraded runtime pauses new
claims across official, staff-practice, sample and regrade queues; current work
retains its deadlines and execution slots. Three healthy five-second samples
resume claims. Initial legacy peers do not activate the guard. Disable the
guard before downgrading only the sandbox, or roll back the coupled peers
together. Do not use liveness restarts to empty a merely busy pool.

## The native grader

`native-grader:4102` answers `/ready` without a token, because the container's
health check and `smoke.sh` ask it. It is ready only when new work can reach
**every offered language**: the language runs, and Redis has this grader on the
list that the API chooses from. A release whose C/C++ runtime is broken therefore
fails its health check and rolls back; the deployment log names the language. A
release that offers C, C++ or Java without that runtime does not start at all.

| Alert | Meaning | What to do |
| --- | --- | --- |
| `NativeGraderDown` | No metrics for 1 minute | Look at the container and its log. Python goes to `judge-worker` meanwhile; C, C++ and Java do not run |
| `NativeLanguageUnavailable` | New work cannot reach one language | See `cove_native_family_runtime_ready`. **0:** the language is broken. It is checked again after 30, 90 and 210 seconds, then every 10 minutes; if it stays broken, read the log line `… is still not ready`. **1:** the language works, but Redis does not list the grader. Look at Redis and at the log line `… could not be registered in Redis`. The grader does not restart itself for this |
| `NativeQueueWaitHigh` | A student has waited over 5 seconds | Look at `cove_native_gate_waiting` and at the class: many long programs, or a burst |
| `NativeSubmissionsLeftBehind` | After a release or rollback, another grader than the intended one runs, or nobody could check whether submissions wait for a grader that is gone | See **After every switch** below |
| `NativeRecoveryStopped` | The node restarted itself three times in 30 minutes and gave up | A restart does not cure it. Read the log, repair the cause, then restart the container |

**What repairs itself.** A broken compiled language is checked again in one slot
while the others go on working. When the whole node is unready for 60 seconds, it
stops taking work, gives running programs up to 30 seconds, and exits; Docker
starts a clean one. It counts these exits in `recovery.json` in the
`native_manifest` volume. Thirty healthy minutes clear the count. Restarting the
container by hand does not clear it: remove the file first if the next fault
should be allowed three new tries.

**What happens to submissions.** Work that waits returns to the queue. A
submission whose worker died is graded once more, and the student sees "Checking
again". A second failure is final. After a clean exit work resumes as soon as the
node is ready; after a killed process, waiting work resumes in about 30 seconds
and the interrupted submissions in about 75.

**After a rollback to v2.0.95 or older** the node publishes metrics only on its
own loopback, so `NativeGraderDown` fires although it works. Check it with
`docker compose exec native-grader` and `/ready`, and silence the alert.

**Changing the runtime.** `check-native-queues.sh` runs in every deployment and
rollback. When the new image has other queue names, it first removes the running
grader's `manifest.json` from the `native_manifest` volume, so that the API stops
choosing that grader. The grader finishes its work and stops. After 27 more
seconds, submissions that the API was still saving are visible too. If anything
is left, the switch is refused, the old grader starts again, and the message says
to try again in 3 minutes. If Docker does not say which grader runs, or the new
image does not say which queues it reads, the switch is refused before anything
changes. A short-lived container removes the file, so this also works when the
grader is stopped or broken.

During the change Python goes to `judge-worker`. C, C++ and Java submissions and
re-grades of native work answer "temporarily unavailable". A re-grade that was
refused can be confirmed again.

**After every switch** `check-native-queues.sh deployment.env --close` closes what
is left on queues that the new grader does not read, as a grader error. That is
not an attempt, and the student submits again. Without it, the waiting submission
would block the exercise for that student. The automatic rollback cannot refuse a
switch, and `COVE_NATIVE_QUEUES_ABANDON=yes-I-checked` skips the refusal; both
rely on this step. It closes nothing while it does not know which queues are read,
or while the grader that runs is not the one in `deployment.env`: that one still
grades its own queues. It tries for about four minutes. If it cannot finish, the
log says `ERROR`, names the intended and the running grader, and the alert
`NativeSubmissionsLeftBehind` is sent. Start the intended grader if it does not
run (`docker compose --env-file deployment.env -f compose.production.yml --profile
native up -d --no-deps native-grader`), then run the command again. Success ends the alert.
The alert goes through Docker. If Docker itself does not run, there is no email:
the file `state/native-queues-unchecked` then says that the cleanup is unfinished.
Only one release, rollback or cleanup can run at a time. Whatever one of them did
after a fault is in `state/recovery.log`, also when its connection was lost.

**A re-grade that ends with `EXERCISE_CHANGED`** (the maintenance page says "The
exercise was changed meanwhile") did not repair the class by the newest tests: an
author saved while it ran. Plan it again. All students are offered again.

After a runtime change, submissions graded on the old runtime cannot be
re-graded: `Native repair is not certified for its retained runtime`.

**Many slow programs.** The grader sees up to 96 unfinished submissions of each
language. At most two programs that have used more than 3 seconds run at once
while others wait, and new submissions go before them. Paused submissions with
more than 256 K characters of tests share one copy of equal tests, up to 32 M
characters together. Only a submission that finds no room reads its tests again,
in one statement each time it continues.

## Interpreter replenishment

Initial startup still attempts to prepare the full bounded pool before serving work.
Subsequent replacement initialization is serialized so a burst of WASM compilers
does not compete with executing cases under the same CPU quota. Interpreters
remain single-use. Physical slots remain counted until cleanup is confirmed;
unconfirmed cleanup quarantines the slot and stops new acquisition. Exhausted
initialization retries perform a bounded refill probe after five seconds, so
recovery does not depend on a student claim that the guard has paused.

No student time, memory, output or comparison budget is increased. The result
still waits for real process exit and bounded pipe draining. Grading, progress
and points remain in the existing transaction.

## Native-equivalent time limits (`JUDGE_TIME_SCALE`)

Time limits are authored for native CPython, the speed Elice grades at. Pyodide
runs the same program about 2.5 times slower (a 50-house combinations search:
562–623 ms native, 1,464–1,566 ms Pyodide on one machine), so solutions Elice
accepts used to time out. The judge now grades in native-equivalent time: each
case gets `limit × JUDGE_TIME_SCALE` of Pyodide time and reports its runtime
÷ the scale. Verdicts, whole-run budgets, penalty thresholds and displayed
runtimes therefore keep their authored meaning. Wall-clock deadlines for
weighted grading and public sample checks scale by the same factor. The
recovery sweep reports a worker lost only when BullMQ no longer holds the job's
lock, so a long scaled run is never mistaken for one.

Production passes `JUDGE_TIME_SCALE` (default 2.5 in Compose, 1–5) to the
judge only; the sandbox enforces whatever limit it receives. Change it in
`/opt/cove/deployment.env` and redeploy; the judge logs it in its
`judge.config` record. Runtimes stored after the change are native-equivalent;
earlier ones are raw Pyodide time. A native-CPython engine uses scale 1. See the
[design](../superpowers/specs/2026-11-06-elice-equivalent-time-limits-design.md).

## Native grading

New submissions, staff practice, server sample checks and repairs are graded by
native CPython in NsJail jails (`native-grader`), at authored
(Elice) time with no `JUDGE_TIME_SCALE`. The API sends work there only while the
node reports ready, so `judge-worker` keeps grading during node restarts and
for exercises above 512 MiB or with a case over 60 s. Prewarmed jails start a
case in a few milliseconds. Every test has a jail of its own, unless
`NATIVE_JAIL_SESSIONS=true`: then the tests of one submission share a jail, each in
a new process ([operations](../../deploy/native/README.md#one-jail-per-submission)).

Measured on a GitHub x86 runner with two CPU slots (production has three), a
ten-case submission took 0.29 s from admission to its committed grade for one
student, and the last of ten students submitting together waited 2.9 s. One
student saw the result 0.87 s after clicking Submit (80 ms emulated latency).
Operations, sizing and the containment check command are in
[deploy/native/README.md](../../deploy/native/README.md#production-node-compose).

## Reproducible local checks

Run from the repository root with Docker available:

```bash
bash packages/api/scripts/test-runtime-performance.sh
pnpm --filter @cove/web exec vitest run src/components/workspace/submission-polling.spec.tsx src/components/workspace/submission-summary.spec.tsx src/components/workspace/practice-result-recovery.spec.tsx src/components/manual/gui-viewer.spec.tsx
node --test deploy/load/learning-reads.test.mjs
bash deploy/scripts/validate-local.sh
```

The first command creates its own loopback PostgreSQL with minimal Supabase
schema doubles, applies real migrations, and runs backend tests plus the real
weighted grading integration. It deletes only its own container by immutable
ID on exit. It does not contact Supabase Auth or create cloud accounts. The
provider-side auth contract is not tested by these schema doubles. Background
sample-check integrations requiring Redis remain separate opt-in suites.

To benchmark the real Linux execution sandbox without a database or Redis:

```bash
docker build -f deploy/docker/judge-worker.Dockerfile -t cove-judge-performance:candidate --label org.opencontainers.image.revision="$(git rev-parse HEAD)" .
node packages/api/scripts/benchmark-judge.mjs --image cove-judge-performance:candidate --runs 1 --cases 10 --cpus 1.5 --output /tmp/cove-judge-candidate.json
node packages/api/scripts/benchmark-judge.mjs --image cove-judge-performance:candidate --runs 2 --cases 10 --parallel 2 --cpus 1.5 --output /tmp/cove-judge-concurrent.json
```

The harness inspects a local image, executes its immutable ID, creates a unique
credential-free, read-only, network-disabled sandbox with the actual uid/capability
checks, and removes only that fixture. It uses the existing one-second case
budget and a transport wait longer than the engine's allowance. It alternates
trivial output and Unicode stdin echo. Failures are retained and stop the
cohort; no program output or input is saved in the report.

Use `--cases 1`, `5` or `10`; `--runs` is bounded to 1–1,000 and defaults to a
diagnostic smoke, not acceptance. `--parallel 2` requires two execution slots.
CPU variants 1.5, 2.0 and 2.5 follow the design; keep the same memory, architecture,
Node/runtime versions and workload. Compare a baseline image built from the
pre-change revision with a candidate, alternating cohorts on a quiet host.
Check the report's image ID, client revision and dirty-tree flag. An optional
image revision label identifies the image source separately from the harness.

The boundary is **sandbox execution only**. It excludes submission admission,
BullMQ, comparators, database commit, points and browser polling. A passing
microbenchmark is not the end-to-end grading SLO. Docker Desktop also does not
establish Linux VPS performance or rootless Turtle behavior. Full acceptance
requires the design's 100-submission cohorts and paired mixed-load checks.

For real BullMQ queueing and committed grading/progress/points, use
`packages/api/scripts/benchmark-grading.mjs` with its companion trusted fixture.
It creates its own private PostgreSQL/Redis and retains first/repeat-solve
outcomes, queue/engine/comparator/service timing and cgroup counters. It never
uses production data. Native Linux execution requires the transferred cgroup
budget and drained production grading described in the
[maintenance procedure](grading-performance-maintenance.md). Its admission is a
snapshot insert; HTTP/auth, browser feedback and remote Supabase latency remain
outside that fixture. See the
[queue benchmark preparation report](../research/2026-10-27-grading-queue-benchmark-preparation.md)
for development measurements and outstanding native prerequisites.

## Result feedback and read load

Manual workspaces use `/api/manual/latest-submission` for own-result summaries.
It preserves material visibility, academy/class membership, preview permissions
and private staff ownership, but reads no draft, solution, outline or full
attempt history. A student's official submission does not poll it: the answer to
Submit and the last event of the grading stream carry the summary, and a page
opened during grading opens that stream. Other automatic pending work, such as
staff practice, polls every second for the existing 120-second window. Human
review uses 15 seconds. Hidden tabs pause; focus and
Refresh recover. Transient failures back off 2/4/8 seconds, then stop automatic
retry. Denied reads stop immediately. Pending work remains pending after the
window; it is never automatically resubmitted.

Full workspace/result detail invalidation happens once on a terminal transition.
It does not replace local drafts or remount the drawing. Cached newer accepted
attempts are protected against older requests. Standard coding/PDF-code results
expose Refresh without changing grading rules.

The grading stream costs four statements to open and two every 10 seconds while
the student waits. After 15 seconds without progress, or two seconds after a
refusal, the visible page starts reading the same submission. Each pending read
costs five statements. The first 24 reads are spaced ten seconds apart, then up
to 12 more are spaced 30 seconds apart. A hidden page pauses these reads.
The final check releases Submit and leaves Refresh available. Refresh retrieves
the saved attempt without resubmitting code. If the summary shows a finished
attempt before the stream delivers it, the page requests the details once.

On a three-slot grader, at most one background regrade waits with tests loaded
or loading. This keeps one reader available for student submissions. The worker
discards test inputs and expected outputs before queuing normal saves. At six
outstanding saves it pauses admission of further submissions and regrades until
one save finishes. Already running programs can finish.

`deploy/load/learning-reads.mjs` measures only loopback lesson/status GET reads.
Provide a private JSON fixture with `actors`, each containing `headers` and
`reads` (`surface: "lesson"` or `"status"`, and a local relative `path`). Use a
different fixture actor for each simultaneous client. It accepts only approved
read paths, rejects redirects and cross-origin URLs, saves counts/timings/byte
sizes without headers, URL parameters or bodies, and samples 1/2/5/10/20 clients
up to the supplied actor count. Rounds are paced one second apart. Use a fresh
fixture session and never commit the credentials file.

```bash
node deploy/load/learning-reads.mjs --base-url http://127.0.0.1:4000 --fixture /tmp/private-performance-actors.json --rounds 5 --output /tmp/cove-learning-reads.json
```

Run web lesson and API status surfaces against their respective local origins.
The tool stops growing load after an error or read-latency failure and exits
nonzero for either. It does not submit code, emulate browser readiness, or
establish execution/classroom capacity. Those experiments remain gated by the
grading latency checks.

## Turtle and page loading

Keep the existing [Turtle startup operations](turtle-startup-performance.md).
The browser benchmark now supports `TURTLE_BENCH_BROWSER=chromium` or `webkit`
and records new-context shell/editor timing plus sanitized static-asset resource
timings alongside actual first-drawing pixels. Editor timing includes automated
fixture PIN admission; it is not an authenticated lesson-navigation benchmark.
Public mode still uses one active execution and the original bounded queue.
No default animation or PNG frame-retention behavior changed.

Warm mode stays off until the original combined resource envelope, real Linux
rootless recovery and 100-run performance gates pass. Available idle RAM cannot
replace the 3 GiB worst-case headroom check. If a latency target remains unmet,
record it and use the runtime decision note rather than raising grading limits,
increasing hidden process counts or silently accepting a failed gate.


## Navigation read-path release

The local navigation changes and their evidence are documented in
[local verification](../research/2026-10-27-navigation-performance-local-verification.md).
Deploy the additive API before the new web (`getOutline` must exist). The release
script now starts the API with `compose up --wait` before updating the remaining
services. Both automatic and manual rollback stop the newer web before restoring
an older API. Compose
sets server-only `INTERNAL_API_RPC_URL=http://api:4000/api/rpc`; the browser keeps
its public API URL. No migration or resource-limit change is required. Roll back
the web before an API image that removes the endpoint. Re-measure deployed
navigation and error rates before claiming the performance target is achieved.


### Broader shared-read follow-up and effective concurrency

The [broader role audit](../research/2026-10-27-platform-wide-performance-verification.md)
records the fresh academy permission projection, attention-query rewrite and
narrow sample-status projection. They require no schema migration or contract
change. Follow normal image build/CI/release/rollback procedures and verify
data-ready pages and result feedback after deployment; read-only candidate
service timings are not post-deployment browser acceptance.

`JUDGE_CONCURRENCY` in the Compose interpolation manifest controls both worker
and sandbox. The explicit Compose value overrides the worker's `api.env` entry;
the TypeScript schema's default of four applies only when no effective value is
provided. The October 27 live inspection found manifest/worker/sandbox **two**,
not four, with a 1.5-CPU sandbox. Inspect running settings and health diagnostics
when validating a rollout. Editing an env file alone does not update a running
container. Do not raise concurrency as part of a web-only speed fix or use a
larger pool as proof that sequential cases run faster.

The running-container memory-ceiling lower bound already fails the existing
warm Turtle headroom policy. Keep standby off; do not use free-memory snapshots
as permission to omit dynamic guests, overlap or required headroom. See the
separate [proposed native-grading experiment](../superpowers/specs/2026-10-27-native-grading-prototype-design.md)
for unresolved interpreter latency. It changes no production default.

### CI correctness-test budgets

Real-interpreter correctness tests allow 30 seconds per test because a test can
prepare and execute multiple isolated processes. Request execution deadlines
remain independently enforced. The socket-disconnect test waits up to 30 seconds
for a cold interpreter to acquire the request, then separately requires cleanup
within 5 seconds and checks that a subsequent request works. These are bounded
correctness-test budgets, not evidence that the production latency SLO is met.
