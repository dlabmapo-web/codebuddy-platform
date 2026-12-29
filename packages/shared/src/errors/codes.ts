import { z } from "zod";

export const appErrorCodes = [
  "PDF_REFERENCE_INVALID",
  "PDF_REFERENCE_IN_USE",
  "PDF_REFERENCE_NOT_READY",
  "PDF_TOO_LARGE",
  "PDF_INVALID",
  "PDF_BUSY",
  "PDF_STORAGE_FAILED",
  "PDF_NOT_AVAILABLE",
  "PDF_UPLOAD_EXPIRED",
  "PDF_EDIT_STALE",
  "PDF_VALIDATION_LIMIT",

  "DLAB_LOGIN_REQUIRED",
  "DLAB_MANAGED_FIELDS",
  "AUTHENTICATION_REQUIRED",
  "TOKEN_INVALID",
  "STUDENT_SESSION_EXPIRED",
  "STUDENT_SESSION_UNAVAILABLE",
  "PROFILE_INCOMPLETE",
  "PROFILE_SECURITY_CHANGE_FAILED",
  "PROFILE_LAST_IDENTITY_REQUIRED",
  "USER_SUSPENDED",
  "EMAIL_VERIFICATION_REQUIRED",
  "ACADEMY_NOT_FOUND",
  "ACADEMY_MEMBERSHIP_REQUIRED",
  "ACADEMY_MEMBERSHIP_SUSPENDED",
  "PERMISSION_DENIED",
  "INVITATION_INVALID",
  "INVITATION_EXPIRED",
  "INVITATION_EMAIL_MISMATCH",
  "INVITATION_ALREADY_PENDING",
  "JOIN_REQUEST_ALREADY_PENDING",
  "JOIN_REQUEST_NOT_FOUND",
  "JOIN_REQUEST_STATE_CONFLICT",
  "JOIN_REQUEST_ROLE_NOT_PERMITTED",
  "MEMBERSHIP_ALREADY_EXISTS",
  "MEMBERSHIP_STATE_CONFLICT",
  "MEMBERSHIP_ROLE_CONFLICT",
  "MEMBERSHIP_ROLE_ALREADY_HELD",
  "MEMBERSHIP_ROLE_NOT_HELD",
  "MEMBERSHIP_ROLE_LAST",
  "STUDENT_CREDENTIAL_TARGET_INVALID",
  "STUDENT_CREDENTIAL_NOT_STORED",
  "STUDENT_CREDENTIAL_STORAGE_UNAVAILABLE",
  "STUDENT_PASSWORD_REJECTED",
  "STUDENT_PASSWORD_CHARACTERS",
  "SIGNUP_STUDENT_FAILED",
  "CAPTCHA_FAILED",
  "RATE_LIMITED",
  "OAUTH_ONBOARDING_INTENT_REQUIRED",
  "OAUTH_ONBOARDING_INTENT_INVALID",
  "OAUTH_ONBOARDING_INTENT_EXPIRED",
  "OAUTH_ONBOARDING_INTENT_CONSUMED",
  "OAUTH_PROVIDER_MISMATCH",
  "LAST_MANAGER_REQUIRED",
  "IDENTITY_LINK_CONFLICT",
  "USERNAME_TAKEN",
  "USERNAME_ALREADY_SET",
  "LEGACY_ACCOUNT_ALREADY_MIGRATED",
  "COURSE_NOT_FOUND",
  "COURSE_TITLE_CONFLICT",
  "CONTENT_PARENT_MISMATCH",
  "CONTENT_POSITION_CONFLICT",
  "CONTENT_MOVE_STALE",
  "CONTENT_VALIDATION_FAILED",
  "AI_HELP_LANGUAGE_UNAVAILABLE",
  "EXERCISE_NOT_FOUND",
  "EXERCISE_VALIDATION_FAILED",
  "CONTENT_EDIT_CONFLICT",
  "CONTENT_HAS_SUBMISSIONS",
  "EXERCISE_NOT_AVAILABLE",
  "EXERCISE_PRACTICE_ONLY",
  "CLASS_NOT_FOUND",
  "CLASS_ARCHIVED",
  "CLASS_EDIT_CONFLICT",
  "CLASS_VALIDATION_FAILED",
  "CLASS_MEMBERSHIP_INELIGIBLE",
  "CLASS_TEACHER_INELIGIBLE",
  "CLASS_TEACHER_ALREADY_ASSIGNED",
  "COURSE_NOT_ASSIGNED",
  "DRAFT_TOO_LARGE",
  "SUBMISSION_IN_FLIGHT",
  "SUBMISSION_RATE_LIMITED",
  "SUBMISSION_NOT_FOUND",
  "SOLVE_SESSION_INVALID",
  "GRADING_UNAVAILABLE",
  "MONITORING_HELP_KEY_REUSED",
  "SAMPLE_CHECK_NOT_FOUND",
  "SAMPLE_CHECK_STALE",
  "SAMPLE_CHECK_UNAVAILABLE",
  "SAMPLE_CHECK_BUSY",
  "SAMPLE_CHECK_RATE_LIMITED",
  "SAMPLE_CHECK_CONFLICT",
  "MONITORING_DISABLED",
  "MONITORING_ACCESS_DENIED",
  "MONITORING_STUDENT_UNAVAILABLE",
  "MONITORING_WATCH_REPLACED",
  "MONITORING_PAYLOAD_TOO_LARGE",
  "MONITORING_REALTIME_UNAVAILABLE",
  "MONITORING_FEEDBACK_INVALID",
  "MONITORING_REFRESH_REQUIRED",
  "MONITORING_EDIT_NOT_ENABLED",
  "TEACHER_PROGRESS_ACCESS_DENIED",
  "TEACHER_PROGRESS_NOT_FOUND",
  "TEACHER_OVERVIEW_ACCESS_DENIED",
  "STUDENT_OVERVIEW_ACCESS_DENIED",
  "POINTS_ACCESS_DENIED",
  "POINTS_UNAVAILABLE",
  "MANAGER_OPERATIONS_ACCESS_DENIED",
  "CURRICULUM_OVERVIEW_ACCESS_DENIED",
  "IMPORT_FILE_REJECTED",
  "IMPORT_SESSION_NOT_FOUND",
  "IMPORT_PREVIEW_EXPIRED",
  "IMPORT_NOT_COMMITTABLE",
  "IMPORT_IN_PROGRESS",
  "CONTENT_IMPORT_FILE_REJECTED",
  "CONTENT_IMPORT_TEMPLATE_UNSUPPORTED",
  "CONTENT_IMPORT_SESSION_NOT_FOUND",
  "CONTENT_IMPORT_PREVIEW_EXPIRED",
  "CONTENT_IMPORT_NOT_COMMITTABLE",
  "CONTENT_IMPORT_IN_PROGRESS",
  "CONTENT_IMPORT_REVISION_CONFLICT",
  "CONTENT_IMPORT_PARENT_CONFLICT",
  "CONTENT_IMPORT_KEY_CONFLICT",
  "CONTENT_IMPORT_ORDER_CONFLICT",
  "CONTENT_IMPORT_VALIDATION_FAILED",
  "PEOPLE_REVISION_CONFLICT",
  "BULK_OPERATION_IN_PROGRESS",
  "BULK_SELECTION_EMPTY",
  "PROFILE_NOT_FOUND",
  "PROFILE_CHANGED",
  "PROFILE_VALIDATION_FAILED",
  "PROFILE_NUMBER_CONFLICT",
  "PROFILE_IMAGE_TYPE_INVALID",
  "PROFILE_IMAGE_TOO_LARGE",
  "PROFILE_IMAGE_DECODE_FAILED",
  "PROFILE_IMAGE_STORAGE_FAILED",
  "ACADEMY_MEDIA_ALT_REQUIRED",
  "ACADEMY_MEDIA_LIMIT_REACHED",
  "ACADEMY_MEDIA_NOT_FOUND",
  "PLATFORM_ACCESS_DENIED",
  "ACADEMY_SLUG_CONFLICT",
  "ACADEMY_STATE_CONFLICT",
  "SUPPORT_GRANT_NOT_FOUND",
  "SUPPORT_GRANT_EXPIRED",
  "SUPPORT_GRANT_REVOKED",
  "SUPPORT_GRANT_ALREADY_ACTIVE",
  /**
   * Distinct from `PERMISSION_DENIED` on purpose. An operator who reaches a
   * write behind a read-only grant has made a recoverable mistake and should
   * be told which one, rather than refused anonymously and left looking for a
   * permission they do hold.
   */
  "SUPPORT_GRANT_READ_ONLY",
  "LIBRARY_COURSE_NOT_FOUND",
  "LIBRARY_ADOPTION_CONFLICT",
  "LIBRARY_IMPORT_SOURCE_CHANGED",
  "LIBRARY_IMPORT_CONTENT_INVALID",
  "LIBRARY_IMPORT_REQUEST_CONFLICT",
  "LIBRARY_IMPORT_BUSY",

  /** Deleting a library course some academy has already adopted. The database
   *  refuses it; head office is pointed at Retire instead. */
  "LIBRARY_COURSE_HAS_COPIES",
  /** A class, membership, invitation or enrollment was attempted inside a
   *  `LIBRARY` academy, which holds courses and nothing else. */
  "LIBRARY_ACADEMY_IMMUTABLE",
  "PLATFORM_USER_NOT_FOUND",
  "ACADEMY_DELETE_NOT_CONFIRMED",
  /** The typed handle in a `DELETED` status change did not match the
   * account's current email or username. §3.7 of the console people
   * operations design. */
  "CONFIRMATION_MISMATCH",
  /** Revoking the platform's last operator. §3.6 of the console people
   * operations design — the platform-role sibling of `LAST_MANAGER_REQUIRED`. */
  "LAST_ADMIN_REQUIRED",
  /** More accounts match than one download may carry. Refused rather than
   * truncated: a file holding the first five thousand of six looks complete.
   * §2.4 of the console user directory export design. */
  "PLATFORM_EXPORT_TOO_LARGE",

  /* ---------------------------------------------- console operations (§5.B) */
  "OPERATION_RUN_NOT_FOUND",
  /* A run against this target is already planning or running. Raised by the
     partial unique index, not by a read-then-write. */
  "OPERATION_ALREADY_RUNNING",
  /* The plan was counted, shown, and confirmed — and by the time it was
     confirmed there was nothing left to do. */
  "OPERATION_PLAN_EMPTY",
  "OPERATION_PLAN_CHANGED",
  /* Confirming a run that is no longer PLANNING: a second tab, or a back
     button. */
  "OPERATION_RUN_NOT_PENDING",
  "OPERATION_PLAN_TOO_LARGE",
  "EXAM_NOT_FOUND",
  "EXAM_NOT_STARTED",
  "EXAM_ENDED",
  "EXAM_ITEM_NOT_IN_ATTEMPT",
  "EXAM_PERIOD_NOT_OPEN",
  "EXAM_PERIOD_CLOSED",
  "EXAM_ENTRY_CLOSED",
  "EXAM_EXIT_NOT_YET",
  "EXAM_LOCKED",
  "EXAM_NO_POINTS",
  "EXAM_RETAKE_NOT_ALLOWED",
  "EXAM_FEATURE_OFF",
  "EXAM_INVALID_MATERIAL",
] as const;

