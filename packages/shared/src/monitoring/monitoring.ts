import { exerciseSolutionsSchema } from "../content/solutions.js";
import { z } from "zod";

import {
  roleHasPermission,
  type AcademyPermission,
  type AcademyRole,
} from "../auth/roles.js";
import { userStatusSchema, type UserStatus } from "../auth/session.js";
import {
  membershipStatusSchema,
  type MembershipStatus,
} from "../memberships/status.js";
import { classStatusSchema, type ClassStatus } from "../classes/class.js";
import { learnExerciseSchema } from "../content/learn.js";
import { memberAvatarUrlsShape } from "../profile/avatar.js";
import { materialTypeSchema } from '../content/course.js';

/**
 * Live teacher monitoring: the domain a class-scoped monitoring session is
 * expressed in.
 *
 * Nothing here depends on a socket, a route, or a database row. The gateway,
 * the oRPC endpoints, and the web client all read the same states, limits, and
 * predicates from this module so a rule cannot hold in one of the three and
 * quietly differ in the other two.
 */

/* ------------------------------------------------------------ feature flag */

/**
 * Per-academy rollout switches. An enum rather than a free string so a typo
 * cannot silently read as "off" for every academy.
 */
export const academyFeatures = ["TEACHER_LIVE_MONITORING"] as const;
export const academyFeatureSchema = z.enum(academyFeatures);
export type AcademyFeature = z.infer<typeof academyFeatureSchema>;

/* ------------------------------------------------------------- live states */

/**
 * What a teacher may be told about one student's connection.
 *
 * `OFFLINE` is the absence of a recoverable connection, never a database
 * timestamp: a `lastLearningSeenAt` from four minutes ago is history, and
 * reading presence off it is how v1 reported ghosts as online.
 */
export const monitoringLiveStates = [
  "ONLINE",
  "SOLVING",
  "IDLE",
  "RECONNECTING",
  "OFFLINE",
] as const;
export const monitoringLiveStateSchema = z.enum(monitoringLiveStates);
export type MonitoringLiveState = z.infer<typeof monitoringLiveStateSchema>;

/** Whether the student's exercise workspace is the foreground document. */
export const workspaceVisibilities = ["VISIBLE", "HIDDEN"] as const;
export const workspaceVisibilitySchema = z.enum(workspaceVisibilities);
export type WorkspaceVisibility = z.infer<typeof workspaceVisibilitySchema>;

/**
 * The server's own view of the socket, not something a client asserts.
 * `INTERRUPTED` is the recovery window between a lost transport and the
 * decision to call the student offline.
 */
export const presenceConnectionStates = [
  "CONNECTED",
  "INTERRUPTED",
  "NONE",
] as const;
export const presenceConnectionStateSchema = z.enum(presenceConnectionStates);
export type PresenceConnectionState = z.infer<
  typeof presenceConnectionStateSchema
>;

/* --------------------------------------------------------------- timing */

/**
 * Product defaults, named once. Scattering these as component constants is how
 * a client ends up calling a student idle two seconds before the server does
 * and rendering a state the roster never sent.
 */
export const monitoringTiming = {
  /** Upper bound on pointer publication per participant. */
  pointerIntervalMs: 80,
  /** Cursor awareness is coalesced at least this far apart. */
  cursorIntervalMs: 50,
  /** Student heartbeat while a learning connection is open. */
  presenceHeartbeatMs: 15_000,
  /**
   * Floor between two activity-triggered publishes.
   *
   * Waiting for the heartbeat put Solving up to fifteen seconds behind the
   * keystroke that earned it. Publishing on activity closes that, and this
   * floor is what makes a pointer listener safe to have at all — without it a
   * mouse dragged across the editor would publish at screen refresh rate.
   */
  activityPublishFloorMs: 3_000,
  /** Legacy inactivity threshold; open problems no longer become idle. */
  idleAfterMs: 60_000,
  /** How long an interrupted connection reads as reconnecting, not offline. */
  recoveryGraceMs: 30_000,
  /** Floor between two `lastLearningSeenAt` writes for one enrollment. */
  lastSeenPersistIntervalMs: 60_000,
  /** Debounce before a document's Yjs state and draft code are persisted. */
  documentFlushDebounceMs: 1_000,
  /** A remote pointer disappears this long after it last moved. */
  pointerExpiryMs: 3_000,
  /**
   * Upper bound on how long a terminal line may wait for company.
   *
   * A mirrored terminal is read as it is typed, so the ceiling is a person's
   * perception rather than a network budget: one batch per frame keeps the
   * teacher within a blink of the student without one message per `print`.
   */
  terminalBatchMaxDelayMs: 80,
  /** How long a granted access claim is trusted before it is re-queried. */
  accessClaimTtlMs: 60_000,
} as const;

/* ---------------------------------------------------------------- limits */

