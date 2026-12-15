# Live code monitoring with multiple student tabs

On December 15, 2026 the local browser tests passed with one student and with 20 students. The teacher saw the correct program and terminal for every student. All 20 saved drafts matched the programs students ran.

[Design](../superpowers/specs/2026-12-15-student-multi-tab-live-monitoring-design.md) · [Browser tests](../../e2e/specs/classroom-monitoring-reconnect.spec.ts) · [Database checks](../../packages/api/src/monitoring/student-tabs.integration.spec.ts)

## What went wrong

I replayed the campus scenario with the gateway, presence registry and observation gateway from the pre-fix branch. After exercise A reported its location, a hidden exercise heartbeat replaced A with B. The background dashboard then cleared the material. This happened with both one and four class enrollments. The replay used local PostgreSQL and Redis and forced the event order at the authenticated socket boundary.

The server now selects a single tab for each student in an academy. Background heartbeats keep tabs eligible for recovery. They cannot take the live view from a healthy foreground tab. Each handoff gets a new revision so delayed terminal output, pointers and run results cannot replace newer work.

## Browser evidence

The tests used a production web build on localhost, the Cove API, local test identities, disposable Docker PostgreSQL and Redis, and the exercise's Python runtime. Each learner and the assigned teacher had separate browser sessions. Learner 1 opened two exercises and a dashboard under one login. Both exercises had the same title, so the test checked their material IDs. The teacher kept their preview until choosing **Return to live**.

