#!/usr/bin/env bash
# Keeps submissions from being left on a native queue that no grader reads.
#
#   check-native-queues.sh TARGET_DEPLOYMENT_ENV           before a switch: refuses
#   check-native-queues.sh TARGET_DEPLOYMENT_ENV --warn    before the automatic rollback
#   check-native-queues.sh TARGET_DEPLOYMENT_ENV --close   after every switch
#
# A grader reads only the queues of its own runtime: the queue name holds a
# digest of the jail, the policies and the toolchain. A target with another
# runtime, in a release or a rollback, would leave the remaining work waiting
# forever. So the API first stops choosing the running grader, which finishes
# its queues and stops. Then submissions that the API was still saving for it
# get time to appear, and the database is asked whether anything is left. If
# so, the old grader starts again and nothing else changes.
#
# `--warn` is for the automatic rollback of a failed release, which must go on.
# It only stops the grader.
#
# `--close` closes what is left on queues that the installed grader does not
# read, as a fault of ours: a waiting submission would block the exercise for
# that student. It closes nothing while another grader than the intended one
# still runs, or before the grader's image has said which queues it reads. It
# tries for three minutes. Then, or when it ends in any other way, it raises an
# alert. Run by hand, it refuses while a release or rollback runs: that one
# cleans up itself.
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"
target_env="${1:?Target deployment env required}"
mode="${2:-}"
override="${COVE_NATIVE_QUEUES_ABANDON:-}"
manifest=cove-native-shared/manifest.json
raised="$deploy_root/state/native-queues-unchecked"
withdrawn="" grader=unknown

image_of() { sed -n "s/^$1=//p" "$2" | tail -n 1 | tr -d "\"'"; }
target_image="$(image_of NATIVE_IMAGE "$target_env")"

refuse() { printf '%s\n' "$@" >&2; exit 1; }

# Docker can be busy for a moment.
retry() {
  local try
  for try in 1 2 3; do
    ! "$@" || return 0
    (( try == 3 )) || sleep 5
  done
  return 1
}

# Sets grader to the image of the grader that runs or restarts itself, or to
# nothing. Fails when Docker does not answer, which is not the same as none.
look() {
  local containers states
  grader=unknown
  containers="$(native_compose ps --all --quiet native-grader)" || return 1
  [[ -n "$containers" ]] || { grader=""; return 0; }
  # shellcheck disable=SC2086 # one word for each container
  states="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.oneoff"}} {{.State.Status}} {{.Config.Image}}' $containers)" || return 1
  grader="$(sed -nE 's/^False (running|restarting|paused) //p' <<< "$states" | head -n 1)"
}

# Whether the API chooses the grader that runs: they hold the same manifest.
chosen() { native_compose exec -T native-grader cmp -s /run/cove-native/manifest.json "/run/$manifest" < /dev/null 2> /dev/null; }

# The API chooses a grader by this file, also for a repair of old grades, which
# does not ask whether the grader is ready. A grader writes it when it starts.
# A container of its own removes it, so the grader may be stopped or broken.
withdraw() {
  NATIVE_IMAGE="$(image_of API_IMAGE "$deployment_env")" \
    native_compose run --rm --no-deps -T --entrypoint rm native-grader -f "/run/$manifest" < /dev/null
}

# Whether the switch has happened: the intended grader runs and the API chooses
# it, or none runs and the API chooses none. Any other grader still reads its
# own queues, and nothing on them may be closed.
settled() {
  look || return 1
  if [[ -z "$grader" ]]; then withdraw; else [[ "$grader" == "$target_image" ]] && chosen; fi
}