export const monitoringLimits = {
  /** One binary Yjs update. A larger reconciliation resynchronizes instead. */
  documentUpdateMaxBytes: 65_536,
  /** A Yjs state vector is tiny; anything larger is not one. */
  stateVectorMaxBytes: 8_192,
  feedbackMinLength: 1,
  feedbackMaxLength: 2_000,
  feedbackPageSize: 50,
  /** The supported class size, which bounds one presence snapshot. */
  rosterMaxEnrollments: 200,
  /** A teacher watches one student. A second tab replaces the first watch. */
  watchedStudentsPerTeacher: 1,
  /** Bounded stdout/stderr echoed from a student's local sample run. */
  runOutputMaxLength: 4_000,
  /** Roster search input, bounded before it reaches a query. */
  rosterSearchMaxLength: 120,
  /**
   * The mirrored terminal budget, in UTF-8 bytes.
   *
   * Deliberately the student runner's own output ceiling: the two sides append
   * through the same reducer, so an identical budget is what makes them stop at
   * an identical line rather than at two different ones.
   */
  terminalTranscriptMaxBytes: 512 * 1_024,
  /** One terminal delta on the wire. A full batch flushes early instead. */
  terminalDeltaMaxBytes: 16 * 1_024,
  /** One terminal line, before it is split at a code-point boundary. */
  terminalLineMaxBytes: 8 * 1_024,
  /** Lines in one delta. The byte budget above is the binding limit. */
  terminalLinesPerDelta: 256,
  /**
   * Lines one transcript may hold. Adjacent lines of the same kind coalesce,
   * so this is reached only by output that genuinely alternates that often.
   */
  terminalTranscriptMaxLines: 4_000,
  /** A single run cannot legitimately produce more numbered events than this. */
  terminalMaxSequence: 1_000_000,
} as const;

/* -------------------------------------------------------------- surfaces */

/**
 * The only places a pointer may be reported.
 *
 * Semantic surfaces, not DOM coordinates: the teacher's viewport, panel
 * layout, and zoom are their own, and a raw pixel pair from one browser means
 * nothing in the other. A surface the peer does not currently show degrades to
 * an activity indicator rather than opening panels or moving their scroll.
 */
export const collaborationSurfaces = [
  "header",
  "curriculum",
  "statement",
  "editor",
  "terminal",
  "feedback",
  "answer",
  "drawing",
  "pdf",
  "video",
] as const;
export const collaborationSurfaceSchema = z.enum(collaborationSurfaces);
export type CollaborationSurface = z.infer<typeof collaborationSurfaceSchema>;

/**
 * Normalized to the surface's own box. The bounds reject `NaN` and both
 * infinities as a side effect, so no separate finiteness check is needed.
 */
const normalizedCoordinateSchema = z.number().min(0).max(1);

/**
 * Which box the fraction below is a fraction *of*.
 *
 * `surface` is the pane's visible box, which is a scroll container for most
 * surfaces — the same fraction means a different place to a reader who has
 * scrolled elsewhere. `canvas` is the statement laid out at the student's own
 * reading width: the student renders it untouched and a teacher lays it out at
 * that width (sent as `statementWidth`) and scales it, so the layout is
 * identical on both screens without changing what the student sees.
 *
 * Both are numbers in `0..1`, and mixing them silently is exactly the bug this
 * discriminator exists to make unrepresentable. A receiver that is not in the
 * sender's space names the region instead of drawing an arrow.
 */
export const pointerSpaces = ["surface", "canvas"] as const;
export const pointerSpaceSchema = z.enum(pointerSpaces);
export type PointerSpace = z.infer<typeof pointerSpaceSchema>;

/**
 * How far down a canvas position may reach.
 *
 * Canvas coordinates are measured in *canvas widths*, on both axes, so `x` is
 * a fraction but `y` is not: a statement three times taller than it is wide
 * has a `y` of 3. Deliberately not a fraction of the content's height — the
 * two people can be rendering statements of different heights (a teacher sees
 * every hint, a student only what they have opened), and dividing by a number
 * that differs between them is what put the two arrows on different lines.
 * The width is the student's statement width, laid out identically on both.
 */
export const canvasOrdinateMax = 64;
const canvasOrdinateSchema = z.number().min(0).max(canvasOrdinateMax);

