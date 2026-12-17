# Live Arduino help in Cove

17 December 2026 · Local implementation · Original baseline `bc76a369`

A teacher should be able to open a student's Arduino exercise, see where the student is pointing, help fix a header and see whether the next build worked. The student keeps control of the board and decides when to upload and submit.

[Engineering plan](live-monitoring-plan.md) · [Two-browser rehearsal](live-monitoring-qa.md) · [Course release](release.md)

## Available in the feature branch

Standard Arduino lessons now use the same live help session, shared document and mouse pointers as Python and C. The original read-only behavior came from missing learner file permissions in the teacher response. Cove now sends those rules on the existing exercise read and checks edits on the server. Open help to edit a permitted file. Changes appear for both people. A change makes earlier firmware stale.

The teacher's student output tab shows the reported board connection, compile results for each target, clickable error locations and upload progress or verification. Selecting a file locally pauses automatic following. Use **Return to live** to resume. Only the student operates the board. Serial lines and device identifiers stay on the student computer. Python and C continue to use their terminal output.

See [local evidence](live-monitoring-qa.md) for what was exercised and the remaining release checks.

## Before implementation at bc76a369

A student and a teacher used separate signed-in Chromium sessions on localhost. The student window was 1440 × 820 and the teacher window was 1620 × 970. The exercises were a two-file LCD project and a single-file Blink sketch. The compiler ran locally. This monitoring check did not involve a physical board.

| Action | Observed result | Decision |
| --- | --- | --- |
| Student edited source | The teacher saw edits in `sketch.ino`, `display.h` and Blink after roughly 119, 102 and 108 ms respectively. These are individual browser timings. | Keep the shared document. Measure again under classroom load. |
| Both pointed at code and instructions | Mouse arrows followed the same text across different window sizes and editor scroll positions. On different files the teacher saw a contextual message instead of an arrow on unrelated text. | Keep the existing pointer behavior. |
| Teacher entered help and typed | The student saw “Teacher is helping”. Both exercises still showed a read-only editor to the teacher. | Fix editable access for an authorized helper. |
| Student compiled successfully for Uno and Mega | The teacher's run panel still said the student had not run anything. | Show Arduino build results and student-reported upload state. |
| Student changed files, then moved from LCD to Blink | File selection stayed independent. The live label and sidebar changed, but the teacher had to choose **Return to live** to open Blink. | Follow the active file and exercise while the teacher is following. |
| Student connected USB or printed serial data | Unverified in this paired run. The current design keeps device data local. | Test status reporting separately. Keep serial text private by default. |

“Same place” means the same file and line or the same part of the instructions. Each person can scroll independently. The [shared pointer design](../research/2026-11-03-bidirectional-material-pointers-verification.md) shows mouse positions. It deliberately omits the other person's blinking typing cursor, selected text and typing-line highlight. Preserve that distinction across Arduino, Python and C.

## Classroom acceptance walkthrough

1. **Watch.** Open the student's current Arduino lesson from the class monitor. Show the live lesson, selected file and pointer. Watching alone leaves the editor read-only. If Cove normally starts help automatically, wait for the same server confirmation as manual help.
2. **Help.** After the session and draft are synchronized, the teacher can type in an editable file. The student sees the edit and help indicator. A locked header remains locked. Edits from either side invalidate the previous upload candidate. The student recompiles the changed sketch.
3. **Check the result.** The teacher sees progress and any error in the existing student's run panel. A visible file and line can be opened locally. The student chooses **Connect** and **Upload** on their own computer. The teacher can see whether verification succeeded and ask the student what happened on the kit. A verified upload does not establish that an LCD displayed text or a motor moved.
4. **Follow or pause.** When the student opens a header or the next Arduino exercise, follow automatically. A teacher choosing a different file, browsing another lesson, opening history or inspecting an error elsewhere pauses following. Show the live location and **Return to live**. That action returns to the latest allowed exercise and tab. A student never gets pulled to the teacher's location.
5. **Finish.** Leaving help immediately ends write access. Stopping the watch clears live results and pointers. The student retains the draft, USB connection and any upload already underway. Only the student's explicit **Submit** hands in work under the exercise's grading rules.

## How the workspace should look

Keep the shared Python and C workspace, problem pane, editor, navigation, blue Cove theme and existing Arduino welcome guide. Retain **Compile**, **Upload**, **Submit**, separate editor and board indicators and **Connect** in their current student positions. Keep the browser's own USB permission dialog. Use Cove components for any application menu or selector, with keyboard support and English and Korean labels.

On the teacher side, reuse the existing live header for follow state and the student's run panel for results. Keep teacher scratch work separate. Never offer remote USB selection, upload, reset, serial send, baud changes or student submission.

| Teacher view | Meaning |
| --- | --- |
| Waiting for student status | No current report, including older clients or a lost connection. Avoid inferring a disconnected board or an empty run. |
| Build | Show waiting, compiling, success or failure by target. Show a short safe error and visible location where available. Mark earlier results “Code changed” when the current draft differs. |
| Board and upload | Show student-reported connection, writing, verifying, verified, canceled or failed as available. Distinguish “Board disconnected” from “Monitoring disconnected”. |
| Serial | Keep private. With the optional pilot enabled, show only new shared text during an active grant. |
| Exam, history or preview | Preserve existing read-only and exam rules. Never attach new live device or result streams to these views. |

## Serial sharing is a separate decision

The [Arduino design](../superpowers/specs/2026-12-14-arduino-design.md) explicitly keeps the serial panel out of tutoring, mirrored terminals, history, analytics and AI. Ship editing, following and build status independently. Keep serial sharing disabled unless the academy approves a narrow change to that policy and the privacy tests pass.

For the proposed pilot, allow a student to share **new lines only** with one active helper. If the recipient is ambiguous, keep sharing unavailable. Explain that printed text may contain personal information or secrets. Show a persistent sharing indicator and **Stop sharing**. Never start on Connect, Upload, entering help or reconnect. No device identifiers, raw traffic, command history, prior lines, recordings or remote controls. A student can complete every exercise without sharing.

## Release decision

The first release needs editable help, correct following, current build and upload feedback, isolation and the [core rehearsal](live-monitoring-qa.md). The optional serial pilot has its own gate. Existing hardware tests and the full course rehearsal remain separate. These checks do not establish full Elice equivalence.
