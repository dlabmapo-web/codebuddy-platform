# Classroom sidebar after lesson changes

**December 15, 2026** · [Design](../superpowers/specs/2026-12-15-classroom-sidebar-expansion-design.md) · [Implementation plan](../superpowers/plans/2026-12-15-classroom-sidebar-expansion-implementation.md)

The teacher collapsed Weeks 1–3 once. Both Week 4 exercises loaded with the earlier weeks still closed. The highlighted lesson, problem statement and Python editor all changed together.

## Korean classroom replay

These are Chromium screenshots from localhost using a temporary four-week class with sample exercises based on the campus recording. The full views show the statements and editors. The close-ups show the headings and sidebar at the same positions after each click.

| [Week 3 after closing Weeks 1–3](assets/2026-12-15-classroom-sidebar/01-collapsed.png) | [First Week 4 exercise](assets/2026-12-15-classroom-sidebar/02-baseball.png) | [Second Week 4 exercise](assets/2026-12-15-classroom-sidebar/03-books.png) |
| --- | --- | --- |
| ![Weeks 1–3 collapsed on 완전제곱수](assets/2026-12-15-classroom-sidebar/01-collapsed-detail.png) | ![숫자 야구 selected](assets/2026-12-15-classroom-sidebar/02-baseball-detail.png) | ![교재 나르기 selected](assets/2026-12-15-classroom-sidebar/03-books-detail.png) |

[Initial expanded state](assets/2026-12-15-classroom-sidebar/00-start.png) · [Phone-width view after switching back to 숫자 야구](assets/2026-12-15-classroom-sidebar/04-narrow.png)

At each step Playwright checked that the first three week buttons reported `aria-expanded="false"`, Week 4 reported `true`, and only its two materials were present. Each selection also checked the destination URL and `aria-current="page"`. The desktop run checked the new code in the editor.

## Reproducible regression test

The [browser test](../../e2e/specs/classroom-live.spec.ts) uses the existing English fixture with two chapters. Start in **Another chapter**, close it, then choose **Add two numbers** in **Addition lesson**. Both chapters contain an exercise with that title, so the test checks the material ID and editor text.

| Run | What happened after the same selection |
| --- | --- |
| [Before the fix at e1e27737](assets/2026-12-15-classroom-sidebar/before-reset.png) | **Another chapter** reopened and showed its exercise. Playwright expected `false` and received `true`. |
| [After the fix](assets/2026-12-15-classroom-sidebar/after-navigation.png) | **Another chapter** stayed closed. Selecting **Explain your addition** next preserved that choice too. |

The [component test](../../packages/web/src/components/classroom/classroom-outline.spec.tsx) uses four weeks and a fresh lesson key for each selection. The original code failed both the Week 4 transition and Previous navigation into a closed lecture. The fixed version preserves those choices, including when a save is pending, cancelled or fails.

Folder choices belong to the current class workspace in one tab. A fresh tab, new class or full reload starts expanded. The browser test counted zero client requests to `getClassroom` or `getCourseOutline`. The application still uses its existing server reads and adds no database queries.

## Local results for `9b626e88`

| Check | Result |
| --- | --- |
| Classroom components | 9 passed, including the two previously failing cases and class isolation |
| API integration with disposable PostgreSQL and Redis | 8 passed |
| Chromium classroom suite | 8 passed, including keyboard toggles, Previous/Next, browser history, panel reopening, independent tabs and reload |
| Teaching → live students → Teaching | Lab head, instructor and tutor each retained a closed lecture. Reopening it showed the correct selected material. |
| TypeScript and lint | Web and end-to-end type checks passed. ESLint passed for all changed web files. |

During the lab-head live scenario, the local API logged one PostgreSQL serialization conflict (SQLSTATE `40001`) at commit. The log did not identify the operation. The broader run also logged hydration warnings for the caret style on roster and course search fields. All assertions passed. The focused sidebar run logged neither issue.

The temporary servers stopped, the test containers were removed and ports 3309, 4000, 4319 and 4320 were free after verification.
