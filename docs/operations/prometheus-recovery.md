# Prometheus-only recovery runbook

Use this runbook with the [recovery design](../superpowers/specs/2026-12-02-prometheus-production-recovery-design.md). This changes metrics collection only. Prometheus does not store campus accounts, lessons, student work, or grades. Do not restart or update the Studio, API, Redis, or grading services. The live dashboard starts collecting from the new volume and will not show old metrics unless separately recovered.

## Rehearse off production

Use Docker on a machine that is not running the production project.

```bash
bash deploy/scripts/validate-local.sh
python3 -B deploy/scripts/probe-prometheus-health.test.py
python3 -B deploy/scripts/prometheus-recovery.rehearsal.py
```

The rehearsal uses a private Docker network and randomly named, disposable volumes. It starts the pinned Prometheus and Alertmanager images with fixture exporters and a local webhook receiver. It checks private alert delivery while Prometheus is stopped, then verifies that a targeted cutover preserves the old metrics marker, the separate campus-data marker and the other containers. It also verifies retained metrics, Alertmanager resolution, head compaction and WAL replay. Only TSDB block timing and watchdog clock inputs are accelerated. No production service or credential is used.

## Prepare an authorized cutover window

1. Confirm the operations window. Coordinate with release operators so no production release is in progress or queued. Do not publish a `v2.*.*` tag containing the fix before the targeted cutover. The tag workflow synchronizes deployment files before acquiring the host lock and performs a full app release. Use the production deployment identity and the same lock as `deploy.sh`. From one host shell in `/opt/cove`, acquire `flock -n` on `state/deploy.lock` and keep it held throughout the cutover and immediate verification.
2. Record the image and identity of the existing Prometheus container, its volume, the public health baseline, recent Caddy 5xx rates, free memory and disk, and the IDs and start times of the remaining containers. The old volume should be `cove-production_prometheus_data`. Check there is no existing recovery volume, or stop and identify any existing data before reuse. Do not clear either volume.
3. Stage a diff against the **installed** production Compose and scrape configuration. Preserve the installed deployment environment and any enabled overlays. The intended Compose changes are limited to the Prometheus mount, retention setting and readiness check, with the original volume still defined. Add the scrape change and watchdog files. Run `promtool` with the pinned image and `compose config --quiet`. Check the resolved diff privately with owner-only permissions because Compose expansion can include secrets. The installed and candidate app, Redis, grader, network and port settings must match.

## Switch and verify only Prometheus

With the lock held, use Cove's Compose helper so the installed project and profiles are preserved. Run this only after the above checks and after installing the validated files.

```bash
source /opt/cove/scripts/common.sh
compose up -d --no-deps --pull never prometheus
```

Do not use `deploy.sh`, a broad `up`, `--remove-orphans`, a volume prune or an application rollback. Confirm the new mount is `cove-production_prometheus_recovery_v1`, the old volume still exists, and the Prometheus container is the only one replaced. Verify `/-/ready` within two minutes and for five consecutive 15-second probes. Check base targets, current Grafana data and alert rules, plus public Studio and API health and native grader readiness. Record the first fresh sample with its timestamp. Compare other container IDs and start times against the baseline.

After the collector passes, an operator with existing host admin access can install only the watchdog units using `install-systemd.sh DEPLOY_USER --prometheus-health-only`. This leaves backup and restore timers unchanged. Confirm the unit can inspect the collector through the existing Docker access, and view its journal without forcing a production alert. The watchdog uses the private Alertmanager API and the existing receiver. No new public route or recipient is required. The normal application release checks surface collector readiness as a warning so a metrics failure does not trigger an application rollback.

## Stop criteria and follow-up

- If collection does not recover within two minutes, loops, is killed for memory, or disrupts the app, run `compose stop prometheus` only. Preserve both volumes and the logs. Recheck the app and use Caddy log aggregates and host counters for temporary visibility. Do not reattach the old store as a rollback. Follow the disk, RAM, telemetry and error stop thresholds in the design.
- If the watchdog is the only failing component, investigate its local journal. If needed, stop only `cove-prometheus-health.timer` pending repair. Do not restart the app or Alertmanager to clear a probe failure.
- Observe the repaired collector for 24 hours including a teaching window before relying on it for a capacity test. Check restart and OOM counters, scrape freshness, compaction, disk usage and memory headroom. Optional judge and Turtle scrape targets are not enabled by this repair. Qualify the 300-user workload separately.
