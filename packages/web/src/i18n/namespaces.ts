export { layoutNamespaces, type LayoutNamespace } from "@cove/i18n/settings";

/**
 * Namespaces a single route mounts for itself with `PageTranslationsProvider`.
 *
 * Live monitoring is a Teacher-only surface, so its copy is paid for by the
 * teaching routes rather than by every page's RSC payload. The budget in
 * `@cove/i18n`'s `locales.spec.ts` measures the layout list only, and caps
 * each namespace separately.
 */
export const monitoringNamespaces = ["solutions", "monitoring", "errors"] as const;

/**
 * The signed-out screens: sign in, sign up, invitations, approval, and the
 * three-screen password recovery route.
 *
 * Moved out of `layoutNamespaces` rather than raising the root-payload budget,
 * which is what that budget's note asks the next feature to do. Nobody reads
 * this copy after they are signed in, and the shell above these pages —
 * the theme switch, the language switch, the sign-out control — keeps using
 * `common` from the layout instance, so it is unaffected.
 */
export const authNamespaces = ["auth"] as const;

/**
 * Curriculum authoring: the course builder and the exercise editor.
 *
 * Eleven kilobytes of copy a Team Lead reads and nobody else, which is what
 * made it the largest thing every student carried on every page. It left
 * `layoutNamespaces` when the Korean root payload ran out of budget — the same
 * answer `auth` gave, and the one that budget's note asks for.
 *
 * `common` rides along because several of these components translate a
 * confirm-or-cancel pair in the same `t` call as their own copy, and one hook
 * cannot span two i18next instances. `courses` for the same reason: an
 * exercise's difficulty is named on student screens too, so it stayed in the
 * layout payload while the rest of this namespace left.
 *
 * Mounted by the `(framed)/content` layout, and by the two platform-console
 * surfaces that render the same builder against the shared library.
 */
export const contentNamespaces = ["solutions", "pdf-practice", "quiz", "content", "grading", "common", "courses", "material-picker", "exercise-files", "exam", "ai-library"] as const;

/** Trash lives only in course builders. Adding its copy to content would put
 * the Vietnamese namespace above the per-namespace size budget. */
export const courseBuilderNamespaces = [...contentNamespaces, "course-trash"] as const;

/**
 * The student exercise workspace.
 *
 * `monitoring` because a teacher may join at any moment and the indicator's
 * copy has to be in hand before that happens; `python-errors` because the
 * terminal can raise one on any run. The sixteen explanation sentences are
 * page-scoped rather than folded into `learn`: `learn` is a layout namespace,
 * and the Korean root payload has a few hundred bytes of headroom against the
 * budget in `@cove/i18n`'s `locales.spec.ts`, which asks the next feature to
 * split rather than raise the cap.
 */
export const exerciseNamespaces = [
  "arduino",
  "practice", "solutions", "pdf-practice", "content",
  "quiz",
  "sample-check",
  "monitoring",
  "python-errors",
  "compiled-errors",
  "learning-help",
  "errors",
] as const;

/**
 * The teaching routes: live monitoring plus Solution status.
 *
 * `teach` is a large namespace used by one role and two routes, so it stays
 * out of `layoutNamespaces` and is paid for here. Both teaching surfaces mount
 * the same list because a teacher moves between them through the class header.
 */
export const teachNamespaces = [
  "arduino",
  // AI hints in a statement a teacher reads, and AI replies on an attempt.
  "learning-help",
  "classroom",
  'learn',
  "practice", "solutions", "pdf-practice", "content",
  "quiz",
  "sample-check",
  "monitoring",
  "teach",
  "reading-progress",
  // §5.1 of the student points design: staff see the identical board their
  // students see, inside the class page they already open — which means this
  // route needs the board's own vocabulary rather than a second copy of it.
  "points",
  "errors",
] as const;

/**
 * The academy overview, which the Teacher's own landing page mounts.
 *
 * `teaching` is separate from `teach` rather than folded into it: the two
 * surfaces have different entry points — one is the academy root, the other is
 * a class — and a single namespace holding both would push past the per-file
 * budget in `@cove/i18n`'s `locales.spec.ts` and be paid for by whichever page
 * loaded first.
 */
export const teachingNamespaces = ["teaching", "errors"] as const;

/**
 * The manager control tower and the people directory beneath it.
 *
 * Its own list for the same reason `teaching` has one: it is a large namespace
 * belonging to one role on two routes, and a Student loading their catalog
 * should not pay for the academy's audit vocabulary in their RSC payload.
 */
export const managerNamespaces = ["manager", "audit", "errors"] as const;

/**
 * The student's own academy overview.
 *
 * Its own list for the same reason `teaching` and `manager` have one. `learn`
 * is already a layout namespace carrying the catalog, the workspace, and
 * Answer records, and folding a whole dashboard's copy into it would push both
 * the per-namespace and the root-payload budgets in `@cove/i18n`'s
 * `locales.spec.ts`. This copy belongs to one role on one route and is paid
 * for there.
 */
