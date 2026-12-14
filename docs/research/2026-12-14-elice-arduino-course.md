# Elice Arduino Lab and the gaps in Cove

14 December 2026 · [D.LAB Arduino Basics v2.0, course 768720](https://dlab.elice.io/lxp/courses/768720/lectures/all) · Cove `f60f1e18`

## What Cove needs to reproduce

Students work on an Arduino sketch beside the lesson. **Compile** builds firmware
for two boards. **Upload** transfers the appropriate firmware to a physical
board. **Submit** hands in source code. All three actions have different
outcomes. A successful build says nothing about whether a sensor, display or
motor behaved as the teacher intended.

In all three exercises whose grading scripts I inspected, Submit acknowledges
the hand-in and sends a fixed **0**. The script never checks the hardware or
recompiles the sketch. Treating that zero as a final teacher grade in Cove
would mark an unreviewed exercise complete.

One important compatibility failure surfaced during testing. The course's own
LCD starter calls `lcd.init()`. Both board builds failed because Elice selected
a library without that method. **Test the starter against the actual installed
library before accepting a runtime for Cove.** Checking the header name alone
would have missed this failure.

## Scope and evidence

I opened the private course in its Manager view, inspected the lecture list,
learner-facing workspaces and author settings, and used Compile twice on
unchanged files. I did not edit source, save settings, start a test, submit
work, grade a learner, grant device access or flash hardware. Compile can
leave a Run entry in the account's history. The notes below summarize behavior
without copying the course slides, solutions or helper scripts.

| Sample | Observed in the course | What that establishes |
| --- | --- | --- |
| [Week 1 lecture](https://dlab.elice.io/lxp/courses/768720/lectures/6658916) and [homework](https://dlab.elice.io/lxp/courses/768720/lectures/6658917) | Driver and desktop IDE setup, theory, a hidden answer, supplementary links, eight quiz items | The course mixes reading, hands-on work and quizzes. |
| [Week 2 LCD mission 1](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715976) | Illustrated target and an editable LCD example. I compiled the supplied sketch and opened its Run record. | A learner can build before connecting hardware. The terminal and history contain diagnostics. |
| [Week 2 LCD mission 2](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715977) · [author settings](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715977/edit) | Hint sketch, LCD library task, Submit enabled, score included, file tree initially closed | The instructor can provide a starter and ask students to explain the result. |
| [Week 2 homework 1](https://dlab.elice.io/lxp/courses/768720/lectures/6658919/lecturepages/54715979) · [author settings](https://dlab.elice.io/lxp/courses/768720/lectures/6658919/lecturepages/54715979/edit) | Empty sketch, physical inputs and LED, serial debugging tips. I compiled the empty file. | A blank editor is intentional here. A failed build leaves the submission fields empty. |
| [Week 11 project](https://dlab.elice.io/lxp/courses/768720/lectures/6658937/lecturepages/54716099) · [author settings](https://dlab.elice.io/lxp/courses/768720/lectures/6658937/lecturepages/54716099/edit) | The instructions also refer to testing in the desktop IDE and pasting the result. The sketch directory includes a project header. | Support multi-file starters and work brought back from an external IDE. |

The two Week 2 exercises with author links above and the Week 11 project
all use the same two board targets and the same receipt-and-zero grading
behavior. Other materials may use different settings. The observations do
not establish the learner's post-submit screen or completion rule.

## Course structure and progress

The 23 lecture entries cover 11 weeks. The 21 published regular lecture and
homework entries add up to **123 items** using the displayed progress totals.
A separate [Week 9 test](https://dlab.elice.io/lxp/courses/768720/lectures/6658932)
shows 10 questions and a 50-minute limit. A further
unpublished project collection shows nine items. Neither is included in 123.

| Week | Main topic | Main items | Homework items |
| --- | --- | ---: | ---: |
| 1 | Board setup, digital input and output | 7 | 8 |
| 2 | Debugging, serial monitor and LCD | 7 | 4 |
| 3 | Sensors, first group | 11 | 2 |
| 4 | First sensor project | 11 | 1 |
| 5 | Sensors, second group | 8 | 1 |
| 6 | Second sensor project | 6 | 2 |
| 7 | Sensors, third group | 8 | 1 |
| 8 | Third sensor project | 9 | 1 |
| 9 | Button controller, plus the separate test | 8 | 4 |
| 10 | Interrupts, PWM and advanced LCD work | 15 | 4 |
| 11 | Final project with a custom header | 5 | — |
| **Total** | | **95** | **28** |

The lecture drawer shows numbered materials and completion counts. The
manager can navigate unpublished answers. Week 2 has seven counted items and
two unpublished answers, so its LCD missions show positions 8/9 and 9/9 in
the manager workspace. The second mission's Next Lecture leads to homework
1/4. Supplementary materials have a separate section outside the curriculum.
Keep navigation position, completion count and grade inclusion distinct.

## Exercise workspace observed as a manager

1. The Arduino Lab welcome dialog explains connection, verification, upload
   and submission, links to help and offers an optional reminder preference.
   It calls compilation Verify. The actual toolbar says Compile.
2. The left pane shows rich instructions, pictures and hints. The right
   pane opens `~/sketch/sketch.ino` in a tab above the terminal. It can start
   empty or contain teacher code. The editor and board have independent
   connection indicators. The editor was connected with the board disconnected.
3. Compile, Upload and Submit share a toolbar with last submission score
   and time, Connect and help. All three were available with no board.
   During a build, Compile and Upload show progress. I saw Submit temporarily
   disabled in one run and available during another. Its visual state alone
   does not prove a prerequisite.
4. The More menu offers environment details, editor preferences, code
   revisions, execution/submission history and sharing. The LCD compile
   appeared as a timestamped Run with a file tree and terminal transcript.
   The last submission score and timestamp remained unset.
5. The top bar includes the lecture and material, a drawer and Leave.
   Manager controls included View Solution, Tutoring and Edit. The solution
   dialog offers Copy. The footer offers previous/next navigation, position,
   sharing, feedback and fullscreen. Learner access to solutions was not tested.

## Compiler and device behavior

The author-facing runner invokes Arduino CLI on the **whole sketch directory**
twice and sends both resulting files from the build environment. This explains
why a board is unnecessary during Compile.

| Board | Arduino CLI target | Firmware |
| --- | --- | --- |
| Uno | `arduino:avr:uno` | `firmware.uno.hex` |
| Mega | `arduino:avr:mega` | `firmware.mega.hex` |

The first homework reports the environment **Arduino with additional libraries**,
3 CPU cores, 10 seconds, 512 MB and no GPU, VNC or HTTP preview. These are
exercise settings. The compiler transcript identifies the AVR core path as
1.6.23 and Wire as 1.0. It does not identify an exact LCD package version.
The project starter contains both `sketch/sketch.ino` and
`sketch/RunGame_Header.h`. Its header includes `Wire.h` and
`LiquidCrystal_I2C.h`. The homework starter has just the sketch inside that
folder. A platform helper sits outside the sketch directory.

| Compile probe | Observed outcome | Implication for Cove |
| --- | --- | --- |
| Empty homework file | Compilation failed, followed by a missing Uno firmware file error from the transfer helper. | Preserve the original compiler message and stop before transfer if an artifact is missing. |
| Unmodified LCD mission 1 | Both passes found the LCD header and reported a missing `init` member at `sketch.ino:7:7`. The transfer helper then failed on missing firmware. | Test the LCD constructor and methods against pinned dependencies. Group diagnostics by board and keep file and line references. |

Neither probe produced usable firmware. The filenames above come from
the runner settings. The LCD run still showed busy Compile and Upload
controls when its error transcript was already available in history.
After both probes, the manager's Week 2 counters were unchanged at 0/7 and
0/4. This establishes the displayed counts for this account only.

**Connection check.** I clicked Connect in the LCD mission. Chrome opened
its serial-port chooser. I canceled without selecting any device. The
editor stayed connected, the board stayed disconnected and Connect remained
available.

**Hardware behavior from documentation.** The [Elice Arduino guide](https://help.elice.io/help/en/docs/elicelxp/for-student/etc/arduino)
lists Chrome, Edge and Whale for Uno and Mega. It describes Connect or
Upload opening the browser's serial chooser when disconnected. After selection,
Upload writes and verifies firmware, reports progress in the console and
shows the connected model, Disconnect and a baud-rate selector. Match the
rate to `Serial.begin()`. A changed sketch requires a fresh build and upload.
The [disconnected](https://help.elice.io/help/en/assets/images/arduino-01-compile-2f1575dd423126ac3dc2d41679e5d322.png)
and [connected](https://help.elice.io/help/en/assets/images/arduino-04-upload-complete-2bc567c25ec84df536a9286c1b105571.png)
examples show the two states. The guide covers canceled selection, busy ports,
unsupported boards, upload timeouts, unplugging and unreadable serial text.
Actual transfer, verification and serial communication remain untested here.

## Authoring and scoring

The quick-edit dialog confirms **Arduino** as a programming exercise type
alongside CLI programming and other environments. The full editor separates
description, instructions and solution from skeleton files, grader code,
basic information, grading settings, achievement, AI guidance and environment.
The instructor can link supplementary material. Basic Info controls grade
inclusion, whether submission is enabled and whether the tree starts closed,
open or disabled. The [Elice author guide](https://help.elice.io/help/docs/elicelxp/for-admin/material/exercise/create)
describes the Arduino exercise type and the independent submission and
score settings.

Both inspected Week 2 author forms had Submit enabled, exclusion from scores
unchecked and the tree initially closed. They showed absolute grading. The
grade form describes capping the grader score at the material's points.
In all three inspected graders, standard input/output tests were unconfigured.
The effective grader simply acknowledges receipt of the source and returns
zero. It has no input from a physical device. The welcome dialog's generic
description of automatic scoring does not establish an automatic correctness
test for these exercises.

[Elice documents manual score adjustment](https://help.elice.io/help/docs/elicelxp/for-admin/material/exercise/grading/manual)
through Tutoring once a submission exists. I did not inspect learner records
or change a grade. Whether teachers routinely adjust those zeros, how
resubmission affects a prior adjustment and what counts as complete here
remain unverified.

## Cove gap analysis

These are findings from the current repository and recommendations for a
future implementation. This audit changes no application behavior.

| Area | Cove today | Work needed for this course |
| --- | --- | --- |
| Course and exercise type | The [shared language rules](../../packages/shared/src/content/language.ts), [database enums](../../packages/api/prisma/schema.prisma#L231) and [course picker](../../packages/web/src/components/studio/course-language-field.tsx) cover Python, C/C++ and Web courses. | Give authors an Arduino option and carry it through library copies, course publishing, exercises, drafts, submissions and history. Elice selects it per exercise. A dedicated course option is a Cove design recommendation. |
| Course materials | Existing reading, PDF, video, quiz, test and programming workspaces cover much of the course. [Outline progress](../../packages/api/src/learn/curriculum-outline.service.ts#L408) and [overview progress](../../packages/api/src/learn/student-overview.service.ts#L610) have Web-specific reading rules. | Check that main reading items count consistently in mixed Arduino lectures. Exclude hidden answers and supplementary items from learner navigation. Keep the grade denominator separate from the navigation count. |
| Author and learner files | The [multi-file editor](../../packages/web/src/components/editor/multi-file-editor.tsx) supports tabs and starter files. [Path validation](../../packages/shared/src/content/source-files.ts#L41) rejects `.ino`. [Editor mappings](../../packages/web/src/lib/workspace/exercise-language.ts) default unknown languages to Python. | Open `sketch.ino` with C++ highlighting. Preserve a blank or seeded sketch, sibling headers, file visibility, file-tree settings and the whole project in drafts, tutoring and history. |
| Compile | The [native build contract](../../packages/grading-runtime/src/contract.ts#L75) accepts C and C++. [Native admission](../../packages/api/src/judge/native-admission.ts#L104) selects GCC for non-Python languages. The [learner workspace](../../packages/web/src/app/(studio)/academy/%5BacademySlug%5D/learn/exercises/%5BmaterialId%5D/_components/workspace.tsx#L135) chooses a browser runtime for languages outside that compiled pair. | Route Arduino explicitly to a bounded Arduino CLI build. Compile both targets from one source snapshot, label diagnostics, report resource use and keep the two firmware results tied to that snapshot. |
| Device and serial | No Arduino transport or serial monitor was found in Cove. | Add browser port selection, board identification, firmware transfer, verification progress, a baud selector, serial input/output, disconnect and retry. A serial connection alone does not flash firmware. Keep compile and hand-in usable without a board. |
| Submit and teacher review | [Manual submission](../../packages/api/src/learn/submission.service.ts#L157) stores source without a judge job. The [manual review test](../../packages/api/src/learn/programming-review.integration.spec.ts#L148) distinguishes pending from an awarded zero, which completes the exercise. | Reuse the source receipt and teacher feedback path. Preserve the distinction between a placeholder value and a published grade. Keep submission optional and score inclusion independently configurable. |
| History and tutoring | Cove already has [student history](../../packages/web/src/components/student-history/history-workspace.tsx) and [staff practice](../../packages/api/src/learn/staff-practice.service.ts). | Show the exact sketch and headers per attempt. Keep builds with terminal logs separate from submitted work. Confirm staff practice stays outside learner grades and never takes control of another person's USB device. |

### Implementation choices to validate

1. **Build the project as a sketch.** The [Arduino sketch specification](https://docs.arduino.cc/arduino-cli/sketch-specification/)
   requires the main file to match its folder. The [build process](https://docs.arduino.cc/arduino-cli/sketch-build-process/)
   includes source preprocessing and library selection. Pin the AVR core and
   compatible library revisions. Test original, minimal examples of the LCD
   constructor with address and dimensions, `init()`, backlight, cursor and
   print calls, plus a project-local header. The installed library set beyond
   the observed dependencies still needs an inventory.
2. **Keep build and device state independent.** A new edit invalidates the
   previous upload candidate. Match the detected board to the correct image,
   and stop on ambiguous or unsupported hardware. Implement the port prompt
   from a direct user action as described in the [Web Serial guide](https://developer.chrome.com/docs/capabilities/serial).
   Release the port on disconnect or navigation. The precise board detection
   and flashing protocols used by Elice were not established.
3. **Keep submission and progress independent.** For the three sampled
   assignments, acknowledge receipt even when no board is connected.
   Cove's pending review state is the closest existing model. If matching
   Elice's numeric result is required, represent the initial zero separately
   from a teacher's final zero. Verify the actual student-facing receipt,
   progress and next-attempt behavior in an isolated course before deciding
   how to display that value. No evidence here supports an automated LED,
   sensor or LCD correctness verdict.

## Acceptance checks for a future Cove implementation

| Check | Evidence to capture |
| --- | --- |
| Mixed lecture | Published counts agree across the drawer, overview and lecture. Opening and leaving an untouched blank or prefilled sketch preserves [untouched exercise behavior](../superpowers/specs/2026-12-11-untouched-exercise-progress-design.md). |
| Starter and project | Reload restores edits and the exact header set. A valid LCD starter builds on Uno and Mega. An incompatible library gives a useful error at the offending file and line. |
| Failed build | Empty and invalid sketches never produce a stale upload. Busy indicators clear, diagnostics remain available and the submission score and time stay unchanged. |
| USB and monitor | On each real board, verify connection before and after compilation, upload while disconnected, progress, verification, serial receive and send, baud changes and disconnect. Check cancel, busy port, unsupported browser or board, unplug, timeout and reconnect. |
| Hand-in | In a disposable class, test disabled Submit, submission without compiling, resubmission after edits, teacher feedback, an actual zero grade, score exclusion and teacher practice. Record learner progress at each step. |
| Scale | Reuse the existing curriculum readers and server-rendered data. Measure any changed read path with [Prisma query events](../../packages/api/src/content/navigation-performance.integration.spec.ts) against disposable Docker PostgreSQL. Compare small and expanded fixtures, including multiple headers and attempts. |

The highest-value remaining checks are a successful build and flash on each
board, the library versions needed by the remaining weeks, and an end-to-end
student submission followed by teacher grading. The midterm was left unopened.

## Audit checks

I recounted the published items against the course list after the probes,
checked all 17 local links and ran the existing language, source-file,
programming-review and editor-language unit tests. All 40 tests passed.
They cover Cove's current behavior. No Arduino implementation or database
read path changed in this pass.
