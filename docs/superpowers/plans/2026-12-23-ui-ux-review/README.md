# UI and UX review fixes

**Status** · Implemented 23 December 2026 on `fix/ui-ux-review`, not merged. The items still open are unticked in each batch. Reviewed 23 December 2026 on `feat/cove-studio-v2` at `ddc47136`.

The review covered 79 desktop pages as visitor, student, teacher, manager and platform admin, plus 27 mobile, dark and Korean views. It ran on a disposable local database with the demo dataset.

## Work batches

Each batch can be its own pull request. Do batch 1 first. The others can go in any order.

| Batch | What it fixes | Items |
| --- | --- | --- |
| [1. Security and phone layouts](01-security-and-mobile.md) | Script running in a teacher's session, and pages that cannot be used on a phone | 1–4 |
| [2. UX fixes](02-ux.md) | Unclear actions, wrong messages, confusing navigation | 5–10 |
| [3. Design and accessibility](03-design-and-accessibility.md) | Contrast, tab titles, text sizes, cut-off headers | 11–15 |
| [4. Code cleanup](04-code-cleanup.md) | Query loops, polling, theme check, dead files, demo seed | 16–21 |

## Product owner decisions

| Item | Question | Decision |
| --- | --- | --- |
| 5 | Rename "Test run"? | No, keep "Test run" |
| 7 | What should login and signup show instead of "Mapo Campus"? | Not confirmed yet. The code shows only the D·LAB logo |
| 9 | Hide the medal and position of students with 0 points? | No, keep the old ranking |
| 10 | Rename "Enter My Classes"? | No, keep "Enter My Classes" |
| 10 | Show sidebar headings to teachers? | No, keep them hidden |

## Rules for every batch

- Read the relevant guide in `node_modules/next/dist/docs/` before changing Next.js code.
- Add or change text in all three languages, `packages/i18n/src/locales/{en,ko,vi}/`. Run `pnpm --filter @cove/web i18n:check`.
- Use theme tokens, never fixed colours. Check light and dark.
- Do not run `pnpm --filter @cove/web build` while `next dev` is running. It breaks the dev server.
- Finish with `pnpm typecheck`, `pnpm --filter @cove/web lint` and `pnpm --filter @cove/web test`.
- Stop any server started for the work and leave port 4000 free.

## Found while implementing

These were not in the review, and are fixed on the same branch.

- Admin tables were cut off on the right on phones and tablets.
- The "Import members" label wrapped outside its button on a phone.
- The member page said a password could not be changed there, above the panel that changes it.

## Not reviewed

Exams in progress, quizzes, videos, PDFs, Turtle lessons and live grading were not seen, because the demo dataset has none. Page speed was not measured.
