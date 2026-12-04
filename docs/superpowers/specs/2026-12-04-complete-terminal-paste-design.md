# Submit a complete multiline example on Enter

Date 2026-12-04

The three-bracket example begins with `3`, followed by three strings. Copy preserves all four lines. The original terminal sent the first three lines on paste and left only the fourth in the input field. That produced partial output (`YES`, `NO`) before Enter. An intermediate fix sent all four lines immediately. Neither behavior matches the expected flow, where the student pastes, reviews the input, then presses Enter once.

Stage the pasted text in an editable multiline prompt. One Enter sends all drafted lines through the existing interactive input path. Normalize CRLF and CR, preserve meaningful blank lines and spacing, and do not turn a final newline into an extra blank input. Single-line pastes use the same flow. Enter does not send EOF. Ctrl+D still sends any pending draft before ending input.

This supersedes the rule in the [earlier multiline-paste design](2026-11-09-terminal-multiline-paste-design.md) that leaves only the last line waiting for Enter. Keep the clipboard contents, input echo, sample checking, grading, and monitoring protocol unchanged. The draft stays local to the student. The teacher's mirror shows only submitted inputs and program outputs. There are no server read changes.

Verify the screenshot's four-line example with actual Copy and keyboard paste in a student browser. Before Enter there must be no program output and the teacher must still see the waiting prompt. After one Enter the program must finish with exactly `YES`, `NO`, `YES` as stdout, and the monitoring browser must show the same results. Cover single-line paste, CRLF, trailing separators, blank lines, oversized paste, and Ctrl+D with focused tests.

The Chromium regression passed with the real Python worker and live monitoring. The 65 focused terminal, sample-run, and runner tests also passed, including the shared C/C++ input batching tests.
