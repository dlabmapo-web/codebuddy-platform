#!/usr/bin/env bash
# Run from this checkout with a local Docker daemon and Playwright Chromium.
set -euo pipefail
cd "$(dirname "$0")/../../.."
umask 077
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in unix:///*) ;; *) echo 'Local Docker required' >&2; exit 2;; esac
unset DOCKER_HOST
for port in 3317 4317 4327; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null; then echo "Port $port already used" >&2; exit 2; fi
done
owner="native-arduino-$(date +%s)$$"
rt="$(mktemp -d "${TMPDIR:-/tmp}/cove-arduino.XXXXXXXX")"
out="$(pwd)/test-results/arduino-local/$owner"
mkdir -p "$out"
pids=()
cleanup() {
  for pid in "${pids[@]:-}"; do [[ -z "$pid" ]] || kill -TERM "$pid" 2>/dev/null || true; done
  for pid in "${pids[@]:-}"; do [[ -z "$pid" ]] || wait "$pid" || true; done
  for name in "$owner-pg" "$owner-redis"; do
    if [[ "$(docker inspect -f '{{index .Config.Labels "cove.native.qualification"}}' "$name" 2>/dev/null || true)" == "$owner" ]]; then
      docker rm -f "$name" >/dev/null
    fi
  done
  for file in "$rt"/*.png "$rt"/classroom-*.json; do [[ ! -f "$file" ]] || cp "$file" "$out/"; done
  rm -rf -- "$rt"
  echo "Arduino evidence $out"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
python3 deploy/arduino/build.py > "$out/build-image.log" 2>&1
export ARDUINO_IMAGE="$(docker image inspect -f '{{.Id}}' cove-arduino:avr-v1)"
pg="$(docker run -d --name "$owner-pg" --label "cove.native.qualification=$owner" --memory 384m -e POSTGRES_PASSWORD=native-fixture -e POSTGRES_DB=cove_native_test -p 127.0.0.1::5432 postgres:16-alpine)"
docker run -d --name "$owner-redis" --label "cove.native.qualification=$owner" --memory 128m -p 127.0.0.1::6379 redis:8-alpine redis-server --save '' --appendonly no >/dev/null
export DOTENV_CONFIG_PATH=/dev/null COVE_NATIVE_FIXTURE_ID="$owner" COVE_ARDUINO_FIXTURE_DIR="$rt"
export DATABASE_URL="postgresql://postgres:native-fixture@$(docker port "$pg" 5432/tcp)/cove_native_test"
export DIRECT_URL="$DATABASE_URL" COVE_INTEGRATION_DATABASE_URL="$DATABASE_URL"
export REDIS_URL="redis://$(docker port "$owner-redis" 6379/tcp)/0"
export COVE_INTEGRATION_REDIS_URL="$REDIS_URL" ARDUINO_STORE="$rt/firmware"
export ARDUINO_COMPILE_ACADEMIES='*' ARDUINO_AUTHORING_ACADEMIES='*' ARDUINO_UPLOAD_ACADEMIES='*'
bash deploy/native/prepare-fixture-db.sh "$pg" "$owner" > "$out/migrations.log"
pnpm --filter @cove/shared --filter @cove/i18n --filter @cove/grading-runtime build
pnpm --filter @cove/api build
COVE_INTEGRATION_ARDUINO_IMAGE="$ARDUINO_IMAGE" pnpm --filter @cove/api exec vitest run src/arduino src/exam/exam.integration.spec.ts src/manual/multiple-choice.service.spec.ts src/learn/programming-review.integration.spec.ts src/content/navigation-performance.integration.spec.ts
node packages/api/dist/src/arduino/worker.js > "$out/worker.log" 2>&1 & pids+=($!)
# Service-only qualification keeps web development processes out of the measurements.
if [[ "${1:-}" == "--burst" ]]; then
  for i in {1..40}; do
    if grep -q 'compiler ready' "$out/worker.log"; then break; fi
    sleep 1
  done
  grep -q 'compiler ready' "$out/worker.log"
  campuses="${2:-1}"
  students="${3:-50}"
  workloads=("${@:4}")
  if [[ ${#workloads[@]} -eq 0 ]]; then workloads=(unique); fi
  for workload in "${workloads[@]}"; do
    node packages/api/scripts/arduino-classroom.mjs "$campuses" "$students" "$workload"
  done
  exit 0
fi
node packages/api/scripts/arduino-e2e-server.mjs > "$out/api.log" 2>&1 & pids+=($!)
export COVE_DLAB_E2E=1 DLAB_SSO_ENABLED=false BFF_SHARED_SECRET=local-arduino-bff-secret-only-never-production
export NEXT_PUBLIC_ARDUINO_ENABLED=true NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3317 NEXT_PUBLIC_API_URL=http://127.0.0.1:4317/api/rpc INTERNAL_API_RPC_URL=http://127.0.0.1:4317/api/rpc
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4327 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-arduino-fixture-public-key NEXT_PUBLIC_TURNSTILE_SITE_KEY=''
export NEXT_TELEMETRY_DISABLED=1
pnpm --filter @cove/web predev
(cd packages/web && exec node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3317) > "$out/web.log" 2>&1 & pids+=($!)
for i in {1..100}; do
  if [[ -s "$rt/browser.json" ]] && grep -q 'compiler ready' "$out/worker.log" && grep -q 'Ready in' "$out/web.log"; then break; fi
  sleep 1
done
test -s "$rt/browser.json"
node packages/api/scripts/arduino-rehearsal/simulate.mjs --avr
node packages/api/scripts/arduino-browser-test.mjs
node packages/api/scripts/arduino-author-test.mjs
node packages/api/scripts/arduino-gallery.mjs "$rt"
cp "$rt/index.html" "$out/"
if [[ "${1:-}" == "--classroom" ]]; then
  node packages/api/scripts/arduino-classroom.mjs "${2:-4}" "${3:-50}" "${4:-unique}"
fi
