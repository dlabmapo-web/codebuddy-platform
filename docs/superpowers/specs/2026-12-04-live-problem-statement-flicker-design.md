# Stop problem-description flicker in live monitoring

Date 2026-12-04

Status: Implemented and verified on the local live route with separate teacher and student sessions.

## What the recording shows

In the 2.63-second recording, the same problem description repeatedly grows and shrinks while the grading strip and Previous/Next footer stay in place. The output example alternates between about 600 and 583 video pixels wide, and its top edge moves by 9 pixels. It switches between these two positions 71 times in 79 frames. The wider content and the right-hand scrollbar appear in the same frames. The photo places the issue in the teacher's live coding view. The media does not show whether the student's own screen flickers or establish a problem with the terminal.

## What causes the loop

In the current live workspace, the description has `overflow-y: auto`. The teacher's statement lays out at the student's reading width, then scales to fit a measured element inside that scroll area. The same scale controls the height the statement occupies. If the statement is just tall enough to overflow without a scrollbar, a classic scrollbar can take away enough width that the next scale makes the statement fit. The scrollbar then disappears, the width grows, and the cycle starts again. A stationary mouse and unchanged content are enough. [Live statement scroller](../../../packages/web/src/app/%28studio%29/academy/%5BacademySlug%5D/teach/classes/%5BclassId%5D/students/%5BmembershipId%5D/live/_components/live-workspace.tsx#L567) · [Width measurement](../../../packages/web/src/lib/workspace/statement-canvas.ts#L142) · [Scaled footprint](../../../packages/web/src/components/workspace/statement-canvas.tsx#L62)

An isolated browser fixture reproduced this loop with the current measurement and scaling rules. A 640 × 585 CSS pixel pane with a 50 px notice, a 560 × 475 logical statement, and a 16 px classic-style test scrollbar alternated between client widths of 640 and 624 px and scroll heights of 585 and 593 px. This reproduced in Chrome 158 and WebKit 26.5. Setting `overflow-y: scroll` kept the client width at 624 px and stopped the loop in both. This confirms a mechanism that matches the recording, though the fixture did not use the production exercise or session.

## Fix

Give the **teacher's coding description scroll container** a constant usable width regardless of vertical overflow. Use native `overflow-y: scroll` on the existing live description container in both live and preview states. Keep the existing horizontal overflow constraint. Browsers with classic scrollbars keep their native gutter even when content fits. On overlay-scrollbar platforms the scrollbar does not consume content width. Keep the same scroll container and its measured child when the pane collapses and reopens.

This is smaller than changing how the mirror measures or scales. A `scrollbar-gutter: stable` rule with `overflow-y: auto` is another option, but it did not stop the loop in the WebKit fixture with the classic-style test scrollbar. Freezing or debouncing the scale would leave the canvas mis-sized during real divider moves or student resizes. Hiding the scrollbar would remove a way to reach long descriptions.

Keep the student's own description and the statement-width messages unchanged. Keep the teacher's matching line breaks, local reading position, and pointer mapping. The teacher can still scroll, drag, collapse, and reopen the description independently of the student. No changes to the editor, terminals, watch lifecycle, permissions, API reads, or SQL are needed.

## Acceptance checks

1. **Catch the flicker before fixing it.** Use a seeded coding exercise in the teacher's live route and an independent student browser context. Fit the teacher's viewport or split until its description is near the vertical overflow threshold. Use a classic scrollbar configuration and verify it actually consumes width. With content and inputs idle, sample the pane's client width, scroll height, and a visible example block's bounding box each animation frame. The unpatched route should exhibit the loop. After the fix, over 120 consecutive idle frames, the pane width stays constant and the example's position and size vary by at most 1 CSS pixel. Repeat on native classic-scrollbar Chromium and on an overlay-scrollbar browser. Include WebKit coverage for the isolated threshold case.
2. **Keep both layouts usable.** On desktop and in the narrow stacked live view, test short, near-fit, and long descriptions. Scroll a long description to its last line with a wheel or trackpad and back to the start. Drag the divider across the fit threshold, reopen after collapse at a mid-document position, and let a late-loading image change the height. After each intentional change, the layout settles without alternating widths, and reopening the same material restores its reading position. The editor, terminal, and lesson footer stay usable.
3. **Verify both sides of monitoring.** With different viewport widths and independent reading positions, start a watch, move the teacher's divider, and collapse and reopen the teacher's description. The student's description dimensions and reading position do not change due to those teacher actions. Point at the same visible statement text in both directions and verify the marker lands on that text. Repeat for an editor token when the teacher's description is collapsed. The same watch and draft stay attached, and the student's run output still appears in the teacher's student-output tab. Use disposable PostgreSQL for the two-role test. [Existing pointer parity test](../../../e2e/specs/monitoring-pointer-parity.spec.ts) · [Prior split-pane requirements](2026-12-01-split-view-coding-and-tutoring-design.md)

## Verification

The [two-role Chromium regression](../../../e2e/specs/cross-material-presence.spec.ts) reproduced the issue against the unpatched live route with a classic-style test scrollbar. The teacher's pane reported 662 px in 60 frames and 646 px in the other 60. With the fix, the width stayed constant and the example's bounds stayed within 1 CSS pixel across each 120-frame sample at the threshold, after a divider drag, under the default scrollbar setting, and after loading an image. The test also verified narrow-view scrolling and reading position after reopening, pointer placement in both directions, and the student's Python output on both screens without restarting the watch. The isolated threshold fixture passed in Chromium and WebKit.
