# Arduino course implementation and acceptance

## Live teacher help

See the [observed behavior and proposed classroom flow](live-monitoring.md), [implementation plan](live-monitoring-plan.md) and [acceptance checklist](live-monitoring-qa.md). Keep serial text local by default. The optional sharing pilot requires separate approval.

## One timed midterm

Recreate Week 9 as one 50-minute, 100-point attempt. Q1 and Q3–8 use written responses worth 50 total. Check case, comma formatting, diagrams, accepted variants and teacher scoring with the instructor. Q2 is an ordered response worth 5. Q9 and Q10 are Arduino practicals worth 20 and 25. Preserve the exam clock when navigating. No retake. Check result visibility immediately after ending, including partial scores and work pending review.

### Arduino practicals

- Permit a teacher to author a manual-review AVR project in a TEST lecture. Reject practice-only submissions, automatic standard-input grading, test cases and invalid projects. Preserve sketch.ino and root .h files, including protected starter files.
- Render the public starter and previous submitted bundle in the exam. Do not expose hidden headers, grading keys or solutions. Keep unsent edits separate per student, attempt and question. Preserve the ordinary compile, diagnostic, upload, readback and monitor sequence. A successful upload does not hand in work.
- Scope compile, run list, status and firmware access to the authorized attempt, class, academy, material and student. Validate snapshot membership and deadline on the server. Reject missing, mismatched, closed or expired attempts. Prevent regular lecture endpoints from bypassing the exam. Keep source fingerprints, private firmware, admission limits and USB confirmation.
- Route explicit hand-in through exam submission. Store the immutable full source and attempt ID with manual review. Keep the existing in-flight submission grace distinct from permission to start a new compile. Test repeat requests, two students, end by teacher, timeout, read-only review, last answer, point scaling and results release.
- Q9 needs audible input, a star per clap, counter on serial and reset on clap 17. Q10 combines the distance boundary at 10 cm, light, sound and a physical barrier. Verify both branches on the classroom kit.

### Ordered answers

Give teachers an ordering mode with stable option IDs, an illustrated prompt, a complete correct sequence and a shuffled starting order. Keep the key server-side. Students drag rows or move them with accessible buttons, then explicitly submit. Reject duplicate, unknown or missing IDs, stale revisions and reordered incorrect answers. Preserve submitted order on reopening and for teacher review. Regression-test existing single and multiple selection grading.

## Serial graph for Week 3

Share the active Web Serial stream with the text monitor. Display raw and mapped values from successive complete lines with optional labels. Handle split chunks, CRLF, spaces, commas, tabs, signed numbers, flat values and noisy diagnostics. Bound history and render frequency. Keep clear, baud, send, disconnect and text view usable. Never send device readings to the API for charting. Test with simulated serial and verify a real A3 sweep against both printed values and the graph. Confirm the teacher’s exact sample format.

## Content transfer and classroom setup

Preserve student ordering, visibility, supplementary materials, submissions, points, video access and lecture kind. The legacy workbook path rejects Arduino. Implement a lossless path for instructor-owned source bundles with preflight, review and atomic validation. Reject invalid filenames, duplicate paths, mismatched include case, unsupported libraries, hidden secrets and lossy conversions. Verify import twice without duplicates. Avoid changing active student records. Check the exact Week 11 header name and game, both demonstration-only homework prompts and the Week 4 review format before publishing.

## Engineering checks

Keep API reads bounded and set-based. Use the existing Docker integration harness for SQL counts and access tests. Never use shared Supabase for these checks. Test localized controls, keyboard operation and narrow layouts. Never program hardware from CI. Keep rollout controls disabled until the [release checks](release.md) pass.
