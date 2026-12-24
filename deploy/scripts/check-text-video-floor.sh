#!/usr/bin/env bash
# Refuses an application rollback that would lose videos inside lesson text.
#
# An older API does not know material_videos. Its cleanup would delete an
# uploaded video that only a text uses, and its editor would drop the video
# from any text that is saved. YouTube blocks have no row, so the texts are
# searched too. The floor is the release that ships LessonVideoService.
# Remove the videos, or roll forward. See docs/operations/video-lessons.md.
#
# Runs while the current API is still up; reads nothing but one count.
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/common.sh"
target_env="${1:?Target deployment env required}"
override="${COVE_ROLLBACK_PAST_TEXT_VIDEOS:-}"

target_api="$(python3 - "$target_env" <<'PY'
import pathlib, sys
for line in pathlib.Path(sys.argv[1]).read_text().splitlines():
    key, separator, value = line.strip().partition("=")
    if separator and key.strip() == "API_IMAGE":
        print(value.strip().strip("\"'"))
PY
)"
[[ -n "$target_api" ]] || { echo 'Target release names no API_IMAGE' >&2; exit 2; }

# `to_jsonb` reads columns that a database before their migration does not have.
if ! rows="$(compose exec -T api node -e '
const { Client } = require("pg");
const client = new Client({ connectionString: process.env.DATABASE_URL });
const marked = (table, columns) => `(SELECT count(*) FROM ${table} t WHERE ${columns.map((c) => `to_jsonb(t) ->> \x27${c}\x27 LIKE \x27%data-lesson-video=%\x27`).join(" OR ")})`;
(async () => {
  await client.connect();
  const { rows: [schema] } = await client.query("SELECT to_regclass(\x27public.material_videos\x27) IS NOT NULL AS ready");
  const counts = [
    marked("programming_exercises", ["description"]),
    marked("manual_materials", ["description", "multiple_choice", "short_answer"]),
    marked("explanation_materials", ["body", "side_body"]),
    ...(schema.ready ? ["(SELECT count(*) FROM material_videos)"] : []),
  ];
  const { rows: [row] } = await client.query(`SELECT ${counts.join(" + ")} AS n`);
  console.log(String(row.n));
  await client.end();
})().catch((error) => { console.error(String(error)); process.exit(2); });
')"; then
  if [[ "$override" == "yes-I-checked" ]]; then
    echo 'Could not count videos in lesson text; continuing because COVE_ROLLBACK_PAST_TEXT_VIDEOS is set.' >&2
    exit 0
  fi
  echo 'Could not count videos in lesson text through the running API. Verify none exist, then set COVE_ROLLBACK_PAST_TEXT_VIDEOS=yes-I-checked.' >&2
  exit 1
fi
rows="${rows//[^0-9]/}"
[[ "${rows:-0}" -eq 0 ]] && exit 0

docker pull --quiet "$target_api" >/dev/null
if docker run --rm --network none --entrypoint test "$target_api" -f /app/dist/src/videos/lesson-video.service.js; then
  exit 0
fi
echo "Refusing rollback: lesson texts contain videos, and the target API ($target_api) would drop them and delete their files." >&2
echo 'Turn off EMBEDDED_VIDEOS_ENABLED to stop new ones, and roll forward instead.' >&2
exit 1
