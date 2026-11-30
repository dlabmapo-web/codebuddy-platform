# Enable library updates for existing academy course copies

**Implemented on `feat/live-monitoring-auto-reconnect` · November 30, 2026**

An academy should be able to keep teaching from its existing course and receive the next published grading change on the same exercise. Give administrators a visible way to connect an older copy, help the academy identify its existing materials once, and send future changes through Cove’s existing library sync worker.

## The case this must fix

The November 30 read-only production check found the following for **[PreOPEN Library] 파이썬 트랙**. Release 5, content revision 133, changed **[실습] 나의 첫번째 파이썬** from **Automatic grading** to **Teacher grading**.

| Copies at the time of the check | What Cove recorded | Grading on this exercise |
| --- | --- | --- |
| Six linked copies | All processed release 5 | Teacher grading in all six |
| Mapo main course | Copied at revision 1, customized, no sync link | Automatic grading |
| Mapo `_test` and six other copies | Copied at revision 128, no sync link | Automatic grading in all seven |

The eight unlinked copies each contained one exercise with the same title under the same module and lecture titles. That helped diagnose the incident. An academy can rename, duplicate, delete or recreate an exercise, so matching titles alone cannot authorize a write. The two Mapo rows are separate course IDs. The library’s own “Copied from Dlab-Mapo” notice describes how the master was created and has no bearing on these downstream links.

## Proposed workflow

1. **Find the affected copy.** In **Platform → Library → Academies using this course**, show the campus, course title, copied revision and sync status together. An unlinked copy says **Not connected** and offers **Set up sync** to a platform library manager. A connected copy shows its last processed release, outstanding matches or reviews, and any pending, paused or failed job. Show the number of unconnected copies separately from connected copies waiting for a release. **Customized** continues to describe campus edits. Compare a connected copy with the latest published release. Saving an unpublished draft must not make academies appear behind.
2. **Connect the existing course.** Open a read-only preview naming the source, destination and target release. Confirming sets up that copy, queues its existing sync job and points the academy to **Library updates → Match existing materials**. Reuse the existing `LegacyCopiesPanel` preview and the `linkReport`, `linkPreview` and `linkCopy` APIs. New adoptions already establish sync at copy time and continue through the current adoption flow. Show progress even if the worker has processed the release and materials still need matching. An unlinked copy must never appear current merely because its copied revision happens to equal the published revision.
3. **Match existing materials.** In the academy review, let the editor search for the reported exercise and follow its module and lecture. Show both paths and material types. For suggestions, require a compatible kind and material type, a confirmed parent (or the course root for modules), and an unused destination. Suggest a pair when its title is an exact, unique match on both sides within that parent. Renamed or ambiguous items stay available for individual selection. For a large course, allow the editor to inspect and confirm a selected group of unambiguous identity matches. Leave ambiguous pairs unselected for individual review. Confirming the pair establishes identity. The separate grading review determines which value to use. Keep the existing explicit choices to add a genuinely missing item or keep it excluded. Each local row can belong to only one library node in that copy.
4. **Review the grading difference.** For Mapo, show **Academy · Automatic grading** beside **Published library · Teacher grading**. An authorized academy editor can accept the library setting or keep the academy setting. Accepting changes the existing exercise in place for future submissions. Show dependent grading settings or cases together when validation requires them. Other unresolved materials can stay in review while this exercise starts receiving updates.
5. **Use ordinary publishing from then on.** After the editor accepts Teacher grading, a later published change to Automatic grading applies automatically if the academy has left that setting alone. An academy-only change to the description does not block grading updates. If the academy instead chose Practice only and the library independently chose Automatic grading, keep the local value during review and show both choices.

A direct edit to eight grading fields would correct today’s screens but leave the next publication with the same delivery gap. Re-copying the course would create new local IDs for content already used by classes. Connecting the existing rows addresses both the current change and later publications.

## Implementation boundaries

