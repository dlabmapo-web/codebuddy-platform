# Translate problem descriptions and lesson text in Chrome

**Implemented locally · Pangyo campus feedback, December 11, 2026** · [Implementation and test plan](../plans/2026-12-15-chrome-lesson-translation-implementation.md) · [Browser results and screenshots](../../qa/2026-12-15-direct-lesson-translation.md)

## What students need

> 번역하기를 하면 문제 부분이 번역이 안되는 것 같습니다.

“When I use Translate, the problem section seems to stay untranslated.”

Students who are still learning Korean use Chrome to read exercises. The campus remembers this working in Elice. The [course audit](../../research/2026-11-16-elice-web-courses-parity-audit.md) and [quiz screenshot](../../research/assets/2026-11-16-elice-web-courses/04-quiz-passage-and-choices.jpg) show the passage and question in [Elice course 793620](https://dlab.elice.io/lxp/courses/793620/lectures/all). They establish which text students need to read. The capture does not demonstrate Chrome translating it.

In Cove, a student opens a Korean problem, chooses **Translate** in desktop Chrome, selects English or another language and reads the instructions. They can switch back to the original and continue working in the same lesson. Cove's interface language stays as selected. Chrome controls language detection, availability and wording. [Chrome also supports translating a selection](https://support.google.com/chrome/answer/173424?hl=en&co=GENIE.Platform%3DDesktop) when a student only needs one sentence.

### Example from the web course

In the [HTML practice lesson](../../research/assets/2026-11-16-elice-web-courses/02-text-practice-html.jpg), “div 태그 사용하여 실습해 봅니다.” should read approximately “Practice using the div tag.” The filename `01-02.html`, the example source, syntax colors and copied text stay intact. **Korean words embedded in screenshots stay Korean.** If an instruction exists only in an image, an author can add the same instruction as ordinary text beside it.

## Which content changes

| Student sees | Eligible for Chrome translation | Keep unchanged |
| --- | --- | --- |
| Programming problem | Description, input and output **instructions**, constraint prose, hints already revealed | Sample input and expected output **values**, comparison rules, hidden tests, editor and terminal |
| Lesson or mission | Text in both reading panes, headings, callouts, captions and link text | Code blocks, inline code, filenames, line numbers, Copy controls, link targets and images |
| Quiz or written response | Passage, prompt, instructions and answer choices written in natural language | Code examples, choice IDs and order, controls, selected answers, typed responses and grading |

The first release covers student lesson readers. Keep authoring, staff review, timed exam screens, navigation, PDF slides and video players at their current settings. No image recognition, external translation integration, new language selector or saved translations. Google offers a [separate image translation workflow](https://support.google.com/translate/answer/6142483?hl=en&co=GENIE.Platform%3DDesktop).

## Why this needs a targeted change

- [Cove's root layout](../../../packages/web/src/app/layout.tsx) sets `translate="no"` and Google's `notranslate` metadata by default. [Student lesson metadata](../../../packages/web/src/app/%28studio%29/academy/%5BacademySlug%5D/learn/lesson-metadata.ts) clears the Google entry for eligible readers. Browser changes to text nodes previously caused React rendering errors and put unsaved drafts at risk. Keep protections for interactive content and unrelated pages.
- [Problem descriptions](../../../packages/web/src/components/workspace/problem-statement.tsx) and [lesson bodies](../../../packages/web/src/components/explanation/explanation-content.tsx) share the [student reader](../../../packages/web/src/components/studio/rich-text-frame.tsx). Chrome sometimes skips a frame when translating a page. The reader now places ordinary paragraphs, headings, callouts, tables, captions and reference material directly in the page alongside format instructions, hints and [quiz choices](../../../packages/web/src/components/manual/choice-options.tsx). The reader marks prose with `translate="yes"` and protects examples and images with `translate="no"`.
- [Rebuild the supported HTML subset](../../../packages/web/src/components/studio/lesson-markup.ts) before inserting it. Keep embedded documents, unsupported formatting and active elements in the script-disabled sandbox. Only those student imports offer **View text for translation** as a fallback. Previews, teacher screens and timed tests keep the protected reader.
- Only the student's local display may change. Keep original content, draft data and answer IDs as the source for copying, saving, running, grading and monitoring. Never send translated text through collaboration or store it in lesson HTML.

## Acceptance criteria

1. In standard desktop Chrome, translating the page changes the Korean problem itself, a lesson with two panes and a quiz passage with prose choices. Test with Korean and English Cove interfaces. Record the browser version, language pair and before/after evidence. A translated menu or a selection popup alone does not satisfy this check.
2. Showing the original restores readable Korean. Switching lessons, revealing a hint, resolving an image or changing the theme leaves the current text readable and eligible for translation again. No clipped lines, duplicated controls or stale text.
3. Copy returns the original code and sample values exactly, including Korean strings and whitespace. Editing, autosave, running and submitting still use the same source. Selections and written answers survive translation, restoration and navigation.
4. A second tab and the teacher's view keep their own language. Verify shared pointers on matching layouts. Translation can change line wrapping, so check the same passage with only the student translated and record any drift. Never claim word-level alignment across different layouts without evidence.
5. With translation disabled or unavailable, the original lesson works normally. Cove adds no translation requests, database statements, polling or new monitoring messages. No global removal of editor protection or relaxation of the frame sandbox.
