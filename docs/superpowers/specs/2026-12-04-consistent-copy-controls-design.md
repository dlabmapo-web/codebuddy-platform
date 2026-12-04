# Consistent clipboard buttons across Cove Studio

Date 2026-12-04

Use the approved compact white text button for every explicit clipboard action. Put it inside the top-right corner of code and sample data blocks, with space reserved above the first line. Use the same style beside invitation fields and Turtle access actions, where there is no code block to overlay. Keep localized context in accessible names and keep existing success and failure feedback. Course import, duplication and file download are not clipboard actions.

| Surface | Renderer |
| --- | --- |
| Coding statements, sample input and output, and their student, staff and live views | `ProblemStatement`, `ExampleCard`, and `RichTextFrame` |
| Explanation lessons and references, authoring and preview, and monitoring | `ExplanationContent`, the rich-text frame code renderer, and the editor code node |
| Programming and Turtle solution viewers | `SolutionAnswerBlock` and `TurtleSolutionFiles` |
| Academy and platform admin invitations, Turtle settings | `InvitationModal`, `InvitationLink`, and `AcademyTurtleSettings` |

Use a shared button class for React and script-disabled frame controls. Keep explanation language and filename headers and line numbers. Keep all clipboard sources unchanged, including exact whitespace, the active solution file, and invitation links and access codes only when already visible to the authorized user. Do not add server reads or alter the iframe sandbox.

Check actual browser copy controls in coding, explanation authoring and reading, and solution and invitation flows where fixtures are available. Check the remaining renderers directly. Verify button placement, clipboard payloads, keyboard access, dark mode, and horizontal scrolling where applicable.

## Verification

Local Chromium checks covered authored code, sample input and output, explanation authoring and reading, live programming answers, the active Turtle solution file, academy and platform invitations, and the Turtle code and link. The explanation reader also ran in a narrow dark-mode viewport. The final inline button width was checked independently in Chromium and WebKit to ensure the full confirmation label fits beside the Turtle file tabs.
