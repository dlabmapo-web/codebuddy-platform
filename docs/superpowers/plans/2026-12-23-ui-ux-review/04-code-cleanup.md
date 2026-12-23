# Batch 4 · Code cleanup

**Status** · Implemented 23 December 2026, not merged. Part of the [UI and UX review fixes](README.md).

## 16. Reordering runs two updates for every item

**Problem.** `rewritePositions` updates each module, lecture or material twice, one query at a time. Reordering 30 materials sends 60 updates. `AGENTS.md` does not allow a query count that grows with the number of rows.

**Where** · `packages/api/src/content/content-positions.ts:112`. It is used by reordering, moving, trash and Excel import.

**Fix**

- [x] Replace each loop with one `UPDATE … FROM (VALUES …)` statement, or `unnest` with two arrays.
- [x] Keep two passes. The unique position rule means items must first move out of the way.
- [x] Use fixed SQL for each of the three tables, and pass values as parameters.
- [x] Add an integration test that counts statements, following `navigation-performance.integration.spec.ts`. Use a disposable Docker PostgreSQL. The count must be the same for 3 and 30 items.
- [ ] State the new count in the commit message. To do when committing: 3 statements for any number of items, down from 2 per item plus 1.

## 17. Two video reports refresh too often

**Problem.** Both refresh every 10 seconds. The project rule is 15 seconds or slower.

**Where** · `packages/web/src/components/video/video-watch-history.tsx:22` and `video-class-report.tsx:62`

- [x] Change both to 15 seconds or slower. If the design needs 10 seconds, record the reason in the spec instead.

## 18. The member profile page loads every member

**Problem.** The page reads the full member list to find one person's roles.

**Where** · `memberRoles` in `packages/web/src/app/(studio)/academy/[academySlug]/(framed)/people/[membershipId]/page.tsx`

- [x] Read the roles for one membership. Add a small endpoint, or extend `academyProfile.getForManager`, which already loads that membership.
- [x] Keep the same permission checks. Test that a non-manager and a membership from another academy are both refused.
- [x] If the read fails, show an error. Today the Roles and Password panels silently disappear.

## 19. The theme check fails

**Problem.** `pnpm --filter @cove/web theme:lint` reports 80 fixed colours in 17 files. `ai-help.tsx` has 41 of them.

- [x] Fix `ai-help.tsx` first, then the other files the command lists.
- [x] For surfaces that are always dark, such as the editor bar, add the file to `darkSurfaces` in `scripts/check-theme.mjs` as the script suggests.
- [x] Add the check to CI once it passes. It is not in the GitHub workflows today.

## 20. Unused components

**Problem.** Nothing imports the six files in `packages/web/src/components/ui/`: `Badge`, `Button`, `Card`, `Input`, `LogoIcon` and `Modal`. They are easy to confuse with `components/studio/`. The marketing site in `packages/home` has its own `components/ui`, which is used. Do not touch that one.

- [x] Delete the six files and run the typecheck.
- [ ] Fix the 54 unused-variable lint warnings when working in those files. Not done: left for the next change to each file.

## 21. Demo student profiles return a server error

**Problem.** The demo seed saves coding interests as Korean text, such as "게임 만들기". The API only allows fixed values, such as `GAME_DEVELOPMENT`, so it returns a 500 for My page and the member profile of every demo student with interests.

**Where** · `packages/api/prisma/seed/demo/dataset.ts:77`. The allowed values are in `packages/shared/src/profile/vocabulary.ts:13`.

- [x] Use the allowed values in the seed, typed as `CodingInterest[]` so the compiler catches this next time. "애니메이션" has no exact match; `GRAPHICS_AND_DESIGN` is the closest.
- [x] Do not rerun the demo seed on a shared database to apply this. It deletes all academies first. Correct existing demo rows with a small targeted update.
- [ ] Check whether any real student has a value outside the list. If so, the profile page is broken for them too. Not done: this needs a read of the production database.