export const collaborationPointerSchema = z.object({
  surface: collaborationSurfaceSchema,
  x: normalizedCoordinateSchema,
  y: canvasOrdinateSchema,
  /** Absent means `surface`: a client from before canvas mode existed. */
  space: pointerSpaceSchema.default("surface"),
  /**
   * The material this position was measured against.
   *
   * A teacher previewing another exercise renders a different document under
   * an unchanged `draftId`, and its fractions map perfectly onto the student's
   * — producing a confident arrow on unrelated text. The receiver drops any
   * position whose material is not the one it is rendering. Null from clients
   * that predate the field, which are handled as unverifiable.
   */
  material: z.string().max(64).nullable().default(null),
  /**
   * The piece of content the pointer is over, when the pane marks one.
   *
   * A `surface` fraction is a fraction of the pane's box, and two people's
   * panes are different heights: the same fraction is a different outline row
   * or terminal line on each screen. An anchor names the row itself — a key
   * both screens render, like `exercise:<id>` or `terminal-line:12` — and the
   * position inside that row's own box, so the receiver lands on the same
   * content whatever its layout. `x`/`y` above stay the pane fraction, which
   * is what a receiver that does not have the row (or predates this field)
   * still falls back to.
   */
  anchor: z
    .object({
      key: z.string().regex(/^[a-z][a-z-]{0,31}:[A-Za-z0-9_-]{1,80}$/),
      x: normalizedCoordinateSchema,
      y: normalizedCoordinateSchema,
    })
    .optional(),
  /** Code anchors travel in the separate editorPointer wire field. */
  code: z.object({
    kind: z.literal("yjs"),
    draftId: z.uuid(),
    line: z.number().int().min(1).max(10_000_000),
    column: z.number().int().min(1).max(10_000_000),
    relative: z.array(z.number().int().min(0).max(255)).min(1).max(256),
    /** Mouse displacement from the code anchor, in line-height units. */
    offset: z.object({
      x: z.number().min(-100_000).max(100_000),
      y: z.number().min(-100_000).max(100_000),
    }).optional(),
  }).optional(),
});
export type CollaborationPointer = z.infer<typeof collaborationPointerSchema>;

/**
 * Whether a received position can be drawn against what this reader renders.
 *
 * These are refusals, not corrections: a mismatch has no truthful placement, so
 * the caller names the region rather than guessing.
 *
 * The material is proved only in canvas space. A canvas fraction is an exact
 * claim about a piece of content, so it has to say which content — a teacher
 * previewing another exercise renders a different document under an unchanged
 * draft, and its fractions would land perfectly and wrongly. A surface fraction
 * never claimed that much, and demanding a material of it would refuse every
 * pointer on the terminal, the editor, and the curriculum, none of which have
 * one. Null in canvas space is unverifiable rather than matching: a guard that
 * passes by default is not a guard.
 */
export function pointerIsPlaceable(
  pointer: Pick<CollaborationPointer, "space" | "material">,
  local: { space: PointerSpace; material: string | null },
): boolean {
  if (pointer.space !== local.space) return false;
  if (pointer.space !== "canvas") return true;
  return pointer.material !== null && pointer.material === local.material;
}

/** A Monaco selection, in editor coordinates both peers agree on. */
export const collaborationCursorSchema = z.object({
  line: z.number().int().min(1),
  column: z.number().int().min(1),
  selectionEndLine: z.number().int().min(1).nullable(),
  selectionEndColumn: z.number().int().min(1).nullable(),
});
export type CollaborationCursor = z.infer<typeof collaborationCursorSchema>;

/**
 * Clamps a measured position into the normalized range.
 *
 * A pointer leaving its surface mid-drag produces values slightly outside
 * `0..1`; dropping those makes a remote cursor stutter at the edges, so the
 * client clamps before publishing and the schema still rejects anything that
 * is not a number at all.
 */
export function normalizePointerPosition(
  position: { x: number; y: number },
): { x: number; y: number } | null {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return null;
  return {
    x: Math.min(1, Math.max(0, position.x)),
    y: Math.min(1, Math.max(0, position.y)),
  };
}

/**
 * The same clamp for canvas space, where only `x` is a fraction.
 *
 * `y` is allowed past 1 because it is measured in canvas widths (see
 * `canvasOrdinateMax`); clamping it at 1 would fold the whole statement below
 * its first screenful onto one line.
 */
export function normalizeCanvasPosition(
  position: { x: number; y: number },
): { x: number; y: number } | null {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return null;
  return {
    x: Math.min(1, Math.max(0, position.x)),
    y: Math.min(canvasOrdinateMax, Math.max(0, position.y)),
  };
}

export function isCollaborationSurface(
  value: unknown,
): value is CollaborationSurface {
  return (collaborationSurfaces as readonly unknown[]).includes(value);
}

/* -------------------------------------------------- access predicates */

/** Managers and Team Leads cover their academy; Teachers need assignments. */
export const monitoringPermissions = [
  "classes.assigned.manage",
  "submissions.assigned.review",
] as const satisfies readonly AcademyPermission[];

export const academyTeachingRoles = ["TEAM_LEAD", "MANAGER"] as const satisfies readonly AcademyRole[];

/** Academy-wide teaching authority; it does not grant academy administration. */
export function roleCanTeachAcademy(role: AcademyRole): boolean {
  return academyTeachingRoles.some(held => held === role);
}

export function roleCanMonitor(role: AcademyRole): boolean {
  return (
    (role === "TEACHER" || roleCanTeachAcademy(role)) &&
    monitoringPermissions.every((permission) =>
      roleHasPermission(role, permission)
    )
  );
}

export type MonitoringClassFacts = {
  academyId: string;
  status: ClassStatus;
  /** The homeroom teacher: the one membership answerable for the class. */
  teacherMembershipId: string | null;
  /** Everyone else who teaches it, who monitor it on identical terms. */
  assistantMembershipIds: readonly string[];
};

export type MonitoringTeacherFacts = {
  membershipId: string;
  academyId: string;
  userId: string;
  /** Held roles determine academy-wide versus assigned-class teaching scope. */
  roles: readonly AcademyRole[];
  membershipStatus: MembershipStatus;
  userStatus: UserStatus;
};

