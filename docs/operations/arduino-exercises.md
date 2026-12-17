# Arduino exercises on localhost and AWS

17 December 2026 · Execution is opt-in per academy

[Arduino Basics migration checklist](../arduino/README.md) · [50-student timings](../qa/2026-12-15-arduino-bursts.md) · [Local test results](../qa/2026-12-14-arduino-results.md) · [Classroom qualification](../qa/2026-12-14-arduino-classroom.md) · [Design](../superpowers/specs/2026-12-14-arduino-design.md)

## Run the browser test

The [ten-question rehearsal](../arduino/rehearsal.md) uses synthetic content by default. A run with `COVE_PRIVATE_MIDTERM` can expose private assessment material in screenshots and logs. Keep those artifacts local.

Use a development machine with workspace dependencies installed, Playwright Chromium, Python 3, curl, tar, a C++17 compiler and a local Docker daemon. Free loopback ports 3317, 4317 and 4327 first. The first run downloads the compiler archives and container images. The compiler runs offline.

```sh
pnpm test:arduino:local
```

The [harness](../../packages/api/scripts/test-arduino-local.sh) creates a disposable PostgreSQL database and Redis instance, applies migrations, builds Cove and runs the API integration tests. It starts a temporary identity provider, API, Next.js and worker. Playwright signs in with synthetic accounts. The harness copies screenshots to `test-results/arduino-local/native-arduino-*/` and stops the temporary services. It keeps the local compiler image and downloaded, checksum-verified archives for reuse. Keep server logs and fixture credentials private.

For an additional service-level burst after the browser checks, use one command per run. A failed or timed-out build gives a nonzero exit. Evaluate the latency criteria separately even on a zero exit.

```sh
ARDUINO_SLOTS=3 pnpm test:arduino:local --classroom 1 50
ARDUINO_SLOTS=3 pnpm test:arduino:local --classroom 4 50
```

For a service-only test use `--burst`. This runs migrations and integration tests, starts one worker, and avoids running a development web server during the timed waves. Each wave creates new synthetic classes with no existing cached student work. Names after the two numbers choose successive workloads.

```sh
ARDUINO_SLOTS=2 ARDUINO_STANDBY=1 pnpm test:arduino:local --burst 1 50 unique unique unique unique mixed starter lcd
ARDUINO_SLOTS=2 ARDUINO_STANDBY=1 pnpm test:arduino:local --burst 2 25 starter unique mixed
```

The first two arguments specify the number of synthetic academies and students per academy. `unique` is the default and gives each student a different Blink delay. `starter` gives everyone the same starter, `mixed` alternates unchanged and edited programs, and `lcd` varies the text printed by each LCD sketch. The runner verifies every private HEX file's checksum, size and digest, and compares distinct firmware counts on both boards with the number of different sketches. Any mismatch fails the command. JSON evidence and the worker log are in the same local test directory.

The runner measures admission through persisted terminal state. Only the single-user browser exercise covers the network and UI. A test double implements both serial protocols and stores the bytes written so the uploader must read them back. It cannot qualify electrical behavior, reset timing or physical displays.

## Classroom libraries

The class uses **Arduino Uno** (`arduino:avr:uno`). Cove also builds for Mega 2560. Both targets use the same [locked downloads and checksums](../../deploy/arduino/avr-v1.json). The image builder installs the libraries before class. Students can include the headers directly. No network access or package installation is needed during compilation.

| Library | Source and version | Sketch headers |
| --- | --- | --- |
| LiquidCrystal I2C | johnrickman 1.1.2 | `LiquidCrystal_I2C.h` |
| DHT sensor library | Adafruit 1.4.7 | `DHT.h`, `DHT_U.h` |
| Adafruit Unified Sensor | Adafruit 1.2.0 | `Adafruit_Sensor.h` |
| Keypad | Chris--A 3.1.1 | `Keypad.h` |
| ButtonKing | TanPitch 1.0.2 | `ButtonKing.h` |
| Adafruit NeoPixel | Adafruit 1.16.0 | `Adafruit_NeoPixel.h` |
| Servo | arduino-libraries 1.3.0 | `Servo.h` |
| SoftwareSerial and Wire | Arduino AVR core 1.8.6 | `SoftwareSerial.h`, `Wire.h` |

