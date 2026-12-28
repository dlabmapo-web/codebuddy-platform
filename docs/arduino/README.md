# Replacing Elice for Arduino Basics

16 December 2026 · [D.LAB course 768720](https://dlab.elice.io/lxp/courses/768720/lectures/all) · baseline `79c93771`

The goal is for an enrolled student to complete all eleven weeks and the midterm in Cove, and for a teacher to prepare, run, grade and recover a class. A build, an upload and a working device are separate checks. Keep Elice available until the school has validated the complete course.

## Scope and evidence

1. [Item checklist](items.md) covers 95 class items, 28 homework items and ten exam items. The optional nine unpublished items stay separate. The initial review used the outline, homework, selected prompts and exam previews. It did not verify every slide, video or exact sketch.
2. [Implementation contracts](implementation.md) describe the gaps and how to test each one.
3. [Classroom release checks](release.md) cover physical kits, content transfer, load and rollback.
4. [Previous bench evidence](../qa/2026-12-14-arduino-results.md) covers local builds, real USB and device checks. The [runtime guide](../operations/arduino-exercises.md) lists the nine academy libraries and feature flags.
5. [Full rehearsal](rehearsal.md) covers the private text transfer, ten-question test, scoring and remaining hardware checks.
6. [Live Arduino help](live-monitoring.md) records the 17 December teacher and student checks. The [engineering plan](live-monitoring-plan.md) and [two-browser rehearsal](live-monitoring-qa.md) cover teacher editing, following files and exercises, and sharing results.
7. [PDF + Arduino practice](../superpowers/specs/2026-12-28-arduino-pdf-practice-design.md) describes how to pair a PDF with a sketch and practice alongside it. The [implementation plan](pdf-practice-plan.md) covers the changes and verification steps.

## What works locally on 16 December

| Task | How to use it | Evidence and limits |
| --- | --- | --- |
| Lesson workspace | Use the same course outline, problem pane, editor toolbar and navigation as in Python and C. Compile takes the place of Run. Upload sits beside Compile. Connect is on the right beside the editor and board indicators. | Reset and Submit use the shared controls. Upload requires a successful build of the current sketch. Only Submit sends work for grading. |
| Arduino lab | Open a lesson, read the welcome guide and choose Connect. The info button reopens the guide. “Don't show again” applies to this account in this browser. | The guide skips automatic opening during exams and review. The editor indicator reflects editor readiness and browser connectivity. The separate board indicator tracks USB. |
| Week 3 graph | Open the Arduino serial panel and switch to Plot. Print one sample per line, for example `raw:768 volts:3.75`. | Browser checks use simulated serial input. The graph shows up to six series and 120 recent samples, with a separate scale per series. |
| Midterm Q2 | Choose ordering in the choice editor. Select the correct options in sequence. Students drag or use the move buttons, then submit. | Local checks cover exact order, invalid selections, drag, submission and reopening. Question images are scoped to the academy and course. The API test checks that students cannot load hidden answer images or images from another course through the question. Use the approved diagram and scoring key for the rehearsal. |
| Midterm Q9 and Q10 | Create Arduino exercises in a test and use manual review. Students compile, upload and submit separately. | Both projects compiled and received weighted teacher grades in the rehearsal. USB was simulated. Both need an integrated physical run. |
| Instructor files | In the project editor select one UTF-8 `.ino` and its root `.h` files together. Check the preview before replacing the draft, then save. | The main file becomes `sketch.ino`. Preflight checks direct includes and common secret patterns. Review files for sensitive data and compile before publishing. Course structure, media and answer keys still require separate transfer. |

For the first copied lesson, choose Arduino as the course language in Studio. Use practice for ungraded work or teacher review for a graded mission. Preview the instructions and starter sketch as a student. Click Connect, choose the Uno in the browser, compile the current sketch, then upload and check the physical result. After any edit, compile again. For a graded mission, submit separately and verify that the teacher can review the code and the student can see the returned score.

The local run on 16 December passed 96 API tests and the student and teacher browser scenarios. A separate web run passed 404 tests across the lab, editor, exercises and workspace. The browser covered a two-question sample and a ten-question rehearsal with a real compiler and simulated serial ports. It verified that compiling and uploading leave the question unsubmitted, that an explicit hand-in advances to the next question and that a refresh retains the submitted order.

Run `pnpm test:arduino:local` to reproduce the synthetic student and teacher sessions. Open `index.html` in the latest `test-results/arduino-local/native-arduino-*/` folder. The integration suite counts four database statements each for admitting a build, listing builds and checking ownership, seven for loading the Arduino question and eight for an illustrated choice question. The last count includes one batched image lookup. See the [Arduino integration tests](../../packages/api/src/arduino/arduino.integration.spec.ts) and [exam integration tests](../../packages/api/src/exam/exam.integration.spec.ts).

## Definition of done

For every current item record the source ID, authorized Cove counterpart and version, student action, expected output, observed output, submission/score, reviewer and test date. Award a pass only after checking the actual material. Keep incomplete evidence open. A test in one classroom cannot establish readiness for another campus. Restrict student data and assessment keys to approved systems.

The baseline has 60 suitable content formats, 16 items with some relevant physical evidence, 38 with code support, 13 requiring adaptation or hardware checks, three missing assessment interactions and three unresolved prompts. These counts explain where to start. They are not a percentage of verified parity.

Keep teacher grading for Arduino work unless the academy provides a separate grading rule. Three inspected Elice scripts acknowledged hand-in with a placeholder zero. Treating a student's pending review as a failing grade would be misleading.