export type MonitoringSessionFacts = {
  academyId: string;
  userId: string;
};

/** Canonical live-access rule: active same-academy Manager/Team Lead, or assigned Teacher.
 * Both require a current membership, active user and matching session owner.
 * Database class predicates mirror these facts, including on socket rechecks.
 */
export function grantsLiveMonitoring(input: {
  class: MonitoringClassFacts;
  teacher: MonitoringTeacherFacts | null;
  session: MonitoringSessionFacts;
}): boolean {
  const { class: classFacts, teacher, session } = input;
  if (!teacher) return false;
  return (
    classFacts.status === "ACTIVE" &&
    (teacher.roles.some(roleCanTeachAcademy) || teachesClass(classFacts, teacher.membershipId)) &&
    teacher.academyId === classFacts.academyId &&
    teacher.membershipStatus === "ACTIVE" &&
    teacher.userStatus === "ACTIVE" &&
    session.academyId === classFacts.academyId &&
    session.userId === teacher.userId &&
    teacher.roles.some(roleCanMonitor)
  );
}

/**
 * Whether this membership teaches the class at all — as its homeroom teacher
 * or as one of its assistants.
 *
 * An assistant teaches on identical terms; what the homeroom teacher has and
 * they do not is being the one named as answerable for the class, which is a
 * different question from who may watch a lesson.
 */
export function teachesClass(
  classFacts: Pick<
    MonitoringClassFacts,
    "teacherMembershipId" | "assistantMembershipIds"
  >,
  membershipId: string,
): boolean {
  return (
    classFacts.teacherMembershipId === membershipId ||
    classFacts.assistantMembershipIds.includes(membershipId)
  );
}

export type MonitorableStudentFacts = {
  membershipId: string;
  academyId: string;
  role: AcademyRole;
  membershipStatus: MembershipStatus;
  userStatus: UserStatus;
  /** Whether an enrollment row for this class exists at all. */
  isEnrolled: boolean;
};

/**
 * Who may be watched inside an already authorized class.
 *
 * Deliberately separate from the material check: a student can be a legitimate
 * member of the class while the exercise they have open has just been hidden,
 * and those two produce different end reasons.
 */
export function isMonitorableStudent(
  student: MonitorableStudentFacts,
  classAcademyId: string,
): boolean {
  return (
    student.isEnrolled &&
    student.academyId === classAcademyId &&
    student.role === "STUDENT" &&
    student.membershipStatus === "ACTIVE" &&
    student.userStatus === "ACTIVE"
  );
}

/* ------------------------------------------------------ presence reducer */

export type PresenceSignals = {
  connection: PresenceConnectionState;
  /** When the transport dropped, for the recovery grace window. */
  interruptedAt: number | null;
  /** The exercise the student has open, or null outside a workspace. */
  materialId: string | null;
  visibility: WorkspaceVisibility;
  /** Last editor, run, pointer, or navigation signal. */
  lastActivityAt: number | null;
};

/**
 * The one place a live state is decided.
 *
 * Clients publish signals — connected, which exercise, foreground or not, when
 * they last did something — and the server decides the label. A client that
 * announced its own state could call itself `SOLVING` forever.
 */
export function resolveLiveState(
  signals: PresenceSignals,
  now: number,
  timing: { idleAfterMs: number; recoveryGraceMs: number } = monitoringTiming,
): MonitoringLiveState {
  if (signals.connection === "NONE") return "OFFLINE";
  if (signals.connection === "INTERRUPTED") {
    if (signals.interruptedAt === null) return "OFFLINE";
    return now - signals.interruptedAt <= timing.recoveryGraceMs
      ? "RECONNECTING"
      : "OFFLINE";
  }
  if (signals.materialId === null) return "ONLINE";
  // Reading and thinking are part of solving. Activity and visibility remain
  // telemetry; neither revokes access to a connected student's open problem.
  return "SOLVING";
}

/** Connected students with an open problem can be monitored even while quiet. */
export function canOpenLiveWorkspace(
  presence: { state: MonitoringLiveState; materialId: string | null },
): boolean {
  // Accept legacy quiet states during rollout as well as current SOLVING rows.
  return presence.materialId !== null &&
    (presence.state === "SOLVING" || presence.state === "IDLE" ||
      presence.state === "ONLINE");
}

/**
 * Whether an activity signal should publish now or wait for the heartbeat.
 *
 * Pure so the floor is testable on a fake clock rather than by waiting three
 * seconds in a test.
 */
export function shouldPublishActivity(
  lastPublishedAt: number | null,
  now: number,
  floorMs: number = monitoringTiming.activityPublishFloorMs,
): boolean {
  return lastPublishedAt === null || now - lastPublishedAt >= floorMs;
}

/**
 * Whether a persisted `lastLearningSeenAt` write is due.
 *
 * Heartbeats arrive every fifteen seconds per student; writing each one turns
 * a hundred-student class into four hundred pointless row updates a minute.
 */
