# Student sidebar and Korean problem translation

**December 15, 2026** · Local verification on `fix/student-multi-tab-live-monitoring` after checking v2.0.88 in Mapo. All screenshots below use synthetic classroom data.

## Student sidebar

On the live site, Week 1 stayed closed when switching PDFs. Week 3 closed unexpectedly after the student had opened it for reference. This happened twice. The teacher classroom and the student reader have separate folder state.

The local regression test started on a PDF, opened another chapter, then selected a written response in the original chapter. Before the change the other chapter returned to `aria-expanded="false"`. After the change both chapters remained open. The student then closed the second chapter and returned to the PDF. It stayed closed. Chromium and WebKit passed.

| Both chapters open after navigation | Second chapter closed after returning to the PDF |
| --- | --- |
| [![Expanded lectures](assets/2026-12-15-student-sidebar-and-translation/open-lectures.png)](assets/2026-12-15-student-sidebar-and-translation/open-lectures.png) | [![Collapsed lecture](assets/2026-12-15-student-sidebar-and-translation/collapsed-lecture.png)](assets/2026-12-15-student-sidebar-and-translation/collapsed-lecture.png) |

The student’s choices last while the same class and course are open in the same Learn layout. Reloading the page or opening another tab starts fresh. A separate [teacher classroom check](assets/2026-12-15-student-sidebar-and-translation/teacher-sidebar.png) covered lesson changes and browser Back and Forward.

## When Chrome's Translate menu is disabled

A student can select **Translate** next to **Problem** on a Korean programming exercise. In English and Korean interfaces the dialog offers English. With the Vietnamese interface it offers Vietnamese. The student can return to the original at any time. When the device cannot translate, students can select or copy the original instructions.

The dialog uses [Chrome’s on-device Translator API](https://developer.chrome.com/docs/ai/translator-api) after the student requests translation. Chrome may download a language pack. The dialog reads the problem description, input and output instructions, and constraints. Code blocks, sample test cases, images, and editor contents stay outside the dialog. Inline names such as `print` are preserved. The normal page translation path remains available for other languages, lessons and quizzes.

| With page translation turned off | English result on the same device |
| --- | --- |
| [![Korean instructions](assets/2026-12-15-student-sidebar-and-translation/translation-options.png)](assets/2026-12-15-student-sidebar-and-translation/translation-options.png) | [![English translation](assets/2026-12-15-student-sidebar-and-translation/on-device-translation.png)](assets/2026-12-15-student-sidebar-and-translation/on-device-translation.png) |

Installed Chrome 159 on macOS produced the English translation. The check restored Korean, verified the original text through an isolated clipboard, and confirmed that the example and editor still contained `print("안녕")`. Separate tests covered normal Chrome translation into English and Vietnamese, a missing translator, denied clipboard access and cancellation on navigation. The Vietnamese on-device path used a test double. Machine translation can vary.

## Other campus checks

- With one student switching tabs, the teacher saw the active exercise and its output. With two students in separate teacher tabs, code, terminals and shared mouse pointers stayed with the correct student. Closing one teacher tab left the other connected. This follow-up did not repeat the 20-student run.
- Teachers and students could navigate PDF slides by keyboard in Chromium and WebKit.
- HTML, CSS and JavaScript examples kept their syntax colors and original source. The browser test also checked pointer alignment in the live view.

All 103 focused web tests passed. Lint and the web and browser-test TypeScript checks passed.

## Reproduce the two follow-up checks

Run sequentially with Docker, ffmpeg and installed Chrome. The browser fixtures use a disposable local database. The second command requires a supported device and may download a Chrome language pack.

```sh
pnpm test:material-loading:local --grep 'student outline remembers' --trace off
COVE_NATIVE_TRANSLATE=1 COVE_REQUIRE_DEVICE_TRANSLATION=1 pnpm test:material-loading:local --project=chromium --grep 'Chrome translation fallback' --trace off
```

The [browser tests](../../e2e/specs/material-loading.spec.ts) include both scenarios. The changes add no API reads or database schema changes.