The standalone AVR core supplies SoftwareSerial and Wire. Servo needs its own archive in this image. The [library tests](../../packages/api/src/arduino/libraries.integration.spec.ts) compile and link independent examples in disposable containers. They cover `lcd.init()`, direct and unified DHT readings, keypad scanning, button callbacks, pixel output, servo control and software serial. Test real classroom sketches and peripherals separately.

To change a version, check its upstream and SHA-256 in the Arduino library index. Update the lock and its SHA-256 in [runtime.ts](../../packages/api/src/arduino/runtime.ts), then run `pnpm test:arduino:local`. The digest separates queues and build cache entries. Drain the old queue before switching the API and worker to the new release and image ID. Retain the previous image ID and matching release for rollback. The worker rejects an image with a different lock.

## Try the feature in a separate development environment

Use the normal Cove setup with a disposable migrated database and Redis. Run all four Arduino migrations in order, including `20261215094500_arduino_admission` before updating the API or worker. The language enum changes must commit before the project constraint. The builds table uses a private server role. The new function is security invoker and uses the default PostgreSQL READ COMMITTED isolation level. When the API role differs from the migration owner, provision EXECUTE on `public.admit_arduino_build` for that trusted role alongside its existing table rights. Keep access closed to browser roles. Never expose a shared database or an existing classroom to the test runner.

| Process | Setting | Purpose |
| --- | --- | --- |
| Web build | `NEXT_PUBLIC_ARDUINO_ENABLED=true` | Show the Arduino course type and language filter |
| Web server and API | `ARDUINO_AUTHORING_ALL_ACADEMIES=true` | Enable normal course authoring, library releases, campus adoption and sync for current and future academies. Existing role checks still apply. Overrides the authoring list only |
| Web server and API | `ARDUINO_AUTHORING_ACADEMIES` | Comma-separated academy IDs for creating and changing Arduino content. Include the library academy ID for library authoring |
| API and worker | `ARDUINO_COMPILE_ACADEMIES` | Academies allowed to queue and compile sketches |
| API | `ARDUINO_UPLOAD_ACADEMIES` | Academies allowed to download current verified firmware |
| API and worker | `ARDUINO_STORE` | Same absolute, dedicated private directory. Use a restricted service account with a mode 0700 directory |
| Worker | `ARDUINO_IMAGE` and `ARDUINO_SLOTS` | Immutable Docker image ID and parallel job limit. Default is one slot |
| Worker | `ARDUINO_STANDBY` | How many unused containers to start ahead of work. Default 0, maximum `ARDUINO_SLOTS` |
| API and worker | `DATABASE_URL` and `REDIS_URL` | Same private PostgreSQL and Redis services |

For an authoring-only AWS release, set the GitHub repository variable `NEXT_PUBLIC_ARDUINO_ENABLED=true` before tagging. Match it in Studio and enable `ARDUINO_AUTHORING_ALL_ACADEMIES=true` in both Studio and API. A platform admin can create a master in Content Library and publish a release for campus leads to copy. Keep copies unassigned during preparation. Leave compile and upload lists empty until classroom qualification.

By default an empty list disables that operation. The wildcard `*` is for non-production use only. In the worker environment, build the pinned image, select it by ID, then start the separately built supervisor.

```sh
python3 deploy/arduino/build.py
export ARDUINO_IMAGE="$(docker image inspect -f '{{.Id}}' cove-arduino:avr-v1)"
pnpm --filter @cove/api build
pnpm --filter @cove/api start:arduino
```

