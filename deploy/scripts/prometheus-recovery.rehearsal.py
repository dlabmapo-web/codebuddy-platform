"""Exercise the monitoring cutover using disposable local Docker fixtures only."""

import copy
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlencode
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[1]
FIXTURE = r'''
const http = require('node:http');
const fs = require('node:fs');
fs.chownSync('/old', 65534, 65534);
fs.writeFileSync('/old/incident-sentinel', 'preserved metrics');
fs.writeFileSync('/campus/campus-sentinel', 'preserved classroom work');
const received = [];
let ticks = 0;
const exported = {
  2019: () => [
    'caddy_http_requests_total ' + (++ticks),
    'caddy_http_request_errors_total 0',
    'caddy_http_request_duration_seconds_bucket{le="+Inf"} ' + ticks,
  ],
  9100: () => [
    'node_cpu_seconds_total{mode="idle",cpu="0"} ' + (++ticks),
    'node_memory_MemAvailable_bytes 500', 'node_memory_MemTotal_bytes 1000',
    'node_filesystem_avail_bytes{mountpoint="/"} 500',
    'node_filesystem_size_bytes{mountpoint="/"} 1000',
  ],
  8080: () => [
    'container_cpu_usage_seconds_total{name="cove-production-api-1"} ' + (++ticks),
    'container_memory_working_set_bytes{name="cove-production-api-1"} 50',
    'container_last_seen{name="cove-production-api-1"} ' + Math.floor(Date.now() / 1000),
    ...Array.from({length: 5010}, (_, i) => `discard_fixture_metric{id="${i}"} 1`),
  ],
};
for (const port of [2019, 8080, 9100]) http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.end(exported[port]().join('\n') + '\n');
}).listen(port, '0.0.0.0');
http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/alerts') {
    let data = '';
    req.on('data', c => data += c);
    req.on('end', () => {received.push(JSON.parse(data)); res.end('ok');});
  } else if (req.url === '/events') res.end(JSON.stringify(received));
  else res.end('fixture app ready');
}).listen(8111, '0.0.0.0');
'''


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, check=True, timeout=60).stdout.strip()


def eventually(action, description, seconds=90):
    deadline = time.monotonic() + seconds
    last = None
    while time.monotonic() < deadline:
        try:
            if result := action():
                return result
        except (subprocess.CalledProcessError, ValueError, KeyError) as error:
            last = error
        time.sleep(1)
    raise AssertionError(f"Timed out waiting for {description}") from last


