# UI and UX review fixes

**Status** · Not started. Reviewed 23 December 2026 on `feat/cove-studio-v2` at `ddc47136`.

The review covered 79 desktop pages as visitor, student, teacher, manager and platform admin, plus 27 mobile, dark and Korean views. It ran on a disposable local database with the demo dataset.

## Work batches

Each batch can be its own pull request. Do batch 1 first. The others can go in any order.

| Batch | What it fixes | Items |
| --- | --- | --- |
| [1. Security and phone layouts](01-security-and-mobile.md) | Script running in a teacher's session, and pages that cannot be used on a phone | 1–4 |
| [2. UX fixes](02-ux.md) | Unclear actions, wrong messages, confusing navigation | 5–10 |
| [3. Design and accessibility](03-design-and-accessibility.md) | Contrast, tab titles, text sizes, cut-off headers | 11–15 |
| [4. Code cleanup](04-code-cleanup.md) | Query loops, polling, theme check, dead files, demo seed | 16–21 |

## Decisions needed from the product owner

| Item | Question | Suggested answer |
| --- | --- | --- |
| 5 | What should replace the label "Test run"? | "Run examples" |
| 7 | What should login and signup show instead of "Mapo Campus"? | Only the D·LAB logo, with no campus name |
| 9 | When does a student enter the ranking? | After earning the first point |
| 10 | What should "Enter My Classes" be called? | "My classes", as students already see |
| 10 | Should teachers see the sidebar group headings? They were hidden during the slide QA work. | Show them, unless the academy asked for them to be hidden |

## Rules for every batch

- Read the relevant guide in `node_modules/next/dist/docs/` before changing Next.js code.
- Add or change text in all three languages, `packages/i18n/src/locales/{en,ko,vi}/`. Run `pnpm --filter @cove/web i18n:check`.
- Use theme tokens, never fixed colours. Check light and dark.
- Do not run `pnpm --filter @cove/web build` while `next dev` is running. It breaks the dev server.
- Finish with `pnpm typecheck`, `pnpm --filter @cove/web lint` and `pnpm --filter @cove/web test`.
- Stop any server started for the work and leave port 4000 free.

## Not reviewed

Exams in progress, quizzes, videos, PDFs, Turtle lessons and live grading were not seen, because the demo dataset has none. Page speed was not measured.
