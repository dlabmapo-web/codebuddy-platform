# Arduino Basics rehearsal · 16 December 2026

**Decision — keep Elice available.** A local student completed all ten questions and a teacher published the expected grade. The course materials still need a student-facing review. The physical checks below remain open. No live course, grades or firmware changed in this run.

## Course transfer

Source materials came from the academy's version 2 teaching folder. The private staging directory holds the original eleven protected presentations and one supplementary PNG (720,916,156 bytes total). File lengths matched the source metadata. Integrity and archive checks passed for the presentations, the PNG decoded, and the local SHA-256 values matched on reread.

| Week | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Slides | 86 | 54 | 54 | 47 | 47 | 51 | 44 | 59 | 64 | 59 | 69 |

The private index has 133 Elice links across 95 class items, 28 homework items and ten questions. All internal anchors and local file targets resolved. Each proposed slide range is a starting point for comparison. The CH340 reference remains unresolved. The link check did not verify the contents of every remote page.

The local import created 11 hidden lectures and 634 hidden explanations in disposable PostgreSQL. Three bulk writes and two bulk reads verified the extracted text and its week and slide position. Image-only slides can have empty text. The database is removed at exit. The original files and private index remain outside the repository.

Teacher text can contain solutions. Never expose this import to students. Produce separate approved student materials with images, videos, links and project files, then compare each [checklist item](items.md) in a student account. No standalone academy sketches or Week 11 header were found in the collection. The examples in this repository are substitutes.

## Midterm results

The private run used the ten Korean prompts from Week 9 slides 5–14 and the component diagram. The student started one timed attempt. The test verified the 3,000-second limit and finished early. Both diagram questions loaded the image. The student reordered thirteen shuffled labels, submitted seven written answers and completed the two practicals. Each practical compiled with the real AVR compiler. The test verified that a simulated USB upload left submission pending until the student clicked Submit.

| Question | Check | Grading used in rehearsal | Points |
| --- | --- | --- | ---: |
| 1 | Arduino explanation | Teacher | 5/5 |
| 2 | Component ordering | Exact sequence | 5/5 |
| 3 | Pin labels | Exact text | 5/5 |
| 4 | Output configuration | Exact text | 5/5 |
| 5 | LED command | Exact text | 10/10 |
| 6 | Debugging | Teacher | 5/5 |
| 7 | Analog input | Exact text | 10/10 |
| 8 | Mapping | Teacher | 10/10 |
| 9 | Clap counter | Teacher | 16/20 |
| 10 | Pedestrian crossing | Teacher | 20/25 |

After End Test the student saw grading in progress. The teacher graded all five pending responses with feedback. Both teacher and student views showed **91/100**. The two 80% grades deliberately test weighting. This score measures the fixture arithmetic only. Staff still need to confirm answer formats, accepted variations, manual review criteria and publication timing. The browser run did not wait for expiration or rehearse a network outage.

## Bench evidence and simulation

[Earlier physical results](../qa/2026-12-14-arduino-results.md) and the tester's photos confirm multiple working components, including the two-line LCD. No USB serial device was available for this run. The following host checks execute example sketch logic with simulated inputs and outputs. All nine sketches also built for Uno and Mega, 18 firmware builds. Pin assignments and thresholds are fixture assumptions. Do not use them as a wiring guide.

| Exercise | Automated observation | Remaining physical check |
| --- | --- | --- |
| Week 4 melody | Three melodies and silence | Check selection and sound together |
| Week 5 tilt | Two simulated changes drive the LED and buzzer | D8 changed once on the desk but did not repeat reliably. Repeat with a known working sensor. |
| Week 6 chick | Magnet, temperature, humidity, tilt, proximity, display glyph and missing input | Run the complete sequence on the classroom kit |
| Week 7 knob and servo | Start, midpoint, endpoints and return | The knob was tested alone. Confirm an appropriate independent servo supply with the instructor before testing motion. |
| Week 7 joystick | Four directions, center click, release, display and serial changes | The earlier Digital Wing test recorded 1,066 rows on D6/D3/D11. Both axes and click responded. Verify separate directions on the Analog Wing setup in slide 36 (A1/A2/A3). |
| Week 8 double lock | Wrong direction, wrong key, retry, missing or distant target, unlock and relock | Verify the real keypad, joystick, distance sensor and actuator together |
| Week 11 runner | Jump, landing, collision, restart and scoring | Repeat with the original RunGame_Header.h and display |
| Midterm 9 | Repeated peaks, reset on clap 17 and restart on 18 | The microphone and LCD worked separately. Check live clap counting on the display. |
| Midterm 10 | Near, exactly 10 cm, far and no echo, with simulated colors, sound and servo commands | Check the complete crossing sequence with the actual devices |

## Repeat locally

For just the deterministic host checks, run `node packages/api/scripts/arduino-rehearsal/simulate.mjs` with a C++17 compiler. For the isolated database, compiler, browser and teacher checks, follow [local setup](../operations/arduino-exercises.md) and run `pnpm test:arduino:local`. The default uses synthetic content.

For an authorized private run, set `COVE_PRIVATE_MIDTERM` to the absolute path of the private directory before running the same command. The [fixture loader](../../packages/api/scripts/arduino-midterm.mjs) expects the following files.

- `exam.json` holds ten strings in `questions`, thirteen component labels in key order in `sensors` and the expected pin string in `pins`.
- `diagram.png` contains the numbered student diagram.
- `verified.json` lists deck records with id, week, title and slide count in slides.
- `teacher-text.json` lists sourceId, week, page and text for each slide in order.

Keep the inputs, extracted text, gallery, screenshots and logs private. The generated gallery is under `test-results/arduino-local/<run>/index.html`. Do not upload a private run as a public CI artifact.