export const learningNamespaces = ["learning", "errors"] as const;

/**
 * The Team Lead's curriculum overview.
 *
 * Its own list for the same reason `teaching`, `manager`, and `learning` have
 * one: it is a large namespace belonging to one role on one route, and a
 * Student loading their catalog should not pay for the vocabulary of seven
 * curriculum defects in their RSC payload.
 */
export const leadNamespaces = ["lead", "errors"] as const;

/**
 * The people-operations surfaces: the directory, import, bulk changes, and
 * invitation delivery.
 *
 * Split out of `manager` when the control tower's copy and the people
 * operations copy together passed the per-namespace budget in `@cove/i18n`'s
 * `locales.spec.ts`. The split is also the honest one: a manager reading the
 * control tower never opens the import wizard, and the wizard's forty error and
 * outcome codes should not be in their payload.
 *
 * `manager` travels with it because the people tables print the same role and
 * status vocabulary the tower does, and two spellings of "Team lead" in one
 * product is worse than one extra namespace on one route.
 */
export const peopleOpsNamespaces = [
  "manager",
  "people-ops",
  "errors",
] as const;

/**
 * The Students and Staff rosters.
 *
 * Their own namespace because `manager` is within a kilobyte of the
 * per-namespace budget in `@cove/i18n`'s `locales.spec.ts`. `manager` rides
 * along for the role and status labels, which must read exactly as they do on
 * Members: one spelling of "Team lead" across the three people tables.
 */
export const peopleRosterNamespaces = [
  "manager",
  "people-rosters",
  // The delete confirmation is the Members page's bulk dialog.
  "people-ops",
  "errors",
] as const;

/**
 * The audit action vocabulary, on its own.
 *
 * Split out of `manager` when the two together passed the per-namespace budget
 * in `@cove/i18n`'s `locales.spec.ts`. It is also the right seam: this list
 * mirrors a server-side vocabulary that grows with every feature that writes an
 * audit record, so it is the part of the manager copy that will keep growing
 * while the rest is stable.
 */

/**
 * The platform operator's console.
 *
 * Its own list, and never a layout namespace: this copy is read by a handful
 * of Cove staff, and a student's RSC payload should not carry the vocabulary
 * for suspending their academy. `errors` travels with it because every action
 * on this surface is a mutation that can be refused.
 */
export const platformNamespaces = [
  'platform',
  'platform-audit',
  // Split from `platform` when the two together passed the per-namespace
  // budget in `@cove/i18n`'s `locales.spec.ts`. It stays on the console's
  // shared list rather than taking a page list of its own: five console
  // routes across two subtrees read it — the two cross-academy boards, an
  // academy's own settings and point policy, and the settings panel on the
  // academy detail page — and it is read by nobody who is not Cove staff.
  'platform-settings',
  'platform-applications',
  'platform-content',
  'platform-invitations',
  'platform-library',
  'platform-ranking',
  'platform-users',
  'platform-support',
  'errors',
] as const;

/**
 * The support banner, on its own.
 *
 * Mounted by the academy layout whenever a grant is live, which is a handful
 * of sessions a week — so it carries the banner's own namespace and not the
 * console's. A student loading their catalog must never pay for the vocabulary
 * of Cove staff being inside their academy, and `platform-support` is already
 * split from `platform` because the two together passed the per-namespace
 * budget in `@cove/i18n`'s `locales.spec.ts`.
 */
export const supportNamespaces = ['platform-support'] as const;

/**
 * The curriculum importer.
 *
 * Its own list for the same reason `lead` and `people-ops` have one: it is a
 * large namespace belonging to one role on one route, and it carries a
 * vocabulary nothing else needs — forty issue codes, five planned outcomes, and
 * the copy of a four-stage wizard. A Student loading their catalog should not
 * pay for the sentence explaining what a stable key is.
 *
 * `content` travels with it because the wizard names modules, lectures, and
 * problems constantly and two spellings of "lecture" in one product is worse
 * than one extra namespace on one route. `errors` because every step here is a
 * call that can be refused.
 */
export const contentImportNamespaces = [
  'content',
  'content-import',
  'errors',
] as const;

/** The return link for students signed out by an older client. */
export const sessionNamespaces = ["session"] as const;

/**
 * The applicant's lobby: the status plate, the tracker and the seven empty
 * states.
 *
 * Its own list rather than a layout namespace, for the reason `learning` and
 * `lead` have one — but with a sharper edge here. This copy is read once, by
 * somebody who is not yet a member, and every signed-in member of every
 * academy would otherwise carry the vocabulary of waiting for approval in
 * their RSC payload forever.
 */
