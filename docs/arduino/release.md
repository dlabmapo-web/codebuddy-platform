# Classroom acceptance and cutover

Run a private staging rehearsal with synthetic users first. Use [local operations](../operations/arduino-exercises.md) for the pinned compiler and [classroom checks](../qa/2026-12-14-arduino-classroom.md) for the existing performance targets.

## Course and teacher walkthrough

- [ ] Match the 21 published regular sections and 123 counted items, plus the separate ten-question test. Keep solutions hidden and projects unpublished. Verify rights and student access for each image, PDF, link and video.
- [ ] Compare Week 2 and 9 homework 4 to the actual videos. Verify Week 4 self-review. Check all eight Week 1 responses with the instructor's keys. Verify each choice, written submission and project feedback with a student account.
- [ ] Compile the actual academy files on the staged Uno profile, including the Week 11 header. Record missing libraries, flash/RAM and filename errors. Test a deliberate syntax error and a corrected upload.
- [ ] Rehearse the complete timed midterm, closing early, disconnect, reconnect, expiration and grade publication. Check the student and teacher totals separately. Resolve any mismatch with immediate results before switching.

## Physical desk checks

Use an approved spare board and an instructor-confirmed kit setup. Record the board revision, pin mapping and sketch version. Preserve earlier results and repeat the actual assignments.

| Weeks | What must be observed |
| --- | --- |
| 1–4 | D3/D5 counters and resets, LED, serial in both directions, LCD text and backlight, two distinct claps, buzzer tunes, light changes and both A3 traces |
| 5–6 | Hall response to a magnet, simultaneous DHT and LCD, stable D8 tilt through repeated movements, infrared polarity, complete chick game with symbols |
| 7–8 | Known distances and no echo, SG90 startup and steering with suitable separate power, four joystick directions and click on the required pins, four keypad keys, complete double lock |
| 9 | Physical ButtonKing callbacks plus both assessed projects under the clock |
| 10–11 | Four brightness levels, correct RGB device and color order, custom LCD symbols, interrupt response, game collision and restart |

The earlier D8 test failed to repeat. Digital joystick responses on D6/D3/D11 do not establish analog behavior on A1/A2/A3. A skipping or pending servo check leaves the affected lessons open. Do not infer a safe supply voltage from the battery holder alone.

## Staging and rollback

- [ ] Deploy the same locked compiler image on the intended architecture, isolated from the API. Validate worker permissions, private artifact storage, quota, health and cleanup. Check disk headroom and backup restore.
- [ ] Test 200 active students across campuses with 50 simultaneous compiles. Run cold unique, warm repeat, shared starter, staggered and sustained mixes, including the largest real project. Track click-to-result percentiles, queue, errors, CPU, RAM, disk, API, submission and grading latencies. Test a worker loss and confirm no cross-student access.
- [ ] Pilot one academy with a fallback lesson. Keep Elice available and reconcile hand-ins. Expand only after the teacher validates the item checklist and the operations team accepts measured results.
- [ ] If uploads, deadlines or access isolation fail, freeze new activity, preserve submitted work and logs, revert the affected allowlist or app version, and reconcile scores before reopening. Never interrupt a board write intentionally.
