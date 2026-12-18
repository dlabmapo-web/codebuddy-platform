# Syntax explanations for Java, C and C++

**Status** · Implemented locally. See [QA results](../../qa/2026-12-18-compiled-syntax.md), 18 December 2026

## Student experience

When a program fails to compile, show one short explanation in the same place and style as the [Python error coach](../specs/2026-08-21-python-error-explanation-design.md). Use the compiler output already returned by Cove. The learner should know where to look, what the compiler expected and what to try next.

For example, a Java helper file might contain this line.

```java
int count = 3
```

> **A semicolon is missing**<br>
> Calculator.java · Line 8 · Column 14<br>
> Java expects a semicolon at the end of this declaration. Check the end of the highlighted line.<br>
> **Example** `int count = 3;`<br>
> **Go to line 8**

This example assumes the compiler points to the end of that declaration. If GCC points to the next token, show the actual reported location and suggest checking the previous statement too. Never claim an exact edit when the compiler only identifies where parsing stopped.

## Scope

- Cover **Run**, **Test run** and **Submit** in the student and staff practice exercise workspaces. Support single files and existing multi-file projects, including C/C++ headers.
- Provide English, Korean and Vietnamese lessons. Reuse Python's visual hierarchy, source excerpt, caret, example and keyboard-accessible location button. Keep the original student-visible compiler output available once.
- Use deterministic rules only. No AI service, extra compilation, extra network request, database query, migration or grading change is planned.
- Leave runtime exceptions, linker failures, missing symbols, type errors, warnings, wrong answers and timeouts on their existing paths. Do not change Python, Arduino, exam policies, scoring, saved code or submission history. Never apply fixes automatically.

## Current implementation to inspect

| Area | Existing behavior and integration point |
| --- | --- |
| Python | `packages/shared/src/content/python-error.ts` classifies errors. The exercise components `error-coach-panel.tsx` and `editor-pane.tsx` render translated lessons. Extract presentation only, keeping Python's classification intact. |
| Compiler locations | `packages/shared/src/content/gcc-diagnostics.ts` already parses located GCC, G++ and Java messages into file, line, column, severity and message. `packages/grading-runtime/guest/Compile.java` emits Java locations with a stable locale. |
| Run and Test run | `packages/web/src/lib/workspace/sample-check-narration.ts` carries `compileDiagnostics`. Trace both actions through the runner to `workspace.tsx` and `staff-workspace.tsx`. Ensure single-file staff runs also retain diagnostics for explanations. |
| Submit | `result-panel.tsx` currently displays compiler text. Use the submitted source snapshot and respect existing result suppression. |
| Editor | `packages/web/src/lib/workspace/exercise-language.ts` and `packages/web/src/components/editor/multi-file-editor.tsx` already mark compiler locations. Reuse file-aware navigation and preserve Java's existing first-error reveal. |

Exercise component names above are relative to `packages/web/src/app/(studio)/academy/[academySlug]/learn/exercises/[materialId]/_components/`.

## Implementation phases

### 1. Capture messages and define the first lessons

- [x] Capture real failures from Cove's local OpenJDK 17 compiler targeting Java 8, GCC and G++. Use small synthetic programs. Save sanitized fixtures with their exact punctuation, quotes, line endings and follow-up notes.
- [x] Add a pure classifier alongside the shared diagnostics parser. Accept language and a parsed diagnostic. Return a stable lesson key or no match. Use the actual exercise language for headers. Match explicit compiler wording, never arbitrary text printed by the program.
- [x] Start with the following cases. Treat the wording as candidates until confirmed by fixtures.

| Mistake | Java signal | C or C++ signal | Guidance |
| --- | --- | --- | --- |
| Missing semicolon | `';' expected` | `expected ';' before …` | Check the statement ending and the preceding line. |
| Missing parenthesis | `')' expected` | `expected ')' before …` | Pair opening and closing parentheses. |
| Unclosed string | `unclosed string literal` | `missing terminating " character` | Check the closing quote and escaped quotes. |
| Incomplete block | `reached end of file while parsing` | `expected '}' at end of input` | Check for an unfinished construct. A Java end-of-file message alone cannot establish which delimiter is missing. |

- [x] Handle straight and typographic compiler quotes. Preserve the original message. Select the first visible primary error in compiler order. Ignore notes and warnings. For an unknown first error keep the ordinary output instead of teaching a later cascade error.

**Exit check** · Fixture tests pass for all three languages, including unknown messages, warning-only output, malformed locations and multiple errors.

### 2. Reuse the Python presentation

- [x] Separate the shared lesson layout from Python-specific classification. Pass a localized title, explanation, optional reason, example, next step, source focus and navigation callback. Keep existing Python rendering and tests stable.
- [x] Register lesson translations in `packages/i18n/src/locales/{en,ko,vi}/` and load them with the exercise workspace. Use short examples valid in the selected language. Preserve the learner's identifiers and compiler output as plain text.
- [x] Show one lesson under the terminal output for Run and Test run, or in the result pane for Submit. Avoid duplicates after rerenders, retries and tab changes. Keep long output scrollable.

**Exit check** · Component tests cover each locale, both workspace roles, raw-output fallback and unchanged Python behavior.

### 3. Connect file navigation and result state

- [x] Track the action, material and source snapshot that produced the diagnostics. Clear stale coaching on edits, reset, exercise changes, a newer run or success. Ignore late responses. Never point an older result at changed code.
- [x] Resolve locations against the exact visible file paths in that snapshot. For plain text use the language's entry filename. For projects use the decoded bundle, never line numbers in serialized bundle text. Open the correct tab before moving the cursor. Support a collapsed explorer and duplicate basenames in different folders.
- [x] Validate line and column bounds. Test tabs and Korean characters because compiler columns can differ from editor columns. If the column is uncertain, highlight only the verified line. If the file is unavailable, omit the excerpt and jump action.
- [x] Use only diagnostics already filtered for learners. Preserve hidden-file redaction in `packages/shared/src/content/source-files.ts`. Never display hidden source, internal paths, test inputs, expected answers or staff-only details. Respect read-only files and suppressed results.

**Exit check** · A keyboard user can jump to an error in a second file without changing code. An unavailable file or stale result cannot redirect the cursor to the wrong file.

### 4. Verify locally before release

Use a disposable local environment with the native grader. Keep integration tests off shared Supabase and production. Run focused shared and web tests, then type-check the affected packages. Record commands, fixture versions and outcomes in the QA report.

| Check | Expected result |
| --- | --- |
| Java `Main.java` and `Calculator.java` | A missing semicolon in the helper opens the correct file and line. |
| C `main.c` and a header | A missing parenthesis shows a C explanation and points to the reported location. |
| C++ `main.cpp` and a helper | An unclosed quote yields a single lesson despite follow-up errors. |
| Run, Test run and Submit | Repeat across all three languages in student and staff practice. The original diagnostic remains accessible. |
| Correct and retry | The lesson clears. Normal output, test results and scores match the baseline. |
| Unknown, hidden, stale and non-syntax failures | No invented fixes, hidden details, misleading jumps or duplicated output. |
| Regression and cost | Python coaching and Arduino behavior remain intact. Confirm one compile per uncached action at most, no new requests or SQL, and no changes to grading timing rules. |

Capture screenshots for each language, including one Korean multi-file example and a successful retry. Record any unsupported compiler wording. Release only after reviewing the screenshots and passing the checks. If a rule gives misleading advice, disable that rule and preserve the raw compiler output.