export const lobbyNamespaces = ["lobby", "errors"] as const;

/**
 * The bell, mounted by both shells.
 *
 * A page namespace loaded by the two chromes rather than a layout one, even
 * though it appears on every studio page: `layoutNamespaces` is capped by the
 * Korean root-payload budget in `@cove/i18n`'s `locales.spec.ts`, and that
 * budget's note asks the next feature to split rather than raise it. Eleven
 * keys mounted where they are drawn is the split.
 */
export const notificationNamespaces = ["notifications"] as const;

/**
 * My Page and the manager's member-profile route.
 *
 * Its own list rather than a layout namespace: the copy covers six form
 * sections plus four controlled vocabularies, and every page in the product
 * would otherwise carry the labels for a form most readers open twice a year.
 */
export const profileNamespaces = ["profile", "errors"] as const;

/**
 * The two member detail pages.
 *
 * Mounted by those two routes and nowhere else. `manager` rides along for the
 * role and status labels, so a status on a member's page reads exactly as it
 * does in the roster row that opened it — the same reason
 * `peopleRosterNamespaces` carries it.
 */
export const memberDetailNamespaces = [
  "manager",
  "member-detail",
  "errors",
] as const;

/**
 * The student's points page.
 *
 * Its own list for the same reason `learning` has one: a Student's catalog
 * should not carry a leaderboard's vocabulary, and an academy without the
 * points flag never loads this at all.
 */
export const pointsNamespaces = ["points", "errors"] as const;

/**
 * The academy's view of the content library.
 *
 * Its own list rather than a slice of `courses`: this copy is read on one
 * route by curriculum staff, and `courses` is a layout namespace — putting it
 * there sent the library's whole vocabulary in the RSC payload of every page a
 * student loads, which is exactly what the Korean payload budget in
 * `@cove/i18n` refused.
 */
export const academyLibraryNamespaces = ["academy-library", "errors"] as const;

/**
 * Library course sync: an academy's Library updates page and the builder's
 * banner. Read by curriculum staff on two routes, so page-scoped like
 * `academy-library` rather than in the layout payload.
 */
export const librarySyncNamespaces = ["library-sync", "academy-library", "errors"] as const;

/**
 * The operator's maintenance page.
 *
 * Its own list rather than a member of `platformNamespaces`, which every
 * console page carries: this is four paragraphs explaining what a grading
 * revision is and what a re-grade does to a student's record, read on one route
 * by whoever is holding a teacher's bug report. `PlatformShell`'s `namespaces`
 * prop exists for exactly this, and its own comment names the case.
 */
export const operationsNamespaces = ["platform-operations", "errors"] as const;

/** The console page for public Turtle use; no other route reads it. */
export const platformTurtleNamespaces = ["platform-turtle"] as const;

/** A campus manager's AI teacher page; no other route reads it. */
export const aiUsageNamespaces = ["ai-usage"] as const;

export type PageNamespace =
  | 'video'
  | (typeof aiUsageNamespaces)[number]
  | (typeof platformTurtleNamespaces)[number]
  | (typeof librarySyncNamespaces)[number]
  | (typeof authNamespaces)[number]
  | (typeof monitoringNamespaces)[number]
  | (typeof exerciseNamespaces)[number]
  | (typeof teachNamespaces)[number]
  | (typeof teachingNamespaces)[number]
  | (typeof managerNamespaces)[number]
  | (typeof learningNamespaces)[number]
  | (typeof leadNamespaces)[number]
  | (typeof peopleOpsNamespaces)[number]
  | (typeof peopleRosterNamespaces)[number]
  | (typeof memberDetailNamespaces)[number]
  | (typeof destructiveNamespaces)[number]
  | (typeof platformNamespaces)[number]
  | (typeof operationsNamespaces)[number]
  | (typeof supportNamespaces)[number]
  | (typeof contentImportNamespaces)[number]
  | (typeof sessionNamespaces)[number]
  | (typeof profileNamespaces)[number]
  | (typeof pointsNamespaces)[number]
  | (typeof academyLibraryNamespaces)[number]
  | (typeof lobbyNamespaces)[number]
  | (typeof notificationNamespaces)[number]
  | (typeof examNamespaces)[number];

/**
 * The confirmation copy for deleting a course or a class.
 *
 * Its own list rather than more keys in `courses` and `classes`, which are
 * layout namespaces: the words for an irreversible act two staff surfaces
 * offer should not ride in every student's payload. The budget in
 * `@cove/i18n`'s `locales.spec.ts` asked for exactly this split.
 */
export const destructiveNamespaces = ['destructive'] as const;

/** Exams (테스트): the student test card, wizard and test mode, authoring and results. */
export const examNamespaces = ["exam", "arduino", "sample-check", "monitoring", "errors"] as const;
