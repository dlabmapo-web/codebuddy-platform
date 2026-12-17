# Fix the classroom sidebar expansion reset

**Implemented in `9b626e88`** · December 15, 2026 · [Design and campus reproduction](../specs/2026-12-15-classroom-sidebar-expansion-design.md)

Branch `fix/student-multi-tab-live-monitoring` · [Test results and browser screenshots](../../qa/2026-12-15-classroom-sidebar.md)

## 1. Reproduce the reset with the real outline

- [x] Add `packages/web/src/components/classroom/classroom-outline.spec.tsx`. Reuse the test setup from [classroom-context.spec.tsx](../../../packages/web/src/components/classroom/classroom-context.spec.tsx) but render the real outline. The existing suite mocks it out.
- [x] Build a module with four weekly lectures. Start on a Week 3 material. Close Weeks 1–3, including the active lecture, then select the first of two Week 4 exercises. Rerender the same root with a different `ClassroomProvider` key, matching [ClassroomPage](../../../packages/web/src/components/classroom/classroom-page.tsx). Repeat for the second exercise.
- [x] Confirm the regression on the first key change. Expect Weeks 1–3 to keep `aria-expanded="false"` with their material buttons absent. Week 4 must stay expanded with exactly one visible `aria-current="page"` on the selected exercise. Updating only the material prop would miss the remount.

## 2. Move only the closed folder IDs

- [x] Add `classroom-outline-state.tsx` beside [classroom-outline.tsx](../../../packages/web/src/components/classroom/classroom-outline.tsx). Expose a client provider and a hook for checking and toggling a folder. Initialize an empty set once per mount. Use a functional update that clones the set and flips one key. Include the course ID, module or lecture kind, and node ID in each key.
- [x] Wrap the existing children inside the [class workspace layout](<../../../packages/web/src/app/(studio)/academy/[academySlug]/teach/classes/[classId]/(workspace)/layout.tsx>) under its academy/class-keyed `ClassLiveProvider`. Preserve `FeedbackDraftProvider` and the existing server reads. Mirror this boundary above the keyed lesson in the test harness.
- [x] Replace the outline's local set with the hook. Use the same open flag for each button's `aria-expanded`, chevron and child visibility. Keep course headings static. Avoid effects that reset the set when the material, outline object or roster changes.
- [x] Preserve the lesson key, pending controls, `context.navigate` and [footer and save guards](../../../packages/web/src/components/classroom/classroom-context.tsx). Verify a rejected navigation leaves the current lesson and folder choices intact.

## 3. Cover scope and accessibility

- [x] With Enter and Space, close a lecture, close its module, then reopen the module. Verify the lecture stays closed. Reorder the outline and give a second course matching folder titles. Confirm the choices follow IDs.
- [x] Navigate with Previous/Next into a closed lecture. Check the new lesson loads, the lecture stays closed and reopening it reveals the correct current row.
- [x] Close and reopen the panel and switch to a live student and back in the same class. Verify folder choices survive. Mount a different class with the same course and verify it starts expanded.

## 4. Verify real navigation in a browser

- [x] Add a Playwright case named `keeps collapsed classroom folders across lesson changes` in [classroom-live.spec.ts](../../../e2e/specs/classroom-live.spec.ts). Use the existing [classroom fixture](../../../packages/api/scripts/dlab-e2e-server.mjs) with `includeSecondProgramming: true`. Scope locators to `#classroom-curriculum`. The two programming exercises share a title, so use `data-classroom-material` with the returned IDs.
- [x] From the classroom entry route, select `secondProgrammingMaterialId` in **Another chapter**. Collapse that lecture. In **Addition lesson**, select `materialId` and then `writtenMaterialId`. Wait for each destination URL and current row. Assert **Another chapter** remains closed after both changes and through Back/Forward.
- [x] Open the same URL in a second tab and verify the folder starts expanded there while the original stays closed. Reload the original and check the expanded default. Repeat the navigation with the narrow sidebar, reopening the panel if needed.
- [x] Capture the collapsed outline before navigation and after both selections. Check for zero new client outline reads using the request counter in [class-feedback.spec.ts](../../../e2e/specs/class-feedback.spec.ts). No database read path changed.

Run from the repository root with Docker available. The [browser test wrapper](../../../packages/api/scripts/test-class-feedback.sh) starts disposable PostgreSQL and Redis instances. Keep shared Supabase databases out of these checks.

```sh
pnpm --filter @cove/web exec vitest run src/components/classroom
pnpm --filter @cove/web typecheck
pnpm typecheck:e2e
NODE_OPTIONS=--max-old-space-size=5120 pnpm e2e:class-feedback --grep 'keeps collapsed classroom folders' --trace off
NODE_OPTIONS=--max-old-space-size=5120 pnpm e2e:class-feedback --trace off
```

- [x] Record the failing baseline and passing results, attach the screenshots, then stop temporary servers and verify port 4000 is free.
