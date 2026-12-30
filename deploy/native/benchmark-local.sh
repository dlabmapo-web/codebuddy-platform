#!/usr/bin/env bash
# Times one grader image with classes of synthetic students, on this computer.
#
#   benchmark-local.sh IMAGE NEW_OUTPUT_DIR [CLIENTS...]     (default: 1 10 20 30)
#
# Real jails, worker, queue and database, all in throwaway containers that share
# one private loopback network. It starts the clock at the submit call and stops
# it at the saved result, so it compares two images; it is not what a student
# sees in a browser (deploy/native/README.md). COVE_CLASS_BURSTS sets the bursts
# (default 5), and NATIVE_JAIL_SESSIONS=true gives each submission one jail. The
# node is sized for a Docker VM of 4 GB.
set -euo pipefail
bench_image="${1:?Grader image required}"; bench_out="${2:?New output directory required}"; shift 2
[ "$#" -gt 0 ] || set -- 1 10 20 30
bench_repo="$(cd "$(dirname "$0")/../.." && pwd)"
bench_endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
case "$bench_endpoint" in unix:///*) ;; *) echo 'Local Docker required' >&2; exit 2;; esac
docker() { command docker --host "$bench_endpoint" "$@"; }
bench_id="native-$(date +%s)-$$-$(openssl rand -hex 4)"
bench_pg="cove-$bench_id-pg"; bench_redis="cove-$bench_id-redis"; bench_node="cove-$bench_id-node"
mkdir -p "$(dirname "$bench_out")"; mkdir -m 700 "$bench_out"
cleanup() {
  docker logs "$bench_node" > "$bench_out/node.log" 2>&1 || true
  for bench_container in "$bench_node" "$bench_redis" "$bench_pg"; do
    if [ "$(docker inspect -f '{{index .Config.Labels "cove.native.qualification"}}' "$bench_container" 2>/dev/null || true)" = "$bench_id" ]; then docker rm -fv "$bench_container" >/dev/null; fi
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
label=(--label "cove.native.qualification=$bench_id")
bench_pg_id="$(docker run -d --name "$bench_pg" "${label[@]}" --memory 384m --cpus 1 --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=256m \
  -e POSTGRES_PASSWORD=native-fixture -e POSTGRES_DB=cove_native_test -p 127.0.0.1::5432 postgres:17-alpine)"
docker run -d --name "$bench_redis" "${label[@]}" --memory 128m --cpus .5 --network "container:$bench_pg" redis:7-alpine \
  redis-server --save '' --appendonly no --bind 127.0.0.1 --maxmemory 64mb --maxmemory-policy noeviction >/dev/null
bash "$bench_repo/deploy/native/prepare-fixture-db.sh" "$bench_pg_id" "$bench_id" > "$bench_out/migrations.log" 2>&1
docker exec "$bench_redis" redis-cli SET cove-native-qualification-owner "$bench_id" >/dev/null
# start-node.sh runs the fixture in the place of the worker: the fixture starts
# the same worker inside itself and adds the synthetic class.
cat > "$bench_out/entry.mjs" <<'JS'
import { readFileSync } from 'node:fs';
const [artifact, environment] = process.argv.slice(2);
const { DATABASE_URL, REDIS_URL, NATIVE_JAIL_SESSIONS = 'false' } = JSON.parse(readFileSync(environment, 'utf8'));
Object.assign(process.env, { DATABASE_URL, REDIS_URL, NATIVE_JAIL_SESSIONS, COVE_NATIVE_FIXTURE_ID: readFileSync('/run/fixture-id', 'utf8') });
process.argv.splice(2, 2, artifact, '/run/cove-native/config.json', '/run/cove-native/authority.json');
await import('/opt/cove/tools/application-fixture.mjs');
JS
printf '%s' "$bench_id" > "$bench_out/fixture-id"
chmod 644 "$bench_out/entry.mjs" "$bench_out/fixture-id"
docker run -d --name "$bench_node" "${label[@]}" --init --network "container:$bench_pg" --cgroupns=private --read-only \
  --security-opt no-new-privileges:true --security-opt apparmor=unconfined --security-opt seccomp=unconfined \
  --cap-drop ALL --cap-add SYS_ADMIN --cap-add SYS_PTRACE --cap-add SETUID --cap-add SETGID --cap-add SYS_RESOURCE --cap-add DAC_OVERRIDE --cap-add CHOWN --cap-add SETPCAP \
  --cpus 3 --memory 2880m --memory-swap 2880m --pids-limit 256 \
  -e "NATIVE_JAIL_SESSIONS=${NATIVE_JAIL_SESSIONS:-false}" \
  -e 'NATIVE_NODE_RESOURCES={"cpuSlots":3,"envelopeMemoryMb":2880,"serviceOverheadMb":896}' \
  -e 'DATABASE_URL=postgresql://postgres:native-fixture@127.0.0.1:5432/cove_native_test' -e 'REDIS_URL=redis://127.0.0.1:6379/0' \
  --tmpfs /run/cove-native:rw,nosuid,nodev,noexec,size=64m,mode=0700 --tmpfs /run/cove-native-shared:rw,nosuid,nodev,noexec,size=1m --tmpfs /tmp:rw,nosuid,nodev,noexec,size=64m \
  --tmpfs /var/lib/cove-native/artifacts:rw,nosuid,nodev,exec,size=256m,mode=0700 --tmpfs /var/lib/cove-native/staging:rw,nosuid,nodev,noexec,size=192m,mode=0700 \
  -v "$bench_out/entry.mjs:/opt/cove/tools/worker-entry.mjs:ro" -v "$bench_out/fixture-id:/run/fixture-id:ro" \
  -v "$bench_repo/deploy/native/application-fixture.mjs:/opt/cove/tools/application-fixture.mjs:ro" \
  --entrypoint /bin/sh "$bench_image" /opt/cove/tools/container-node.sh serve >/dev/null
bench_ready=''
for bench_try in {1..120}; do
  [ "$(docker inspect -f '{{.State.Running}}' "$bench_node")" = true ] || { docker logs "$bench_node" >&2; exit 1; }
  if docker logs "$bench_node" 2>&1 | grep -q '"authorityPath"'; then bench_ready=1; break; fi
  sleep 1
done
[ -n "$bench_ready" ] || { echo 'The grader did not start in two minutes' >&2; exit 1; }
for bench_clients in "$@"; do
  # The students have a container of their own: they do not use the grader's CPU.
  docker exec "$bench_node" cat /run/cove-native/authority.json | docker run --rm -i --network "container:$bench_pg" --memory 512m --tmpfs /tmp \
    -v "$bench_repo/packages/api/scripts:/repo/packages/api/scripts:ro" -v "$bench_repo/deploy/native:/repo/deploy/native:ro" --entrypoint /bin/sh node:22-bookworm-slim -c '
umask 077; cat > /tmp/authority.json
node /repo/packages/api/scripts/benchmark-native-classroom.mjs --tunnel --fixture /tmp/authority.json --output /tmp/report.json --cases 10 --authorize-isolated-load "$@" >&2; code=$?
cat /tmp/report.json; exit $code' -- --clients "$bench_clients" --generator-concurrency "$bench_clients" --bursts "${COVE_CLASS_BURSTS:-5}" --max-seconds 120 > "$bench_out/class-$bench_clients.json"
  node -e '
const report = JSON.parse(require("fs").readFileSync(process.argv[1]));
const slowest = report.bursts.map(burst => Math.round(burst.summary.maxMs));
const median = values => values.sort((a, b) => a - b)[Math.ceil(values.length / 2) - 1];
const stage = name => { const values = report.bursts.map(burst => burst.stages[name]?.median).filter(Number.isFinite); return values.length ? median(values) : "-"; };
console.log(`${String(report.options.clients).padStart(3)} students: ${report.total.correct}/${report.total.expected} correct, last result ${slowest.join(" ")} ms | median per submission: slot wait ${stage("slotWaitMs")}, jail start ${stage("jailStartMs")}, run ${stage("executionMs")}, compare ${stage("comparisonMs")}, save ${stage("saveMs")} ms`);
' "$bench_out/class-$bench_clients.json"
done
