#!/usr/bin/env bash

set -Eeuo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
deploy_root="${COVE_DEPLOY_ROOT:-$(cd -- "$script_dir/.." && pwd)}"
compose_file="$deploy_root/compose.production.yml"
deployment_env="$deploy_root/deployment.env"

compose() {
  local profiles=()
  if feature_enabled VIDEO_LESSONS_ENABLED; then
    profiles+=(--profile video)
  fi
  if feature_enabled GUI_ENABLED; then
    profiles+=(--profile gui)
  fi
  if native_enabled; then
    profiles+=(--profile native)
  fi
  if arduino_enabled; then
    profiles+=(--profile arduino)
  fi
  docker compose \
    --project-directory "$deploy_root" \
    --env-file "$deployment_env" \
    -f "$compose_file" \
    ${profiles[@]+"${profiles[@]}"} \
    "$@"
}

arduino_enabled() {
  [[ -s "$deploy_root/secrets/arduino.env" ]]
}

# Admission is part of the release manifest so application rollback also stops
# newly enabled runtimes. Never source secret environment files into the shell.
feature_enabled() {
  [[ -f "$deployment_env" ]] &&
    python3 - "$deployment_env" "$1" <<'PY'
import pathlib, sys
values = {}
for line in pathlib.Path(sys.argv[1]).read_text().splitlines():
    key, separator, value = line.strip().partition("=")
    if separator and not key.startswith("#"):
        values[key.strip()] = value.strip().strip("\"'")
sys.exit(0 if values.get(sys.argv[2]) == "true" else 1)
PY
}

# The native grading node runs when the release pins its image.
native_enabled() {
  [[ -f "$deployment_env" ]] && grep -Eq '^NATIVE_IMAGE=ghcr\.io/' "$deployment_env"
}

# Fails and names the broken language when the native grader is not ready. An
# older node says only that it is not ready.
check_native_ready() {
  compose exec -T native-grader /opt/cove/node -e '
fetch("http://127.0.0.1:4102/ready").then(async (response) => {
  if (response.ok) return;
  const state = await response.json().catch(() => ({}));
  const broken = Object.entries(state.families ?? {}).filter(([, value]) => value === "unready" || value === "unregistered")
    .map(([engine, value]) => value === "unready" ? engine : engine + " (Redis does not list this grader)");
  if (state.redis === false) broken.push("redis");
  throw new Error(broken.join(", ") || "no detail");
}).catch((error) => { console.error("native-grader is not ready: " + error.message); process.exit(1); });
'
}

# The native profile, also when the release in use does not pin its image.
native_compose() {
  docker compose \
    --project-directory "$deploy_root" \
    --env-file "$deployment_env" \
    -f "$compose_file" \
    --profile native \
    "$@"
}

# After restoring a release without the native node: its API no longer admits
# native work, so stopping the node (which first finishes queued native work)
# leaves nothing behind.
stop_native_without_image() {
  if ! native_enabled; then
    native_compose stop --timeout 360 native-grader || true
  fi
}

# Starts the grader container that exists, of either release; nothing happens
# when it runs. For a switch that ends halfway: every API can use every grader,
# and without one C, C++ and Java stop.
start_existing_grader() {
  native_compose start native-grader || true
}

# Starts the release that deployment.env names. When Docker cannot, at least a
# grader and a web run afterwards, of either release, and this fails.
start_release() {
  if compose up -d --remove-orphans; then
    stop_native_without_image
    return 0
  fi
  if ! native_enabled || ! compose up -d --no-deps native-grader; then
    start_existing_grader
  fi
  start_stopped_services
  return 1
}

# Starts again what a rollback stops before it replaces anything.
start_stopped_services() {
  if feature_enabled GUI_ENABLED; then
    compose start gui-service || true
  fi
  if feature_enabled VIDEO_LESSONS_ENABLED; then
    compose start video-worker || true
  fi
  compose start studio || true
}

# For the exit handler of a script that must not end halfway. Nothing
# interrupts it any more, and it also writes to a file: once an ssh connection
# is lost every write to it fails, and docker stops at the first one.
finish_undisturbed() {
  trap - EXIT
  trap '' HUP INT TERM PIPE
  [[ -z "${COVE_RECOVERY_LOGGED:-}" ]] || return 0
  export COVE_RECOVERY_LOGGED=yes
  mkdir -p "$deploy_root/state" || true
  exec > >(tee -a "$deploy_root/state/recovery.log" >&2) 2>&1
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(basename -- "$0")"
}

# One release, rollback or cleanup at a time. A script that one of them starts
# inherits its open lock. Fails when another one holds it.
lock_deployment() {
  local lock="$deploy_root/state/deploy.lock"
  require_command flock
  mkdir -p "$deploy_root/state"
  chmod 700 "$deploy_root/state"
  [[ /dev/fd/9 -ef "$lock" ]] || exec 9>"$lock"
  flock -n 9
}

stop_learning_services() {
  # Rollback must restore the application promptly. Forced encoder shutdown is
  # recovered by its persisted lease; it never deletes the original source.
  if feature_enabled GUI_ENABLED; then
    compose stop --timeout 30 gui-service || true
  fi
  if feature_enabled VIDEO_LESSONS_ENABLED; then
    compose stop --timeout 30 video-worker || true
  fi
}

# A pre-sync Prisma client rejects the new enum value in a feature-list read.
# The manifest key identifies releases that understand it, including those
# with draining disabled. Clear only rollout gates before restoring an older
# API; snapshots, jobs, baselines, decisions and academy content are retained.
prepare_library_rollback() {
  local target="$1"
  if ! grep -q '^LIBRARY_SYNC_ENABLED=' "$deployment_env" ||
     grep -q '^LIBRARY_SYNC_ENABLED=' "$target"; then
    return 0
  fi
  compose --profile operations run --rm --entrypoint node migrate \
    node_modules/tsx/dist/cli.mjs src/library-sync/prepare-production.ts --clear-academy-gates
}

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "required command is missing: $1"
}

require_file() {
  [[ -f "$1" ]] || fail "required file is missing: $1"
}

assert_safe_tag() {
  [[ "$1" =~ ^sha-[0-9a-f]{40}$ ]] || fail "image tag must be sha- followed by a 40-character lowercase commit SHA"
}