export function shouldPersistLastSeen(
  storedAt: number | null,
  now: number,
  intervalMs: number = monitoringTiming.lastSeenPersistIntervalMs,
): boolean {
  if (storedAt === null) return true;
  return now - storedAt >= intervalMs;
}

/* -------------------------------------------------- presence transport */

/**
 * One student's live row, as the server publishes it.
 *
 * No source code, no email, no teacher identity: the class presence room is
 * the widest monitoring audience, so it carries the least.
 */
export const presenceEntrySchema = z.object({
  studentMembershipId: z.uuid(),
  state: monitoringLiveStateSchema,
  /** Null while the student is not inside an exercise workspace. */
  materialId: z.uuid().nullable(),
  courseId: z.uuid().nullable(),
  /** Contextual history for an offline row, never proof of a connection. */
  lastActivityAt: z.iso.datetime().nullable(),
  /**
   * The instant a time-limited label must be recomputed. Present only while a
   * dropped connection is inside its recovery grace window.
   */
  stateExpiresAt: z.iso.datetime().nullable(),
  /** The student's own latest sample run, if one is in flight or recent. */
  run: z
    .object({
      lifecycle: z.enum(["STARTED", "COMPLETED", "FAILED", "CANCELLED"]),
      passedCount: z.number().int().nonnegative(),
      sampleCount: z.number().int().nonnegative(),
      at: z.iso.datetime(),
    })
    .nullable(),
  /** The latest graded submission summary, safe fields only. */
  latestSubmissionId: z.uuid().nullable(),
});
export type PresenceEntry = z.infer<typeof presenceEntrySchema>;

/**
 * A whole-room snapshot with the version deltas are measured against.
 *
 * The version is monotonic per class room. A client that receives a delta
 * built on a version it never saw asks for exactly one new snapshot — it does
 * not start polling, which is what v1 did on every roster render.
 */
export const presenceSnapshotSchema = z.object({
  classId: z.uuid(),
  version: z.number().int().nonnegative(),
  entries: z.array(presenceEntrySchema).max(monitoringLimits.rosterMaxEnrollments),
  /** Counts come from the same snapshot so the cards cannot disagree. */
  onlineCount: z.number().int().nonnegative(),
  solvingCount: z.number().int().nonnegative(),
  takenAt: z.iso.datetime(),
});
export type PresenceSnapshot = z.infer<typeof presenceSnapshotSchema>;

export const presenceDeltaSchema = z.object({
  classId: z.uuid(),
  /** The version this delta produces. */
  version: z.number().int().positive(),
  /** The version it was built on. A gap means one snapshot refresh. */
  previousVersion: z.number().int().nonnegative(),
  entry: presenceEntrySchema,
  onlineCount: z.number().int().nonnegative(),
  solvingCount: z.number().int().nonnegative(),
});
export type PresenceDelta = z.infer<typeof presenceDeltaSchema>;

/**
 * Folds one delta into the roster the client holds.
 *
 * Returns `"gap"` rather than guessing when the delta does not continue the
 * known version, and `"stale"` for a delta that arrived after a newer one:
 * both are ordinary on a reconnect, and neither may corrupt the roster.
 */
export function applyPresenceDelta(
  current: { version: number; entries: ReadonlyArray<PresenceEntry> },
  delta: PresenceDelta,
):
  | { outcome: "applied"; version: number; entries: PresenceEntry[] }
  | { outcome: "stale" }
  | { outcome: "gap" } {
  if (delta.version <= current.version) return { outcome: "stale" };
  if (delta.previousVersion !== current.version) return { outcome: "gap" };
  const entries = current.entries.filter(
    (entry) => entry.studentMembershipId !== delta.entry.studentMembershipId,
  );
  entries.push(delta.entry);
  return { outcome: "applied", version: delta.version, entries };
}

/* ------------------------------------------------------- durable reads */

/** One assigned class on the teacher's own list. */
export const monitoringClassSummarySchema = z.object({
  classId: z.uuid(),
  academyId: z.uuid(),
  name: z.string().min(1),
  description: z.string(),
  status: classStatusSchema,
  courseCount: z.number().int().nonnegative(),
  studentCount: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
});
export type MonitoringClassSummary = z.infer<
  typeof monitoringClassSummarySchema
>;

/**
 * A roster row as the database knows it. Live state is never in here — it
 * arrives on the class presence room and is merged client-side, so a stale
 * cached query can never render a student as currently online.
 */
export const monitoringRosterStudentSchema = z.object({
  membershipId: z.uuid(),
  userId: z.uuid(),
  displayName: z.string().nullable(),
  /**
   * How the student signs in, and so how a teacher refers to them. Nullable:
   * an OAuth account never passed through the signup form, and a roster that
   * omitted those students would be worse than one that shows them unnamed.
   */
  username: z.string().nullable(),
  email: z.email().nullable(),
  membershipStatus: membershipStatusSchema,
  userStatus: userStatusSchema,
  enrolledAt: z.iso.datetime(),
  /** History for an offline label. Presence is decided by the registry. */
  lastLearningSeenAt: z.iso.datetime().nullable(),
  // A face, resolved the same way every other list of people resolves one.
  // A roster a teacher scans for somebody to help is read by recognition
  // before it is read by name.
  ...memberAvatarUrlsShape,
});
export type MonitoringRosterStudent = z.infer<
  typeof monitoringRosterStudentSchema
