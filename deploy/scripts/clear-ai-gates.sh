#!/usr/bin/env bash
# Clears rollout rows before restoring an API that predates their enum values.
#
# An older Prisma client cannot read rows holding an unknown AcademyFeature,
# even when the row is off. Only unsupported switch rows are removed. Replies,
# libraries, translations and usage stay for the roll forward. See §3.3 of
# docs/superpowers/specs/2026-11-25-cove-ai-learning-assistant-data.md.
#
# Runs while the current API is still up, before anything stops.
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"
target_env="${1:?Target deployment env required}"

target_api="$(python3 - "$target_env" <<'PY'
import pathlib, sys
for line in pathlib.Path(sys.argv[1]).read_text().splitlines():
    key, separator, value = line.strip().partition("=")
    if separator and key.strip() == "API_IMAGE":
        print(value.strip().strip("\"'"))
PY
)"
[[ -n "$target_api" ]] || { echo 'Target release names no API_IMAGE' >&2; exit 2; }

# `feature::text` also works before the enum migration.
switch_rows() {
  compose exec -T api node -e '
const { Client } = require("pg");
const client = new Client({ connectionString: process.env.DATABASE_URL });
const [feature, action] = process.argv.slice(1);
const sql = action === "clear"
  ? `DELETE FROM academy_feature_flags WHERE feature::text = $1`
  : `SELECT count(*) AS n FROM academy_feature_flags WHERE feature::text = $1`;
client.connect()
  .then(() => client.query(sql, [feature]))
  .then((result) => { console.log(String(result.rows[0]?.n ?? result.rowCount)); return client.end(); })
  .catch((error) => { console.error(String(error)); process.exit(2); });
' "$@"
}

target_pulled=false
guard_feature() {
  local feature="$1" label="$2" override_name="$3" rows cleared
  if ! rows="$(switch_rows "$feature" count)"; then
    if [[ "${!override_name:-}" == "yes-I-checked" ]]; then
      echo "Could not count $label switches; continuing because $override_name is set." >&2
      return 0
    fi
    echo "Could not count $label switches through the running API. Verify none exist, then set $override_name=yes-I-checked." >&2
    return 1
  fi
  rows="${rows//[^0-9]/}"
  [[ "${rows:-0}" -eq 0 ]] && return 0

  if [[ "$target_pulled" == false ]]; then
    docker pull --quiet "$target_api" >/dev/null
    target_pulled=true
  fi
  if docker run --rm --network none --entrypoint grep "$target_api" -q "$feature: '$feature'" /app/dist/src/generated/prisma/enums.js; then
    return 0
  fi
  if ! cleared="$(switch_rows "$feature" clear)"; then
    echo "Refusing rollback: could not switch the $label off, and the target API ($target_api) cannot read it." >&2
    return 1
  fi
  echo "Switched the $label off (${cleared//[^0-9]/} academy rows): the target API ($target_api) predates it. Switch it on again after rolling forward." >&2
}

guard_feature AI_ASSISTANT 'AI assistant' COVE_ROLLBACK_PAST_AI_ASSISTANT
guard_feature VIETNAMESE_LANGUAGE 'Vietnamese language' COVE_ROLLBACK_PAST_VIETNAMESE_LANGUAGE
