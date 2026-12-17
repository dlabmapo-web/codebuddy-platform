# Chrome translation in student lessons

**December 15, 2026** · [Pangyo campus request](../superpowers/specs/2026-12-15-chrome-lesson-translation-design.md) · [Implementation plan](../superpowers/plans/2026-12-15-chrome-lesson-translation-implementation.md)

> **Earlier implementation.** See the [direct student reader checks](2026-12-15-direct-lesson-translation.md) for the current behavior and screenshots. The reading copy is now limited to unsupported imports.

Tested locally on `fix/student-multi-tab-live-monitoring` at `94ef4c19`. The gallery combines captures from repeated tests of the same synthetic lessons.

## How students use it

Open the Korean exercise in desktop Chrome and translate the page to the desired language. Read the instructions and examples side by side. Leave the program and expected output in their original language. For example, the sample still requires `안녕` even when the question is in English.

If a pane stays Korean after the heading changes, expand **번역용 텍스트 보기** (View text for translation) below it. Chrome can translate this separate reading copy in the main page. Keep the original pane open for inline code, images and formatting. Authors should put essential instructions in ordinary text beside an image if students need to translate them.

## Browser evidence

The [original reader](assets/2026-12-15-chrome-lesson-translation/before.png) kept the problem in Korean with automatic translation enabled. A local control page isolated the cause. The Google `notranslate` meta tag prevented translation even on explicitly enabled text. Keeping the root `translate="no"` and clearing just that meta entry on eligible lesson routes allowed Chrome to translate the marked prose.

These are localhost screenshots from installed Google Chrome 159.0.8154.59 on macOS 26.6.2. Each run used a fresh profile and the same synthetic Korean lesson content at 1440 × 960. The English and Vietnamese profiles used **Always translate Korean**. The original column comes from a profile with translation turned off. Select any image for the full-size capture.

| Student view | Korean original | English | Vietnamese |
| --- | --- | --- | --- |
| Programming problem | [![Programming problem in Korean](assets/2026-12-15-chrome-lesson-translation/ko-problem.png)](assets/2026-12-15-chrome-lesson-translation/ko-problem.png) | [![Programming problem in English](assets/2026-12-15-chrome-lesson-translation/en-problem.png)](assets/2026-12-15-chrome-lesson-translation/en-problem.png) | [![Programming problem in Vietnamese](assets/2026-12-15-chrome-lesson-translation/vi-problem.png)](assets/2026-12-15-chrome-lesson-translation/vi-problem.png) |
| Revealed hint | [![Revealed hint in Korean](assets/2026-12-15-chrome-lesson-translation/ko-hint.png)](assets/2026-12-15-chrome-lesson-translation/ko-hint.png) | [![Revealed hint in English](assets/2026-12-15-chrome-lesson-translation/en-hint.png)](assets/2026-12-15-chrome-lesson-translation/en-hint.png) | [![Revealed hint in Vietnamese](assets/2026-12-15-chrome-lesson-translation/vi-hint.png)](assets/2026-12-15-chrome-lesson-translation/vi-hint.png) |
| Split lesson | [![Split lesson in Korean](assets/2026-12-15-chrome-lesson-translation/ko-lesson.png)](assets/2026-12-15-chrome-lesson-translation/ko-lesson.png) | [![Split lesson in English](assets/2026-12-15-chrome-lesson-translation/en-lesson.png)](assets/2026-12-15-chrome-lesson-translation/en-lesson.png) | [![Split lesson in Vietnamese](assets/2026-12-15-chrome-lesson-translation/vi-lesson.png)](assets/2026-12-15-chrome-lesson-translation/vi-lesson.png) |
| Quiz with selected answer | [![Quiz with selected answer in Korean](assets/2026-12-15-chrome-lesson-translation/ko-quiz.png)](assets/2026-12-15-chrome-lesson-translation/ko-quiz.png) | [![Quiz with selected answer in English](assets/2026-12-15-chrome-lesson-translation/en-quiz.png)](assets/2026-12-15-chrome-lesson-translation/en-quiz.png) | [![Quiz with selected answer in Vietnamese](assets/2026-12-15-chrome-lesson-translation/vi-quiz.png)](assets/2026-12-15-chrome-lesson-translation/vi-quiz.png) |
| Written response | [![Written response in Korean](assets/2026-12-15-chrome-lesson-translation/ko-short.png)](assets/2026-12-15-chrome-lesson-translation/ko-short.png) | [![Written response in English](assets/2026-12-15-chrome-lesson-translation/en-short.png)](assets/2026-12-15-chrome-lesson-translation/en-short.png) | [![Written response in Vietnamese](assets/2026-12-15-chrome-lesson-translation/vi-short.png)](assets/2026-12-15-chrome-lesson-translation/vi-short.png) |

The English split lesson shows a run where Chrome translated both panes directly. Compare it with the [same lesson with both reading copies expanded](assets/2026-12-15-chrome-lesson-translation/en-lesson-expanded.png). The blue image still says `안녕`, as does the HTML example on the right. The Korean Copy and Run buttons belong to the Cove interface. The problem also has a separate reading copy in [English](assets/2026-12-15-chrome-lesson-translation/en-reading-copy.png) and [Vietnamese](assets/2026-12-15-chrome-lesson-translation/vi-reading-copy.png).

