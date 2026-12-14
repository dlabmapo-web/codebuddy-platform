# Implement Arduino courses and exercises in Cove

14 December 2026 · Local implementation available · Classroom release blocked

[Local setup](../../operations/arduino-exercises.md) · [Browser checks and capacity results](../../qa/2026-12-14-arduino-results.md)

The checklist remains the release plan. Unchecked rows include partial work and scenarios that still need verification. The local worker uses a private filesystem for firmware. A multi-host deployment needs protected shared storage. Physical USB verification and the latency targets are still open.

[Behavior and scope](../specs/2026-12-14-arduino-design.md) · [Elice audit](../../research/2026-12-14-elice-arduino-course.md) · [Hardware and 50-student tests](../../qa/2026-12-14-arduino-classroom.md)

Start with a working dual-board build and a verified browser upload to each real board. This tests the two largest unknowns before changing course data. Names for new storage and API operations below are proposals.

| Pilot control, initially off | Enforce on the server | Behavior when turned off |
| --- | --- | --- |
| Arduino authoring | Create, duplicate, import, adopt, sync or publish Arduino content | Preserve readable courses, drafts and review history |
| Compile | New build admission for approved academy and role | Explain the outage. Keep source editing and allowed hand-ins available |
| Upload | Access to new firmware downloads | Block new downloads. Do not interrupt a local write already in progress |

## 1. Prove the toolchain and USB path

