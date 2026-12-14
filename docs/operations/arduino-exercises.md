# Arduino exercises on localhost

14 December 2026 · Experimental · Disabled by default

[Local test results](../qa/2026-12-14-arduino-results.md) · [Classroom qualification](../qa/2026-12-14-arduino-classroom.md) · [Design](../superpowers/specs/2026-12-14-arduino-design.md)

## Run the browser test

Use a development machine with workspace dependencies installed, Playwright Chromium, Python 3, curl, tar and a local Docker daemon. Free loopback ports 3317, 4317 and 4327 first. The first run downloads the compiler archives and container images. The compiler runs offline.

```sh
pnpm test:arduino:local
```

The [harness](../../packages/api/scripts/test-arduino-local.sh) creates a disposable PostgreSQL database and Redis instance, applies migrations, builds Cove and runs the API integration tests. It starts a temporary identity provider, API, Next.js and worker. Playwright signs in with synthetic accounts. The harness copies screenshots to `test-results/arduino-local/native-arduino-*/` and stops the temporary services. It keeps the local compiler image and downloaded, checksum-verified archives for reuse. Keep server logs and fixture credentials private.

For an additional service-level burst after the browser checks, use one command per run. A failed or timed-out build gives a nonzero exit. Evaluate the latency criteria separately even on a zero exit.

```sh
ARDUINO_SLOTS=3 pnpm test:arduino:local --classroom 1 50
ARDUINO_SLOTS=3 pnpm test:arduino:local --classroom 4 50
```

The two arguments specify the number of synthetic academies and students per academy. The runner measures admission through persisted terminal state. Only the single-user browser exercise covers the network and UI. A test double implements both serial protocols and stores the bytes written so the uploader must read them back. It cannot qualify electrical behavior, reset timing or physical displays.

## Try the feature in a separate development environment

Use the normal Cove setup with a disposable migrated database and Redis. Run all three Arduino migrations in order. The language enum changes must commit before the project constraint. The builds table uses a private server role. Never expose a shared database or an existing classroom to the test runner.

| Process | Setting | Purpose |
| --- | --- | --- |
| Web build | `NEXT_PUBLIC_ARDUINO_ENABLED=true` | Show the Arduino course type and language filter |
| Web server and API | `ARDUINO_AUTHORING_ACADEMIES` | Comma-separated academy IDs for creating and changing Arduino content. Include the library academy ID for library authoring |
| API and worker | `ARDUINO_COMPILE_ACADEMIES` | Academies allowed to queue and compile sketches |
| API | `ARDUINO_UPLOAD_ACADEMIES` | Academies allowed to download current verified firmware |
| API and worker | `ARDUINO_STORE` | Same absolute, dedicated private directory. Use a restricted service account with a mode 0700 directory |
| Worker | `ARDUINO_IMAGE` and `ARDUINO_SLOTS` | Immutable Docker image ID and parallel job limit. Default is one slot |
| API and worker | `DATABASE_URL` and `REDIS_URL` | Same private PostgreSQL and Redis services |

An empty list disables that operation. The wildcard `*` is for non-production use only. In the worker environment, build the pinned image, select it by ID, then start the separately built supervisor.

```sh
python3 deploy/arduino/build.py
export ARDUINO_IMAGE="$(docker image inspect -f '{{.Id}}' cove-arduino:avr-v1)"
pnpm --filter @cove/api build
pnpm --filter @cove/api start:arduino
```

Use Studio to choose Arduino when creating a course. Add a programming exercise in a regular lecture. Select a starter and optionally add headers. Choose practice only or teacher review. Publish the lesson and assign it to a class. A student can compile without a board, inspect diagnostics, or hand in a valid project for grading independently of compilation. A matching board, a supported Web Serial browser and a secure context are needed for USB. Use the same baud rate in the sketch and monitor.

## Runtime limits and rollout

- The dedicated worker checks the pinned [profile](../../deploy/arduino/avr-v1.json) at startup. Each job has a fresh unprivileged compiler container, no network or host mounts, one CPU, 1 GiB memory and a temporary 512 MiB filesystem. Keep Docker access with the trusted supervisor, outside the API and the compiler container. The supervisor has access to the database and private storage.
- One active build per user, up to 12 admissions per minute and 50 active builds per academy. A job has 90 seconds to start. The outer compiler deadline is 30 seconds. Redis transports build IDs. PostgreSQL holds the frozen source, state and diagnostics. A worker sweeps overdue jobs, missing queue deliveries, old Runs and expired files every 15 seconds.
- Both Uno R3 and Mega 2560 must succeed before either firmware file is published. Downloads expire in 15 minutes. Files are private to the owner and checked against the latest scoped Run, project, source and output digests. Run records expire after 30 days. A teaching submission is a separate record.
- The current store uses private files. Separate worker machines need the same protected storage or an object-storage implementation. Independent per-host directories will break downloads. No worker capacity or hardware support is provisioned by the normal web deployment.
- Leave all three controls off for live academies until the hardware and capacity checks pass. For an incident disable new builds and downloads, leave reviewed work readable, and allow a local write already in progress to finish. Keep cleanup running. Use the Arduino compatibility check before deploying or rolling back across schema versions.
