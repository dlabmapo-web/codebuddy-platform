#!/usr/bin/env bash
# Local only. Use the guest and node images from build-image.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
case "$endpoint" in unix:///*) ;; *) echo 'Local Docker required' >&2; exit 2;; esac
guest="${1:-cove-native-guest:qualification}"
node="${2:-cove-native-node:qualification}"
for image in "$guest" "$node"; do
  docker --host "$endpoint" image inspect "$image" >/dev/null
done
pnpm --filter @cove/shared --filter @cove/grading-runtime build
context="$(mktemp -d "${TMPDIR:-/tmp}/cove-java.XXXXXXXX")"
trap 'rm -rf -- "$context"' EXIT
cp packages/grading-runtime/guest/{Compile.java,exec-gate.c,build-java.sh,Java.Dockerfile} "$context"
cp packages/shared/dist/native-grading.js deploy/native/{manifest,java-pilot,deployment-contract}.mjs "$context"
cp packages/shared/dist/content/source-files.js deploy/native/java-qualification.mjs "$context"
cp -R packages/grading-runtime/dist "$context/runtime"
docker --host "$endpoint" build --progress=plain --iidfile "$context/image" \
  --build-arg "GUEST_IMAGE=$guest" --build-arg "NODE_IMAGE=$node" \
  -f "$context/Java.Dockerfile" -t cove-native-java:qualification "$context"
bash deploy/native/qualify-local-container.sh "$(cat "$context/image")"
