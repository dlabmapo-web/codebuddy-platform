#!/usr/bin/env bash

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"

previous="$deploy_root/state/previous-deployment.env"
require_file "$previous"

# Before anything stops: a target that cannot read C/C++ rows is refused.
"$script_dir/check-language-floor.sh" "$previous"
# Nor one that would compile a multi-file C/C++ program as a single main.c.
"$script_dir/check-project-floor.sh" "$previous"
"$script_dir/check-arduino-floor.sh" "$previous"
# Nor one that would drop videos inside lesson text and delete their files.
"$script_dir/check-text-video-floor.sh" "$previous"
# An older API cannot read unsupported academy feature enum values.
"$script_dir/clear-ai-gates.sh" "$previous"

current_copy="$deploy_root/state/failed-deployment.env"
install -m 600 "$deployment_env" "$current_copy"
# Stop the newer web before restoring an API that may lack its endpoints.
compose stop --timeout 30 studio
"$script_dir/drain-turtle-browser.sh"
stop_learning_services
prepare_library_rollback "$previous"
install -m 600 "$previous" "$deployment_env"

compose pull home studio api judge-worker judge-sandbox mvp
if feature_enabled VIDEO_LESSONS_ENABLED; then
  compose pull video-worker
fi
if feature_enabled GUI_ENABLED; then
  compose pull gui-service
  "$script_dir/pin-gui-runtime.sh"
fi
if native_enabled; then
  compose pull native-grader
fi
"$script_dir/publish-turtle-browser.sh"
compose up -d --remove-orphans
stop_native_without_image
compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
"$script_dir/wait-healthy.sh"
"$script_dir/smoke.sh"

printf 'Rollback completed. Database migrations were not reversed.\n'