- **Identity and ownership.** Resolve destinations by source course ID, academy ID and copy course ID. Require `platform.library.manage` for setup, `curriculum.review` to inspect academy candidates and `curriculum.manage` to confirm matches or resolve differences. The platform sees names, counts and sync status. Detailed comparisons and private grading content remain academy-authorized. An academy Teacher’s class assignment alone cannot approve curriculum changes.
- **First synchronization.** Reuse the existing `LEGACY_LINKED` path, which records unknown historical values. Equal values converge. A differing value with unknown history stays with the academy until reviewed. A copied revision, matching title, external key or timestamp alone cannot establish an original grading value. Preserve IDs, local-only material, local visibility, student work, prior grades and awarded points. Existing submissions retain their original grading rules.
- **Subsequent synchronization.** Use `exercise.submissionPolicy` for Practice only, Automatic grading and Teacher grading. Reuse the existing release comparison, validator, writer, review decisions and job gates. Each decision records the published value it considered. The next publication uses that recorded comparison point. An explicit choice to keep the campus value acknowledges that release. An unrelated publish leaves that choice alone. A later conflicting change to the same field opens a fresh review.
- **Concurrent changes and retries.** Bind preview and approval to the destination copy, published release, current local state and selected pairs. Inside one copy-scoped transaction, recheck scope, parent relationships, type and one-to-one ownership. A concurrent campus edit, a different release or a competing match invalidates a stale selection and returns a fresh preview. An exact replay of a committed request returns its recorded result. A failed batch rolls back together. Reuse existing audit records, retry/backoff and pause/resume semantics. Resuming processes the newest target while retaining pending decisions.
- **Database cost.** Extend the usage-list read with set-based sync state and review counts. Build match suggestions from the existing batched projections. A selection of many pairs needs one bulk operation per affected table, without calling the single-node resolver in a loop. Fetch report data once per preview or commit. Keep the existing preview budget of at most seven statements and measure the list and batch paths with one copy versus fourteen and small versus production-sized trees.

## Rollout and acceptance

Start with a read-only inventory for the selected library course. The proposed pilot is **Mapo `_test`**, followed by Mapo main and the other six unlinked copies after the pilot passes. Refresh the inventory before each stage and skip copies already connected. The six copies that already received Teacher grading provide a comparison group. An operator can pause a problem copy and resume from the recorded matches. Production enrollment is a separate action after implementation and local verification.

| Local verification on disposable PostgreSQL | Pass condition |
| --- | --- |
| Seed the incident with six connected and eight unlinked copies, including two in Mapo | The usage dialog identifies all eight, distinguishes the two Mapo courses and shows the six connected copies accurately. |
| Match the pilot exercise and accept Teacher grading | The academy editor and student submission flow use Teacher grading at the original exercise ID. The other Mapo copy stays at Automatic grading until enrolled. Prior submissions, grades, solved status and points agree with their pre-migration records. |
| Publish another change, plus a separate campus description edit | All enrolled copies with an untouched grading setting update automatically. The campus description survives. An unpublished save has no effect. |
| Create a same-field conflict, duplicate titles, missing materials and academy-only work | Conflicting settings and ambiguous identities require review. An unrelated publish respects an earlier decision to keep the campus setting. An explicitly excluded legacy item stays excluded. Campus-only work retains its IDs and content. |
| Edit or publish during preview, submit a selection twice, interrupt a batch, or try a different academy’s IDs | Stale or unauthorized writes have no effect. A retry of a successful selection creates no duplicate links, items, reviews or notifications. Resume reaches the current target. |
| Enroll the remaining fixture copies against the same release | Every intended exercise either shows the published grading in the student flow or has an explicit academy decision. An unresolved or failed copy remains visible with its next action. SQL counts stay bounded as the number of rows grows. |

The browser regression should exercise the full path from the platform usage dialog through academy matching, grading review and a later publish. Run the existing library-sync and legacy-link integration suites alongside it. The existing worker and canonical merge rules are specified in the [library synchronization design](2026-11-18-library-course-sync-design.md), [merge-unit catalog](2026-11-18-library-course-sync-merge-units.md) and [operations guide](../../operations/library-sync.md).

## Local verification

The disposable PostgreSQL regression uses six adopters and eight older copies. It enrolls the older copies, checks the original exercise IDs and previous student records, and exercises pause, resume, retries and conflicting grading choices. The usage dialog takes two database statements including authorization for either one or fourteen copies. The course list takes eight. With four and 403 library items, setup preview and academy matching each take six statements. Confirming one or 200 module matches takes 18 statements in both cases.

Run `COVE_LIBRARY_SYNC_BROWSER=1 COVE_LIBRARY_SYNC_SCENARIO=legacy-setup bash packages/api/scripts/test-library-sync.sh` from the repository root to exercise the platform setup, academy review, student submission and next publish against temporary local services.
