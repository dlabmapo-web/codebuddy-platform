# Implement Chrome translation for student lesson text

**Implemented locally · December 15, 2026** · [Campus request, scope and acceptance criteria](../specs/2026-12-15-chrome-lesson-translation-design.md) · [Browser results, screenshots and remaining manual checks](../../qa/2026-12-15-chrome-lesson-translation.md)

Branch `fix/student-multi-tab-live-monitoring` · code baseline `6e08bded`

## Follow-up to the original implementation

The [first browser run](../../qa/2026-12-15-chrome-lesson-translation.md) showed that Chrome could skip embedded instructions. The [updated reader and test results](../../qa/2026-12-15-direct-lesson-translation.md) supersede the frame approach for ordinary student text.

- [x] Parse and rebuild supported markup for the main page. Keep the sandbox for unsupported imports and protected screens.
- [x] Preserve examples, image content and editor values. Update late private pictures without replacing translated text.
- [x] Require real translations of the problem, both lesson columns and written instructions in installed Chrome. Fail if standard content needs a reading copy.
- [x] Check draft recovery, copy controls, answers, responsive layout and live teacher monitoring.

## 1. Establish what Chrome actually translates

- [x] Before coding, read the installed Next.js guides `05-server-and-client-components.md` and `14-metadata-and-og-images.md` in `packages/web/node_modules/next/dist/docs/01-app/01-getting-started/`. Check [RootLayout](../../../packages/web/src/app/layout.tsx) and the actual head on a direct load and after client navigation.
- [x] Extend the local [classroom fixture](../../../packages/api/scripts/dlab-e2e-server.mjs) with an opt-in Korean example. Reuse `includeExplanation`, `includeProblemCodeExample` and `includeSecondProgramming`. Include a paragraph, inline code, `print("안녕")`, literal sample output `안녕`, a hint, a Korean image with a separate caption, a split lesson, prose choices and a short-answer prompt. Use synthetic content and no real student data.
- [ ] In desktop Google Chrome with translation enabled, try **Translate page** and **Translate selection** separately on the unmodified reader. Record whether the action is available and what changes in the outer instructions, frame paragraph, quiz prompt, code and editor. Use a plain Korean page as a control if the service is unavailable.
- [x] Repeat with explicit `translate="yes"` on isolated prose, the eligible iframe element and its inner reading root. Keep the existing page protections for this trial. If the page action fails, isolate the effect of the Google meta tag and the root attribute one at a time in the local fixture. Test page translation again after each change. Record which combination actually works before applying it across readers.

### Choose the approach from the Chrome results

| Observation | Next step |
| --- | --- |
| Both the outer page and frame translate with the root protections in place | Keep the root layout unchanged. Opt in the relevant text only. |
| A document-wide opt-out blocks translation | Scope the change to eligible student readers. Protect the app shell, editor and controls explicitly. Inspect the final HTML for a leftover or duplicate meta tag on direct load, navigation and exit. |
| Chrome translates the outer page but skips sandboxed frames | Prototype a selectable reading copy of the visible prose in the main document. Build it from authorized content as plain text with code excluded. Keep the original frame and editor intact. Test page translation again and document the extra step. |
| Only selection translation works | Document the workaround. Keep the page translation requirement open. |

## 2. Opt in only the student reading surfaces

