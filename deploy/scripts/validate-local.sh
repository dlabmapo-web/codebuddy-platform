#!/usr/bin/env bash

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"

require_command docker
require_command python3

validation_root="$(mktemp -d)"
validation_project="cove-validation-$$"

validation_compose() {
  docker compose \
    --project-name "$validation_project" \
    --project-directory "$validation_root" \
    --env-file "$validation_root/deployment.env" \
    -f "$validation_root/compose.production.yml" \
    "$@"
}

cleanup() {
  if [[ -f "$validation_root/deployment.env" ]]; then
    validation_compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  fi
  [[ "$validation_root" == /tmp/* || "$validation_root" == /var/folders/* ]] \
    && rm -rf -- "$validation_root"
}
trap cleanup EXIT

cp -R "$deploy_root/." "$validation_root/"
cp "$validation_root/deployment.env.example" "$validation_root/deployment.env"
for example in "$validation_root"/secrets/*.example; do
  cp "$example" "${example%.example}"
done
chmod 600 "$validation_root"/deployment.env "$validation_root"/secrets/*

validation_sha="sha-0000000000000000000000000000000000000000"
python3 - "$validation_root/deployment.env" "$validation_sha" <<'PY'
import pathlib
import sys

path = pathlib.Path(sys.argv[1])
path.write_text(
    path.read_text()
    .replace("sha-replace", sys.argv[2])
    .replace("operator@example.com", "operations@coveedu.com")
)
PY

COVE_DEPLOY_ROOT="$validation_root" "$validation_root/scripts/render-monitoring-config.sh"
validation_compose config --quiet
validation_compose --profile gui --profile video config --quiet
validation_compose config --format json > "$validation_root/compose.resolved.json"
python3 - "$validation_root/compose.resolved.json" "$validation_project" "$validation_root/compose.production.yml" <<'PY'
import json, sys
from pathlib import Path
config = json.loads(Path(sys.argv[1]).read_text())
project = sys.argv[2]
prom = config['services']['prometheus']
assert prom['image'] == 'prom/prometheus:v3.5.0'
assert prom['read_only'] and not prom.get('ports') and set(prom['networks']) == {'monitoring'}
assert config['networks']['monitoring']['internal']
assert int(prom['mem_limit']) == 384 * 1024**2 and float(prom['cpus']) == .35
assert {'--storage.tsdb.retention.time=15d', '--storage.tsdb.retention.size=2GB'} <= set(prom['command'])
assert prom['healthcheck']['test'][-1] == 'http://127.0.0.1:9090/-/ready'
assert [v['source'] for v in prom['volumes'] if v['target'] == '/prometheus'] == ['prometheus_recovery_v1']
assert config['volumes']['prometheus_recovery_v1']['name'] == f'{project}_prometheus_recovery_v1', 'Never share a production volume with validation'
# Compose may omit unused volumes from its normalized output.
assert '  prometheus_data:' in Path(sys.argv[3]).read_text().splitlines()
print('Prometheus: project-scoped recovery volume, original volume preserved, unchanged quotas and private readiness')
PY
grader_json="$(validation_compose --profile native config --format json)"
python3 - "$grader_json" <<'PY'
import json, sys
services = json.loads(sys.argv[1])["services"]
judge, native, sandbox, prom, token = (services[name] for name in ("judge-worker", "native-grader", "judge-sandbox", "prometheus", "metrics-token"))
assert judge["environment"]["JUDGE_HEALTH_BIND"] == native["environment"]["NATIVE_HEALTH_BIND"] == "0.0.0.0"
assert judge["environment"]["JUDGE_METRICS_SECRET_FILE"] == native["environment"]["NATIVE_METRICS_SECRET_FILE"] == "/run/cove-metrics/graders"
for grader in (judge, native):
    assert not grader.get("ports") and set(grader["networks"]) == {"backend", "egress", "monitoring"}
    # Grading must start and run without its monitoring.
    assert not {"prometheus", "metrics-token"} & set(grader["depends_on"])
assert judge["environment"]["JUDGE_READINESS_GUARD"] == "false"
assert float(judge["cpus"]) == .75 and float(sandbox["cpus"]) == 1.5
assert not sandbox.get("ports") and sandbox["network_mode"] == "none"
assert not any("METRICS_SECRET" in name for name in sandbox["environment"])
readers = {name for name, service in services.items() for volume in service.get("volumes", []) if volume.get("source") == "metrics_token"}
assert readers == {"judge-worker", "native-grader", "prometheus", "metrics-token"}, readers
assert all(volume["read_only"] for service in (judge, native, prom) for volume in service["volumes"] if volume.get("source") == "metrics_token")
assert token["network_mode"] == "none" and token["cap_drop"] == ["ALL"] and token["read_only"] and not token.get("env_file")
print("Grader metrics: private monitoring network, one generated token, no ports, unchanged quotas")
PY
converter_json="$(validation_compose config --format json)"
python3 - "$converter_json" <<'PY'
import json, sys
services = json.loads(sys.argv[1])['services']
converter, api = services['pdf-converter'], services['api']
assert not converter.get('ports'), 'pdf-converter must not publish a port'
assert set(converter['networks']) == {'backend'}, 'pdf-converter stays on the internal network'
assert converter['read_only'] and float(converter['cpus']) <= .5
assert int(converter['mem_limit']) <= 768 * 1024 * 1024
assert '--libreoffice-auto-start=false' in converter['command']
assert api['environment']['PDF_CONVERTER_URL'] == 'http://pdf-converter:3000'
print('PDF converter: internal only, read-only, capped at half a CPU and 768 MB, idle until a deck arrives')
PY

printf '\nYOUTUBE_VIDEO_LESSONS_ENABLED=false\n' >> "$validation_root/secrets/api.env"
EMBEDDED_VIDEOS_ENABLED=true YOUTUBE_VIDEO_LESSONS_ENABLED=true validation_compose config --format json | python3 -c '
import json, sys
environment = json.load(sys.stdin)["services"]["api"]["environment"]
assert environment["YOUTUBE_VIDEO_LESSONS_ENABLED"] == "true"
assert environment["EMBEDDED_VIDEOS_ENABLED"] == "true"
print("YouTube authoring: approved release flag overrides the API secret-file fallback")
'
learning_json="$(validation_compose --profile gui --profile video config --format json)"
python3 - "$learning_json" <<'PY'
import json, sys
configuration = json.loads(sys.argv[1])
services = configuration["services"]
for name in ("api", "judge-worker"):
    if services[name]["environment"]["DLAB_OS_BASE_URL"] != "https://os.dlabcampus.com/v1":
        raise SystemExit(f"{name} must use the manifest's new DLAB origin")
broker = services["gui-service"]
if broker.get("ports") or broker.get("privileged"):
    raise SystemExit("GUI broker must have no public ports or privileged mode")
networks = broker["networks"]
if set(networks) != {"gui-control"} or not configuration["networks"]["gui-control"].get("internal"):
    raise SystemExit("GUI broker must use only the private control network")
if any(volume.get("target") == "/var/run/docker.sock" for volume in services["video-worker"].get("volumes", [])):
    raise SystemExit("Video worker must never have Docker access")
print("Optional learning profiles: private GUI control network and isolated video worker")
PY
arduino_json="$(validation_compose --profile arduino config --format json)"
python3 - "$arduino_json" "$validation_root/compose.resolved.json" <<'PY'
import json, sys
assert "arduino-worker" not in json.load(open(sys.argv[2]))["services"]
services = json.loads(sys.argv[1])["services"]
worker, api = services["arduino-worker"], services["api"]
assert worker["image"] == api["image"] and worker["user"] == "1001:1001"
assert worker["read_only"] and not worker.get("privileged") and not worker.get("ports")
assert worker["cap_drop"] == ["ALL"] and set(worker["networks"]) == {"backend", "egress"}
assert worker["environment"]["DOCKER_HOST"] == "unix:///run/arduino-engine/docker.sock"
mounts = {m["target"]: m for m in worker["volumes"]}
api_mounts = {m["target"]: m for m in api["volumes"]}
assert mounts["/run/arduino-engine"]["read_only"] and "/run/arduino-engine" not in api_mounts
assert not any("docker.sock" in m["source"] for m in [*mounts.values(), *api_mounts.values()])
store = worker["environment"]["ARDUINO_STORE"]
assert api["environment"]["ARDUINO_STORE"] == store
assert mounts[store]["source"] == api_mounts[store]["source"]
assert api_mounts[store]["read_only"] and not mounts[store].get("read_only")
print("Arduino worker isolation and private firmware mounts validated")
PY
native_json="$(validation_compose --profile native config --format json)"
python3 - "$native_json" <<'PY'
import json, sys
services = json.loads(sys.argv[1])["services"]
node, api = services["native-grader"], services["api"]
assert not node.get("ports") and not node.get("privileged") and node.get("network_mode") is None
assert set(node["networks"]) == {"backend", "egress", "monitoring"}
assert not any(v.get("target") == "/var/run/docker.sock" for v in node.get("volumes", []))
assert node["cap_drop"] == ["ALL"]
assert set(node["cap_add"]) == {"SYS_ADMIN", "SYS_PTRACE", "SETUID", "SETGID", "SYS_RESOURCE", "DAC_OVERRIDE", "CHOWN", "SETPCAP"}
assert "no-new-privileges:true" in node["security_opt"] and node["read_only"] and node["cgroup"] == "private"
# The launcher refuses an envelope that differs from its manifest sizing.
sizing = json.loads(node["environment"]["NATIVE_NODE_RESOURCES"])
assert float(node["cpus"]) == sizing["cpuSlots"]
assert int(node["mem_limit"]) == int(node["memswap_limit"]) == sizing["envelopeMemoryMb"] * 1024**2
assert int(node["pids_limit"]) == 256
# native-gcc stores: the artifact store is executable and exactly
# artifactStoreMb (the launcher refuses a larger one); staging is noexec and
# holds one maximum-size binary per slot.
mounts = {entry.split(":", 1)[0]: entry.split(":", 1)[1].split(",") for entry in node["tmpfs"]}
artifacts, staging = mounts["/var/lib/cove-native/artifacts"], mounts["/var/lib/cove-native/staging"]
assert "exec" in artifacts and "noexec" not in artifacts and {"nosuid", "nodev", "mode=0700"} <= set(artifacts)
assert f"size={sizing.get('artifactStoreMb', 256)}m" in artifacts
assert {"noexec", "nosuid", "nodev", "mode=0700", f"size={sizing['cpuSlots'] * 64}m"} <= set(staging)
assert sizing.get("artifactStoreMb", 256) < sizing["serviceOverheadMb"]
for name in ["native-grader", "api", "studio"]:
    assert services[name]["environment"]["JAVA_ALL_ACADEMIES_ENABLED"] == "false"
assert node["environment"]["NATIVE_JAIL_SESSIONS"] == "false"
assert not node["environment"]["JAVA_PILOT_ORGANIZATION_ID"]
assert not node["environment"]["JAVA_PILOT_ACADEMY_ID"]
assert not api["environment"]["JAVA_AUTHORING_ACADEMIES"]
assert not services["studio"]["environment"]["JAVA_AUTHORING_ACADEMIES"]
scope = json.loads(node["environment"]["NATIVE_ELIGIBILITY"])
assert all("JAVA" not in entry.get("languages", []) for entry in scope)
assert scope and all("materialId" not in entry for entry in scope)
# Every academy offers Python, C and C++; a course picks its language.
assert any(set(entry.get("languages", ["PYTHON"])) == {"PYTHON", "C", "CPP"} and "run" in entry["kinds"]
           and "organizationId" not in entry and "academyId" not in entry for entry in scope)
assert api["environment"]["NATIVE_GRADING_MANIFEST"] == "/run/cove-native-shared/manifest.json"
assert any(v["target"] == "/run/cove-native-shared" and v.get("read_only") for v in api["volumes"])
assert any(v["target"] == "/run/cove-native-shared" and not v.get("read_only") for v in node["volumes"])
print("Native node: no ports or Docker access, minimal capabilities, envelope matches its manifest")
PY

JAVA_ALL_ACADEMIES_ENABLED=true NATIVE_JAIL_SESSIONS=true validation_compose --profile native config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
for name in ["native-grader", "api", "studio"]:
    assert services[name]["environment"]["JAVA_ALL_ACADEMIES_ENABLED"] == "true"
assert services["native-grader"]["environment"]["NATIVE_JAIL_SESSIONS"] == "true"
print("Global Java switch reaches Studio, API and native grader; the session switch reaches the grader")
'

# The shared-VPS pilot must use the rootless socket, no published ports, and
# the same private control network as the API/Caddy, never course Docker.
TURTLE_TRIAL_BROKER_IMAGE="ghcr.io/dlabmapo-web/cove-gui-service@sha256:$(printf '0%.0s' {1..64})" \
TURTLE_TRIAL_DOCKER_SOCKET=/run/user/1001/cove-turtle/docker.sock \
TURTLE_TRIAL_DOCKER_UID=1001 TURTLE_TRIAL_DOCKER_GID=1001 \
TURTLE_TRIAL_CONTROL_NETWORK=cove-production_gui-control \
docker compose --project-directory "$validation_root" \
  -f "$validation_root/compose.turtle-trial-rootless.yml" config --format json | python3 -c '
import json, sys
config = json.load(sys.stdin)
broker = config["services"]["trial-broker"]
assert not broker.get("ports") and not broker.get("privileged")
assert broker["user"] == "1001:1001"
assert broker["environment"]["GUI_REQUIRE_ROOTLESS"] == "true"
assert broker["environment"]["GUI_TRIAL_ONLY"] == "true"
assert broker["environment"]["GUI_SESSION_CAPACITY"] == "1"
assert set(broker["networks"]) == {"gui-control"}
assert config["networks"]["gui-control"]["external"] is True
assert len(broker["volumes"]) == 1
assert broker["volumes"][0]["source"] == "/run/user/1001/cove-turtle/docker.sock"
assert broker["volumes"][0].get("bind", {}).get("create_host_path", False) is False
assert int(broker["mem_limit"]) == 256 * 1024**2 and int(broker["pids_limit"]) == 64
print("Public Turtle pilot: independent rootless socket, private network, bounded resources")
'

TURTLE_TRIAL_BROKER_IMAGE="ghcr.io/dlabmapo-web/cove-gui-service@sha256:$(printf '0%.0s' {1..64})" \
TURTLE_TRIAL_DOCKER_SOCKET=/run/user/1001/cove-turtle/docker.sock \
TURTLE_TRIAL_DOCKER_UID=1001 TURTLE_TRIAL_DOCKER_GID=1001 \
TURTLE_TRIAL_CONTROL_NETWORK=cove-production_gui-control \
TURTLE_TRIAL_ENVELOPE_DIRECTORY=/private/turtle-envelope TURTLE_METRICS_DIRECTORY=/private/turtle-metrics GUI_WARM_STANDBY=1 \
docker compose --project-directory "$validation_root" \
  -f "$validation_root/compose.turtle-trial-rootless.yml" \
  -f "$validation_root/compose.turtle-trial-warm.yml" config --format json | python3 -c '
import json, sys
broker = json.load(sys.stdin)["services"]["trial-broker"]
assert broker["environment"]["GUI_WARM_STANDBY"] == "1"
assert broker["environment"]["GUI_REQUIRE_ROOTLESS"] == "true"
assert broker["environment"]["GUI_SESSION_CAPACITY"] == "1"
assert not broker.get("ports")
assert len(broker["volumes"]) == 3
assert any(v["target"] == "/run/turtle-envelope" and v["read_only"] for v in broker["volumes"])
print("Warm trial: opt-in, private attestation, unchanged student capacity")
'
TURTLE_METRICS_CREDENTIAL_FILE=/private/turtle-token \
TURTLE_METRICS_DIRECTORY=/private/turtle-metrics \
docker compose --project-directory "$validation_root" --env-file "$validation_root/deployment.env" \
  -f "$validation_root/compose.production.yml" -f "$validation_root/compose.turtle-monitoring.yml" \
  config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
assert "trial-broker" not in services
prom = services["prometheus"]
assert set(prom["networks"]) == {"monitoring", "gui-control"}
assert any(v["target"] == "/run/secrets/turtle-metrics" and v["read_only"] for v in prom["volumes"])
node = services["node-exporter"]
assert "--collector.textfile.directory=/run/turtle-metrics" in node["command"]
assert not any(v["target"].endswith("docker.sock") for v in node["volumes"])
print("Turtle monitoring: separate main-project overlay, metrics-only token and textfiles")
'
python3 "$deploy_root/scripts/turtle-startup.test.py"
python3 "$deploy_root/scripts/language-floor.test.py"
python3 "$deploy_root/scripts/text-video-floor.test.py"

# The previous image's validator pins the Render origin. Restoring its older
# manifest must restore that origin too, even with the new Compose assets.
cp "$validation_root/deployment.env" "$validation_root/new-domain.env"
sed -e '/^DLAB_OS_BASE_URL=/d' -e '/^YOUTUBE_VIDEO_LESSONS_ENABLED=/d' -e '/^EMBEDDED_VIDEOS_ENABLED=/d' "$validation_root/new-domain.env" > "$validation_root/deployment.env"
validation_compose config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
for name in ("api", "judge-worker"):
    assert services[name]["environment"]["DLAB_OS_BASE_URL"] == "https://dlab-os.onrender.com/v1", name
assert services["api"]["environment"]["YOUTUBE_VIDEO_LESSONS_ENABLED"] == "false"
assert services["api"]["environment"]["EMBEDDED_VIDEOS_ENABLED"] == "false"
print("Older release manifest restores the legacy DLAB origin")
'
mv "$validation_root/new-domain.env" "$validation_root/deployment.env"

# Production runs on AWS Lightsail with 16 GB RAM (since 2026-11-06; the kernel
# reports about 15.6 GiB). Keep the sum of all always-on container limits at or
# below 12 GiB so Ubuntu, Docker, filesystem cache, and deployments retain
# roughly 3.5 GB of headroom. Raised from 9 GiB (written for the 12 GB Contabo
# VPS) when pdf-converter joined the stack. Profile-only operations containers are excluded by
# `docker compose config` unless their profile is explicitly enabled.
compose_json="$(validation_compose config --format json)"
python3 - "$compose_json" <<'PY'
import json
import sys

configuration = json.loads(sys.argv[1])
services = configuration.get("services", {})
limits = {
    name: service.get("mem_limit")
    for name, service in services.items()
    if service.get("mem_limit") is not None
}
missing = sorted(set(services) - set(limits))
if missing:
    raise SystemExit("services without memory limits: " + ", ".join(missing))

budget = 12 * 1024**3
allocated = sum(int(value) for value in limits.values())
if allocated > budget:
    raise SystemExit(
        f"always-on memory ceilings total {allocated / 1024**3:.2f} GiB; "
        "the 16 GB Lightsail budget is 12.00 GiB"
    )
print(f"Always-on memory ceiling: {allocated / 1024**3:.2f} GiB / 12.00 GiB")
PY

docker run --rm \
  -e ACME_EMAIL=operations@coveedu.com \
  -v "$validation_root/caddy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  caddy:2.10.0-alpine caddy validate --config /etc/caddy/Caddyfile

# The real token container, twice: the second run must keep the token. Then each
# reader opens its own copy, as its own user, and the judge cannot open the other.
validation_compose run --rm metrics-token
token_digest="$(validation_compose run --rm --entrypoint sha256sum metrics-token /token/prometheus /token/graders)"
validation_compose run --rm metrics-token
[[ "$token_digest" == "$(validation_compose run --rm --entrypoint sha256sum metrics-token /token/prometheus /token/graders)" ]]
docker run --rm --network none --user 1001:1001 -v "${validation_project}_metrics_token:/run/cove-metrics:ro" alpine:3.22.1 \
  sh -c '[ "$(wc -c < /run/cove-metrics/graders)" -eq 64 ] && [ ! -r /run/cove-metrics/prometheus ]'
# The native worker is root without capabilities: only the owner's bits help it.
docker run --rm --network none --user 0:0 --cap-drop ALL -v "${validation_project}_metrics_token:/run/cove-metrics:ro" alpine:3.22.1 \
  sh -c '[ "$(wc -c < /run/cove-metrics/graders)" -eq 64 ]'
printf 'Metrics token: made once, readable by each grader and by Prometheus\n'

# As Prometheus itself: its user must be able to read the token.
validation_compose run --rm --no-deps --entrypoint /bin/promtool prometheus \
  check config /etc/prometheus/prometheus.yml

mkdir -p "$validation_root/monitoring/optional"
cp "$validation_root/monitoring/turtle-scrape.yml" "$validation_root/monitoring/optional/turtle.yml"
printf '%s' fixture-only-metrics-credential-never-production > "$validation_root/metrics-token"
chmod 644 "$validation_root/metrics-token"
docker run --rm --entrypoint /bin/promtool \
  -v "$validation_root/monitoring:/etc/prometheus:ro" \
  -v "$validation_root/metrics-token:/run/secrets/turtle-metrics:ro" \
  -v "$validation_root/metrics-token:/run/cove-metrics/prometheus:ro" \
  prom/prometheus:v3.5.0 check config /etc/prometheus/prometheus.yml

docker run --rm --entrypoint /bin/promtool \
  -v "$validation_root/monitoring:/etc/prometheus:ro" \
  prom/prometheus:v3.5.0 test rules /etc/prometheus/alerts.test.yml

docker run --rm \
  --user 0:0 \
  --entrypoint /bin/amtool \
  -v "$validation_root/generated/alertmanager.yml:/etc/alertmanager/alertmanager.yml:ro" \
  prom/alertmanager:v0.28.1 \
  check-config /etc/alertmanager/alertmanager.yml

# Exercise the same protected-copy path used in production, then prove that the
# non-root Alertmanager user can read the resulting private configuration.
validation_compose run --rm alertmanager-config
validation_compose run --rm --no-deps \
  --entrypoint /bin/amtool \
  alertmanager \
  check-config /alertmanager/config/alertmanager.yml

python3 -m json.tool \
  "$validation_root/monitoring/grafana/dashboards/cove-host.json" >/dev/null
python3 -m json.tool \
  "$validation_root/monitoring/grafana/dashboards/turtle-startup.json" >/dev/null

for script in "$deploy_root"/scripts/*.sh; do
  bash -n "$script"
done
python3 - "$deploy_root/scripts/render-monitoring-config.py" <<'PY'
import pathlib
import sys

path = pathlib.Path(sys.argv[1])
compile(path.read_text(), str(path), "exec")
PY

printf 'Deployment configuration validation passed.\n'