- [ ] Prepare original fixtures for a blank sketch, a syntax error, Blink, serial echo, a sketch with an editable header and an LCD using Wire, a three-argument LCD constructor, `init()`, backlight, cursor and print. Add a deliberately incompatible LCD library as a test-only negative fixture. Keep Elice source and solutions out of the repository.
- [ ] Build a pinned offline image for the two [board targets](../specs/2026-12-14-arduino-design.md#build-and-firmware-contract). Store the dependency manifest and resolved digests in version control. Record the actual library chosen by the compiler. Run every fixture for both targets, collect cold and warm timings and validate the application HEX files.
- [ ] Evaluate a browser AVR uploader for both profiles. Check licensing, maintenance, browser compatibility, identity checks and read-back verification. Demonstrate a physical upload and serial echo for each supported board. If either fails, record the exact blocker and keep that target out of the pilot until resolved.

**Exit evidence** — A reproducible image, measured build costs, original fixture results and a per-board device log. A simulated port can unblock UI work but cannot qualify a device.

## 2. Add the language and protect existing data

- [x] Write failing tests in [language.spec.ts](../../../packages/shared/src/content/language.spec.ts) and [source-files.spec.ts](../../../packages/shared/src/content/source-files.spec.ts). Add `ARDUINO` to [language.ts](../../../packages/shared/src/content/language.ts), the course mapping, default exercise selection and all course enums in [learn.ts](../../../packages/shared/src/content/learn.ts). Separate project support from runtime dispatch. Keep `isCompiledLanguage` limited to native C and C++. Only Python enters the browser Python runtime.
- [ ] Update the [Prisma schema](../../../packages/api/prisma/schema.prisma). First add and commit both PostgreSQL enum values through a migration. In a subsequent migration replace [the C/C++ project check](../../../packages/api/prisma/migrations/20261119120000_exercise_source_project/migration.sql). Require a valid non-null Arduino project and an allowed submission policy. Preserve old rows and defaults. Rehearse both fresh installation and upgrade.
- [ ] Extend [project validation](../../../packages/shared/src/content/source-files.ts), [course schemas](../../../packages/shared/src/content/course.ts) and [server decoding](../../../packages/api/src/content/exercise-project.ts). Require the exact file set before composition. A corrupt Arduino project must produce a recoverable content error. Prevent fallback to single-file mode. Cover blank, malformed, over-limit, renamed, missing, duplicated and tampered read-only files.
- [ ] Persist a versioned Arduino profile reference alongside the project. Use a server-maintained allowlist of immutable profile digests. Include all file contents, flags and profile in a project fingerprint. Return it in exercise detail, require it on new builds and hand-ins and reject stale edits without losing the draft. Keep this independent of `gradingRevision`.
- [ ] Add an Arduino compatibility check to deployment and rollback before stopping the live API, following [check-language-floor.sh](../../../deploy/scripts/check-language-floor.sh) and [check-project-floor.sh](../../../deploy/scripts/check-project-floor.sh). Test an empty Arduino course, active and trashed materials, library versions, retained receipts and Run history. Refuse targets that cannot read existing records.

**Exit evidence** — Existing course types and quiz defaults round-trip unchanged. No disabled academy can create Arduino content, including through import or copy.

## 3. Make a course round-trip through Studio

- [x] Wire the [course picker](../../../packages/web/src/components/studio/course-language-field.tsx), academy, platform and library dialogs, icons and language labels. Respect the fixed course language after the first coding problem.
- [x] Update [exercise draft conversion](../../../packages/web/src/app/%28studio%29/academy/%5BacademySlug%5D/%28framed%29/content/courses/%5BcourseId%5D/lectures/%5BlectureId%5D/exercises/_lib/exercise-draft.ts) in both directions. In the adjacent project, solution and policy editors, replace native compiler controls for Arduino with the fixed sketch, header editor, tree preferences, library information and hand-in settings. Allow practice without a solution or PDF.
- [ ] Carry fields through [course writes](../../../packages/api/src/content/course.service.ts), [tree copy](../../../packages/api/src/content/library/course-tree-copy.ts), [import validation](../../../packages/api/src/content/library/library-import-validation.ts) and [library sync](../../../packages/api/src/library-sync/). Update validators, projections, canonical hashes, merge, writer and release checks together. Test older snapshots and refuse unsupported workbook round trips.

**Exit evidence** — Create, reopen, duplicate, publish, adopt, sync and restore a project. Compare the files, permissions, profile, solution disclosure and policies at each step. A copy contains no student data.

## 4. Build and deliver firmware independently of grading

- [ ] Add a dedicated Arduino API module, shared inputs/results and a separately deployable worker. Follow [sample check admission](../../../packages/api/src/learn/sample-check.service.ts) and [queue conventions](../../../packages/api/src/judge/judge.queue.ts). Reject Arduino on existing run, sample, automatic judge and exam coding paths. Leave [native execution contracts](../../../packages/grading-runtime/src/contract.ts) unchanged.
- [ ] Add an `ArduinoBuild` record with owner, academy, class or private staff scope, material, client request ID, request hash, frozen bundle, project fingerprint, profile, timestamps, status, lease generation, bounded diagnostics and two result descriptors. Index owner plus request ID uniquely, recent Runs by scope and time, and expiration. Store firmware bytes in private expiring object storage using [Cove's storage pattern](../../../packages/api/src/videos/video-storage.ts). Keep Redis jobs ID-only. Never log source, signed URLs or serial output.
- [x] Implement the operations below. Reauthorize every access, including reconnects and artifact requests. Return a generic unavailable response outside the caller's scope. Never accept a caller-supplied user ID, toolchain, shell command, path or object key.

| Proposed operation | Contract |
| --- | --- |
| `startBuild` | Accept context, request ID, project fingerprint and bundle. Snapshot, deduplicate and admit or explain stale revision, quota or unavailability. Return build ID and status |
| `getBuild` and build events | Support initial state and reconnect. Expose ordered state changes and per-target results. Close the stream on terminal state or lost access |
| `cancelBuild` | Idempotently stop pending or active work. A late worker cannot publish a result |
| `listBuilds` and Run detail | Cursor-page summary fields only. Load source and diagnostics for one selected Run. Keep history separate from submissions |
| `getFirmware` | Allow only Uno or Mega from that user's current successful build. Return a verified, size-bounded response or a clear stale or expired state |

- [ ] Follow the [event proxy](../../../packages/web/src/app/api/learn/submissions/%5BsubmissionId%5D/stream/route.ts) and [media proxy](../../../packages/web/src/app/api/learn/videos/%5BacademyId%5D/%5BmaterialId%5D/%5BassetId%5D/%5Bmode%5D/%5BclassId%5D/%5B...path%5D/route.ts) for authenticated streaming, redirect refusal and cancellation. Preserve [Studio isolation](../../../packages/web/next.config.ts). Add recovery for missing dispatch, worker death, abandoned uploads, duplicate delivery and expired records. Bound retries and garbage collection.

**Exit evidence** — Real dual-board builds, failures and cancellation leave no official attempts. A failed second target, stale worker, mismatched artifact, revoked enrollment or guessed ID cannot yield uploadable firmware.

## 5. Connect the learner, teacher and device experiences

- [ ] Use explicit runtime selection in [workspace](../../../packages/web/src/app/%28studio%29/academy/%5BacademySlug%5D/learn/exercises/%5BmaterialId%5D/_components/workspace.tsx), staff practice, student view and live tutoring. Extend [language mapping](../../../packages/web/src/lib/workspace/exercise-language.ts), [file coercion](../../../packages/web/src/lib/workspace/file-bundle.ts) and [multi-file editor](../../../packages/web/src/components/editor/multi-file-editor.tsx). Always put plain pasted source in `sketch.ino`. Test empty starters, read-only tabs, intentional clearing, IndexedDB recovery and route changes during autosave.
- [ ] Implement the toolbar, onboarding, board-specific diagnostics, Run history and local device panel. Separate transport, board verification, uploader and serial monitor behind replaceable interfaces. Invalidate stale results on [collaborative edits](../../../packages/web/src/lib/monitoring/yjs-bundle.ts). Test that [monitoring](../../../packages/web/src/lib/monitoring/use-student-monitoring.ts) mirrors no raw serial data or device actions. Localize all controls and failure states.
- [x] In [submission admission](../../../packages/api/src/learn/submission-admission-read.ts) and [submission service](../../../packages/api/src/learn/submission.service.ts), enforce the design's manual policies. Use `requestId` and `manualAssessmentVersion = 1`. Freeze canonical bundle, profile and assessment at insert with `RECORDED` and `score = null`. Preserve the original request hash for replay before re-composing against changed author files. Keep the [immutable receipt protections](../../../packages/api/prisma/migrations/20261112090200_manual_programming_invariants/migration.sql). Apply the same file validation to [staff practice](../../../packages/api/src/learn/staff-practice.service.ts).
- [ ] Render the frozen bundle in [history](../../../packages/web/src/components/student-history/submission-workspace.tsx) and staff review. Align [outline](../../../packages/api/src/learn/curriculum-outline.service.ts), [student overview](../../../packages/api/src/learn/student-overview.service.ts), [manual results](../../../packages/api/src/learn/manual-assessment-read.ts) and [teacher progress](../../../packages/api/src/teach/teacher-progress.service.ts) with the three separate counts. Test new submissions, published zero, feedback corrections, exclusions and revoked staff access.

**Exit evidence** — Complete the [classroom scenarios](../../qa/2026-12-14-arduino-classroom.md) with synthetic accounts. Recovery, grading and compilation remain independent.

## 6. Verify read budgets and release in stages

- [ ] Read initial data during server rendering with [server-read.ts](../../../packages/web/src/lib/server-read.ts) and cached account and academy context. Reuse [curriculum readers](../../../packages/api/src/learn/curriculum-read.ts) and [academy access](../../../packages/api/src/authorization/academy-access-read.ts). Resolve each access decision once per request, start independent reads together and batch related rows. Keep files, descriptions, solutions, logs and manual content off outlines. No per-item queries or new background polling.
- [x] Use an isolated harness based on [test-c-cpp-local.sh](../../../packages/api/scripts/test-c-cpp-local.sh) for Docker PostgreSQL, Redis, local storage, synthetic identities, an Arduino worker and Playwright. Bind `DATABASE_URL`, `DIRECT_URL` and `COVE_INTEGRATION_DATABASE_URL` to the disposable database. Never target shared Supabase. Verify the integration suites ran without skips.
- [ ] Count Prisma query events following [navigation-performance.integration.spec.ts](../../../packages/api/src/content/navigation-performance.integration.spec.ts). Compare before and after for bootstrap, outline, admission, history, review and teacher reporting. Vary files, attempts and enrollment count independently. Assert constant statement counts as fixtures grow, no extra outline query for Arduino, and document changed counts in the implementation commit.
- [ ] Extend the unit and integration suites before running these existing entry points inside the isolated environment. Add dedicated worker, browser, board and classroom tests. The commands alone do not prove hardware support.

```sh
pnpm typecheck
pnpm --filter @cove/shared test language source-files arduino
pnpm --filter @cove/api test programming-review.integration navigation-performance.integration arduino
pnpm --filter @cove/web test exercise-language exercise-draft file-bundle use-draft-autosave yjs-bundle use-student-monitoring arduino
pnpm --filter @cove/web i18n:check
pnpm deploy:validate
```

- [ ] Release compatible readers and rollback guards first. Deploy the isolated worker with admission closed. Qualify the image, then enable staff preview, one pilot academy and finally the tested classroom size. Keep a compatible reader available if a feature switch is turned off. Stop new admissions, drain or cancel queued jobs, revoke outstanding artifact access and preserve drafts and receipts during rollback.
- [ ] Record the [qualification decision](../../qa/2026-12-14-arduino-classroom.md#release-decision) and remaining limits. Stop temporary servers and workers. Verify local port 4000 is free, identifying the process and working directory before stopping any Cove listener.
