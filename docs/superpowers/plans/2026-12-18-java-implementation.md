# Implement Java courses, execution and grading in Cove

18 December 2026 · Phases 1–5 passed locally · Phase 6 local checks complete, pilot on hold · Branch `feat/java-exercises` · Base `origin/feat/cove-studio-v2` at `9e1cca87`

[Design and Elice observations](../specs/2026-12-18-java-design.md) · [Acceptance and capacity tests](../../qa/2026-12-18-java-classroom.md) · [Native node operations](../../../deploy/native/README.md)

Keep all implementation commits on the Java branch. The original prototype remains stashed. See the [local test report](../../qa/2026-12-18-java-classroom.md) for measured results and limits.

## 1. Prove compilation and execution on Linux first

- [x] Build separate measured compiler and runtime roots in `packages/grading-runtime/guest`. Pin OpenJDK and record hashes for tools, libraries, flags, policies and the execution gate. Verify the compiler can target Java 8 in the final root.
- [x] Compile both target architectures’ sandbox policies. The existing `check-policy.c` expects amd64 first and arm64 second. The prototype passed them in reverse and reported an undefined syscall. Verified on Linux ARM64 after fixing policy generation.
- [x] Add dedicated Java compile and run configurations in `src/policy.ts` and `src/launcher.ts` under grading-runtime. Apply the same PID budget to the outer and inner cgroups. Permit only the JVM operations required by the fixtures. Keep the original native policies unchanged.
- [x] Stage sources through existing validated paths. Reject traversal, symlinks, duplicate paths, oversized archives and invalid compiler output. Store class archives separately from native executable artifacts in `src/artifact-store.ts`. Resolve the format from a trusted live lease.
- [x] Add a Linux qualification suite beside `deploy/native/gcc-qualification.mjs`. Compile an addition program, run two different inputs against one artifact, verify cache hits, fail compilation deliberately, cancel a run and confirm cleanup.
- [x] Measure compilation, JVM startup, peak memory, PID usage and interactive input before choosing defaults. Block course activation until the isolated trial passes.