## What the tests covered

- **Automated checks.** All 83 focused web tests, 313 localization tests and 69 selected API checks passed. The web and end-to-end TypeScript checks passed. ESLint reported three existing hook dependency warnings in the manual workspace and choice renderer.
- **Drafts and grading.** Chromium and WebKit passed the text replacement and restoration tests. The program kept edits made before and after replacement, survived reload and printed `안녕`. The quiz submitted the selected option ID and scored 100/100. A written response reopened with `Python` and 100/100. One earlier run showed **Evaluating** after the score had already arrived. The final check verifies the persisted answer and grade after reload. Grading behavior was unchanged.
- **Layout and access.** Both engines exercised the dark split reader, the 390 px tab layout and the course exit. The original Google opt-out returned on exit. Staff preview kept it throughout. Opening the plain text in a Chrome problem generated no additional local fetch or XHR in the observed interval.
- **Installed Chrome.** With the Korean interface, both language pairs worked for the problem, formatting instructions, a newly revealed hint, split lesson, quiz passage, choices, written prompt and written instructions. Chrome preserved the code example, editor value and sample output. One English quiz navigation never started translation. The English case passed on a fresh run. The opt-in test allows one reload if Chrome has not started, before making any edits. Cove itself never reloads the page to trigger translation.
- **Live monitoring.** A teacher watched one student with the same exercise open in two tabs. The test replaced text only in one tab. The other tab and teacher kept Korean. The editor synchronized, the teacher's pointer faded and the student's remained visible. On matching layouts the pointer tip was within 2 px of the projected point. After restoring the original, the paragraph position matched again.
- **Different text lengths.** A deliberately long replacement moved the projected pointer about 111 px from the centre of the original paragraph in Chromium. WebKit measured about 249 px on the input instructions farther down the page. These are stress cases using different elements. The pointer shares a position on the reading surface. It cannot identify the same word across differently wrapped translations.
- **WebKit coverage.** The script-disabled iframe did not reliably forward pointer or Copy events in the Korean view. The passing WebKit monitoring check used the input instructions outside the frame. The copy check covered sample values and verified source text inside the frame. Chromium also checked the iframe Copy button. The sandbox remains unchanged.
- **Data access.** The reader reuses the request-cached academy identity for route metadata. No new database reader, translation endpoint, background refresh or collaboration message was added. The local harness ran its existing database checks against disposable PostgreSQL. The browser sends eligible page text to its own translation service when enabled.

The Chrome runs, the two-engine reader checks and the monitoring checks passed in separate runs. The WebKit monitoring rerun used the same local class fixture on the material test server. All temporary servers and test databases were stopped. Port 4000 was free at handoff.

## Limits and manual checks

- This worked with Cove's Korean interface. With the English interface, Chrome did not automatically recognize these mixed-language pages as Korean. Use Cove's Korean interface to reproduce the screenshots. If Chrome chooses the wrong source language, try setting Korean manually.
- Automatic translation can miss a frame after navigation. The expandable reading copy contains only authorized prose and omits code. Authors should mark technical literals as code because a word entered as ordinary text may be translated.
- The tests used Chrome's automatic setting. Selecting a passage, clicking **Translate** in the menu and clicking **Show original** in that same tab still need a manual check. The automated restoration test removes simulated replacements. The Korean screenshots show an independent run with translation disabled.

## How to reproduce

The local harness uses disposable PostgreSQL and Redis containers. It needs Docker, FFmpeg, the local Turtle image and the installed Playwright browsers. Run the suites one at a time because they share localhost ports. The installed Chrome test is opt-in. It starts a temporary profile and sends only synthetic lesson material through Chrome's own translation feature.

```sh
NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter @cove/web typecheck
pnpm typecheck:e2e
pnpm --filter @cove/i18n test
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4320 \
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-e2e-publishable-key \
NEXT_PUBLIC_API_URL=http://127.0.0.1:4319/api/rpc \
  pnpm --filter @cove/web exec vitest run lesson-metadata src/components/studio/lesson-prose \
    src/components/studio/rich-text-frame src/components/explanation src/components/workspace/problem-statement \
    src/components/manual workspace-samples.spec staff-workspace.spec hints-dialog
COVE_NATIVE_TRANSLATE=1 COVE_TRANSLATION_SHOTS="$PWD/outputs/chrome-translation" \
  pnpm test:material-loading:local --grep 'Chrome translation' --max-failures=0 --trace off
pnpm e2e:monitoring:materials --grep 'Chrome translation' --max-failures=0 --trace off
```

Without `COVE_NATIVE_TRANSLATE=1`, the [reader suite](../../e2e/specs/material-loading.spec.ts) runs the [local text replacement checks](../../e2e/support/lesson-translation.ts) without contacting a translation service. The [live monitoring suite](../../e2e/specs/all-material-monitoring.spec.ts) also uses local text replacements. These checks exercise the app's response to changing text without depending on a particular translation.
