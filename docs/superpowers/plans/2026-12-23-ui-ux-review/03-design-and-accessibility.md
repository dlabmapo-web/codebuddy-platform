# Batch 3 · Design and accessibility

**Status** · Implemented 23 December 2026, not merged. Part of the [UI and UX review fixes](README.md).

Paths are inside `packages/web/src/` unless they start with `packages/`.

## 11. Text contrast is too low

**Problem.** An automated check (axe, WCAG 2.2 AA) found low contrast on 92 of 106 views. Small text needs a ratio of at least 4.5.

**One line causes most of it.** The sidebar group headings use `text-sub/80`, which gives 3.91. That is `components/studio/sidebar.tsx:310`, and it causes a failure on at least 58 views.

| Token | Now | On its own 10% tint, white card | Suggested light value | New ratio |
| --- | --- | --- | --- | --- |
| `--success`, `--present` | `#15803D` | 4.39 | `#127237` | 5.21 |
| `--warning` | `#B45309` | 4.38 | `#A84C08` | 4.92 |
| `--danger` | `#DC2626` | 4.14 | `#C81E1E` | 4.87 |
| `--primary` as text | `#E8461C` | 3.45 | `#B83412` | 5.09 |

The first three suggested values also pass on a tint over the grey page background, at 4.52 or higher.

**Fix**

- [x] Change the sidebar headings to `text-sub`, which gives 6.15.
- [x] Update the success, present, warning and danger tokens in the light theme in `app/globals.css`. Update the colour comments beside them.
- [x] Do not darken `--primary` itself, because it is the brand orange. Add a separate token for orange text.
- [x] Replace faded text on real content. There are 78 uses of `text-sub/40` to `text-sub/85`. Anything below 90% fails on a white card. Icons and disabled controls can stay.
- [x] Recheck dark mode, where a few faded labels also fail.
- [x] Run `lib/theme/theme-tokens.spec.ts`, and add the pairs above to it.

**Done when** axe reports no contrast errors on the main student, teacher, manager and admin pages, in light and dark.

## 12. Almost every browser tab has the same title

**Problem.** 105 of 106 views were titled "Cove Studio", or its Korean name. Only the Turtle page has its own title. Teachers keep several tabs open and cannot tell them apart.

**Where** · `app/layout.tsx` sets one title for everything.

**Fix**

- [x] Add a title template in the root layout, such as `%s · Cove Studio`. Check the metadata guide for this Next.js version first.
- [x] Give each page a title. Reuse the translated page heading. For classes, courses, problems and students, use the name.
- [x] Do not add a database read for the title. Share the page's own read through React `cache()`, as `AGENTS.md` requires.
- [x] Do not put student names in titles on screens that are projected in class.

**Start with** the student exercise page, the class page, live monitoring, submission review and the course editor.

## 13. There are too many text sizes

**Problem.** The rendered pages use 33 text sizes. In the code, 13 px, 14 px, 12 px, 12.5 px and 13.5 px are the most common, and people cannot see a half-pixel step. About 170 places set text at 11 px or smaller.

**Fix**

- [x] Define a short scale as theme tokens. A suggested start:

| Use | Size |
| --- | --- |
| Labels and badges | 12 px |
| Secondary text and tables | 13 px |
| Body and controls | 14 px |
| Card titles | 16 px |
| Section titles | 20 px |
| Page titles | 28 px |

- [x] Move shared components first: `button.tsx`, `data-table.tsx`, `sidebar.tsx` and `primitives.tsx` in `components/studio/`.
- [x] Move other files only when they are being changed anyway. Do not convert the whole app in one pull request.
- [ ] Add a lint rule that stops new `text-[…px]` values once the shared components are done. Not done: 2,365 older values would need moving first.

## 14. Admin table headings are cut off

![Admin courses table](images/adm-content.jpg)

**Problem.** At 1440 px the Courses table shows "MODULE" and "PROBLEM:" instead of "Modules" and "Problems".

**Where** · `app/(platform)/admin/content/_components/content-table.tsx:284-316`. Classes, modules, lectures and problems are 78 px wide, which is too narrow for spaced capital letters.

**Fix**

- [x] Widen the four columns to about 104 px. Take the space from the course column, or hide Updated sooner.
- [x] Check the headings in Korean and Vietnamese.
- [x] Check the Classes view, which uses the same column helper.

## 15. Some controls have no name for screen readers

| Control | Where | Fix |
| --- | --- | --- |
| Academy picker on signup | `app/(auth)/signup/_components/academy-selector-field.tsx` | Connect the visible "Academy branch" text with `aria-labelledby` |
| Photo upload on My page | `components/studio/profile/my-page/image-picker.tsx` | Add a label to the file input |
| Colour swatches in the text editor | `components/editor/RichEditor.tsx` | They are 15 px. Make the click area at least 24 px, and name the colour instead of using its hex code |

- [x] Fix the three controls above.
- [x] Add a "Skip to content" link to the studio layout. There is none today, so keyboard users must tab through the whole sidebar on every page.
- [x] Give the member profile page a main heading. It has none.
