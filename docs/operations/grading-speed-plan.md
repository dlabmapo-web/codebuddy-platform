# Faster Python grading for long exercises

**Proposal · 22 December 2026 · Cove Studio v2**

Start with a two-case experiment on an isolated grader. Let a long submission
borrow one idle slot while keeping capacity available for other students.
Evaluate the exercise design separately. The production grader still runs
one case at a time per submission.

## Where the 102 seconds went

On Saturday, 19 December, a native Python submission for the Floyd–Warshall
exercise **마을 왕복** passed all 16 cases. It took **101.969 seconds** from
submission creation to the recorded grade. This excludes browser delivery.

| Stage | Seconds |
| --- | ---: |
| Creation to grading start | 0.066 |
| Cases 1–4 | 0.871 |
| Cases 5–8 | 6.963 |
| Cases 9–12 | 26.769 |
| Cases 13–16 | 66.835 |
| Remaining time after start, outside recorded case runtimes | 0.465 |
| **Total** | **101.969** |

Execution accounted for **99.5%** of elapsed time. The final four cases
accounted for **65.9%** of execution. Both the submitted program and the
reference solution use three nested loops. Doubling the number of vertices
roughly multiplies this part of the work by eight. Another passing submission
with the same 16 inputs and expected outputs took 103.76 seconds in November.

Case count alone is a poor way to select slow exercises. During Saturday's
07:00–22:00 KST window, all 55 graded native Python submissions with 17 or
more cases finished within 3.23 seconds. The median was 0.674 seconds.
The 16-case group contained only this one submission.

For future comparisons, exclude regrades and group by runtime, exercise
revision and case count. Measure elapsed time with `graded_at - created_at`
and queue time with `started_at - created_at`. The weighted
[grading summary](../../packages/api/src/judge/grading.ts) records the
slowest case in `submissions.runtime_ms`. Sum `submission_cases.runtime_ms`
for execution work. Once cases overlap, that sum can exceed elapsed time.

## How much could parallel cases save?

The Seoul native grader has three CPU slots shared across submissions.
The [worker](../../packages/api/src/judge/native-worker.ts) can admit different
jobs concurrently. The [job gate](../../packages/api/src/judge/native-job-gate.ts)
reserves capacity for a whole job, and
[`gradeElice`](../../packages/api/src/judge/grading.service.ts) waits for each
case before starting the next. Raising the job count alone leaves this loop
unchanged.

| Schedule for the same 16 cases | Execution time | Evidence |
| --- | ---: | --- |
| One at a time | 101.44 s | Recorded sum |
| Two slots, authored order | 57.37 s | Simulation |
| Three slots, authored order | 42.25 s | Simulation |
| Three slots, longest first | 33.95 s | Optimistic comparison only |

The simulation assigns the next measured duration to the earliest free slot.
It assumes unchanged runtimes, immediate access to slots and zero scheduling
cost. The last row uses hindsight. Keep authored order in the first experiment.
The longest case alone took 22.27 seconds, so a five-second result for this
program would require reducing the work within cases.

## Experiment 1 · Borrow one idle slot

1. **Limit eligibility.** Start behind a disabled-by-default switch for
   selected native CPython exercise revisions using `ELICE_STDIO` and
   `CONTINUE_WITHIN_BUDGET`. Keep legacy stop rules, exams, sample checks,
   practice, regrades and compiled languages on their existing paths.
2. **Protect other students.** Keep one primary slot per job. Grant at most
   one extra slot when no official submission is waiting and another slot
   remains free. Recheck before every new case. If a student arrives, let
   running cases finish and stop lending slots. Never wait for a second slot.
   Account for each extra case in both the job gate and the runtime
   [resource bank](../../packages/grading-runtime/src/resource-bank.ts).
   Run each case in a fresh isolated process with its own memory and CPU limits.
3. **Preserve the total budget.** This submission had a 176-second total
   allowance and 187 seconds of individual limits. Start an additional case
   only when the remaining budget covers the full limits of every outstanding
   case, including the proposed one. Settle actual charges in authored order.
   When the budget is tight, drain pending results and resume sequentially
   with the [existing evaluator](../../packages/api/src/judge/case-evaluator.ts).
   Keep the original wall deadline and comparator limits.
4. **Keep results deterministic.** Buffer out-of-order completions. Report
   progress, scores and skipped cases in the same order as today. On an
   infrastructure fault or cancellation, stop dispatch, cancel outstanding
   work and account for cleanup before releasing resources. Finalize once.
   Preserve the existing rules for aborted grades, points and retries.

## Experiment 2 · Review the exercise

Ask the course author what each expensive case distinguishes. Keep 16 cases
for the comparison. Retain a full-size performance check and consider smaller
graphs for correctness checks such as disconnected components, no cycle,
two-way roads and a cheaper indirect return path. Compare the current and
proposed sets against correct solutions and known faulty implementations.
Reject any revision that loses a required distinction.

The exercise text lists 2 seconds and 192 MB. The recorded grading profile
used per-case limits of 2–39 seconds and 256 MB. Confirm the intended rules
with the author before revising the displayed limits. Shortening a timeout can
turn a passing solution into a failure. Keep historical snapshots unchanged.

## Verification and rollout

- Extend the [classroom benchmark](../../packages/api/scripts/benchmark-native-classroom.mjs)
  with synthetic graph fixtures. Use an isolated Linux grader, disposable
  PostgreSQL and Redis, and the same CPU and memory envelope for each run.
  Keep student programs and hidden case contents out of reports.
- Compare sequential and two-slot runs on the same inputs. Run a long job
  alone, several long jobs together, and short classroom submissions arriving
  during a long case. Measure queue wait, execution, comparison, commit and
  time to visible grade. Report median, p95, maximum, failures and timeouts.
- Add deterministic tests for reverse completion order, exact budget
  exhaustion, soft penalties, timeouts, cancellation, worker restart and
  duplicate delivery. Require identical verdicts, weights, progress order
  and point awards with fixed case timings. Verify that all slots are released.
- **Proposed pilot thresholds** are at least 30% lower median elapsed time
  for the isolated long fixture and at most 5% higher p95 for short jobs under
  mixed load. Require no new grading failures or leaked resources. Retain
  the existing [classroom acceptance criteria](../superpowers/specs/2026-11-01-native-grading-classroom-capacity-design.md)
  for the qualifying short workload.
- If the pilot passes, enable one exercise revision first. If scores diverge,
  queues grow beyond the agreed threshold or resource cleanup fails, disable
  borrowing for new work and drain active cases. Keep the sequential path
  available throughout. Evaluate a third slot only after the two-slot results
  establish that classmates can still submit promptly.
