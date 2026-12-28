# PDF + Arduino practice

28 December 2026 · Implemented locally · [Implementation plan and verification](../../arduino/pdf-practice-plan.md)

## Outcome

A teacher can pair a wiring guide with a starter sketch in one Arduino exercise. Students can follow the diagram while editing, compiling and uploading the sketch. The exercise opens with the same PDF reader and problem statement tabs as [Python PDF practice](2026-10-19-pdf-theory-and-coding-practice-design.md) and uses the existing [Arduino workspace](2026-12-14-arduino-design.md).

## Choosing a material

In both the Platform Library and academy course builder, offer these choices in a regular Arduino lecture. Keep the other material choices unchanged.

| Author choice | What the student opens |
| --- | --- |
| PDF document · PDF 문서 | A full-width reader for a standalone lesson |
| Arduino practice · 아두이노 실습 | The existing sketch workspace with written instructions |
| PDF + Arduino Practice · PDF + 아두이노 실습 | One exercise with a reference PDF beside the sketch |

The combined choice starts an ungraded exercise. It is unavailable in tests and quizzes. Existing courses keep their content and grading settings. A teacher chooses which lessons to pair.

## Authoring and publication

1. A curriculum manager selects the combined choice, names the exercise and prepares the starter sketch. The Arduino board profile and file permissions work as in ordinary Arduino practice.
2. The author selects an eligible PDF from any lecture in the same course or uploads a supplementary PDF. A main-only document must first be made available as both main and supplementary. A supplementary-only document adds no separate step in the student outline.
3. Save requires a valid sketch and a linked PDF. Written instructions are optional. If the author cancels after uploading, the saved PDF remains available for reuse. The dialog explains this before the author exits.
4. Publishing requires a ready, visible document in a visible lecture and module. A link never grants additional access. An academy importing or syncing a Library lesson must receive a link to its own copy of the document.
5. Reopening the exercise restores its PDF and sketch. A curriculum manager can replace the link or remove it once the exercise has written instructions. Removing a link leaves the document and other exercises intact. Staff with exercise-only permissions can edit the sketch without changing the link.

## Student and staff experience

- **Opening the exercise.** Show the reference PDF first. On desktop, keep the document on the left and the sketch editor and console on the right. On narrow screens, use the existing workspace switcher. The editor remains available while the PDF loads.
- **Reading while coding.** Page controls move within the PDF. Lesson navigation moves between course materials. Switching to the problem statement, zooming or entering fullscreen preserves the draft and board connection. If there are no extra instructions, the statement tab points back to the PDF.
- **Using a board.** Students can read, edit and compile without a board. Upload requires a connection and a successful build of the current sketch. A sketch edit requires a new build. Serial Monitor remains available under the existing Arduino connection rules.
- **Grading.** Practice has no Submit action, score or required completion credit. Attaching a PDF to a manual-review exercise preserves its review policy. Only an explicit submission sends that work for review. PDF navigation, Compile and Upload never submit work.
- **Staff practice.** Authorized staff can rehearse the same linked exercise in their private workspace. Their work has no effect on student drafts, grades or progress.
- **Unavailable PDF.** If access changes or delivery fails, explain the problem without exposing the document. Keep the statement and sketch available while the user still has exercise access.

## Acceptance example

An instructor creates **Blink with a wiring guide** in the Library using a two-page PDF and an editable `sketch.ino`. After import, an enrolled student opens the exercise, reads page two, changes the blink interval, switches to the statement and returns to the PDF. The edit survives. The student compiles without USB, then connects a board and uploads. The LED follows the edited interval and no submission or score appears. The instructor can repeat the exercise in staff practice without changing the student's work.

The [verification checklist](../../arduino/pdf-practice-plan.md#verification-and-acceptance) separates browser, permission and physical board checks. This feature introduces no simulator, automatic hardware grading or automatic conversion of existing materials.