>;

/**
 * One exercise on this class's courses, as the roster needs to name it.
 *
 * The number is the course-relative one the student sees in their own
 * navigator, produced by the same traversal — `flattenOutlineExercises` — so
 * "problem 14" means the same thing on both screens. Presence carries a
 * material id and nothing else; this is what turns that into a name.
 */
export const monitoringRosterExerciseSchema = z.object({
  materialId: z.uuid(),
  type: materialTypeSchema.optional(),
  /** Course-relative and 1-based walk order; the roster sorts by it. */
  number: z.number().int().positive(),
  /**
   * `module-lecture-material`, the number every screen prints for this
   * exercise (QA-03). Null only when a stored position is missing.
   */
  outlineNumber: z.string().nullable(),
  title: z.string().min(1),
});
export type MonitoringRosterExercise = z.infer<
  typeof monitoringRosterExerciseSchema
>;

export const monitoringClassRosterSchema = z.object({
  class: monitoringClassSummarySchema,
  courses: z.array(
    z.object({ id: z.uuid(), title: z.string().min(1), isVisible: z.boolean() }),
  ),
  /**
   * Every exercise a student on this roster could be sitting in. Presence is
   * filtered to the class's own courses, so a material id that reaches the
   * roster is always one of these.
   */
  exercises: z.array(monitoringRosterExerciseSchema),
  students: z
    .array(monitoringRosterStudentSchema)
    .max(monitoringLimits.rosterMaxEnrollments),
  /** True when more enrollments exist than one snapshot supports. */
  truncated: z.boolean(),
});
export type MonitoringClassRoster = z.infer<typeof monitoringClassRosterSchema>;

/**
 * The exercise a teacher opens beside a student.
 *
 * `learnExerciseSchema` is reused rather than restated: it is the student
 * shape, and it has no field capable of holding a hidden expectation. A
 * teacher monitoring surface must not become the one place they leak.
 */
export const monitoringPublicExerciseSchema = z.object({
  arduinoLive: z.object({ edit: z.boolean(), status: z.boolean(), follow: z.boolean() }).optional(),
  breadcrumb: z.object({
    course: z.object({ id: z.uuid(), title: z.string().min(1) }),
    module: z.object({ id: z.uuid(), title: z.string().min(1) }),
    /** TEST: the student is sitting an exam, so the teacher watches without helping. */
    lecture: z.object({ id: z.uuid(), title: z.string().min(1), kind: z.enum(["STANDARD", "TEST"]).optional() }),
  }),
  exercise: learnExerciseSchema,
});
export type MonitoringPublicExercise = z.infer<typeof monitoringPublicExerciseSchema>;

export const monitoringExerciseContextSchema =
  monitoringPublicExerciseSchema.extend({
    /** The collaboration room is derived from this server-side, never named by a client. */
    draftId: z.uuid().nullable(),
    /** Explicit selected-student read; omitted from ordinary context and previews. */
    draftCode: z.string().nullable().optional(),
    /** Availability only. The correct answer is fetched through a live visit. */
    hasSolution: z.boolean(),
    /**
     * The student's most recent submission on this exercise, if any.
     *
     * An id and a status, nothing graded: a teacher who opens the live view
     * after the student submitted reads the verdict through the authorized
     * review, exactly as they would for one that arrives while watching.
     */
    latestSubmission: z
      .object({
        submissionId: z.uuid(),
        status: z.enum(["QUEUED", "RUNNING", "PASSED", "FAILED", "ERRORED", "CANCELLED", "RECORDED"]),
      })
      .nullable(),
  });
export type MonitoringExerciseContext = z.infer<
  typeof monitoringExerciseContextSchema
>;

/**
 * An exercise the teacher is reading rather than watching.
 *
 * The public projection with the draft id structurally absent, not merely
 * omitted: preview code that wanted to join a collaboration room would have to
 * invent an identifier, because this contract has no field that carries one.
 * That is the whole reason it is a separate type from the live context above
 * rather than the same type with a nulled field.
 */
export const monitoringExercisePreviewSchema = monitoringPublicExerciseSchema.extend({
  /** Selected student's saved draft, or latest class submission if no draft exists. */
  studentCode: z.string().nullable(),
});
export type MonitoringExercisePreview = z.infer<
  typeof monitoringExercisePreviewSchema
>;

export const monitoringStudentContextSchema = z.object({
  /**
   * The caller's own membership. Feedback records name no author, so this is
   * what lets a teacher's client mark its own messages as theirs without the
   * student's copy ever carrying a name.
   */
  viewerMembershipId: z.uuid(),
  student: z.object({
    membershipId: z.uuid(),
    userId: z.uuid(),
    displayName: z.string().nullable(),
    email: z.email().nullable(),
  }),
  class: z.object({ classId: z.uuid(), name: z.string().min(1) }),
  exercise: monitoringExerciseContextSchema.nullable(),
});
export type MonitoringStudentContext = z.infer<
  typeof monitoringStudentContextSchema
