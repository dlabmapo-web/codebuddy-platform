#!/usr/bin/env bash
# A course alone requires compatible readers. Detached submissions also count.
# Inspect the target offline before rollback stops the running application.
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"
target_env="${1:?Target deployment env required}"
override="${COVE_ROLLBACK_PAST_COMPILED_LANGUAGES:-}"

target_api="$(python3 - "$target_env" <<'PY'
import pathlib, sys
for line in pathlib.Path(sys.argv[1]).read_text().splitlines():
    key, separator, value = line.strip().partition("=")
    if separator and key.strip() == "API_IMAGE":
        print(value.strip().strip("\"'"))
PY
)"
[[ -n "$target_api" ]] || { echo 'Target release names no API_IMAGE' >&2; exit 2; }

# `language::text` works on a database before or after the C/C++ migration;
# `to_jsonb(c)` reads courses.language even where that column does not exist.
if ! rows="$(compose exec -T api node -e '
const { Client } = require("pg");
const client = new Client({ connectionString: process.env.DATABASE_URL });
client.connect()
  .then(() => client.query(`SELECT
    (SELECT count(*) FROM programming_exercises WHERE language::text IN (\x27C\x27, \x27CPP\x27))
    + (SELECT count(*) FROM submissions WHERE language::text IN (\x27C\x27, \x27CPP\x27))
    + (SELECT count(*) FROM courses c WHERE to_jsonb(c) ->> \x27language\x27 = \x27C_CPP\x27) AS cpp,
    (SELECT count(*) FROM programming_exercises WHERE language::text = \x27JAVA\x27)
    + (SELECT count(*) FROM submissions WHERE language::text = \x27JAVA\x27)
    + (SELECT count(*) FROM courses c WHERE to_jsonb(c) ->> \x27language\x27 = \x27JAVA\x27) AS java`))
  .then(({ rows: [row] }) => { console.log(row.cpp + ":" + row.java); return client.end(); })
  .catch((error) => { console.error(String(error)); process.exit(2); });
')"; then
  if [[ "$override" == "yes-I-checked" ]]; then
    echo 'Could not count compiled language rows; continuing because COVE_ROLLBACK_PAST_COMPILED_LANGUAGES is set.' >&2
    exit 0
  fi
  echo 'Could not count compiled language rows through the running API. Verify none exist, then set COVE_ROLLBACK_PAST_COMPILED_LANGUAGES=yes-I-checked.' >&2
  exit 1
fi
[[ "$rows" == 0 ]] && exit 0
[[ "$rows" =~ ^([0-9]+):([0-9]+)$ ]] || { echo 'Invalid language counts' >&2; exit 1; }
cpp="${BASH_REMATCH[1]}"
java="${BASH_REMATCH[2]}"
[[ "$cpp" -eq 0 && "$java" -eq 0 ]] && exit 0
docker pull --quiet "$target_api" >/dev/null
require_reader() {
  local count="$1" label="$2" key="$3"
  [[ "$count" -gt 0 ]] || return 0
  if ! docker run --rm --network none --entrypoint grep "$target_api" -q "$key: '$key'" /app/dist/src/generated/prisma/enums.js; then
    echo "Refusing rollback: $count $label courses, exercises or submissions exist, and the target API ($target_api) cannot read them." >&2
    echo 'Disable new authoring and runtime admission, then roll forward with compatible readers.' >&2
    exit 1
  fi
}
require_reader "$cpp" C/C++ C_CPP
require_reader "$java" Java JAVA