- [x] Qualify the release candidate on native Linux AMD64. [GitHub Actions run 50237401206](https://github.com/dlabmapo-web/codebuddy-platform/actions/runs/50237401206) passed with OpenJDK 17.0.17+10-Debian-1deb12u1 and Java 8 compatibility.
- [ ] At rollout, confirm the JDK patch level and image identity on the deployed AWS grader.

## 2. Register Java safely across the native stack

- [x] Extend `packages/shared/src/native-grading.ts`, grading-runtime contracts, client, service, identity and exports with a versioned Java descriptor. Include it optionally in the release manifest. Reject Java eligibility without a matching healthy runtime.
- [x] Update `deploy/native/manifest.mjs`, image packaging, verification, startup and deployment validation. Probe compile, stdin, stdout and exit status before announcing Java readiness. Ship with Java admission disabled.
- [x] Update `packages/api/src/judge/native-admission.ts`, `native-worker.ts`, job gates and telemetry. Share the existing CPU and memory limits across all languages. Reserve official capacity and bound background queue concurrency.
- [x] Verify a Java outage stops only new Java work. Preserve accepted jobs for compatible recovery and return an actionable availability message.

## 3. Add course and exercise authoring

- [x] Extend Prisma CourseLanguage and ExerciseLanguage with JAVA in an additive migration. In a subsequent migration allow Java source projects while preserving Arduino and quiz constraints. Regenerate Prisma and test fresh installation plus upgrade from v2.
- [x] Update `packages/shared/src/content/language.ts` and `source-files.ts`. Separate general compiled-language checks from GCC-specific checks. A C_CPP course must continue to accept only C and CPP coding exercises.
- [x] Add the Java course option, icon, filters, translated English, Korean and Vietnamese labels, starter code, Monaco language, Main.java filename and run banner. Follow the local Next.js guide before web changes.
- [x] Cover academy and library creation, language locking, imports, duplication, adoption, sync, exams, grading policy validation, solutions and staff preview. Enforce authoring access server-side.
- [x] Preserve existing cached server reads. Measure changed read paths with Prisma query events against disposable Docker PostgreSQL through `COVE_INTEGRATION_DATABASE_URL`. Compare small and large fixtures and report any change in the commit message.

### Multi-file editor parity with C/C++ is required before rollout

- [x] Extend the instructor `project-editor.tsx`, `exercise-workspace.tsx` and `packages/web/src/lib/workspace/file-bundle.ts`. Add a two-file template, preserve existing Main.java text when enabling project mode, and preview the selected Java sources and entry class.
- [x] Extend `packages/web/src/components/editor/multi-file-editor.tsx` with Java models, explorer modes, default tabs, uploads, file actions, locked and excluded markers, and file-specific diagnostics. Keep the existing C/C++ behavior intact.
- [x] Verify whole-bundle editing and autosave through tab changes, renames, reconnects and teacher collaboration. Use the shared viewer for staff practice, solutions, exams and historical reviews.

## 4. Connect Run and Test

- [x] Extend `compile-input.ts`, `execution-engine.ts`, sample snapshots, store and runner. Keep Java source identical for Run and Test in the shared compiler input builder. Never append the C terminal prelude.
- [x] Compose Java projects server-side with `composeProject`. Compile only the explicit source list with an empty source search path and a clean output directory to prevent implicit javac discovery or stale classes. Keep the builder available for Phase 5 Submit. Map diagnostic paths to visible tabs and reveal line and column.
- [x] Integrate `packages/web/src/lib/workspace/use-sample-runner.ts` and the existing terminal. Support Scanner, BufferedReader, prompts without newlines, multiline paste, EOF, cancellation, rerun and reconnect. Stop stale replies from overwriting newer output.
- [x] Parse compiler file, line, column and severity into editor markers. Show useful runtime exceptions. Keep the student's draft intact.
- [x] Run the chosen public test with the native Java compiler, runtime and shared comparator. Confirm no graded attempt or progress change.

## 5. Connect official grading and live feedback

- [x] Use the version 7 Java snapshot from `grading-profile.ts` for official submissions and verify parity with public Test. Freeze language, project, compiler and runtime identity, case budgets and comparison policy. Reject incompatible snapshots safely.
- [x] Use the same Java compiler input builder as Run and Test. Extend `grading.service.ts` to build or lease once, run isolated cases sequentially within existing budgets, then release in a finally block. Keep compile time outside individual case limits and bound total job time.
- [x] Reuse existing submission transactions, score conversion, progress, rewards and regrading. Verify retries are idempotent. Keep hidden test data out of student responses.
- [x] Reuse submission streams and existing fallback recovery. Display queued, compiling, running and final states without adding periodic polling. Cover staff practice, review, student history, exams and live monitoring.

## 6. Finish multi-file coursework and release

- [x] Support project authoring, file switching, read-only helpers, teacher-owned Main.java, student-created sources when allowed and hidden harnesses. Cover restored drafts and historical project revisions.
- [x] Build disposable Java fixtures following `packages/api/scripts/test-c-cpp-local.sh`. Add Java equivalents of `compiled-grading.spec.ts` and `compiled-exercises.integration.spec.ts`, browser tests and mixed-language regression tests.
- [ ] Complete the [classroom matrix](../../qa/2026-12-18-java-classroom.md). Record cold and cached distributions, capacity, failures, test versions and remaining risks. Compare with unchanged v2.
- [x] Update deployment language-floor checks and add an independent academy authoring list.
- [ ] Deploy compatible readers and disabled runtime support first. Enable one pilot academy, verify student and staff flows, then expand gradually.
- [x] Document rollback and operations. Disable new Java authoring and execution independently, drain accepted work, retain compatible readers and preserve course data and grades. Never roll back to a binary unable to read persisted Java enums.
- [x] Stop temporary servers and verify port 4000 is clear after local checks. Leave production unchanged until release is separately authorized.
