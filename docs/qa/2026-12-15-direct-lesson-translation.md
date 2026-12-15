# Chrome translation directly in the student reader

**December 15, 2026** · [Pangyo request and scope](../superpowers/specs/2026-12-15-chrome-lesson-translation-design.md) · [Earlier reader](2026-12-15-chrome-lesson-translation.md)

Tested locally on `fix/student-multi-tab-live-monitoring` at `b81631bd`. The final browser run passed eight checks. The three installed Chrome cases run once each and are skipped in WebKit. Separate image navigation and dark contrast checks passed in both engines.

## What a student sees

Open a Korean problem in Chrome and translate the page. The description, input and output instructions and revealed hint can change language where they appear. The editor, examples and expected values keep their original text. Students can read both sides of an ordinary lesson without opening a second copy.

For example, Chrome translated the lesson instructions around the blue picture. The picture still says `안녕`. The example beside it still contains `<div class="greeting">안녕</div>`, so copying it gives the original program.

## Screenshots from installed Chrome

These synthetic lessons ran on localhost with the Korean Cove interface and Chrome 159.0.8154.59. Each language used a fresh browser profile. The Korean column used translation disabled. The English and Vietnamese columns used Chrome’s **Always translate Korean** setting. The browser screenshots show actual translations. Click a screenshot to inspect it.

| Student view | Original Korean | English | Vietnamese |
| --- | --- | --- | --- |
| Programming problem | [![Programming problem (ko)](assets/2026-12-15-direct-lesson-translation/ko-problem.png)](assets/2026-12-15-direct-lesson-translation/ko-problem.png) | [![Programming problem (en)](assets/2026-12-15-direct-lesson-translation/en-problem.png)](assets/2026-12-15-direct-lesson-translation/en-problem.png) | [![Programming problem (vi)](assets/2026-12-15-direct-lesson-translation/vi-problem.png)](assets/2026-12-15-direct-lesson-translation/vi-problem.png) |
| Revealed hint | [![Revealed hint (ko)](assets/2026-12-15-direct-lesson-translation/ko-hint.png)](assets/2026-12-15-direct-lesson-translation/ko-hint.png) | [![Revealed hint (en)](assets/2026-12-15-direct-lesson-translation/en-hint.png)](assets/2026-12-15-direct-lesson-translation/en-hint.png) | [![Revealed hint (vi)](assets/2026-12-15-direct-lesson-translation/vi-hint.png)](assets/2026-12-15-direct-lesson-translation/vi-hint.png) |
| Both lesson columns | [![Both lesson columns (ko)](assets/2026-12-15-direct-lesson-translation/ko-lesson.png)](assets/2026-12-15-direct-lesson-translation/ko-lesson.png) | [![Both lesson columns (en)](assets/2026-12-15-direct-lesson-translation/en-lesson.png)](assets/2026-12-15-direct-lesson-translation/en-lesson.png) | [![Both lesson columns (vi)](assets/2026-12-15-direct-lesson-translation/vi-lesson.png)](assets/2026-12-15-direct-lesson-translation/vi-lesson.png) |
| Quiz and choices | [![Quiz and choices (ko)](assets/2026-12-15-direct-lesson-translation/ko-quiz.png)](assets/2026-12-15-direct-lesson-translation/ko-quiz.png) | [![Quiz and choices (en)](assets/2026-12-15-direct-lesson-translation/en-quiz.png)](assets/2026-12-15-direct-lesson-translation/en-quiz.png) | [![Quiz and choices (vi)](assets/2026-12-15-direct-lesson-translation/vi-quiz.png)](assets/2026-12-15-direct-lesson-translation/vi-quiz.png) |
| Written response | [![Written response (ko)](assets/2026-12-15-direct-lesson-translation/ko-short.png)](assets/2026-12-15-direct-lesson-translation/ko-short.png) | [![Written response (en)](assets/2026-12-15-direct-lesson-translation/en-short.png)](assets/2026-12-15-direct-lesson-translation/en-short.png) | [![Written response (vi)](assets/2026-12-15-direct-lesson-translation/vi-short.png)](assets/2026-12-15-direct-lesson-translation/vi-short.png) |

## What the checks establish

