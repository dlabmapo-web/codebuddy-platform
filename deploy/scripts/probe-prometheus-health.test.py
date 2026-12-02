import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock


SCRIPTS = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("probe_prometheus_health", SCRIPTS / "probe-prometheus-health.py")
probe = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = probe
spec.loader.exec_module(probe)


class HealthHistory(unittest.TestCase):
    def test_fires_on_three_failures_refreshes_and_resolves_after_three_successes(self):
        history = probe.History()
        for now in (1000, 1060):
            history.observe(probe.Sample("old", 120, False), now)
            self.assertIsNone(history.alert(now))
        history.observe(probe.Sample("old", 120, False), 1120)
        firing = history.alert(1120)
        self.assertTrue(history.firing)
        self.assertEqual(firing['labels'], probe.LABELS)
        history.observe(probe.Sample("new", 0, True), 1180)
        refreshed = history.alert(1180)
        self.assertEqual(refreshed['startsAt'], firing['startsAt'])
        self.assertGreater(refreshed['endsAt'], firing['endsAt'])
        history.observe(probe.Sample("new", 0, True), 1240)
        self.assertTrue(history.firing)
        history.observe(probe.Sample("new", 0, True), 1300)
        self.assertFalse(history.firing)
        self.assertEqual(history.resolved_at, 1300)
        history.resolution_sent = True
        self.assertIsNotNone(history.alert(1599))
        self.assertIsNone(history.alert(1600))

    def test_restart_burst_fires_even_if_ready_at_each_sample(self):
        history = probe.History()
        history.observe(probe.Sample("old", 120, True), 1000)
        history.observe(probe.Sample("old", 121, True), 1060)
        self.assertFalse(history.firing)
        history.observe(probe.Sample("old", 122, True), 1120)
        self.assertTrue(history.firing)
        for now in (1180, 1240, 1300, 1360):
            history.observe(probe.Sample("old", 122, True), now)
        self.assertFalse(history.firing)

    def test_stale_events_and_replaced_counter_do_not_raise_alarm(self):
        history = probe.History()
        for now, name, count in [(1000, "old", 120), (1060, "old", 121), (1660, "old", 122), (1720, "new", 999)]:
            history.observe(probe.Sample(name, count, True), now)
            self.assertFalse(history.firing)

    def test_replacement_restarts_the_healthy_streak(self):
        history = probe.History()
        for now in (1000, 1060, 1120):
            history.observe(probe.Sample("old", 120, False), now)
        for now in (1180, 1240):
            history.observe(probe.Sample("old", 120, True), now)
        for now in (1300, 1360):
            history.observe(probe.Sample("new", 0, True), now)
            self.assertTrue(history.firing)
        history.observe(probe.Sample("new", 0, True), 1420)
        self.assertEqual(history.resolved_at, 1420)

    def test_delivery_is_retried_across_invocations_and_state_stays_private(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "state.json"
            docker = Mock()
            docker.sample.return_value = probe.Sample(None, 0, False)
            docker.send.return_value = False
            with self.assertLogs(level="WARNING"):
                self.assertEqual(probe.check(path, docker, 1000), 0)
                self.assertEqual(probe.check(path, docker, 1060), 0)
                self.assertEqual(probe.check(path, docker, 1120), 1)
            docker.send.return_value = True
            with self.assertLogs(level="WARNING"):
                self.assertEqual(probe.check(path, docker, 1180), 0)
            self.assertEqual(docker.send.call_count, 2)
            self.assertEqual(json.loads(path.read_text())['starts_at'], 1120)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)


class ScopedRelease(unittest.TestCase):
    def run_wait(self, unhealthy):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ('common.sh', 'wait-healthy.sh'):
                shutil.copy(SCRIPTS / name, root / name)
            (root / "deployment.env").write_text("")
            fake_docker = root / "docker"
            fake_docker.write_text('''#!/bin/bash
case "$*" in
  *' ps -q '*) printf '%s\\n' "${@: -1}" ;;
  inspect*) if [[ "${@: -1}" == "$UNHEALTHY" ]]; then
      printf 'running unhealthy\\n'
    else printf 'running healthy\\n'; fi ;;
  *' exec -T prometheus '*) exit 1 ;;
  *) exit 0 ;;
esac
''')
            fake_docker.chmod(0o700)
            env = dict(os.environ, COVE_DEPLOY_ROOT=str(root), HEALTH_TIMEOUT_SECONDS="5", UNHEALTHY=unhealthy,
                       PATH=str(root) + os.pathsep + os.environ['PATH'])
            return subprocess.run(["bash", str(root / "wait-healthy.sh")], env=env, capture_output=True, text=True)

    def test_prometheus_warning_does_not_fail_the_app_release(self):
        result = self.run_wait('prometheus')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Warning: Prometheus is not ready', result.stderr)

    def test_unhealthy_api_still_blocks_an_app_release(self):
        result = self.run_wait('api')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('api:unhealthy', result.stderr)


if __name__ == '__main__':
    unittest.main()
