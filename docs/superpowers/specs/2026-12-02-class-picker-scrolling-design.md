# Scrollable course, teacher, and student pickers in Classes

Date 2026-12-02

People managing a class must be able to scroll to and select the last available course, teacher, or student without searching for an exact name first. This applies to **Assign courses**, **Add teachers**, and **Add students** on the class details page.

## Reproduced behavior

In a local Chromium check, each real dialog rendered 40 test options in a list with `overflow-y: auto`. On desktop, a 530 px wheel gesture left each list at `scrollTop = 0`. The dropdown is portaled outside the class dialog's DOM, so the parent dialog's scroll lock treats the gesture as outside the dialog and cancels it. The same selector scrolled outside a modal. Giving the dropdown its own Radix modal scroll scope in the test restored all three lists, while the page behind them stayed still. [Shared multiselect](../../../packages/web/src/components/studio/selector.tsx#L271) · [Popover portal](../../../packages/web/src/components/studio/overlays.tsx#L17) · [Class dialog primitive](../../../packages/web/src/components/studio/primitives.tsx#L206)

At a 390 px viewport in Chromium touch emulation, all three nested mobile drawers also stayed at the top during a swipe. A standalone selector drawer showed the same behavior in that check. The desktop scroll-lock finding does not establish the cause of the touch failure. [Mobile drawer branch](../../../packages/web/src/components/studio/selector.tsx#L320) · [Drawer primitive](../../../packages/web/src/components/studio/overlays.tsx#L40)

## Desktop dropdown

- Make the desktop popover in `ResponsiveMultiSelector` modal so the open picker owns its scroll scope while the class dialog and the page behind it stay locked. The three class dialogs are the current consumers of this component. Keep the single-choice selector and other popovers on their existing interaction paths.
- Keep the filter field above the options. Bound the results to the smaller of the existing 288 px list cap and the space left in the popover after the filter and panel chrome. Use Radix's available-height value so the dropdown fits whichever side of the trigger it opens on. Only the option list scrolls. Mouse-wheel and trackpad movement reaches the final row without scrolling the page or closing the picker.
- Keep the dropdown open while users select or deselect rows. Arrow keys move through results, and Enter toggles the active option. Escape closes the dropdown and returns focus to its trigger. Clicking outside the dropdown but inside the class dialog also closes the dropdown and keeps the draft selections available for saving. The class dialog has its own Cancel and Save or Add actions.

Portaling the list into the class dialog could put it inside the existing scroll scope, but the dialog clips its contents and the dropdown may extend beyond its bounds. A separate Radix scroll scope preserves the current placement and worked in the desktop reproduction.

## Mobile list

- Below the existing 768 px breakpoint, show the search and multiselect results directly in the class dialog. Opening the class dialog exposes the list as soon as the options load, without a second drawer or picker trigger. Reuse the same rendering, filtering, and selection logic as desktop.
- Use the available height of the dialog for a single native vertical scroll area for the options. Keep the search, selection count, and footer actions outside that area. Finger swipes inside the list must reach the final option and must leave the dialog open. Tapping the search brings up the keyboard normally. The dialog fits short viewports, with the search and results usable while the keyboard is open and the footer reachable when it closes.
- Keep the dialog's current close and cancel actions. Selecting options and changing the search keep the in-progress selection. Reopening after cancel starts from the same saved state as today.

An inline list lets the class dialog handle mobile focus and scrolling without adding a second draggable overlay. It also exposes search in one tap from the class page.

## State and scope

Reuse the current option labels, ordering, selected counts, and loading, empty, pending, and error behavior. Scrolling and filtering work on the options already loaded for that dialog. The selected course and teacher sets are saved as before, and the student dialog still adds the selected memberships with its existing action. All three retain their current permissions, validation, and mutation behavior. The change adds zero API calls or database statements. [Class detail manager](../../../packages/web/src/app/%28studio%29/academy/%5BacademySlug%5D/%28framed%29/classes/%5BclassId%5D/_hooks/use-class-detail-manager.ts#L77)

## Acceptance checks

1. **Desktop wheel.** Give each picker at least 40 eligible options. At 1280 × 900 and a shorter 1024 × 600 viewport, open the dropdown and wheel down until the final option is visible. Wheel back to the first option. Verify that the list's scroll position changes while the page and class dialog stay in place, including when the wheel reaches either end of the list. Keep the search visible. Run in Chromium and WebKit.
2. **Mobile touch.** At 390 × 844 with touch enabled, open each class dialog and swipe within the list until the final option is visible. Select it, change the search, and confirm the count is retained. Repeat on a short viewport. Check search with the on-screen keyboard and Save or Add after dismissing it. Use real touch input on a device where available. Record browser emulation as such.
3. **Selection and dismissal.** In each flow, select a row near the beginning and one near the end. Clear the search and verify both choices remain. Check that closing the desktop picker via Escape returns focus to the trigger, Cancel discards the draft, and Save or Add persists exactly the intended rows. Cover keyboard selection and a small or empty list.

The scrolling tests must use wheel or touch input and confirm the final row is fully within the visible scroll area before clicking it. Browsers and test runners can otherwise scroll a row into view automatically and miss this regression. [Course and student flow tests](../../../e2e/specs/class-enrollment.spec.ts) · [Teacher assignment flow tests](../../../e2e/specs/class-teacher-assignment.spec.ts)
