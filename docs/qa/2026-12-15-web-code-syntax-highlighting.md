# Web lesson syntax highlighting

**December 15, 2026** · [Design](../superpowers/specs/2026-12-15-web-code-syntax-highlighting-design.md) · [Test plan](../superpowers/plans/2026-12-15-web-code-syntax-highlighting-implementation.md)

## The campus example

These are localhost Chromium captures of a sample DM-WB-1 lesson in Korean. The 14 lines of `01-02.html` match the campus example. The [original reader](assets/2026-12-15-web-code-syntax-highlighting/before.png) rendered one foreground color. Its browser test found the file label and source but failed to find a colored tag name.

In the [updated lesson](assets/2026-12-15-web-code-syntax-highlighting/html.png), the tag names are pink, attribute names amber and quoted values green. The text between tags stays neutral.

![Highlighted HTML with the original filename, 14 line numbers and Copy button](assets/2026-12-15-web-code-syntax-highlighting/html-detail.png)

| CSS | JavaScript |
| --- | --- |
| ![CSS selectors, properties and values](assets/2026-12-15-web-code-syntax-highlighting/css.png) | ![JavaScript keyword, string and comment](assets/2026-12-15-web-code-syntax-highlighting/js.png) |

## Browser checks

| View | What to look for |
| --- | --- |
| [Dark theme](assets/2026-12-15-web-code-syntax-highlighting/dark.png) | The code palette remains the same in both themes. The lowest foreground contrast against `#1E1E1E` is 6.66∶1 for comments. |
| [390 px wide](assets/2026-12-15-web-code-syntax-highlighting/narrow.png) | Long lines scroll horizontally inside the block. The gutter stays aligned and Copy stays reachable. |
| [Split lesson](assets/2026-12-15-web-code-syntax-highlighting/split.png) | The reference pane renders HTML colors after resizing and reloading. |
| [Author preview](assets/2026-12-15-web-code-syntax-highlighting/preview.png) | Preview displays syntax colors. The editable source remains plain. |
| [Teaching](assets/2026-12-15-web-code-syntax-highlighting/teaching.png) and [live observation](assets/2026-12-15-web-code-syntax-highlighting/live.png) | Both show the same tag color. Moving over a highlighted tag also sends the pointer to the other reader. |

The [Playwright test](../../e2e/specs/web-courses.spec.ts) compares the clipboard with all three source strings, including Korean, emoji and the final JavaScript newline. It checks actual computed colors, the line gutter, mobile scrolling and both directions of live pointer sharing. The student page made no additional explanation content GET requests. No API handlers or database reads changed.

## Load and fallback behavior

Static, labeled HTML, CSS and JavaScript blocks load a shared parser module on demand. Plain text, unsupported languages, inline code, pre-styled blocks and corner-only Copy controls keep their original rendering. The source remains available if the parser cannot load. Highlighting adds only text and styled spans in the existing iframe.

On the same lesson route, Chromium requested two additional JavaScript files for the highlighted examples. The production files totaled **172,263 bytes** (168.2 KiB), or **64,005 bytes** (62.5 KiB) compressed individually with gzip level 9. These figures measure the deferred parser and tokenizer files only. The plain-text lesson requested neither file. When Playwright blocked both files, the page still displayed all 14 lines and Copy returned exactly the original source.

A separate Chromium measurement bundled the tokenizer with esbuild and timed parsing, fragment creation, insertion and layout in an isolated `pre` element. Median times over nine local runs were 0.6 ms for 324 characters and 26.1 ms for 50,000 characters with 5,000 ranges. These figures exclude loading the bundle. A 5,002-range example retained the full uncolored source. The reader skips loading the parser for blocks over 50,000 UTF-16 code units.

## Local verification

The [reproduction commands](../superpowers/plans/2026-12-15-web-code-syntax-highlighting-implementation.md#4-verify-behavior-and-capture-evidence) use disposable PostgreSQL and Redis containers. The browser checks used a sample academy and a teacher and student in separate sessions. The updated screenshots come from the local production build.

| Check | Result |
| --- | --- |
| Web unit tests for the editor, frame, tokenizer and reader | 32 passed across 6 files |
| API suite, including navigation statement counts | 140 passed across 11 files |
| Web and end-to-end TypeScript, targeted ESLint and production build | Passed |
| Chromium against the development server and local production build | Both the syntax test and the full Web course flow passed in each mode |

An earlier development run lost its connection to the fixture server while creating a second course. Both tests passed on the first attempt in a fresh environment. The development console also logged a React hydration warning about a transparent caret on the student search field during teacher report screenshots. It was outside the code reader and did not affect the checks above.

The test servers and disposable containers stopped after verification. Ports 3309, 4000, 4319 and 4320 were free.
