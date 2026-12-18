#!/usr/bin/env bash
set -euo pipefail
native_image="${1:?Immutable image ID required}"
case "$native_image" in sha256:????????????????????????????????????????????????????????????????) ;; *) exit 2;; esac
native_endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')";case "$native_endpoint" in unix:///*) ;; *) exit 2;; esac
command docker --host "$native_endpoint" run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
 --tmpfs /verify:rw,nosuid,nodev,exec,size=128m --memory 512m --cpus 1 --pids-limit 64 --entrypoint /bin/sh "$native_image" -c '
 set -e
 # The package stage checks RUNPATH with readelf. The slim runtime verifies
 # actual library resolution after relocation with a clean environment.
 /opt/cove/node /opt/cove/tools/verify-linkage.mjs /opt/cove
 /opt/cove/node /opt/cove/tools/worker-closure.mjs --verify /opt/cove/worker
 /opt/cove/node --input-type=module -e '\''
   import {readFile} from "node:fs/promises";
   import {rootfsDigest} from "/opt/cove/worker/node_modules/@cove/grading-runtime/dist/index.js";
   const expected = (await readFile("/opt/cove/java.digest", "utf8")).trim();
   if (await rootfsDigest("/opt/cove/java") !== expected) throw Error("Java digest mismatch");
   await import("/opt/cove/worker/dist/src/judge/native-worker.js");
   console.log("Java digest and worker import PASS");
 '\''
 if find /opt/cove/worker -name ".env*" -o -name "*authority*.json" -o -path "*/.auth/*" | grep .; then exit 1; fi
 '
