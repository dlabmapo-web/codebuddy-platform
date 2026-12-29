#!/usr/bin/env bash

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"

previous="$deploy_root/state/previous-deployment.env"
require_file "$previous"
lock_deployment || fail "another production deployment is already running"

# Before anything stops: a target that cannot read C/C++ rows is refused.
"$script_dir/check-language-floor.sh" "$previous"
# Nor one that would compile a multi-file C/C++ program as a single main.c.
"$script_dir/check-project-floor.sh" "$previous"
"$script_dir/check-arduino-floor.sh" "$previous"
# Nor one that would drop videos inside lesson text and delete their files.
"$script_dir/check-text-video-floor.sh" "$previous"
# Every image is downloaded while the current release still runs, so that a
# failed download changes nothing.
(
  deployment_env="$previous"
  compose pull home studio api judge-worker judge-sandbox mvp
  if feature_enabled VIDEO_LESSONS_ENABLED; then
    compose pull video-worker
  fi
  if feature_enabled GUI_ENABLED; then
    compose pull gui-service
  fi
  if native_enabled; then
    compose pull native-grader
  fi
)
# An older API cannot read unsupported academy feature enum values.
"$script_dir/clear-ai-gates.sh" "$previous"

current_copy="$deploy_root/state/failed-deployment.env"
install -m 600 "$deployment_env" "$current_copy"
# A grader that somebody stopped on purpose stays stopped if nothing changes.
grader_ran=yes
if running="$(native_compose ps --status running --status restarting --quiet native-grader)" && [[ -z "$running" ]]; then
  grader_ran=no
fi
stage=check

# A rollback that ends halfway, also because the connection was lost, must not
# leave the site without its web or its grader.
undo() {
  local status=$?
  (( status != 0 )) || return 0
  finish_undisturbed
  if [[ "$stage" != replaced && "$grader_ran" == yes ]]; then
    start_existing_grader
  fi
  if [[ "$stage" == check ]]; then
    printf 'ERROR: the rollback did not start. The current release goes on.\n' >&2
  elif [[ "$stage" == stop ]]; then
    printf 'ERROR: the rollback failed before anything was replaced. The current release starts again.\n' >&2
    install -m 600 "$current_copy" "$deployment_env" ||
      printf 'ERROR: copy state/failed-deployment.env to deployment.env by hand.\n' >&2
    if feature_enabled GUI_ENABLED; then
      "$script_dir/pin-gui-runtime.sh" || true
    fi
    "$script_dir/publish-turtle-browser.sh" || true
    start_stopped_services
    printf 'Switched off until somebody switches them on again: Turtle in the browser (scripts/drain-turtle-browser.sh --resume),\n' >&2
    printf 'and the academy features that this script named above.\n' >&2
  else
    printf 'ERROR: the rollback failed halfway. Correct the cause above and run it again.\n' >&2
    start_release || true
    "$script_dir/check-native-queues.sh" "$deployment_env" --close || true
  fi
  exit "$status"
}
trap undo EXIT
trap 'exit 1' HUP INT TERM PIPE

# Nor one whose grader would leave waiting submissions behind. The last check:
# it finishes and stops the running grader when the runtime changes.
"$script_dir/check-native-queues.sh" "$previous"
stage=stop

# Stop the newer web before restoring an API that may lack its endpoints.
compose stop --timeout 30 studio
"$script_dir/drain-turtle-browser.sh"
stop_learning_services
prepare_library_rollback "$previous"
install -m 600 "$previous" "$deployment_env"

if feature_enabled GUI_ENABLED; then
  "$script_dir/pin-gui-runtime.sh"
fi
"$script_dir/publish-turtle-browser.sh"
stage=replaced
compose up -d --remove-orphans
stop_native_without_image
compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
"$script_dir/wait-healthy.sh"
"$script_dir/smoke.sh"
# The older release works: nothing takes it back from here.
trap - EXIT HUP INT TERM PIPE
"$script_dir/check-native-queues.sh" "$previous" --close || true

printf 'Rollback completed. Database migrations were not reversed.\n'
