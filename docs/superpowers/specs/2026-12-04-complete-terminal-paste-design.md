# Submit a complete multiline example on paste

Date 2026-12-04

The three-bracket example begins with `3`, followed by three strings. Copy preserves those four lines. During Run, the previous terminal rule submits the first three lines and leaves the fourth in the input field. The program prints `YES` and `NO`, then waits for that fourth line before it can print the final `YES`.

Submit all lines of a multiline paste together through the existing interactive input path. Normalize CRLF and CR, preserve meaningful blank lines and spacing, and do not turn a final newline into an extra blank input. A single pasted line stays editable until Enter, even if the clipboard ends in a newline. A multiline paste does not send EOF. Programs that read until EOF still need Ctrl+D.

This supersedes the rule in the [earlier multiline-paste design](2026-11-09-terminal-multiline-paste-design.md) that leaves the last line waiting for Enter. Keep the clipboard contents, input echo, sample checking, grading, and monitoring protocol unchanged. The teacher's mirror continues to show the student's submitted input and output, without an editable input field. There are no server read changes.

Verify the screenshot's four-line example with actual Copy and keyboard paste in a student browser. The program must stop on its own with exactly `YES`, `NO`, `YES` as stdout, and the monitoring browser must show the same three results. Cover single-line paste, CRLF, trailing separators, blank lines, oversized paste, and Ctrl+D with focused tests.

The browser regression reproduced `YES`, `NO` and the unsent fourth input line on the unpatched branch. After the fix, the real Python worker produced all three results and both browser sessions saw the run finish. The focused component and runner tests also covered the shared C/C++ input queue and EOF behavior.
