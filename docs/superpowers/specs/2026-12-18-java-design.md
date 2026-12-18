# Java courses in Cove

18 December 2026 · Proposed design · [Implementation checklist](../plans/2026-12-18-java-implementation.md) · [Acceptance and capacity tests](../../qa/2026-12-18-java-classroom.md)

## What learners should experience

A teacher creates a Java course, provides starter files and defines examples and weighted tests. A learner can type input in the existing terminal, test an example, and submit the same source for a score. Keep the workspace, scoring, submission history and teacher monitoring familiar to Python and C/C++ users.

| Action | What runs | What the learner sees | Effect on records |
| --- | --- | --- | --- |
| Run | Current draft with learner input | Output, prompts, errors, Stop and Run Again | No score or attempt |
| Test | Current draft with a selected public case | Actual and expected output, comparator verdict | No score or attempt |
| Submit | Frozen submission with all eligible public and hidden cases | Accepted submission ID, progress, final score and permitted feedback | One official attempt, subject to existing judge fault rules |
| Staff practice or preview | Staff source and selected exercise revision | Same execution and grading semantics | No learner progress or rewards |

Preserve automatic, practice-only and manual-review policies where already supported. A missing grader must never award points. Refuse publication of an automatically graded problem with no positive case weight. Keep noncoding quizzes independent of Java execution.

## Multi-file editor required for the first Java release

Offer both single-file and project exercises. Reuse the C/C++ project editor and learner `MultiFileEditor` with Java syntax highlighting. A project is one draft, one submission and one score, regardless of which tab is active.

- **Teachers** can start from Main.java and Calculator.java, add or upload sources, rename and remove files, choose the compiled sources, and decide whether learner-created sources join the build. Set editable, read-only, hidden and initially open files. Support the same open, closed and disabled explorer modes as C/C++.
- **Learners** can switch, close and reopen tabs without losing edits, cursor or scroll position. Allow creating and uploading Java files when file management is available. Rename and delete only learner-owned files. Confirm deletion and per-file reset. Mark locked and excluded files clearly.
- **Run, Test and Submit** use the complete draft and identical source selection rules. Compile selected files together once and launch Main. An excluded helper must stay excluded even if referenced by an included file. Show compiler errors in the correct visible file, including files in inactive tabs.
- **Review and collaboration** preserve file boundaries in autosave, restored drafts, live teacher monitoring, solutions, feedback, exams and submission history. A past attempt must open its submitted revision even after the starter changes.

## Evidence from Elice

The [course outline](https://dlab.elice.io/lxp/courses/768718/lectures/all) showed 15 folders with 187 listed materials, including 25 in an unpublished folder. Counts include quizzes. This was a sample review, not a test of every material.

- The [input exercise](https://dlab.elice.io/lxp/courses/768718/lectures/6658889/lecturepages/54715589) showed Java 8, 600 seconds, 512 MB, GUI off, a terminal, Run and Submit. This was one environment configuration. The 600 seconds is not a proposed Cove case budget.
- The input, [conversion](https://dlab.elice.io/lxp/courses/768718/lectures/6658889/lecturepages/54715595) and [constructor](https://dlab.elice.io/lxp/courses/768718/lectures/6658899/lecturepages/54715692) exercises showed `javac Main.java` followed by `java Main`. Accept both `class Main` and `public class Main` with a valid main method.
- Those three instructor panels showed no configured STDIO tests. The input exercise listed separate runner and grader files. No live submission established a custom scoring algorithm. Cove's own comparator and weighted scoring rules remain authoritative.
- The [OOP quiz folder](https://dlab.elice.io/lxp/courses/768718/lectures/6658900) included method-writing tasks. Multiple files and teacher harnesses are proposed Cove features. Their use by Elice was not verified.

## Runtime decisions to validate

Use a maintained, pinned OpenJDK 17 build on the existing Linux native node. Start with [javac --release 8](https://docs.oracle.com/en/java/javase/17/docs/specs/man/javac.html), UTF-8 and annotation processing disabled. This targets Java 8 source and platform APIs while executing on a newer JVM. Test behavioral differences explicitly. Include the compiler's release metadata in the build image and verify it inside the jail.

Give Java its own runtime descriptor, readiness probe, job identity, filesystem and syscall policy. Reuse the compiled execution protocol, worker scheduling, resource bank and artifact leases. A broken Java probe must leave Python and GCC available. Keep old descriptors and queued snapshots readable. Never route Java source to Python, GCC, a browser interpreter or an unsandboxed host process.

| Decision | Proposed behavior |
| --- | --- |
| Source | Default to Main.java with a class Main and public static void main(String[] args). Support helper and nested classes. Start with the unnamed package. |
| Compiler | Trusted fixed arguments, explicit source list, empty classpath for dependencies, isolated output directory, bounded diagnostics. No learner-supplied flags, plugins, shell scripts or external dependencies. |
| Artifact | Package all generated classes in a bounded archive. Record its format in trusted lease metadata. Mount it read-only as data and launch Main on an explicit classpath. |
| Cache | Key by runtime identity, flags, language level, ordered compile list, every normalized path and exact content, including teacher files. Exclude stdin and expected answers. Reuse identical builds across actions on the same node. |
| Isolation | One fresh execution jail and JVM per case. No network, secrets, host writes or reusable student JVM. Permit required JVM threads under a measured cap. Preserve C/C++ restrictions. |
| Limits | Start trials at 256 MiB per run with 128 MiB heap and 512 MiB maximum case memory. Account for native memory and threads. Benchmark a 10-second compile CPU cap separately. Preserve authored per-case and total budgets. |
| Interactive input | Preserve prompts and pasted lines. Investigate the existing held-input replay path with the JVM's actual reading thread. If replay duplicates output or changes state, use a bounded live session with cancellation and idle expiry. |
| Errors | Separate javac diagnostics, missing entry point, uncaught exceptions, timeout, memory and output limits from infrastructure failures. A verified learner compilation failure scores zero. A judge fault follows existing repair rules. |

Cache only completed artifacts or deterministic compile errors. Never cache a verdict as a substitute for execution. A changed helper file must invalidate the result. Bound storage, expire leases, release on every exit path and deduplicate simultaneous identical builds without letting a cancelled waiter interrupt other jobs.

## Grading and advanced coursework

Use the existing weighted STDIO profile, including soft penalties, comparators, material score conversion, rounding and continuation rules. Compile once before the case loop. Preserve the total time budget and case order. Publish the final score after the transaction commits. Retain the source, project revision, tests, scoring profile and runtime identity needed for review and repair.

For projects, reuse Cove's bundle rules and enforce editable, read-only and hidden paths on the server. A teacher may own Main.java and call a learner's Calculator.java. For example, Main reads two values, calls Calculator.add and prints the result. The grader compares stdout outside the JVM. Keep expected answers and scoring logic out of the learner process. Bytecode on its classpath can be inspected, so a hidden helper is not a secret store. Redact hidden excerpts and sensitive paths from diagnostics, exceptions, logs and student responses.

Exclude Maven, Gradle, arbitrary dependencies, GUI programs, arbitrary teacher scripts and package-qualified entry points from the initial release. Revisit these only with concrete course requirements.
