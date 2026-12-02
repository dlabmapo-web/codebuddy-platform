# Restore production Prometheus on Lightsail

**Date:** 2026-12-02 (Asia/Seoul)

**Status:** Implemented in the repository. Production cutover and load qualification remain separate operations.

## Decision

Restore current metrics and alert evaluation by starting the existing Prometheus service on a **new, empty metrics volume**. Detach and preserve the old volume unchanged. Reduce the container metrics collected at each scrape, add a readiness check, and keep Prometheus within its existing 384 MiB and 0.35 vCPU limits. Do not restart the application, Redis, graders, exporters, Grafana, or Alertmanager.

Recovering useful historical metrics is separate work. Restoring visibility for operators does not require rewriting the old store, and a healthy collector does not by itself qualify the host for 300 concurrent users.

## Evidence and scope

| Read-only check | Result |
| --- | --- |
| Prometheus readiness | `/-/ready` returned HTTP 503. Logs showed successive starts, WAL replay, and a new start before the previous replay completed. Docker recorded an OOM event and a restart. |
| Restart counter on December 2 | 43,848 at 14:44:00 KST and 43,854 at 14:51:40 KST. The counter is cumulative. The increase confirms the loop was still active. |
| Time-series storage | The live data mount is `cove-production_prometheus_data`. The WAL directory reported about 99 MiB on disk and 43,857 top-level files in separate observations. File count and replay work are not the same thing as allocated disk space. |
| Host resource envelope | 4 vCPU, about 15.4 GiB of usable RAM, no swap, and about 99 GiB free on the root filesystem. The running main Compose project had **15.23 GiB in summed container limits**. That is a ceiling, not actual usage, and excludes containers in other projects. |
| Application health | Studio, API readiness, and native grader readiness each returned HTTP 200. The API and Studio containers had no restarts since the Dec 1 rollout. Restoring metrics is not an application incident rollback. |
| Scrapes today | Live Prometheus has the base config and alert rules mounted. It does not have the optional judge or Turtle scrape overlays mounted. |

