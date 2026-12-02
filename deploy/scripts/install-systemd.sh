#!/usr/bin/env bash

set -Eeuo pipefail

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  printf 'Run install-systemd.sh as root.\n' >&2
  exit 1
fi

deploy_user="${1:-}"
[[ "$deploy_user" =~ ^[a-z_][a-z0-9_-]{2,31}$ ]] || {
  printf 'usage: install-systemd.sh DEPLOY_USER [--prometheus-health-only]\n' >&2
  exit 2
}
id "$deploy_user" >/dev/null 2>&1 || {
  printf 'Unknown deployment user: %s\n' "$deploy_user" >&2
  exit 2
}

case "${2:-}" in
  '') unit_names=(cove-backup.service cove-restore-test.service)
      timer_names=(cove-backup.timer cove-restore-test.timer) ;;
  --prometheus-health-only) unit_names=(cove-prometheus-health.service)
                            timer_names=(cove-prometheus-health.timer) ;;
  *) printf 'usage: install-systemd.sh DEPLOY_USER [--prometheus-health-only]\n' >&2; exit 2 ;;
esac

for unit in "${unit_names[@]}" "${timer_names[@]}"; do
  sed "s/__COVE_DEPLOY_USER__/$deploy_user/g" "/opt/cove/systemd/$unit" \
    > "/etc/systemd/system/$unit"
  chmod 0644 "/etc/systemd/system/$unit"
done

systemctl daemon-reload
systemctl enable --now "${timer_names[@]}"
systemctl list-timers "${timer_names[@]}" --no-pager
