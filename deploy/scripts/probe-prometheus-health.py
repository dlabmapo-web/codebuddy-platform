#!/usr/bin/env python3
"""One host-side check. Only inspect the collector and use the private alert route."""

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time


RESTART_WINDOW_SECONDS = 600
MAX_POLL_GAP_SECONDS = 150
ALERT_LEASE_SECONDS = 300
RESOLUTION_RETRY_SECONDS = 300
LABELS = {
    "alertname": "PrometheusCollectorUnavailable",
    "job": "prometheus",
    "severity": "critical",
}


@dataclass(frozen=True)
class Sample:
    container_id: str | None
    restart_count: int
    ready: bool


@dataclass
class History:
    container_id: str | None = None
    restart_count: int = 0
    restart_events: list[tuple[int, int]] = field(default_factory=list)
    failures: int = 0
    successes: int = 0
    last_poll: int | None = None
    starts_at: int | None = None
    resolved_at: int | None = None
    resolution_sent: bool = False

    @property
    def firing(self):
        return self.starts_at is not None and self.resolved_at is None

    def observe(self, sample: Sample, now: int):
        if self.last_poll is not None and not 0 <= now - self.last_poll <= MAX_POLL_GAP_SECONDS:
            self.failures = self.successes = 0
        self.last_poll = now
        self.restart_events = [
            (stamp, count) for stamp, count in self.restart_events
            if 0 <= now - stamp < RESTART_WINDOW_SECONDS
        ]

        delta = 0
        if sample.container_id is not None:
            if sample.container_id != self.container_id or sample.restart_count < self.restart_count:
                # A replaced container has a new counter. Don't count its initial value.
                self.restart_events.clear()
                self.successes = 0
            else:
                delta = sample.restart_count - self.restart_count
                if delta:
                    self.restart_events.append((now, delta))
            self.container_id = sample.container_id
            self.restart_count = sample.restart_count

        self.failures = 0 if sample.ready else min(3, self.failures + 1)
        self.successes = min(3, self.successes + 1) if sample.ready and not delta else 0
        if self.firing:
            if self.successes >= 3:
                self.resolved_at = now
                self.resolution_sent = False
                self.restart_events.clear()  # The resolved incident is no longer a new burst.
        elif self.failures >= 3 or sum(count for _, count in self.restart_events) >= 2:
            self.starts_at = now
            self.resolved_at = None
            self.resolution_sent = False

    def alert(self, now: int):
        if self.starts_at is None:
            return None
        if self.resolved_at is not None and self.resolution_sent and now >= self.resolved_at + RESOLUTION_RETRY_SECONDS:
            return None
        ends_at = self.resolved_at if self.resolved_at is not None else now + ALERT_LEASE_SECONDS

        def timestamp(epoch):
            return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="seconds")

        return {
            "labels": LABELS,
            "annotations": {
                "summary": "Cove Prometheus is unavailable or restarting",
                "description": "The host-side check detected failed readiness or repeated container restarts.",
            },
            "startsAt": timestamp(self.starts_at),
            "endsAt": timestamp(ends_at),
        }


class DockerProbe:
    def __init__(self, prometheus="cove-production-prometheus-1", alertmanager="cove-production-alertmanager-1"):
        self.prometheus = prometheus
        self.alertmanager = alertmanager

    @staticmethod
    def run(*args):
        try:
            return subprocess.run(
                ["docker", *args], capture_output=True, text=True, timeout=6, check=False,
            )
        except (OSError, subprocess.TimeoutExpired) as error:
            logging.warning("Docker monitoring command could not complete (%s)", type(error).__name__)
            return None

    def sample(self):
        inspected = self.run(
            "inspect", "--type", "container", "--format", "{{.Id}} {{.RestartCount}} {{.State.Running}}",
            self.prometheus,
        )
        result = re.fullmatch(r"([0-9a-f]{64}) ([0-9]+) (true|false)", inspected.stdout.strip()) if (
            inspected is not None and inspected.returncode == 0
        ) else None
        if result is None:
            logging.warning("Could not inspect the Prometheus container")
            return Sample(None, 0, False)
        container_id, restarts, running = result.groups()
        ready = self.run(
            "exec", "--user", "65534:65534", container_id, "wget", "-q", "-T", "3", "-O", "/dev/null",
            "http://127.0.0.1:9090/-/ready",
        ) if running == "true" else None
        return Sample(container_id, int(restarts), ready is not None and ready.returncode == 0)

    def send(self, alert):
        result = self.run(
            "exec", "--user", "65534:65534", self.alertmanager, "wget", "-q", "-T", "3", "-O", "/dev/null",
            "--header", "Content-Type: application/json", "--post-data", json.dumps([alert]),
            "http://127.0.0.1:9093/api/v2/alerts",
        )
        return result is not None and result.returncode == 0


def save_state(path: Path, history: History):
    # Preserve the previous state if the service stops midway through writing.
    fd, name = tempfile.mkstemp(dir=path.parent)
    temporary = Path(name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(asdict(history), stream)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def check(path: Path, docker: DockerProbe, now: int):
    try:
        history = History(**json.loads(path.read_text(encoding="utf-8")))
    except FileNotFoundError:
        history = History()
    except (ValueError, TypeError):
        logging.warning("Prometheus check state could not be decoded. Starting a new baseline")
        history = History()

    sample = docker.sample()
    previously_firing = history.firing
    history.observe(sample, now)
    save_state(path, history)
    if not sample.ready:
        logging.warning("Prometheus readiness failed (%s consecutive)", history.failures)
    if history.firing != previously_firing:
        logging.info("Prometheus collector alert %s", "firing" if history.firing else "resolved")

    alert = history.alert(now)
    if alert is not None:
        if not docker.send(alert):
            logging.warning("Private Alertmanager delivery failed. Will retry")
            return 1
        if history.resolved_at is not None and not history.resolution_sent:
            history.resolution_sent = True
            save_state(path, history)
    return 0


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    state_dir = os.environ.get("STATE_DIRECTORY")
    if not state_dir:
        raise SystemExit("Run via cove-prometheus-health.service so state belongs to the deployment user")
    raise SystemExit(check(Path(state_dir) / "state.json", DockerProbe(), int(time.time())))