>;

/* ------------------------------------------------------------ feedback */

export const feedbackBodySchema = z
  .string()
  .trim()
  .min(monitoringLimits.feedbackMinLength)
  .max(monitoringLimits.feedbackMaxLength);

/**
 * A stored feedback note.
 *
 * The author is named. A written note is a deliberate, attributable act — the
 * student is told who advised them, exactly as they were before v2 — while the
 * live monitoring indicator stays generic, because passive observation is a
 * different thing from signing your name to advice.
 */
export const monitoringFeedbackSchema = z.object({
  id: z.uuid(),
  classId: z.uuid(),
  teacherMembershipRef: z.uuid(),
  /**
   * Who wrote it. Null once the membership behind the note is gone — the note
   * outlives its author's row, so the name has to be allowed to disappear
   * without taking the advice with it.
   */
  teacherName: z.string().nullable(),
  studentMembershipRef: z.uuid(),
  materialId: z.uuid().nullable(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  /**
   * When the note last changed. Equal to `createdAt` until the teacher
   * rewrites it, which is what the student's timestamp should show.
   */
  updatedAt: z.iso.datetime(),
  /** Null until the student opens it. Cleared again when the note is rewritten. */
  readAt: z.iso.datetime().nullable(),
});
export type MonitoringFeedback = z.infer<typeof monitoringFeedbackSchema>;

/* -------------------------------------------------------------- inputs */

export const monitoringAcademyInputSchema = z.object({ academyId: z.uuid() });

export const monitoringClassInputSchema = monitoringAcademyInputSchema.extend({
  classId: z.uuid(),
});

export const monitoringStudentInputSchema = monitoringClassInputSchema.extend({
  membershipId: z.uuid(),
});

export const monitoringStudentContextInputSchema =
  monitoringStudentInputSchema.extend({
    /**
     * Which exercise to load beside the student. Optional because the roster
     * knows the student before it knows what they have open — the socket watch
     * ack supplies the material, and the page then asks for it here.
     */
    materialId: z.uuid().optional(),
    includeDraftCode: z.boolean().optional(),
  });

/**
 * One named exercise inside one student's claim.
 *
 * Shared by the teacher's curriculum and preview reads because they answer to
 * exactly the same authorization: assigned class, enrolled student, and a
 * material this class is actually taught. Knowing the two ids is not the
 * permission — holding the claim is.
 */
export const monitoringMaterialInputSchema =
  monitoringStudentInputSchema.extend({
    materialId: z.uuid(),
  });

export const monitoringExerciseSolutionInputSchema =
  monitoringMaterialInputSchema.extend({
    visitId: z.uuid(),
  });

export const monitoringExerciseSolutionSchema = z.object({
  materialId: z.uuid(),
  solutions: exerciseSolutionsSchema,
});

export const listFeedbackInputSchema = monitoringStudentInputSchema.extend({
  materialId: z.uuid().optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(monitoringLimits.feedbackPageSize)
    .default(monitoringLimits.feedbackPageSize),
  /** Keyset paging on `createdAt`; feedback is append-only. */
  before: z.iso.datetime().optional(),
});

/**
 * The student reading their own feedback.
 *
 * Deliberately not an extension of `listFeedbackInputSchema`, and deliberately
 * without a membership field. The caller's membership is resolved from their
 * identity on the server; accepting one here would let a student name somebody
 * else's. Kept as a separate declaration so the teacher's input can never grow
 * a field that silently reaches this endpoint.
 */
export const listMyFeedbackInputSchema = monitoringAcademyInputSchema.extend({
  materialId: z.uuid().optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(monitoringLimits.feedbackPageSize)
    .default(monitoringLimits.feedbackPageSize),
  before: z.iso.datetime().optional(),
});

/** Marks one exercise's thread read. Scoped to the caller, same as above. */
export const markMyFeedbackReadInputSchema =
  monitoringAcademyInputSchema.extend({
    materialId: z.uuid(),
  });

/* ------------------------------------------------------- visit lifecycle */

/**
 * Why a watch ended. Recorded on the visit and sent to both clients, so a
 * teacher whose access was revoked mid-session sees the reason instead of a
 * silent disconnection.
 */
export const monitoringVisitEndReasons = [
  "TEACHER_LEFT",
  "WATCH_REPLACED",
  "STUDENT_LEFT",
  "ASSIGNMENT_CHANGED",
  "CLASS_ARCHIVED",
  "ENROLLMENT_REMOVED",
  "MEMBERSHIP_INACTIVE",
  "ROLE_CHANGED",
  "MATERIAL_UNAVAILABLE",
  "CONNECTION_EXPIRED",
  "FEATURE_DISABLED",
  "ACADEMY_SUSPENDED",
] as const;
export const monitoringVisitEndReasonSchema = z.enum(monitoringVisitEndReasons);
export type MonitoringVisitEndReason = z.infer<
  typeof monitoringVisitEndReasonSchema
>;

/** Which end reasons mean "this teacher may no longer be here at all". */
const revocationEndReasons = new Set<MonitoringVisitEndReason>([
  "ASSIGNMENT_CHANGED",
  "CLASS_ARCHIVED",
  "ENROLLMENT_REMOVED",
  "MEMBERSHIP_INACTIVE",
  "ROLE_CHANGED",
  "MATERIAL_UNAVAILABLE",
  "FEATURE_DISABLED",
  // The platform switched the whole academy off. As total a revocation as
  // there is, and the teacher is owed the reason rather than a dead socket.
  "ACADEMY_SUSPENDED",
]);

export function isAccessRevocation(reason: MonitoringVisitEndReason): boolean {
  return revocationEndReasons.has(reason);
}

/**
 * What the student is told while a teacher is in the room.
 *
 * `HELPING` after teacher-originated document activity, `MONITORING` before
 * it. Neither carries a name.
 */
export const studentIndicatorStates = [
  "NONE",
  "MONITORING",
  "HELPING",
  "RECONNECTING",
] as const;
export const studentIndicatorStateSchema = z.enum(studentIndicatorStates);
export type StudentIndicatorState = z.infer<typeof studentIndicatorStateSchema>;

/* ------------------------------------------------------------- watch mode */

/**
 * What one watch session is currently allowed to do.
 *
 * `MONITORING` is the default and the only state a watch may start in: a
 * teacher who opens a student's workspace is reading it. `HELPING` is entered
 * by an explicit, acknowledged command and is the sole thing that makes the
 * teacher's editor writable — the server checks this mode on every document
 * update, so a client that unlocks Monaco by itself still cannot write.
 *
 * Deliberately not derived from "a teacher typed recently". An indicator built
 * from keystrokes tells the student that help stopped whenever the teacher
 * paused to read, which is exactly when they are most likely to be composing
 * the fix.
 */
export const monitoringWatchModes = ["MONITORING", "HELPING"] as const;
export const monitoringWatchModeSchema = z.enum(monitoringWatchModes);
export type MonitoringWatchMode = z.infer<typeof monitoringWatchModeSchema>;

/**
 * The version of the watch-session protocol this build speaks.
 *
 * Bumped when lifecycle or durability semantics require clients to refresh.
 * Version 3 requires the teacher to match committed text before showing Saved.
 * A client that omits it, or sends a lower number, is refused with
 * `MONITORING_REFRESH_REQUIRED` instead of being half-admitted: the old
 * singleton `watch.ended` semantics and the aggregate ones cannot both be true
 * for one student at the same time, and mixing them is what would silently
 * unbind a document another tab is still using.
 */
// Version 4 requires a server selection before student tabs publish live work.
export const monitoringProtocolVersion = 4;

/** Lease lifetimes for one watch session, renewed while its socket lives. */
export const monitoringWatchLease = {
  /** How long a lease survives without renewal. A crashed API expires here. */
  ttlMs: 90_000,
  /** How often a live, authorized socket renews its own lease. */
  renewIntervalMs: 30_000,
} as const;

/**
 * What every watcher of one student's exercise adds up to.
 *
 * Counts, never tab details: the student is told how many people are reading
 * and whether any of them can type, and nothing about who or from where. The
 * revision is what makes a late summary discardable — aggregate state arrives
 * both as a push and as a reconnect fetch, and the older of the two must lose
 * regardless of which one the network delivers second.
 */
export const monitoringWatchSummarySchema = z.object({
  /**
   * Null when the summary was built for a student rather than for one class.
   *
   * A student enrolled in two classes can be watched from either, and their
   * indicator is about being watched, not about by whom — so the student-side
   * fetch deliberately does not narrow by class and has no class to report.
   */
  classId: z.uuid().nullable(),
  studentMembershipId: z.uuid(),
  /** Null when the summary describes a student with no watched draft. */
  draftId: z.uuid().nullable(),
  /** Monotonic per student scope. A lower revision is ignored, never applied. */
  revision: z.number().int().nonnegative(),
  /** Watches currently reading, including those that may also be helping. */
  watcherCount: z.number().int().nonnegative(),
  /** Watches whose mode is `HELPING` right now. */
  helpingCount: z.number().int().nonnegative(),
  /** What the student's own indicator should read, derived from the counts. */
  indicator: studentIndicatorStateSchema,
});
export type MonitoringWatchSummary = z.infer<
  typeof monitoringWatchSummarySchema
>;

/**
 * The indicator a set of live watches means.
 *
 * `HELPING` wins over `MONITORING` because it is the stronger claim and the
 * one the student needs to act on — somebody can change this file. Zero
 * watchers is `NONE`; `RECONNECTING` is never derived here, because it is a
 * statement about this student's own transport rather than about who is
 * watching them.
 */
export function watchSummaryIndicator(counts: {
  watcherCount: number;
  helpingCount: number;
}): StudentIndicatorState {
  if (counts.helpingCount > 0) return "HELPING";
  if (counts.watcherCount > 0) return "MONITORING";
  return "NONE";
}
