# Arduino exercises in Cove

14 December 2026 · Design based on Cove `f60f1e18` · [Local implementation and limits](../../qa/2026-12-14-arduino-results.md)

[Implementation checklist](../plans/2026-12-14-arduino-implementation.md) · [50-student qualification](../../qa/2026-12-14-arduino-classroom.md) · [Elice observations](../../research/2026-12-14-elice-arduino-course.md)

## What a student should be able to do

Open a lesson, edit an Arduino sketch beside its instructions, compile it without a board, then connect a classroom Uno or Mega over USB and upload the matching firmware. Watch serial messages, change the sketch and try again. Submit the files to a teacher even when the board is at school and the student is at home.

A teacher can publish a blank assignment, an LCD starter or a multi-file project, try it privately and review the exact files a student handed in. A class of **50 students** must be tested together before rollout.

| Action | Needs | Success changes | Leaves alone |
| --- | --- | --- | --- |
| **Compile** | Valid project structure and build service | One Run with a frozen sketch, diagnostics and results for both boards | USB state, submission time, score and completion |
| **Connect** | Supported browser, local permission and a port | Local connection indicator and board identity when confirmed | Files, Run history and grades |
| **Upload** | A current build and a verified compatible board. Prompt for the port if disconnected | Local write and verification result for that board | Submission history, grades and progress |
| **Submit** | Enabled hand-in and a valid source bundle | A timestamped, immutable receipt awaiting teacher review | Device state and compiler queue |
| **Publish review** | Current teaching access to the class and a receipt | Score, feedback and completion for the reviewed attempt | Source files and earlier review versions |

### Evidence and choices