The evidence supports **OOM during TSDB startup/replay as the immediate failure**. It does not establish what started the loop, whether any blocks are corrupt, or how much history can be recovered. We will bound ingestion as prevention, not assume cAdvisor caused the incident. [Prometheus storage and recovery guidance](https://prometheus.io/docs/prometheus/latest/storage/)

**In scope:** Prometheus storage, scrape cardinality, readiness, alert visibility, and verification on the current host. **Out of scope:** application changes, a Prometheus version upgrade, resizing Lightsail, private target exposure, native queue changes, historical data deletion, and generating synthetic production traffic.

## Alternatives considered

| Option | Decision |
| --- | --- |
| New bounded store, incident volume preserved | **Recommended.** Restores new samples without replaying the backlog. Old history will not appear in the live dashboard unless recovered separately. |
| Raise memory and replay the existing store in place | Not the first step. Startup may still fail, and raising the cap increases a shared host's worst-case memory exposure. Consider replay only on a verified copy and without competition from the live stack. |
| Delete or truncate the current WAL | Reject. It may destroy recent metrics and evidence, and it does not address recurrence. Do not run a volume prune or change the old store to make recovery proceed. |

## Deployment design

### Store and resource limits

- In [`deploy/compose.production.yml`](../../../deploy/compose.production.yml), mount a new project-scoped volume `prometheus_recovery_v1` at `/prometheus` for the existing `prometheus` service. Its production name is `cove-production_prometheus_recovery_v1`. Keep the definition and on-disk data of the previous `prometheus_data` volume. Before cutover, verify the recovery volume is not the old volume and is empty. If it already contains data from an attempted cutover, stop and identify it before reuse.
- Keep image `prom/prometheus:v3.5.0`, service alias `prometheus`, the private `monitoring` network, existing Grafana datasource UID, and Alertmanager wiring. Keep 384 MiB memory and 0.35 vCPU. Do not add public ports or change existing credentials.
- Keep `--storage.tsdb.retention.time=15d`. Add `--storage.tsdb.retention.size=2GB` within an initial 3 GiB operational budget for the new store. Check allocated disk usage independently. The size setting can expire blocks sooner than 15 days, and it cannot hard-cap the WAL, head chunks, or compaction overhead. Do not auto-delete data when the operational budget is crossed. [Prometheus storage retention](https://prometheus.io/docs/prometheus/latest/storage/) · [Retention flag in v3.5.0](https://github.com/prometheus/prometheus/blob/v3.5.0/cmd/prometheus/main.go)
- Add an in-container Docker readiness check against `http://127.0.0.1:9090/-/ready` with a 3-second timeout, a 15-second interval, a 60-second start period, and three retries. A running process or `/-/healthy` response is insufficient. Docker health status is a signal, not an instruction to restart the service. [Prometheus readiness endpoint](https://prometheus.io/docs/prometheus/latest/management_api/)

### Keep the metrics we use

- In [`deploy/monitoring/prometheus.yml`](../../../deploy/monitoring/prometheus.yml), keep the base Prometheus, Caddy, and node-exporter targets on the existing 15-second schedule. Scrape cAdvisor every 30 seconds. Initially retain `container_cpu_usage_seconds_total`, `container_memory_working_set_bytes`, and `container_last_seen` for cAdvisor, the families used by the checked-in host dashboard and alerts. Preserve the labels these queries use. Verify the actual collector emits the named workload series before pruning anything further. Bound the cAdvisor scrape with a 5,000-sample limit and verify normal scrapes sit below it. Do not accept a target marked down because the limit is too low.
- Preserve the optional scrape configuration mechanism and validate both overlays with local fixture credentials. Do not enable new targets in production as part of this repair. Where an optional target is not installed, report its metrics as **unavailable**, never zero. The native grading path must be measured separately during the eventual load test. The legacy judge dashboard alone does not measure native queue delay.
- Review the host dashboard and alerts against the pruned metrics. Verify host CPU, memory, disk, per-container CPU and memory, Caddy traffic, 5xx rates and latency buckets, and target freshness. If a required series is absent, restore that specific family or correct its query before declaring recovery.

### Detect this failure without Prometheus

Add a bounded host-side check using the existing operations service identity and private Alertmanager route. Probe readiness and compare Docker restart counts every 60 seconds. Notify the existing operations receiver after three consecutive failed readiness checks or two or more new restarts within ten minutes. Use the same `PrometheusCollectorUnavailable` alert identity across polls so delivery is deduplicated. Refresh a firing alert while the condition persists. Confirm three consecutive healthy checks with no new restart before resolving, and retry resolution as required by the receiver. The Docker counter is scoped to the container ID, so record a new baseline on replacement. Log probe and delivery failures locally. No public port, new Docker access, or forced restart is needed. Prove failure and recovery delivery against an isolated receiver before relying on it. This check detects a collector outage, not a total host or Alertmanager outage. [Alertmanager alerts API](https://prometheus.io/docs/alerting/latest/alerts_api/)

## Verification and cutover

1. **Rehearse off production.** Use the pinned image and a disposable or sanitized metrics store. Run the existing `deploy/scripts/validate-local.sh`, Prometheus configuration and rules validation, and a resolved Compose diff. Check that the base memory-budget validation still passes and that live service limits would not increase. Test the retained dashboard queries, wait for a successful head compaction, restart the *isolated* collector, and prove it can replay its own WAL and resume scraping. Exercise the independent alert with an isolated receiver. Use no application database or production credentials.
2. **Record the live baseline before cutover.** Capture Prometheus image, restart count, mounts, scrape config versions, and application container IDs and start times. Record current availability, recent Caddy 5xx rates, host headroom, and the expected target list. Preserve the old mount detached and unchanged. Any archive or historical replay must read a copy and verify its identity before use.
3. **Apply only the monitoring service change.** Install the validated monitoring files and production Compose change so a later normal deploy will retain the fix. Use the existing Compose project and profiles, and a targeted `up -d --no-deps prometheus`. Do not run the application release script, broad `up`, migrations, or any command that removes a volume. Confirm only the Prometheus container ID changed. Use an authorized operations window and one active change operator.
4. **Verify immediately.** Require HTTP 200 from `/-/ready` within two minutes and for five consecutive 15-second probes, no new Docker restarts or OOM events, and successful scrapes for all expected targets. Run the public Studio/login and API readiness smokes, confirm native grader readiness, and query recent Grafana data and alert rules. Record the first fresh sample time. An empty historical panel is expected until new samples accumulate and is not permission to reattach the incident store. The cutover passes only if app, Redis, and grader container IDs and start times are unchanged.
5. **Confirm stability before load qualification.** Observe for at least 24 hours including a normal teaching window. Require zero unexpected collector restarts, OOM kills, or TSDB compaction errors, at least one successful head compaction, no required target missing samples for more than two of its scrape intervals, and memory usage below 80% of the 384 MiB limit during observed scrapes and compaction. The store must stay within its 3 GiB operational budget. Record the resource peaks, current metrics coverage, and test results. Investigate a failing gate before changing the cap or scheduling a load test.

## Stop and rollback

- Stop the attempted cutover if the new collector misses readiness after two minutes, OOMs, loops, drops expected telemetry, or produces new app health failures. Stop it immediately if host available memory drops below 10%, root disk free space drops below 15%, or the app fails two consecutive public probes. If Caddy 5xx exceeds 1% for five minutes and rises over the recent baseline, stop and investigate rather than continuing rollout.
- Stop **only Prometheus** on a failed first cutover. Preserve both volumes and save logs, OOM events, mount identity, and the configuration diff. Do not attach the old failing data to restart the loop. Verify the app immediately and use public health checks, Caddy log aggregates, and host/Docker readings while metrics are unavailable. For a later change after successful recovery, revert only Prometheus to its last validated configuration while keeping its approved healthy volume.
- Leave the incident volume detached and unmodified. If historical recovery is later approved, inspect a verified copy outside production. Establish actual coverage first, avoid overlapping active blocks, and document gaps. Never make history restoration a dependency of collecting new metrics.

## Follow-up capacity test

The recovery is complete when the acceptance checks pass. It is **not** a 300-user certificate. Make the load qualification a separate approved exercise with a representative staging instance, separate fixture accounts and data, and matching runtime settings. Ramp 50 → 100 → 200 → 300 for classroom login, lesson navigation, and live teacher monitoring. Exercise submission bursts separately and report native grading queue wait and visible result latency, not only HTTP throughput. Track CPU burst capacity, application errors, database load, and socket continuity during a sustained class-length soak before recommending a production capacity limit. No deployment or load test is executed by this spec.