export type AppErrorCode = (typeof appErrorCodes)[number];

/**
 * The same vocabulary as a schema, for payloads that carry a failure rather
 * than throwing one — a socket acknowledgement has no HTTP status to lean on.
 */
export const appErrorCodeSchema = z.enum(appErrorCodes);

const appErrorCodeSet = new Set<string>(appErrorCodes);

export function isAppErrorCode(value: unknown): value is AppErrorCode {
  return typeof value === "string" && appErrorCodeSet.has(value);
}

export const appErrorFallbacks: Record<AppErrorCode, string> = {
  PDF_REFERENCE_INVALID: "Choose a supplementary PDF in the same course.",
  PDF_REFERENCE_IN_USE: "Detach the referring exercises before changing this PDF.",
  PDF_REFERENCE_NOT_READY: "Publish the reference PDF before the exercise.",
  POINTS_ACCESS_DENIED: "You do not have access to these points.",
  POINTS_UNAVAILABLE: "This academy does not use points.",
  DLAB_MANAGED_FIELDS: "DLAB OS manages this account’s identity and role.",
  DLAB_LOGIN_REQUIRED: "Use the DLAB login button for this account.",
  AUTHENTICATION_REQUIRED: "Authentication is required.",
  TOKEN_INVALID: "The session is invalid or expired.",
  STUDENT_SESSION_EXPIRED: "Your student session expired. Sign in again.",
  STUDENT_SESSION_UNAVAILABLE:
    "Student sessions are temporarily unavailable. Sign in again shortly.",
  PROFILE_SECURITY_CHANGE_FAILED:
    "The account security change could not be completed. Please try again.",
  PROFILE_LAST_IDENTITY_REQUIRED:
    "Keep at least one sign-in method connected to your account.",
  PROFILE_INCOMPLETE: "Complete your profile to continue.",
  USER_SUSPENDED: "This account is suspended.",
  EMAIL_VERIFICATION_REQUIRED: "Verify your email to continue.",
  ACADEMY_NOT_FOUND: "The selected academy is not available.",
  ACADEMY_MEMBERSHIP_REQUIRED: "Academy membership is required.",
  ACADEMY_MEMBERSHIP_SUSPENDED: "This academy membership is suspended.",
  PERMISSION_DENIED: "You do not have permission to perform this action.",
  INVITATION_INVALID: "This invitation is invalid.",
  INVITATION_EXPIRED: "This invitation has expired.",
  INVITATION_EMAIL_MISMATCH: "Sign in with the invited email address.",
  INVITATION_ALREADY_PENDING:
    "An invitation is already pending for this email.",
  JOIN_REQUEST_ALREADY_PENDING: "A join request is already pending.",
  JOIN_REQUEST_NOT_FOUND: "The join request was not found.",
  JOIN_REQUEST_STATE_CONFLICT: "The join request has already been reviewed.",
  JOIN_REQUEST_ROLE_NOT_PERMITTED:
    "You can only approve applicants as a student or a teacher.",
  MEMBERSHIP_ALREADY_EXISTS: "This user already belongs to the academy.",
  MEMBERSHIP_STATE_CONFLICT: "The membership cannot make that transition.",
  RATE_LIMITED: "Too many requests. Try again later.",
  OAUTH_ONBOARDING_INTENT_REQUIRED: "Choose an academy before social signup.",
  OAUTH_ONBOARDING_INTENT_INVALID: "The social signup request is invalid.",
  OAUTH_ONBOARDING_INTENT_EXPIRED: "The social signup request has expired.",
  OAUTH_ONBOARDING_INTENT_CONSUMED:
    "The social signup request was already used.",
  OAUTH_PROVIDER_MISMATCH:
    "The social provider does not match this signup request.",
  LAST_MANAGER_REQUIRED: "The academy must keep at least one active manager.",
  IDENTITY_LINK_CONFLICT: "This identity cannot be linked automatically.",
  USERNAME_TAKEN: "That username is already taken.",
  USERNAME_ALREADY_SET: "This account already has a username.",
  LEGACY_ACCOUNT_ALREADY_MIGRATED: "This legacy account is already migrated.",
  COURSE_NOT_FOUND: "The selected course was not found.",
  COURSE_TITLE_CONFLICT: "A course already uses this title.",
  CONTENT_PARENT_MISMATCH:
    "The content does not belong to the selected parent.",
  CONTENT_POSITION_CONFLICT: "Two content items cannot use the same position.",
  CONTENT_MOVE_STALE:
    "This content changed in another session. Choose where to move it again.",
  CONTENT_VALIDATION_FAILED: "Fix the content validation issues and try again.",
  AI_HELP_LANGUAGE_UNAVAILABLE: "Vietnamese AI Help is not available here. Refresh to update your language choices.",
  EXERCISE_NOT_FOUND: "The selected programming problem was not found.",
  EXERCISE_VALIDATION_FAILED:
    "Complete the required problem fields and try again.",
  CONTENT_EDIT_CONFLICT:
    "This problem changed in another session. Reload it before saving again.",
  CONTENT_HAS_SUBMISSIONS:
    "This content has student submissions. Hide it instead of deleting it.",
  EXERCISE_PRACTICE_ONLY: "This is ungraded practice. Run your code without submitting.",
  EXERCISE_NOT_AVAILABLE: "This problem is not available.",
  CLASS_NOT_FOUND: "The selected class was not found.",
  CLASS_ARCHIVED: "This class is archived. Restore it before changing it.",
  CLASS_EDIT_CONFLICT:
    "This class changed in another session. Reload it before saving again.",
  CLASS_VALIDATION_FAILED: "Fix the class details and try again.",
  CLASS_MEMBERSHIP_INELIGIBLE:
    "Only active students of this academy can be enrolled.",
  // Deliberately one message for every eligibility failure: a caller must not
  // be able to tell a suspended teacher from one in another academy.
  CLASS_TEACHER_INELIGIBLE:
    "Only an active teacher of this academy can be assigned to a class.",
  // Names the person's existing place on the class rather than refusing
  // vaguely: the fix is to change who is homeroom, not to try again.
  CLASS_TEACHER_ALREADY_ASSIGNED:
    "That teacher already runs this class as its homeroom teacher.",
  COURSE_NOT_ASSIGNED: "This course is not available to you.",
  DRAFT_TOO_LARGE: "Your code is too large to save.",
  SUBMISSION_IN_FLIGHT:
    "This problem is already being graded. Wait for the result.",
  SUBMISSION_RATE_LIMITED: "Too many submissions. Wait a moment and try again.",
  SUBMISSION_NOT_FOUND: "That submission was not found.",
  SOLVE_SESSION_INVALID: "This problem session expired. Please submit again.",
  GRADING_UNAVAILABLE:
    "Grading is temporarily unavailable. Your code is saved.",
  MONITORING_HELP_KEY_REUSED:
    "This request key was already used for another action. Refresh and try again.",
  SAMPLE_CHECK_NOT_FOUND: "This sample is not available.",
  SAMPLE_CHECK_STALE:
    "This problem was updated. Refresh the page and try again.",
  SAMPLE_CHECK_UNAVAILABLE: "Sample could not be checked. Try again later.",
  SAMPLE_CHECK_BUSY:
    "A sample check is already running. Wait for it to finish.",
  SAMPLE_CHECK_RATE_LIMITED:
    "Too many sample checks. Wait a moment and try again.",
  SAMPLE_CHECK_CONFLICT:
    "That sample check was already started with different code. Try again.",
  MONITORING_DISABLED: "Live monitoring is not enabled for this academy.",
  // One message for every access failure — not assigned, wrong academy,
  // archived class, suspended membership — so a caller cannot learn which
  // classes or students exist by reading the error.
  MONITORING_ACCESS_DENIED: "You are not the assigned teacher for this class.",
  MONITORING_STUDENT_UNAVAILABLE:
    "This student is not available to monitor right now.",
  MONITORING_WATCH_REPLACED: "This session was replaced by a newer one.",
  MONITORING_PAYLOAD_TOO_LARGE: "That change was too large to send.",
  MONITORING_REALTIME_UNAVAILABLE:
    "Live monitoring is temporarily unavailable.",
  MONITORING_FEEDBACK_INVALID:
    "Feedback must be between 1 and 2,000 characters.",
  // The client is speaking an older watch protocol than this server. Named
  // rather than folded into a generic denial, because the fix is a reload
  // and a teacher who is told "access denied" will go looking for a
  // permission that was never the problem.
  MONITORING_REFRESH_REQUIRED:
    "Live monitoring was updated. Refresh this page to continue.",
  MONITORING_EDIT_NOT_ENABLED:
    "Turn on Help / Edit code before changing this student's work.",
  // The same one message for every access failure, for the same reason as
  // monitoring: a teacher must not be able to map another academy's classes
  // by reading which error comes back.
  TEACHER_PROGRESS_ACCESS_DENIED:
    "You are not the assigned teacher for this class.",
  // Never existed, no longer in this class, or no longer visible — one answer,
  // so the API cannot be used as an existence oracle.
  TEACHER_PROGRESS_NOT_FOUND: "That is no longer part of this class.",
  // The academy overview reads across every assigned class at once, so its
  // denial says nothing about which of them exist either.
  TEACHER_OVERVIEW_ACCESS_DENIED:
    "You do not have a teaching overview for this academy.",
  // The student overview is about one person, and that person is always the
  // caller. Staff keep their own overview rather than receiving a narrower
  // version of this one, so the denial says nothing about the academy either.
  STUDENT_OVERVIEW_ACCESS_DENIED:
    "You do not have a learning overview for this academy.",
  // The manager surfaces read across the whole academy, so one code covers no
  // membership, a suspended one, the wrong role, and another academy's id.
  MANAGER_OPERATIONS_ACCESS_DENIED:
    "You are not an active manager of this academy.",
  // The curriculum overview reads across every course and class in the academy,
  // so one code covers no membership, a suspended one, the wrong role — a
  // Manager included, who keeps the control tower — and another academy's id.
  CURRICULUM_OVERVIEW_ACCESS_DENIED:
    "You are not an active team lead of this academy.",
  // The workbook itself, before any row was judged. The specific reason
  // travels as the exception's detail so the interface can name it.
  IMPORT_FILE_REJECTED: "That file could not be read as a member list.",
  // One code for "no such session" and "another academy's session", so a
  // manager cannot confirm another academy's imports exist.
  IMPORT_SESSION_NOT_FOUND: "That import is no longer available.",
  IMPORT_PREVIEW_EXPIRED:
    "This preview has expired. Upload the file again to see current results.",
  IMPORT_NOT_COMMITTABLE:
    "Fix the errors and acknowledge the warnings before importing.",
  IMPORT_IN_PROGRESS: "This import is already running.",
  // The curriculum importer's own family. Kept separate from the member one
  // rather than widened: the two features share a shape and nothing else, and a
  // single IMPORT_SESSION_NOT_FOUND covering both would make a member session
  // and a course session interchangeable in every scope check that reads it.
  CONTENT_IMPORT_FILE_REJECTED:
    "That file could not be read as a course workbook.",
  CONTENT_IMPORT_TEMPLATE_UNSUPPORTED:
    "This workbook was made for a different template version. Download the workbook again.",
  // One code for a missing session, another course's, and another academy's, so
  // a team lead cannot confirm that an id belongs to somebody else's import.
  CONTENT_IMPORT_SESSION_NOT_FOUND: "That import is no longer available.",
  CONTENT_IMPORT_PREVIEW_EXPIRED:
    "This preview has expired. Upload the workbook again to see current results.",
  CONTENT_IMPORT_NOT_COMMITTABLE:
    "Resolve the conflicts and acknowledge the warnings before importing.",
  CONTENT_IMPORT_IN_PROGRESS: "This import is already running.",
  // The course moved while the preview was on screen. Never resolved by
  // overwriting: the team lead uploads again and reviews the new plan.
  CONTENT_IMPORT_REVISION_CONFLICT:
    "The course changed while you were reviewing. Upload the workbook again.",
  CONTENT_IMPORT_PARENT_CONFLICT:
    "Import cannot move existing content to another module or lecture.",
  CONTENT_IMPORT_KEY_CONFLICT: "Two rows use the same key.",
  CONTENT_IMPORT_ORDER_CONFLICT: "Two rows claim the same position.",
  CONTENT_IMPORT_VALIDATION_FAILED:
    "Fix the issues listed in the preview and upload the workbook again.",
  // The roster moved while a preview or a selection was on screen. Never
  // resolved by overwriting: the manager re-reads and decides again.
  PEOPLE_REVISION_CONFLICT:
    "The member list changed while you were working. Reload and try again.",
  BULK_OPERATION_IN_PROGRESS: "That bulk operation is already running.",
  BULK_SELECTION_EMPTY: "Nobody in the current selection can be changed.",
  // One answer for "no such membership", "not yours", and "not in your
  // academy": a manager must not be able to enumerate another academy's
  // members by reading which failure comes back.
  PROFILE_NOT_FOUND: "That profile is not available to you.",
  // The draft is kept in the browser when this arrives — a student and their
  // manager can be editing the same row, and neither one should lose work.
  PROFILE_CHANGED:
    "This profile changed somewhere else. Reload it before saving again.",
  PROFILE_VALIDATION_FAILED: "Check the highlighted fields and try again.",
  // Deliberately silent about who holds the number: uniqueness is academy-
  // local, and the message must not leak a roster.
  PROFILE_NUMBER_CONFLICT: "That number is already used in this academy.",
  PROFILE_IMAGE_TYPE_INVALID: "Choose a JPEG, PNG, or WebP image.",
  PROFILE_IMAGE_TOO_LARGE: "Choose an image smaller than 5 MB.",
  PROFILE_IMAGE_DECODE_FAILED:
    "That image could not be read. Try another file.",
  // The previous photo is still in place when this arrives; nothing was lost.
  PROFILE_IMAGE_STORAGE_FAILED:
    "The image could not be saved. Your previous photo is unchanged.",
  ACADEMY_MEDIA_ALT_REQUIRED: "Describe the image or mark it as decorative.",
  ACADEMY_MEDIA_LIMIT_REACHED: "The academy gallery already has six images.",
  PLATFORM_ACCESS_DENIED: "This area is not available for your account.",
  ACADEMY_SLUG_CONFLICT: "That academy address is already taken.",
  ACADEMY_STATE_CONFLICT:
    "This academy cannot move to that state from its current one.",
  ACADEMY_MEDIA_NOT_FOUND: "That academy image is not available.",
  SUPPORT_GRANT_NOT_FOUND: "That support session was not found.",
  SUPPORT_GRANT_EXPIRED: "This support session has ended. Open a new one.",
  SUPPORT_GRANT_REVOKED: "This support session was revoked.",
  SUPPORT_GRANT_ALREADY_ACTIVE:
    "You already have an open support session for this academy.",
  SUPPORT_GRANT_READ_ONLY:
    "This support session is read-only. Open a new one to make changes.",
  LIBRARY_IMPORT_SOURCE_CHANGED: "The source course changed. Refresh the preview before copying.",
  LIBRARY_IMPORT_CONTENT_INVALID: "The source contains invalid content or unavailable assets. Repair it before copying.",
  LIBRARY_IMPORT_REQUEST_CONFLICT: "This copy request was already used with different details.",
  LIBRARY_IMPORT_BUSY: "The library is busy. Retry this copy request.",
  LIBRARY_COURSE_NOT_FOUND: "That library course is not available.",
  LIBRARY_ADOPTION_CONFLICT:
    "This academy already has a course with that title.",
  LIBRARY_COURSE_HAS_COPIES:
    "Academies are already using this course. Retire it instead of deleting it.",
  LIBRARY_ACADEMY_IMMUTABLE: "The content library holds courses only.",
  PLATFORM_USER_NOT_FOUND: "That account was not found.",
  ACADEMY_DELETE_NOT_CONFIRMED:
    "Type the academy's address exactly to confirm deletion.",
  CONFIRMATION_MISMATCH:
    "Type the account's email or username exactly to confirm.",
  LAST_ADMIN_REQUIRED: "The platform must keep at least one operator.",
  PLATFORM_EXPORT_TOO_LARGE:
    "Too many accounts to download at once. Narrow the filter and try again.",
  // One answer for every reason a role cannot be added, so the refusal never
  // describes a membership the caller was not already looking at.
  MEMBERSHIP_ROLE_CONFLICT:
    "A student account cannot also hold a staff role. Use a separate account.",
  MEMBERSHIP_ROLE_ALREADY_HELD: "This member already has that role.",
  MEMBERSHIP_ROLE_NOT_HELD: "This member does not have that role.",
  // Removing the last role would leave a membership that grants nothing. The
  // action the caller wants is removing the member, which is a different button.
  MEMBERSHIP_ROLE_LAST: "A member must keep at least one role.",
  // Deliberately the same sentence for "not a student", "not in your academy",
  // and "no such membership": a manager must not be able to learn who holds a
  // staff role somewhere else by reading which refusal comes back.
  STUDENT_CREDENTIAL_TARGET_INVALID:
    "Passwords can only be issued to students in your academy.",
  // The student has since chosen their own. Not a fault — Cove destroys what
  // it issued the moment it stops being true.
  STUDENT_CREDENTIAL_NOT_STORED:
    "This student set their own password, so Cove cannot show it. Issue a new one.",
  // No STUDENT_CREDENTIAL_KEY on this deployment. Issuing still works and
  // shows the password once; there is simply nothing kept to read back.
  STUDENT_CREDENTIAL_STORAGE_UNAVAILABLE:
    "Saved passwords are not available on this server. Issue a new one to see it once.",
  // Supabase's own password policy refused it — too common, or too weak for
  // the project's settings. Distinct from "not your student", which is what
  // every refusal used to read as.
  STUDENT_PASSWORD_REJECTED:
    "This password cannot be used. Try a longer or less common one.",
  // Hangul, spaces, or anything outside printable ASCII. The form catches
  // this first; the API says the same for a request that skipped the form.
  STUDENT_PASSWORD_CHARACTERS:
    "Use only English letters, numbers, and symbols, with no spaces.",
  SIGNUP_STUDENT_FAILED: "The student account could not be created.",
  CAPTCHA_FAILED:
    "The security check could not be completed. Refresh the page and try again.",
  OPERATION_RUN_NOT_FOUND: "That maintenance run was not found.",
  // Names nobody: the console reads the run itself to say who holds it, so the
  // sentence does not have to carry an operator's name it may not be allowed
  // to show.
  OPERATION_ALREADY_RUNNING:
    "This problem is already being re-graded. Wait for that run to finish.",
  OPERATION_PLAN_EMPTY: "There is nothing left to re-grade for this problem.",
  OPERATION_PLAN_CHANGED: "The group of students has changed. Review the new count before confirming.",
  OPERATION_RUN_NOT_PENDING:
    "This run has already been started. Open it to see how far it got.",
  OPERATION_PLAN_TOO_LARGE:
    "This re-grade is too large to run in one go. Contact engineering.",
  PDF_TOO_LARGE: "Choose a PDF smaller than 95 MB.",
  PDF_INVALID: "Choose a valid, unprotected PDF.",
  PDF_BUSY: "Document validation is busy. Try again shortly.",
  PDF_STORAGE_FAILED: "Document storage is unavailable. Try again.",
  PDF_NOT_AVAILABLE: "This document is not available.",
  PDF_UPLOAD_EXPIRED: "This upload expired. Choose the file again.",
  PDF_EDIT_STALE: "The document changed. Refresh before editing.",
  PDF_VALIDATION_LIMIT: "This PDF exceeds the validation time or memory limit.",
  EXAM_NOT_FOUND: "This test was not found.",
  EXAM_NOT_STARTED: "Start the test before opening or submitting its problems.",
  EXAM_ENDED: "This test has ended. Answers can no longer be submitted.",
  EXAM_ITEM_NOT_IN_ATTEMPT: "This problem is not part of your test.",
  EXAM_PERIOD_NOT_OPEN: "This test is not open yet.",
  EXAM_PERIOD_CLOSED: "The test period has ended.",
  EXAM_ENTRY_CLOSED: "The entry deadline for this test has passed.",
  EXAM_EXIT_NOT_YET: "You cannot end the test yet.",
  EXAM_LOCKED: "Students have started the test, so its points cannot change.",
  EXAM_NO_POINTS: "Give the problems points before publishing the test.",
  EXAM_RETAKE_NOT_ALLOWED: "You have already taken this test.",
  EXAM_FEATURE_OFF: "Tests are not enabled for this academy.",
  EXAM_INVALID_MATERIAL: "A test can only hold multiple choice, short answer and code problems.",
};