# The image itself says which queues it reads. No network and no secrets.
queue_names() {
  docker run --rm --network none --read-only --tmpfs /tmp --user 0:0 \
    --cap-drop ALL --cap-add DAC_OVERRIDE --entrypoint /bin/sh "$1" -c '
/opt/cove/node /opt/cove/tools/manifest.mjs /opt/cove /sys/fs/cgroup /tmp/config.json > /dev/null
exec /opt/cove/node --input-type=module -e "
import { readFileSync } from \"node:fs\";
const { runtimeQueueName } = await import(\"/opt/cove/worker/dist/src/judge/judge.queue.js\");
const { manifest } = JSON.parse(readFileSync(\"/tmp/config.json\", \"utf8\"));
for (const descriptor of [manifest.descriptor, manifest.gcc, manifest.java].filter(Boolean))
  for (const kind of [\"official\", \"practice\", \"regrade\"]) console.log(runtimeQueueName(kind, descriptor));
"' | sort
}

# Sets target_queues. Fails when the image does not answer, which is not the
# same as a target without a native grader: that one reads nothing.
ask_target() {
  target_queues=""
  [[ -n "$target_image" ]] || return 0
  target_queues="$(queue_names "$target_image")" && [[ -n "$target_queues" ]]
}

# left_behind count|close: how many rows wait on queues the target does not read.
# Closing is what the grader itself does with work it lost: no attempt, no
# score. A repair of old grades ends too, so that it can be started again.
left_behind() {
  local rows
  rows="$(compose exec -T api node -e '
const { Client } = require("pg");
const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000, query_timeout: 30000 });
const [action, ...queues] = process.argv.slice(1);
const left = "status::text IN (\x27QUEUED\x27, \x27RUNNING\x27) AND execution_queue LIKE \x27cove-%-native-%\x27 AND NOT execution_queue = ANY($1)";
const work = action === "close"
  ? `WITH graded AS (UPDATE submissions SET status = \x27ERRORED\x27, failure_reason = \x27WORKER_LOST\x27, graded_at = now() WHERE ${left} RETURNING id, regrade_run_id),
       practice AS (UPDATE staff_practice_attempts SET status = \x27ERRORED\x27, graded_at = now() WHERE ${left} RETURNING id),
       repairs AS (UPDATE platform_operation_runs SET status = \x27FAILED\x27, failure_reason = \x27RUN_LOST\x27, finished_at = now()
         WHERE status = \x27RUNNING\x27 AND id IN (SELECT regrade_run_id FROM graded))
     SELECT id FROM graded UNION ALL SELECT id FROM practice`
  : `SELECT id FROM submissions WHERE ${left} UNION ALL SELECT id FROM staff_practice_attempts WHERE ${left}`;
client.connect()
  .then(() => client.query(work, [queues]))
  .then((result) => { console.log(String(result.rowCount)); return client.end(); })
  .catch((error) => { console.error(String(error)); process.exit(2); });
' "$1" $target_queues)" || rows=""
  rows="${rows//[^0-9]/}"
  echo "${rows:-unknown}"
}

# alarm HOURS: the operator's alert for that long, or its end with 0.
alarm() {
  local times
  times="$(python3 -c '
import datetime, sys
now = datetime.datetime.now(datetime.timezone.utc)
for moment in (now, now + datetime.timedelta(hours=int(sys.argv[1]))): print(moment.strftime("%Y-%m-%dT%H:%M:%SZ"))
' "$1")"
  compose exec -T alertmanager amtool --alertmanager.url=http://127.0.0.1:9093 alert add \
    NativeSubmissionsLeftBehind severity=critical --start="${times%%$'\n'*}" --end="${times##*$'\n'}" \
    --annotation='summary="Submissions may wait for a grader that is gone"' \
    --annotation='description="After a release or rollback another grader than the intended one runs, or nobody could check this. Those students cannot submit the exercise again. Start the intended native-grader if it does not run, then run on the server: scripts/check-native-queues.sh deployment.env --close"'
}

# However this script ends, a release or rollback must not leave the grader
# half replaced, nor a cleanup unfinished in silence.
finish() {
  local status=$?
  (( status != 0 )) || return 0
  finish_undisturbed
  if [[ "$mode" == --close ]]; then
    echo 'ERROR: submissions may still wait for the old grader. Those students cannot submit again.' >&2
    echo "Intended grader: ${target_image:-none}. Running: ${grader:-none}." >&2
    echo 'When the intended one runs: scripts/check-native-queues.sh deployment.env --close' >&2
    mkdir -p "$deploy_root/state" && : > "$raised"
    alarm 24 || echo 'ERROR: the alert could not be sent either.' >&2
  elif [[ -n "$withdrawn" && -n "$grader" ]] && ! chosen; then
    native_compose restart --timeout 360 native-grader ||
      echo 'The old native grader did not start again. Start it by hand.' >&2
  fi
  exit "$status"
}
[[ "$mode" != --close ]] || lock_deployment || refuse 'A release or rollback is running. It does this itself at its end.'
trap finish EXIT
trap 'exit 1' HUP INT TERM PIPE

if [[ "$mode" == --close ]]; then
  waited=""
  for attempt in {1..18}; do
    (( attempt == 1 )) || sleep 10
    settled || { waited=""; continue; }
    # Submissions that the API was still saving for the old grader appear first.
    [[ -n "$waited" ]] || sleep 27
    waited=yes
    answered=""
    ! ask_target || answered=yes
    # Somebody may have replaced the grader meanwhile. Then its queues are read
    # again, and the wait starts again too.
    settled || { waited=""; continue; }
    closed=unknown
    if [[ -n "$answered" ]]; then
      closed="$(left_behind close)"
    # Nothing waits on any native queue, so nothing can be left behind.
    elif target_queues="" && [[ "$(left_behind count)" == 0 ]]; then
      closed=0
    fi
    [[ "$closed" != unknown ]] || continue
    [[ "$closed" == 0 ]] || echo "Left behind and closed as grader errors, so that students can submit again: $closed." >&2
    if [[ -e "$raised" ]] && alarm 0; then rm -f "$raised"; fi
    exit 0
  done
  exit 1
fi

retry look || [[ "$mode" == --warn ]] || refuse 'Docker does not say which grader runs. Nothing was changed.'
# The same grader, or none before and none to come.
[[ "$grader" != "$target_image" ]] || exit 0

if ! retry ask_target; then
  echo 'The target grader image does not say which queues it reads.' >&2
  [[ "$mode" == --warn || "$override" == yes-I-checked ]] ||
    refuse 'Refusing to replace the grader. Nothing was changed.'
fi
if [[ -n "$grader" && "$grader" != unknown && -n "$target_queues" ]] && current_queues="$(queue_names "$grader")" &&
   [[ -n "$current_queues" && -z "$(comm -23 <(printf '%s\n' "$current_queues") <(printf '%s\n' "$target_queues"))" ]]; then
  exit 0
fi

# From here new Python work goes to judge-worker; C, C++, Java and repairs pause.
echo 'The native runtime changes: the running grader finishes its queues first.'
if [[ "$mode" == --warn ]]; then
  # What is left is closed after the switch, when the restored API runs.
  retry withdraw || true
  native_compose stop --timeout 360 native-grader || true
  exit 0
fi
withdrawn=yes
retry withdraw || refuse 'The running grader could not be taken out of use. Refusing to replace it.'
native_compose stop --timeout 360 native-grader || refuse 'The running grader did not stop. Refusing to replace it.'

# A stopped grader leaves the API's list at once, a killed one after 15 seconds.
# A submission that chose it before is saved within 10 seconds, or not at all.
sleep 27

rows="$(left_behind count)"
[[ "$rows" != 0 ]] || exit 0

echo "Submissions waiting on queues the target grader does not read: $rows." >&2
if [[ "$override" == yes-I-checked ]]; then
  echo 'Continuing because COVE_NATIVE_QUEUES_ABANDON is set. They are closed after the switch.' >&2
  exit 0
fi
[[ -z "$grader" ]] || echo 'The old grader runs again and finishes them: try again in 3 minutes.' >&2
refuse 'Refusing to replace the grader.' \
  'To leave them behind, set COVE_NATIVE_QUEUES_ABANDON=yes-I-checked.'