- [x] Pass an explicit student reading option down from the lesson entry points. Default shared components to their protected behavior. Check Teaching, Preview, live observation, history and exam callers. A shared component or an available hint callback alone does not identify a student.
- [x] For [ProblemStatement](../../../packages/web/src/components/workspace/problem-statement.tsx), opt in the description, format descriptions, constraint text and visible [hint bodies](../../../packages/web/src/components/workspace/hints-dialog.tsx). Keep [sample cards](../../../packages/web/src/components/workspace/example-card.tsx), counts, buttons and live announcements protected. Never render hidden hints for translation.
- [x] For [ExplanationContent](../../../packages/web/src/components/explanation/explanation-content.tsx), cover both main and reference panes. In [RichTextFrame](../../../packages/web/src/components/studio/rich-text-frame.tsx), apply the verified policy to the generated `srcDoc` from its first render. Keep image resolution, link checks, theme handling, resize observation and the pointer bridge intact. Preserve the existing sandbox and sanitizer.
- [x] Protect `pre`, `code`, `kbd`, `samp` and the entire generated [code example](../../../packages/web/src/components/explanation/code-example-frame.ts) with `translate="no"` before translation can rewrite the source. Cover both corner and full Copy modes, including late tokenization. Do not derive copy values from browser-translated text. Apply protection to rendered markup only.
- [x] In [ManualWorkspace](../../../packages/web/src/components/manual/manual-workspace.tsx), cover instructions, [ChoiceRich and ChoiceOptions](../../../packages/web/src/components/manual/choice-options.tsx) and the [written question](../../../packages/web/src/components/manual/assessment-ui.tsx). Keep DOMPurify and private image handling. Mark code after sanitization. Cover the separate [exercise quiz](../../../packages/web/src/app/%28studio%29/academy/%5BacademySlug%5D/learn/exercises/%5BmaterialId%5D/_components/quiz-workspace.tsx) title, description and prose labels. Use IDs for selection and submission. Check mixed prose and technical terms manually where authors supplied plain text without code markup.
- [x] Isolate each eligible React text value in a stable element separate from controls and conditional siblings. Replace that element when its source changes, preserving the editor, radio inputs and textarea. Leave draft state, locale cookies, stored content and server reads alone. Never patch global DOM methods or inject translation scripts.

## 3. Automate regressions on localhost

- [x] Add failing cases first in [frame tests](../../../packages/web/src/components/studio/rich-text-frame.spec.ts), [code example tests](../../../packages/web/src/components/explanation/code-example-frame.spec.ts) and [statement tests](../../../packages/web/src/components/workspace/problem-statement.spec.tsx). Check default protection, targeted opt-in, nested code exclusions and repeated attachment. The current statement test mocks the frame, so also inspect the actual loaded frame in a browser.
- [x] Add a `Chrome translation` case in [material-loading.spec.ts](../../../e2e/specs/material-loading.spec.ts). Simulate a translator replacing eligible text nodes with nested spans and longer text. Trigger rerenders, reveal hints, change theme, switch lessons and restore the original. Fail on page errors, stale content, duplicate controls, clipping or changed code. Test light and dark layouts and a 390 px viewport.
- [x] Trigger translation while a draft has unsaved edits. Continue typing, let autosave finish, reopen the exercise and compare the exact draft. Copy code and sample output. Select, change and submit a quiz answer, then verify its ID and result. Repeat with a written answer. Check for extra Cove requests during translation. Confirm author and exam pages remain protected.
- [x] In [all-material-monitoring.spec.ts](../../../e2e/specs/all-material-monitoring.spec.ts), add a `Chrome translation` case with independent teacher and learner contexts. Check the original and translated layouts, pointer locations, editor updates and a second student tab. Verify the teacher's pointer still fades after three seconds of inactivity and the student's pointer stays visible to the teacher.

Run from the repository root after adding the named cases. Run the browser suites sequentially against disposable Docker PostgreSQL and Redis. The [material harness](../../../packages/api/scripts/test-material-loading.sh) requires FFmpeg. The [monitoring harness](../../../packages/api/scripts/test-all-material-monitoring.sh) also uses the local Turtle image. Keep shared Supabase databases out of the tests.

```sh
pnpm --filter @cove/web exec vitest run src/components/studio/rich-text-frame src/components/explanation src/components/workspace/problem-statement src/components/manual
pnpm --filter @cove/web typecheck
pnpm typecheck:e2e
pnpm test:material-loading:local --grep 'Chrome translation' --trace off
pnpm e2e:monitoring:materials --grep 'Chrome translation' --trace off
```

## 4. Verify native Chrome and record the outcome

- [ ] Repeat the baseline in installed desktop Chrome on the local build. Test Korean → English and Korean → Vietnamese. Include direct loading, navigation from another lesson and returning to the original language. Verify a student can keep typing, copying and answering throughout. Repeat with browser translation disabled.
- [ ] Save before, translated and restored screenshots of the same problem, split lesson and quiz. Include the unchanged Korean code string and image beside translated prose. Record Chrome version, OS, interface locale, observed limitations and any pointer drift in `docs/qa/2026-12-15-chrome-lesson-translation.md`. Link the results from both documents.
- [x] Report native Chrome, simulated DOM changes and WebKit regression checks separately. If native Chrome cannot be tested, mark it unverified. Keep the task open if the question stays Korean or an edit is lost. Stop temporary servers and confirm port 4000 is free.