Use Studio to choose Arduino when creating a course. Add a programming exercise in a regular lecture. Select a starter and optionally add headers. Choose practice only or teacher review. Publish the lesson and assign it to a class. A student can compile without a board, inspect diagnostics, or hand in a valid project for grading independently of compilation. A matching board, a supported Web Serial browser and a secure context are needed for USB. Use the same baud rate in the sketch and monitor.

### A.I MakeWare over USB

The [MakeWare setup guide](https://makeware.co.kr/help/product/ai-makeware/?knowledge_support_filter=getting-started) specifies the Arduino Uno profile. Use a USB data cable in the board's **COM** port. For a first test, use a board with only USB attached and permission to replace the existing sketch.

1. In a desktop Web Serial browser, open **Serial echo** or an equivalent exercise that echoes received bytes at 9600 baud. Click **Compile**.
2. Click **Connect** and select the board's USB serial port. Confirm **A.I MakeWare** only when you know which device you selected. Cancel if unsure. The CH340 USB identifier `1a86:7523` is shared with other devices. Cove asks again after disconnecting.
3. Check for **A.I MakeWare (Uno)**, then click **Upload**. Cove checks the Uno processor signature before writing and reads each programmed page back before reporting **Upload verified**.
4. In **Serial monitor**, select **9600 baud** and allow the board to restart. Send a short unique message. Check for the same text in the output, then click **Disconnect**. A red power light alone does not verify communication.

## Enable the AWS worker

The production Compose profile uses the release API image for the supervisor. Only the supervisor mounts the dedicated rootless Docker socket. The API reads the same private firmware directory with a read-only mount. Never substitute the host Docker socket. The compiler slice allows two CPUs and 4 GiB in total, including standby.

On the Linux host use the deployment account (UID 1001), systemd user lingering, cgroup v2 with delegated controllers, Docker rootless extras, subordinate UID/GID ranges, uidmap and slirp4netns. The image builder also requires Python 3, curl, tar and bzip2. Provision before opening access.

```sh
cd /opt/cove
install -d -m 700 state/arduino state/arduino/socket state/arduino/firmware
mkdir -p ~/.config/systemd/user
install -m 600 arduino/cove-arduino-docker.service arduino/cove-arduino.slice ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now cove-arduino-docker.service
python3 arduino/build.py --cache "$PWD/state/arduino/archives"
engine=unix:///opt/cove/state/arduino/socket/docker.sock
docker save cove-arduino:avr-v1 | docker --host "$engine" load
docker --host "$engine" image inspect -f '{{.Id}}' cove-arduino:avr-v1
```

Create `secrets/arduino.env` privately from its example with mode 0600. Set `ARDUINO_IMAGE` to the full image ID above. Match the API database and Redis endpoints. The nonempty file enables the profile on deploy and rollback. Set the same explicit comma-separated academy IDs for compilation in both secrets files. Set upload IDs separately in `secrets/api.env`. For each newly opened academy update both files, even when authoring is global. Drain queued builds before recreating a running worker.

```sh
source scripts/common.sh
scripts/preflight.sh
compose up -d --no-deps --wait arduino-worker
compose up -d --no-deps --wait api
scripts/wait-healthy.sh
scripts/smoke.sh --public
```

Verify a published exercise in an assigned class using a student account. Compile, connect over USB and upload to an approved spare board. Confirm **Upload verified** and observe the expected board output. To suspend student access, clear both execution lists in the API file and recreate the API. Leave the worker running to drain work and clean up expired firmware.

### AWS classroom check on 17 December 2026

The v2.0.91 worker ran with two slots and one standby on the production host against isolated PostgreSQL and Redis fixtures. Each wave submitted 50 requests at once. Times include admission, queueing and compilation for both boards. They exclude browser, campus network and USB time.

| Workload | Completed | Median | 95th percentile | Slowest |
| --- | --- | --- | --- | --- |
| Same class starter | 50/50 | 3.3 s | 4.5 s | 4.5 s |
| Different Blink delays | 50/50 | 17.7 s | 32.4 s | 33.5 s |
| Different LCD messages across two academies | 50/50 | 29.0 s | 53.9 s | 55.8 s |

Each wave checked firmware access for the owner and denial to another student. The LCD wave spent about 50 seconds in the queue at the 95th percentile. Stagger whole-class builds when a short turnaround matters. Repeat the test before increasing concurrency.

## Tune a dedicated worker

Start with one active slot and no standby. Measure CPU, available memory, worker queue time and the impact on normal Cove traffic. Try one standby only when there is headroom for another container. The repeated local benchmark used two slots and one standby. This permits **three simultaneous containers**, including one with no student code. Each container has its own CPU, memory and PID limits. Reserve capacity for the supervisor, Docker and all other services. The laptop test configuration is not an AWS sizing recommendation.

- The worker first checks the pinned image. It can launch fresh, empty containers in advance. On assignment a container leaves standby permanently, receives one input, builds sequentially for both boards and exits. The image prebuilds the pinned AVR core and classroom library objects separately for each board. An idle container expires after two minutes. Replenishment is demand-driven. Set `ARDUINO_STANDBY=0` and restart the worker to remove this overhead.
- The worker can combine concurrent identical builds and reuse validated dual-board results for two minutes. Its in-memory cache holds up to 128 entries and 16 MiB of serialized output. Restarting empties it. Different workers may each compile the same starter. The API alone marks the exact published class starter after restoring read-only files. Reuse across students is restricted to the same academy, class, exercise, project version, profile and source. Edits, practice and preview are scoped to the same user. Time macros and token pasting bypass reuse. Failed or incomplete results never enter the cache.
- Each click still passes access and quota checks and gets its own Run, lease, private files and expiry. Canceling one request leaves other waiters running. The board rows label cache hits as “Reused build”. To measure student wait, use total turnaround including admission and queue time.
- During activity, the supervisor logs anonymous counts every 15 seconds. `compiled` counts fresh compiler starts, `joined` counts in-flight matches, and `cached` counts completed matches. These are activity counters. Use the terminal results to measure failures and latency.
- Apply the additive migration first, then roll out the image, supervisor and API. Keep the academy flags off until qualification passes. Previous Arduino writers default to private builds. If the new worker or API regresses, drain active work, restart the previous Arduino release with its pinned image, and retain the compatible migration.

## Runtime limits and rollout

- The dedicated worker checks the pinned [profile](../../deploy/arduino/avr-v1.json) at startup. Each fresh compilation uses an unprivileged single-use container, no network or host mounts, one CPU, 1 GiB memory and a temporary 512 MiB filesystem. Keep Docker access with the trusted supervisor, outside the API and the compiler container. The supervisor has access to the database and private storage.
- One active build per user, up to 12 admissions per minute and 50 active builds per academy. A job has 90 seconds to start. The outer compiler deadline is 30 seconds. Redis transports build IDs. PostgreSQL holds the frozen source, state and diagnostics. A worker sweeps overdue jobs, missing queue deliveries, old Runs and expired files every 15 seconds.
- Both Uno R3 and Mega 2560 must succeed before either firmware file is published. Downloads expire in 15 minutes. Files are private to the owner and checked against the latest scoped Run, project, source and output digests. Run records expire after 30 days. A teaching submission is a separate record.
- The current store uses private files. Separate worker machines need the same protected storage or an object-storage implementation. Independent per-host directories will break downloads. The release reuses a provisioned worker host. It does not install the daemon or build the AVR image.
- Leave all three controls off for live academies until the hardware and capacity checks pass. For an incident disable new builds and downloads, leave reviewed work readable, and allow a local write already in progress to finish. Keep cleanup running. Use the Arduino compatibility check before deploying or rolling back across schema versions.