| Check | One student | 20 students |
| --- | --- | --- |
| Exercise B stayed live through two heartbeats from each background tab | [Output 62002](assets/2026-12-15-student-multi-tab/1-second-exercise.png) | [Output 62002](assets/2026-12-15-student-multi-tab/20-second-exercise.png) |
| Focus alone selected A again | [113 ms, then output 63001](assets/2026-12-15-student-multi-tab/1-back-to-first-exercise.png) | [134 ms, then output 63001](assets/2026-12-15-student-multi-tab/20-back-to-first-exercise.png) |
| Teacher changed B to `print(62003)` | B ran it and A retained 61001 | B ran it and A retained 61001 |
| A duplicate of A used the same draft with its own terminal | [Output 64001](assets/2026-12-15-student-multi-tab/1-duplicate-draft.png) | Passed |
| Closing the foreground duplicate restored A without input | [110 ms, output 65001](assets/2026-12-15-student-multi-tab/1-foreground-closed.png) | Closed a background duplicate instead |
| Students typed and ran distinct programs concurrently | One saved draft matched | [20 online, 0 offline, 20 solving](assets/2026-12-15-student-multi-tab/20-class-roster.png) and [Learner 20's output 65020](assets/2026-12-15-student-multi-tab/20-class-live.png) |

The teacher visited all 20 live views sequentially while the students stayed connected. Each program and its single numeric output matched the expected value from 65001 to 65020. Timings are individual local observations measured with Playwright polling. The switch timings end at the server's selection notice. The closure timing includes the teacher's terminal check.

The Chromium headless shell reports focus on every page. These two runs controlled the browser's focus and visibility signals, leaving application sockets, editing, execution and persistence live. The quiet-student roster test also passed, including the transition to Offline after the last connection closed.

## Chrome window focus

An additional test ran in headless Google Chrome with Playwright focus emulation disabled after navigation. It checked that exactly one of the student's three pages reported focus. Focusing the dashboard changed the count to one online and zero solving. The student then focused exercise B and ran Python **before the teacher opened Live**. The teacher landed on B with the correct code and result. Focusing A again restored it through **Return to live**.

| Student's exercise | Teacher's live view |
| --- | --- |
| ![Exercise B with print(72002) and output 72002](assets/2026-12-15-student-multi-tab/chrome-student.png) | ![Live exercise B with matching code and output](assets/2026-12-15-student-multi-tab/chrome-teacher.png) |

The second exercise has no grading setup in the fixture. The checks cover code execution and monitoring. They do not use the Submit button.

![Teacher's roster showing 20 online and 20 solving, with Learner 20's program and output 65020](assets/2026-12-15-student-multi-tab/20-class-roster.png)

## One teacher with two Live tabs

One teacher signed in once and opened separate Live tabs for Learners 1 and 2. The check ran in local Chrome with two students, then with 20 connected. Only two teacher tabs were open. Chrome focus emulation was disabled on both teacher pages, and the test checked which page held focus.

- [Tab A](assets/2026-12-15-student-multi-tab/20-teacher-a.png) received Learner 1's program, output 1207 and pointer on line 4, column 9. [Tab B](assets/2026-12-15-student-multi-tab/20-teacher-b.png) received Learner 2's program, output 2307 and pointer on line 5, column 7 while A had focus.
- Returning to B and resizing it from 1280 to 1600 pixels wide kept the arrow anchored to the same character. The [teacher's pointer on Learner 2's screen](assets/2026-12-15-student-multi-tab/20-learner-2.png) stayed separate from the [one on Learner 1's screen](assets/2026-12-15-student-multi-tab/20-learner-1.png).
- Closing A left B live. A teacher edit to B reached only Learner 2. The test verified both saved drafts and the new output 2308, with no additional watch start in B.

The test clicks a known character in the sender's editor and measures the arrow tip relative to the same character on the receiver's layout. The measured error was under one CSS pixel in both directions. The [mouse pointer design](../superpowers/specs/2026-11-03-bidirectional-material-pointers-design.md) keeps each person's text caret local. Teacher arrows fade on the student side after three idle seconds. Student arrows stay visible to the teacher.

In this comparison both people intentionally pointed at the first digit of `2308`, line 1, column 7. Each label names the person who sent that arrow.

| Teacher sees Learner 2's arrow | Learner 2 sees the teacher's arrow |
| --- | --- |
| ![Learner 2's arrow in the teacher editor](assets/2026-12-15-student-multi-tab/20-after-a-closed.png) | ![Teacher's arrow in the student editor](assets/2026-12-15-student-multi-tab/20-learner-2-after-a-closed.png) |

## SQL statements per operation

Prisma query events gave the same counts with one and four enrollments. Each row measures one corresponding presence operation. The two background rows combine an exercise and a dashboard. The counts exclude login, teacher navigation and unrelated requests.

| Operation | Before | After |
| --- | ---: | ---: |
| First tab setup | 12 | 2 |
| Two additional background tabs connecting | 16 | 2 |
| First active signal including the last-seen update | 12 | 3 |
| Selected exercise heartbeat | 10 | 1 |
| Two recurring background heartbeats | 12 | 0 |
| Switch exercises | 10 | 1 |

## Additional coverage

- The [cross-material tests](../../e2e/specs/cross-material-presence.spec.ts) passed for a lab head, Korean-language instructor and tutor. They cover preview navigation, code and written responses, student and teacher pointers, and returning to live code. The lab head also disconnected and reconnected while previewing.
- All 587 focused tests passed across the shared contracts (154), API (143) and web app (290). These include Redis selection across two clients, late replies from a previous tab, disconnects, access revocation and restoration, exam editing restrictions and draft conflict handling.
- The production web build and API and browser-test TypeScript checks passed. The browser runs reused the local build and a disposable migrated database. The commands below create fresh test services.

## Reproduce locally

Use Docker and the repository's Playwright installation. The test harness uses disposable databases. Screenshots appear in `outputs/student-multi-tab/` and `outputs/teacher-tabs/`.

```sh
NODE_OPTIONS=--max-old-space-size=5120 pnpm e2e:monitoring:reconnect --grep 'student tabs with|teacher roster filters' --trace off
# Requires a local Google Chrome installation.
COVE_E2E_CHROME_FOCUS=1 NODE_OPTIONS=--max-old-space-size=5120 pnpm e2e:monitoring:reconnect --grep 'switch via browser focus' --trace off
COVE_E2E_CHROME_FOCUS=1 COVE_E2E_TEACHER_CLASS_SIZE=20 NODE_OPTIONS=--max-old-space-size=5120 pnpm e2e:monitoring:reconnect --grep 'teacher tabs for different' --trace off
```

Before deployment, verify mixed-version rollout and rollback on staging. Protocol v4 requires compatible API and web clients. The tests cover the refresh request for older clients. They do not simulate a rolling deployment, an entire lesson on campus Wi-Fi, or 20 simultaneous teacher editors.
