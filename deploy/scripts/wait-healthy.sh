#!/usr/bin/env bash

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"

timeout_seconds="${HEALTH_TIMEOUT_SECONDS:-300}"
deadline=$((SECONDS + timeout_seconds))
# A collector replay failure must not trigger an application rollback. The
# monitoring-only cutover verifies its readiness independently.
services=(redis api judge-sandbox judge-worker home studio mvp caddy alertmanager grafana node-exporter cadvisor)
if native_enabled; then
  services+=(native-grader)
fi
if arduino_enabled; then
  services+=(arduino-worker)
fi
if feature_enabled VIDEO_LESSONS_ENABLED; then
  services+=(video-worker)
fi
if feature_enabled GUI_ENABLED; then
  services+=(gui-service)
fi

while (( SECONDS < deadline )); do
  pending=()
  failed=()

  for service in "${services[@]}"; do
    container_id="$(compose ps -q "$service")"
    if [[ -z "$container_id" ]]; then
      pending+=("$service:not-running")
      continue
    fi

    read -r state health < <(
      docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container_id"
    )
    if [[ "$state" == "exited" || "$state" == "dead" ]]; then
      failed+=("$service:$state")
    elif [[ "$health" == "unhealthy" ]]; then
      failed+=("$service:unhealthy")
    elif [[ "$state" != "running" || "$health" == "starting" ]]; then
      pending+=("$service:$state/$health")
    fi
  done

  if (( ${#failed[@]} > 0 )); then
    printf 'Failed services: %s\n' "${failed[*]}" >&2
    [[ " ${failed[*]} " != *" native-grader:unhealthy "* ]] || check_native_ready || true
    compose ps >&2
    exit 1
  fi
  if (( ${#pending[@]} == 0 )); then
    printf 'Application release health checks passed.\n'
    if ! compose exec -T prometheus wget -q -T 3 -O /dev/null http://127.0.0.1:9090/-/ready; then
      printf 'Warning: Prometheus is not ready. Check monitoring separately.\n' >&2
    fi
    exit 0
  fi

  printf 'Waiting for health: %s\n' "${pending[*]}"
  sleep 5
done

compose ps >&2
fail "services did not become healthy within ${timeout_seconds} seconds"