- **Automated checks.** All 96 focused web tests passed. The material-loading harness passed 69 API checks and the web-course harness passed 140, including some of the same checks. Web and end-to-end TypeScript checks and lint on the changed web files passed. Tests cover all seven image types the editor accepts.
- **Chrome.** The installed browser translated the visible description, formatting instructions, hint, both lesson columns, callout, caption, quiz and written prompt into each target language. Tests fail if an ordinary lesson depends on the expandable reading copy. The Korean control preserved the original material.
- **One missed translation.** During the first Vietnamese run, Chrome translated the problem and hint, then the whole split lesson stayed in Korean. Chrome’s translated-page marker was absent when the check timed out. The same exercise and both lesson columns passed in a fresh profile with no code change. If a whole page stays in Korean, use Chrome’s Translate action again. This test did not exercise the toolbar manually or compare the same action in a signed-in Elice session.
- **Answers and drafts.** Separate Chromium and WebKit tests simulate a browser replacing and restoring text. Both kept edits made before and after translation, reloaded the saved draft and printed `안녕`. Copy returned the source and expected output. The quiz submitted the selected ID and the written answer reopened with `Python`. Each scored 100/100.
- **Layout.** Both engines passed the private-image navigation and dark contrast checks. The split lesson remained usable at 390 px. The desktop reader loads private images without replacing the translated paragraph. The focused tests cover translation before React starts, delayed images and unsupported markup.
- **Web courses.** Chromium verified HTML, CSS and JavaScript token colours, unchanged source on Copy, narrow-screen scrolling and pointer positions on the same highlighted HTML line in both directions. The student window was 1440 px wide and the teacher window was 1280 px wide.
- **Live class.** A teacher observed a student with the same problem in two tabs. Only one tab received simulated translation. The other tab and teacher kept Korean, and edits still reached the teacher. The teacher’s idle pointer disappeared and the student’s remained visible. On WebKit the return direction used the input instructions because the teacher’s sandboxed frame does not reliably forward synthetic pointer events.
- **Pointer position.** With matching layouts the vertical difference at the tested paragraph was under 3 px. Different line wrapping can move the same words away from the shared mouse position. A deliberately long replacement moved the pointer about 111 px from the original paragraph centre in both engines at 1440 px. With the narrower 1280 px window the difference was about 96 px in both engines. Restoring the original text restored alignment.

A WebKit check initially found an 11 px difference at the input instructions below the code example. The last example added a bottom margin on the student side. The reader now trims this margin and the check passes with its original 3 px limit. A separate web-course check exposed extra space above the orange practice callout. The same rule now removes space from the first block so the teacher and student start the example at the same offset.

## Scope and safety

The reader parses and rebuilds a limited set of lesson elements and attributes for the student page. Code, sample values, keyboard literals and images are protected before Chrome scans the page. Unsupported imports keep the script-disabled frame and the **View text for translation** fallback. Staff views and timed tests keep their existing protections. This change adds no translation service, query path, polling or collaboration messages.

The native tests opt in to Chrome’s external translation service with synthetic material. Grading, draft and monitoring checks use a local disposable database. The operating system clipboard is unnecessary for the simulated translation tests.

## Repeat the checks

Run these commands sequentially from the repository root. The local suites share ports.

```sh
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4320 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-e2e-publishable-key NEXT_PUBLIC_API_URL=http://127.0.0.1:4319/api/rpc \
  pnpm --filter @cove/web exec vitest run lesson-metadata src/components/studio/lesson-markup \
    src/components/studio/lesson-prose src/components/studio/rich-text-frame src/components/explanation \
    src/components/workspace/problem-statement src/components/manual workspace-samples.spec staff-workspace.spec hints-dialog --maxWorkers=2
COVE_NATIVE_TRANSLATE=1 COVE_TRANSLATION_SHOTS="$PWD/outputs/direct-lesson-translation" \
  pnpm test:material-loading:local --grep 'Chrome translation|private problem images|Dark Learn text' --max-failures=0 --trace off
pnpm e2e:monitoring:materials --grep 'Chrome translation' --max-failures=0 --trace off
COVE_WEB_COURSES_SCREENSHOTS_DIR="$PWD/outputs/lesson-syntax" \
  pnpm test:web-courses:local --grep 'Web syntax colors' --trace off
```