The [course audit](../../research/2026-12-14-elice-arduino-course.md) verified two failed compiles, three author configurations and a canceled port chooser in Manager view. The [Elice device guide](https://help.elice.io/help/en/docs/elicelxp/for-student/etc/arduino) describes a successful upload and serial use. We did not observe a real flash, a learner hand-in or a teacher changing a grade. The following decisions describe Cove.

- **Use the existing course and programming workspace.** Give authors an Arduino course option. Elice selects the environment per exercise. Cove already enforces a course language, so this version keeps coding exercises in one family and allows the existing non-coding materials alongside them.
- **Compile on a worker and flash in the browser.** A pinned toolchain gives every student the same library versions. A compiler installed on every laptop complicates setup. A browser-only compiler would need a separately qualified AVR toolchain and library distribution. A separate worker queue lets Cove move compilation off the main AWS server if the classroom test requires it.
- **Use teacher review.** Three inspected Elice graders acknowledged receipt with zero and ran no hardware check. Cove treats a teacher's zero as a completed review. Show *Submitted · Awaiting review* with no score until a teacher publishes one. Neither successful compilation nor a verified upload proves that a physical circuit works.

## Authoring and curriculum

Use `CourseLanguage.ARDUINO` and `ExerciseLanguage.ARDUINO` on existing `PROGRAMMING_EXERCISE` materials. Respect the course language lock and existing permissions, visibility, revisions and library publishing rules. Keep quizzes on their existing representation. Allow regular lectures and homework in the pilot. Keep Arduino coding items out of timed tests until exam behavior has been qualified. Existing non-Arduino tests stay available.

Authors edit instructions, images, hints, optional solutions, project files, opening tabs and the file tree. Default to a closed tree with `sketch.ino` open. Offer a blank starter, an editable template and visible read-only headers. Show supported boards and the selected library versions. Provide a staff preview with private Compile and local device controls. Solutions follow existing disclosure permissions. They never enter the starter or compiler inputs.

| Author setting | Stored policy | Learner result |
| --- | --- | --- |
| Submit off | `PRACTICE_ONLY` | Compile, Upload and serial remain available. No hand-in or points |
| Submit on, score excluded | `MANUAL_REVIEW`, `includeInScore = false` | Receipt and feedback, omitted from score totals |
| Submit on, score included | `MANUAL_REVIEW`, `includeInScore = true` | Receipt, feedback and published score bounded by `maximumHundredths` |

Default new Arduino exercises to Submit on and score included, matching the sampled assignments. Disable the score control when Submit is off. Reject automatic STDIO cases, arbitrary grader commands and custom package installation. Preserve the project, policy, library profile and solution visibility through duplication, library adoption, release, sync and restore. Reject unsupported imports or exports explicitly before writing anything.

### Sketch format

Use Cove's [project and file bundle](../../../packages/shared/src/content/source-files.ts) even for a single empty file. The first version has one root-level `sketch.ino` and optional sibling `.h` files. Authors define the file list. Students can edit writable contents, including pasting from the desktop IDE. They cannot rename the entry point, add other sources or supply hidden files. Keep the entry point writable. Show every editable file through tabs when the tree is disabled.

- Store `ExerciseProject` version 1 with `sources = ["sketch.ino"]` and `includeLearnerSources = false`. Derive `starterCode` with `starterBundleFor`. Keep an empty editor distinct from an absent file. A manual submission must contain some non-whitespace editable source after decoding. File markers and read-only starter text alone do not qualify.
- Enforce 32 files and 100,000 characters including encoded markers. Accept flat ASCII filenames up to 63 characters under the [Arduino sketch rules](https://docs.arduino.cc/arduino-cli/sketch-specification/). Reject path separators, reserved names, duplicate case variants, embedded `//@cove-file` lines, unexpected or missing files and binary data. Rebuild read-only files from the current author revision on the server.
- Materialize `sketch/sketch.ino` and its sibling headers in a private job directory. The whole directory is the sketch. Use a versioned, digest-pinned profile for CLI, AVR core, compiler and libraries. Include Wire and one tested LiquidCrystal_I2C implementation. Record exact package identities, hashes and licenses. Verify dependency selection against the [Arduino build process](https://docs.arduino.cc/arduino-cli/sketch-build-process/). Inventory other course dependencies before claiming coverage of all 11 weeks.

## Student workspace

Keep Cove's split layout, navigation drawer, previous/next actions, tutoring and history. Add a dismissible first-use guide and help link. The toolbar shows **Compile**, **Upload**, **Submit** when enabled, last submission time and review state, and **Connect / Disconnect**. Keep editor sync status separate from board status. Highlight sketches and headers as C++ while labeling the project Arduino. Announce state changes to assistive technology and support keyboard operation, light/dark mode and Korean, English and Vietnamese.

- Opening, switching tabs, connecting, compiling untouched code or viewing history creates no draft or completion. Save real edits through the [existing autosave rules](2026-12-11-untouched-exercise-progress-design.md). Restore the full bundle on reload. Keep historical snapshots read-only unless the student explicitly restores a copy.
- Capture the current editor contents on Compile, even during autosave. Show queue position if available, then per-board progress, diagnostics, elapsed time and flash/RAM usage when reported. Clicking a diagnostic opens its file and location. Keep the primary error visible. Always clear busy controls on completion, cancellation, timeout or disconnect.
- Any local or shared edit, reset, project revision, profile change or newer Compile invalidates the upload candidate immediately. Preserve old Run details and label them out of date. Scope results to the current user, academy, class or staff practice, material and workspace generation. A late result must never replace a newer one. Submit takes its own current snapshot even if a build is pending or failed.

## Build and firmware contract

1. **Admit.** Authenticate the actor, resolve current class and material access or private staff practice, and validate the project and feature settings. Accept a client request UUID, context, project revision and bundle. Compute the effective files server-side. Freeze the files and profile digest. Hash an unambiguous versioned encoding of the ordered paths and exact UTF-8 bytes plus profile and board targets. Keep request identity separate from the build hash. Identical retries return one Run. Reusing the request ID with different input is a conflict.
2. **Queue.** Persist the Run and dispatch its ID to a dedicated BullMQ queue for the profile digest. Reconcile missed dispatches. Limit each learner to one outstanding build and bound outstanding work per academy. Return a retryable busy response on overload. States are queued, building and one of succeeded, failed, canceled or timed out. Deliver changes through an authorized event stream with a status read on reconnect.
3. **Build.** Run Arduino CLI twice, sequentially from identical files in isolated output directories. A source error on one target still permits diagnostics for the second. A resource breach ends the job. No learner program runs on the host. The jailed process has no network, credentials, host devices or writable toolchain. Limit CPU, memory, processes, work space, diagnostics and total wall time. Destroy job files on every exit.
4. **Publish.** Require two successful builds with valid application-only Intel HEX outputs. Publish them together. If either fails, keep diagnostics for each attempted target and expose no firmware. Never substitute a bootloader image or a previous Run. Record the target, length and SHA-256 for each result. Publish only if the job still owns the current lease.
5. **Retrieve.** Serve the selected artifact through a same-origin, private, no-store route after checking ownership, scope, current access, project/profile revision, build hash, target and expiry. Recheck the active editor generation and verify bytes in the browser before writing. Expire firmware after **15 minutes** in the pilot. Expiry prompts a fresh Compile. Leave the source and sanitized diagnostics available in Run history under a separate proposed **30-day** retention window, subject to earlier account or course deletion. Submissions follow Cove's existing retention.

| Target | CLI board identifier for Cove | Application result | Upload profile |
| --- | --- | --- | --- |
| Uno R3, ATmega328P | `arduino:avr:uno` | `firmware.uno.hex` | AVR `arduino` |
| Mega 2560, ATmega2560 | `arduino:avr:mega:cpu=atmega2560` | `firmware.mega.hex` | AVR `wiring` |

Elice used `arduino:avr:mega`. Cove pins the processor explicitly. Check the [Arduino AVR board definitions](https://github.com/arduino/ArduinoCore-avr/blob/master/boards.txt) at the selected core revision. Other boards, including Uno R4, require separate qualification.

## USB and serial

- On a supported desktop browser over HTTPS, request a port directly from a **Connect** click, or an **Upload** click with a current build and no port. Open the chooser before any awaited network call. If the build is stale, ask for Compile first. Cancellation leaves the editor usable. Unsupported browsers retain Compile, history and Submit, with desktop IDE guidance. See [Web Serial](https://developer.chrome.com/docs/capabilities/serial) and [port selection requirements](https://developer.mozilla.org/en-US/docs/Web/API/Serial/requestPort).
- Give one local controller exclusive ownership of the port. Use a qualified uploader for both AVR profiles. Treat USB identifiers as hints. Confirm the board and processor through a supported handshake before writing. Fail closed on ambiguity, mismatch or unsupported hardware. Explicit Upload is required every time. Connecting or reopening a lesson never writes firmware.
- Pause the monitor and release its stream locks. Validate the artifact, address ranges and size for the confirmed board. Show connecting, writing, verifying, then verified or a specific error. Verify the written bytes. After writing starts, finish or report interruption for that frozen version. An edit during transfer marks it older than the editor. Never resume an interrupted write automatically.
- Restore the monitor at the user's selected baud rate after releasing the uploader. Support receive, send, line ending, clear and a bounded scrollback. Explain matching the sketch's `Serial.begin` setting. Handle busy ports, permission denial, unsupported devices, timeouts, unplugging and verification failure with an explicit retry. Release handles on disconnect, sign-out and navigation.
- Keep raw serial traffic and device identifiers inside the browser. Deliver firmware only to the authorized uploader. The serial panel must bypass Cove's mirrored terminal, tutoring sessions, analytics, history and AI context. Teachers can collaborate on source and inspect submissions. They cannot operate a student's USB port.

## Review and progress

Reuse [manual programming review](2026-11-12-manual-review-submissions-design.md). Freeze the effective visible bundle with the assessment settings when accepting a receipt. No build, upload, board or judge job is required. Preserve the original receipt on retries. The latest submission in the current class and grading revision determines the pending or graded display. A published zero completes that attempt. A new hand-in returns to awaiting review and preserves previous scores in history. Keep staff practice private.

Use three separate counts across the drawer, overview, history and teacher reports.

| Count | Proposed Arduino rule |
| --- | --- |
| Navigation | All visible, available main materials in order, including practice. Hide unpublished answers. Keep supplementary resources separate |
| Required completion | Main explanations and ready main PDFs follow the existing reading completion rule. Keep existing eligible quizzes, scored manual work and scored hosted videos. Exclude practice, score-excluded exercises and YouTube. Never grant completion for Compile, Connect or Upload |
| Points | Apply the existing grade rules only to score-included items. A pending review has no awarded score. Preserve a published zero |

The [classroom checklist](../../qa/2026-12-14-arduino-classroom.md) defines the evidence needed for rollout. Support for an entire course requires testing its actual classroom boards and libraries. No Elice content import, simulation, automatic sensor grading or production change is part of this proposal.