def rehearse(directory):
    # An explicit remote Docker endpoint is never a valid rehearsal destination.
    endpoint = os.environ.get("DOCKER_HOST") or run("docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    if not endpoint.startswith("unix://"):
        raise RuntimeError("The rehearsal requires a local Docker socket")
    if run("docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=cove-production"):
        raise RuntimeError("Refusing to rehearse on a Docker host with the production project")

    project = "cove-prometheus-test-" + uuid4().hex[:12]
    temp = Path(directory)
    local_env = temp / "deployment.env"
    shutil.copy(ROOT / "deployment.env.example", local_env)
    (temp / "secrets").mkdir()
    for example in (ROOT / "secrets").glob("*.example"):
        shutil.copy(example, temp / "secrets" / example.stem)
    shutil.copy(ROOT / "compose.production.yml", temp)
    compose_base = ("docker", "compose", "--project-name", project, "--project-directory", directory, "--env-file", str(local_env))
    resolved = json.loads(run(*compose_base, "-f", str(temp / "compose.production.yml"), "config", "--format", "json"))
    original = resolved['services']['prometheus']
    assert [v['source'] for v in original['volumes'] if v['target'] == '/prometheus'] == ['prometheus_recovery_v1']
    assert not original.get('ports') and set(original['networks']) == {'monitoring'}
    assert resolved['volumes']['prometheus_recovery_v1']['name'] == f'{project}_prometheus_recovery_v1'

    fixture_file = temp / "fixture.cjs"
    fixture_file.write_text(FIXTURE)
    alerts = temp / "fixture-alertmanager.yml"
    alerts.write_text('''route:
  receiver: fixture
  group_wait: 0s
  group_interval: 1s
  repeat_interval: 5m
receivers:
  - name: fixture
    webhook_configs:
      - url: http://fixture:8111/alerts
        send_resolved: true
''')
    compose_file = temp / "compose.rehearsal.json"
    compose = (*compose_base, "-f", str(compose_file))
    prom = {k: original[k] for k in (
        'image', 'command', 'restart', 'user', 'security_opt', 'read_only', 'healthcheck', 'mem_limit', 'cpus', 'pids_limit',
    )}
    assert int(prom['mem_limit']) == 384 * 1024**2 and float(prom['cpus']) == .35
    # Shorten only the TSDB windows for this rehearsal; keep the real scrape schedule.
    prom['command'] = [*prom['command'], '--storage.tsdb.min-block-duration=30s', '--storage.tsdb.max-block-duration=30s']
    prom['networks'] = ['monitoring']
    prom['volumes'] = [
        f'{ROOT}/monitoring/prometheus.yml:/etc/prometheus/prometheus.yml:ro',
        f'{ROOT}/monitoring/alerts.yml:/etc/prometheus/alerts.yml:ro',
        'prometheus_recovery_v1:/prometheus',
    ]
    candidate = {
        'services': {
            'prometheus': prom,
            'alertmanager': {
                'image': 'prom/alertmanager:v0.28.1', 'networks': ['monitoring'],
                'command': ['--config.file=/etc/alertmanager/alertmanager.yml', '--cluster.listen-address='],
                'volumes': [f'{alerts}:/etc/alertmanager/alertmanager.yml:ro'],
            },
            'fixture': {
                'image': 'node:20.10.0', 'command': ['node', '/fixture.cjs'],
                'networks': {'monitoring': {'aliases': ['caddy', 'node-exporter', 'cadvisor']}},
                'volumes': [f'{fixture_file}:/fixture.cjs:ro', 'prometheus_data:/old', 'campus_fixture:/campus'],
            },
        },
        'networks': {'monitoring': {'internal': True}},
        'volumes': {'prometheus_data': {}, 'prometheus_recovery_v1': {}, 'campus_fixture': {}},
    }
    before = copy.deepcopy(candidate)
    before['services']['prometheus']['volumes'][-1] = 'prometheus_data:/prometheus'
    compose_file.write_text(json.dumps(before))

    spec = importlib.util.spec_from_file_location('cove_rehearsal_probe', ROOT / 'scripts/probe-prometheus-health.py')
    probe = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = probe
    spec.loader.exec_module(probe)
    docker = probe.DockerProbe(f'{project}-prometheus-1', f'{project}-alertmanager-1')

    def service_id(name):
        return run(*compose, 'ps', '-q', name)

    def query(expr, at=None):
        params = {'query': expr}
        if at is not None:
            params['time'] = at
        url = 'http://127.0.0.1:9090/api/v1/query?' + urlencode(params)
        response = run(*compose, 'exec', '-T', 'prometheus', 'wget', '-qO-', url)
        return json.loads(response)['data']['result']

    def find_event(phase):
        response = run(*compose, 'exec', '-T', 'alertmanager', 'wget', '-qO-', 'http://fixture:8111/events')
        return any(e['status'] == phase and any(a['labels'] == probe.LABELS for a in e['alerts']) for e in json.loads(response))

    try:
        run(*compose, 'up', '-d', 'fixture', 'alertmanager')
        eventually(lambda: run(*compose, 'exec', '-T', 'fixture', 'cat', '/old/incident-sentinel'), 'fixture data')
        run(*compose, 'up', '-d', '--no-deps', 'prometheus')
        eventually(lambda: docker.sample().ready, 'the initial collector')
        unchanged = {name: service_id(name) for name in ('alertmanager', 'fixture')}
        old_id = service_id('prometheus')
        assert all(unchanged.values()) and old_id
        assert run(*compose, 'exec', '-T', 'fixture', 'cat', '/old/incident-sentinel') == 'preserved metrics'
        run(*compose, 'stop', 'prometheus')
        now = int(time.time())
        state = temp / 'health.json'
        for poll in (now - 240, now - 180, now - 120):
            assert probe.check(state, docker, poll) == 0
        eventually(lambda: find_event('firing'), 'the isolated firing notification', seconds=30)
        print('Private Alertmanager delivered the alert while Prometheus was stopped', flush=True)

        compose_file.write_text(json.dumps(candidate))
        run(*compose, 'up', '-d', '--no-deps', 'prometheus')
        eventually(lambda: docker.sample().ready, 'the replacement collector')
        assert service_id('prometheus') != old_id
        assert {name: service_id(name) for name in unchanged} == unchanged
        assert run(*compose, 'exec', '-T', 'fixture', 'cat', '/old/incident-sentinel') == 'preserved metrics'
        assert run(*compose, 'exec', '-T', 'fixture', 'cat', '/campus/campus-sentinel') == 'preserved classroom work'
        assert run('docker', 'inspect', '--format', '{{range .Mounts}}{{if eq .Destination "/prometheus"}}{{.Name}}{{end}}{{end}}',
                   service_id('prometheus')) == f'{project}_prometheus_recovery_v1'
        print('Targeted cutover kept both independent services up and both fixture datasets intact', flush=True)

        for poll in (now - 60, now, int(time.time())):
            assert probe.check(state, docker, poll) == 0
        eventually(lambda: find_event('resolved'), 'the isolated resolved notification', seconds=30)
        expected = ('prometheus', 'caddy', 'node', 'containers')
        eventually(lambda: {m['metric']['job'] for m in query('up == 1')} == set(expected), 'all four scrape targets')
        for expr in ('container_cpu_usage_seconds_total', 'container_memory_working_set_bytes', 'container_last_seen',
                     'node_memory_MemAvailable_bytes', 'node_filesystem_avail_bytes', 'caddy_http_request_duration_seconds_bucket'):
            assert query(expr), expr
        assert not query('discard_fixture_metric')
        print('Kept the dashboard families, discarded 5,010 unused series, and received the resolved notification', flush=True)

        eventually(lambda: query('prometheus_tsdb_compactions_total > 0'), 'successful accelerated head compaction', seconds=160)
        as_of = time.time()
        saved = query('container_last_seen', as_of)
        assert saved
        run(*compose, 'restart', 'prometheus')
        eventually(lambda: docker.sample().ready, 'readiness after WAL replay')
        assert query('container_last_seen', as_of) == saved, 'the pre-restart sample must survive WAL replay'
        assert docker.sample().restart_count == 0, 'no automatic restarts are expected'
        assert {name: service_id(name) for name in unchanged} == unchanged
        print('Compaction and WAL replay passed with the production resource limits', flush=True)
    finally:
        # The randomized, project-scoped fixture is the only project addressed here.
        run(*compose, 'down', '--volumes')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='cove-prometheus-rehearsal-') as directory:
        rehearse(directory)
