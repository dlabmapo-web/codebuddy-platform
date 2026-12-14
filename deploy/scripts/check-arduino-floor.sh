#!/usr/bin/env bash
# Called with the target release before replacing or stopping a running application.
# Older installations do not have an ArduinoBuild table. An empty migration on
# its own is reversible. Private practice, retained receipts and releases count.
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"
target_env="$1"
require_file "$target_env"
target_api="$(python3 - "$target_env" <<'PY'
from pathlib import Path
import sys
for line in Path(sys.argv[1]).read_text().splitlines():
    key, sep, value = line.strip().partition("=")
    if sep and key.strip() == "API_IMAGE":
        print(value.strip().strip("\"'"))
        break
PY
)"
[[ -n "$target_api" && "$target_api" != -* ]] || fail 'Missing target API_IMAGE'

# Check the current DB from the live API. If unavailable, only a compatible
# reader is safe. Log no customer details and never mutate course data.
if used="$(compose exec -T api node -e '
const {Client} = require("pg");
const client = new Client({connectionString:process.env.DATABASE_URL});
(async () => {
  await client.connect();
  try {
    const schema = (await client.query(`SELECT to_regclass(\x27public.arduino_builds\x27) IS NOT NULL AS builds,
      EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON e.enumtypid=t.oid
        WHERE t.typname=\x27CourseLanguage\x27 AND e.enumlabel=\x27ARDUINO\x27) AS arduino`)).rows[0];
    if (!schema.arduino && !schema.builds) return console.log("0");
    const retained = schema.builds ? " OR EXISTS (SELECT 1 FROM arduino_builds)" : "";
    const {rows} = await client.query(`SELECT
      EXISTS (SELECT 1 FROM courses WHERE language::text=\x27ARDUINO\x27)
      OR EXISTS (SELECT 1 FROM programming_exercises WHERE language::text=\x27ARDUINO\x27)
      OR EXISTS (SELECT 1 FROM submissions WHERE language::text=\x27ARDUINO\x27)
      OR EXISTS (SELECT 1 FROM library_releases WHERE language::text=\x27ARDUINO\x27)
      OR EXISTS (SELECT 1 FROM staff_practice_attempts WHERE snapshot->>\x27language\x27=\x27ARDUINO\x27) `
      + retained + " AS used");
    console.log(rows[0].used ? "1" : "0");
  } finally { await client.end(); }
})().catch(() => { process.exitCode=1; });
')"; then
  [[ "$used" != 0 ]] || exit 0
fi
# Require a generated client with both enum values and the Arduino service.
docker run --rm --pull=missing --network none --read-only --cap-drop ALL --entrypoint node "$target_api" -e '
const fs = require("node:fs");
const generated = fs.readFileSync("/app/dist/src/generated/prisma/enums.js","utf8");
if ((generated.match(/\bARDUINO:\s*[\x27"]ARDUINO[\x27"]/g) || []).length < 2
    || !fs.existsSync("/app/dist/src/arduino/service.js")) process.exit(1);
' || fail 'Refusing an incompatible Arduino reader. Preserve existing sketches and use an Arduino-aware release.'
