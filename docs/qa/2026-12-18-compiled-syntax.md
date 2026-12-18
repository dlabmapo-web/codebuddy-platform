# Java, C and C++ syntax explanations

18 December 2026 · Local validation of the [implementation plan](../superpowers/plans/2026-12-18-compiled-syntax-explanations.md).

## Behavior

The exercise workspace explains the first recognized primary compiler error. It uses the existing compiler response and the matching editor snapshot. It does not send source to another service or trigger another build. There are no new API or database reads. Run and Test run share the terminal lesson. Submit keeps its normal result and original diagnostic.

The first set covers semicolons, closing parentheses, unterminated strings and unfinished blocks or files. End-of-file guidance is deliberately general unless the compiler names the missing brace. Unexpected formats, type errors, linker failures and warnings keep their original messages. Errors with an unavailable source location receive no lesson. When tabs or non-ASCII characters make the column uncertain, navigation goes to the line.

## Checks

- Captured compiler output with OpenJDK 17.0.17 targeting Java 8 and GCC/G++ 12.2 on Linux ARM64. See `packages/shared/src/content/compiled-syntax.spec.ts`.
- Checked exact paths, duplicate basenames, invalid positions, late responses, escaped excerpts and English, Korean and Vietnamese rendering. The Python regression checks use the same shared presentation.
- Used disposable Docker PostgreSQL and Redis with a separate native worker. The exercise tests use synthetic code and fixture accounts. No production or shared Supabase submissions were made.
- Browser coverage includes student and manager practice in each language, Run, Test run, Submit, jumping by keyboard and clearing a lesson on edit. The Java case starts from a multi-file exercise and navigates to Calculator.java. Korean has a separate browser case. Vietnamese coverage is at component level.

## Reproduce

Use the local development image with Java or set COVE_CPP_NATIVE_IMAGE to another verified Java-enabled build. The test script creates an isolated database and starts temporary servers on ports 3317, 4317 and 4327.

```sh
pnpm --filter @cove/shared build
pnpm --filter @cove/shared exec vitest run compiled-syntax gcc-diagnostics python-error source-files
pnpm --filter @cove/i18n exec vitest run python-errors locales
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4327 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=fixture NEXT_PUBLIC_API_URL=http://127.0.0.1:4317/api/rpc pnpm --filter @cove/web exec vitest run --maxWorkers=2 compiled-lesson compile-feedback workspace-samples result-panel staff-workspace sample-check-narration exercise-language python-error compiled-coach
COVE_CPP_NATIVE_IMAGE=cove-native-node:development bash packages/api/scripts/test-c-cpp-local.sh --grep 'syntax lesson'
```

## Results

The focused suites passed 211 shared, 310 localization and 61 web tests. The shared build, web TypeScript check and 19 native integration checks passed.

The browser scenarios use missing semicolons in each language. The other syntax categories and C/C++ header diagnostics have fixture coverage. The browser tests do not measure classroom throughput, exercise Arduino hardware or verify AWS performance.

A repeat run alongside the web type check had one Java student sample exceed the grader time limit after correction. Six other browser scenarios passed in that run. The cause remains unconfirmed. Grader limits were unchanged.

The final isolated browser run passed all seven scenarios in 50.1 seconds. Students and managers scored 100/100 after correcting the example in each language.

### Screenshots

[Java](assets/compiled-syntax-java.png) · [Korean Java](assets/compiled-syntax-java-ko.png) · [C](assets/compiled-syntax-c.png) · [C++](assets/compiled-syntax-cpp.png) · [Successful Java retry](assets/compiled-syntax-retry.png)

### Java follow-up

The original classifier missed `illegal start of type`. Added guidance for statement placement, missing identifiers and unexpected code outside a class. The shared regression test replays all six messages from Main.java and selects line 17, column 9. The [staff practice browser test](assets/compiled-syntax-java-early-brace.png) uses an editable Calculator.java with an early closing brace and verifies a single explanation and keyboard navigation to line 17. The precise source of the original error was unavailable.

Follow-up checks passed with 27 shared tests, 287 locale checks, 62 web tests, 19 integration checks and one targeted browser test.

### Expanded syntax coverage

Added 15 categories across English, Korean and Vietnamese, including general guidance for recognizable parser errors without a precise fix. In the [80 compiler samples](2026-12-18-compiler-samples.md), 76 received specific guidance, one received general syntax guidance and three undeclared names retained the original diagnostics. Unrecognized messages and errors without a visible location can still appear without a lesson.

The shared build and web type check passed. The focused test run passed 255 shared, 310 localization, 64 web, 19 integration and 8 browser tests. The browser suite checked the new student examples below, the original student and manager workflows, 100/100 retries, Korean Java and the cascading Java errors from the previous report.

[Java incomplete expression](assets/compiled-syntax-java-additional.png) · [C unmatched else](assets/compiled-syntax-c-additional.png) · [C++ missing bracket](assets/compiled-syntax-cpp-additional.png)
