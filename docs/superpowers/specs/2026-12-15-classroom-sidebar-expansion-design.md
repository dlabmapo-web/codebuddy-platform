# Keep classroom folders collapsed when the teacher changes lessons

**Bug · Low–Medium** · Pangyo campus, December 12, 2026

**Implemented locally** · [Implementation and test plan](../plans/2026-12-15-classroom-sidebar-expansion-implementation.md) · [Browser results and screenshots](../../qa/2026-12-15-classroom-sidebar.md)

## What the teacher sees

In the Teaching view (강의 화면), a teacher closes earlier weeks to keep the current exercises in reach. Selecting an exercise reopens those weeks and pushes the current work down the list. The teacher has to collapse the same folders after each selection.

The campus recording shows two resets within one course.

| Recording | Teacher action | Observed result |
| --- | --- | --- |
| 00:00–00:10 | Start on a Week 3 exercise, collapse Weeks 1–3, then select 숫자 야구 in Week 4. | The folders stay closed while the selection is pending. Weeks 1–3 reopen as the new lesson loads. |
| 00:11–00:15 | Collapse Weeks 1–3 again and select 교재 나르기, also in Week 4. | The same folders reopen even though the teacher stayed in Week 4. |

**Success means the teacher collapses Weeks 1–3 once.** Both Week 4 exercises load in sequence, the selected row changes, and Weeks 1–3 remain closed throughout.

## Why it happened

[ClassroomOutline](../../../packages/web/src/components/classroom/classroom-outline.tsx) used to keep a local set of closed module and lecture IDs. An empty set displays every folder expanded. The outline is a child of [ClassroomProvider](../../../packages/web/src/components/classroom/classroom-context.tsx), which [ClassroomPage](../../../packages/web/src/components/classroom/classroom-page.tsx) keys by the selected material ID. Selecting a different material remounts that subtree. React used to create a fresh empty set, even when both exercises belonged to the same lecture.

The key also gives each lesson a fresh workspace. Keep it. Moving the set into the keyed provider or its frame would leave it subject to the same reset.

## Behavior

| Event | Folder state |
| --- | --- |
| First visit, hard reload, new tab or different class | Start with all folders expanded. Each tab and class has independent state. |
| Click a lesson, use Previous/Next, or navigate Back/Forward within the mounted class workspace | Keep the latest explicit choices, including closed folders in other courses assigned to this class. |
| Close a module, then reopen it | Restore the individual open and closed lectures under it. |
| Navigate into a closed folder with Previous/Next | Respect the teacher's choice. Load the lesson and show its current-row marker when the teacher reopens the folder. |
| Close and reopen the sidebar, or visit a live student and return within the same workspace | Keep the folder choices. The existing controls still govern whether the panel is visible. |
| Navigation is pending, cancelled or fails to save | Preserve the choices. Only a successful navigation changes the current material. |

## Where the state belongs

[ClassroomOutlineProvider](../../../packages/web/src/components/classroom/classroom-outline-state.tsx) sits under the existing `ClassLiveProvider` in the [shared class workspace layout](<../../../packages/web/src/app/(studio)/academy/[academySlug]/teach/classes/[classId]/(workspace)/layout.tsx>). The live provider is already keyed by academy and class. Both the classroom entry page and individual material pages share this layout. The outline provider lasts for the mounted workspace and keeps folder state separate from roster and presence updates.

Store only closed folders in memory. Identify each by course ID, folder kind and stable ID. Derive the tree from the existing authorized outline and the selected material from the route. Only an explicit folder toggle changes the set. Renaming or reordering folders keeps their choices, and new folders start expanded.

This change needs no browser storage, API calls, SQL statements, polling or socket events. Leave [panel visibility and focus](../../../packages/web/src/lib/workspace/use-navigator-panel.ts), scroll restoration, navigation guards, live monitoring and the [student course navigator](../../../packages/web/src/components/workspace/curriculum-navigator.tsx) unchanged.
