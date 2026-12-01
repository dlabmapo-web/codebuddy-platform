import type { ConfigService } from "@nestjs/config";
import { dlabEffectiveScope, type DlabInboundUser, type DlabDirectoryUserResult } from "@cove/shared";
import type { ApiEnvironment } from "../../config/env.schema.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { directoryCampusAllowed } from "./dlab-directory-reconciler.js";
import { readDlabDirectory, type DirectoryMember } from "./dlab-directory-read.js";
import { DlabError } from "./dlab-error.js";
import { restoreBoundDlabMembership } from "./dlab-local-restriction.js";
import type { DlabReconcilerService } from "./dlab-reconciler.service.js";
import type { DlabSourceService } from "./dlab-source.service.js";
import { lockAcademyRosters } from "./dlab-student-restoration.js";
import { sourceWrite } from "./dlab-transaction.js";

type RestoreRequest = {
  externalUserId: string;
  input: DlabInboundUser;
  restoreRequestId: string;
  requestId: string;
};

const receiptSelect = {
  restoreRequestId: true,
  externalUserId: true,
  externalCampusId: true,
  userId: true,
  membershipId: true,
  outcome: true,
} satisfies Prisma.DlabStudentRestoreReceiptSelect;

type RestoreReceipt = Prisma.DlabStudentRestoreReceiptGetPayload<{ select: typeof receiptSelect }>;

export function readStudentRestoreReceipt(
  db: Pick<Prisma.TransactionClient, "dlabStudentRestoreReceipt">,
  restoreRequestId: string,
) {
  return db.dlabStudentRestoreReceipt.findUnique({ where: { restoreRequestId }, select: receiptSelect });
}

export function acknowledgeStudentRestore(
  request: RestoreRequest,
  receipt: RestoreReceipt,
  replayed: boolean,
): DlabDirectoryUserResult {
  if (receipt.externalUserId !== request.externalUserId ||
      receipt.externalCampusId !== request.input.external_campus_id) {
    throw new DlabError("restore_request_conflict", 409, "restore_request_id");
  }
  const restore_request_id = receipt.restoreRequestId;
  const outcome = receipt.outcome === "restored" ? "restored" : "already_active";
  return {
    ok: true,
    id: receipt.userId,
    request_id: request.requestId,
    provisioning_status: "READY",
    membership_ids: [receipt.membershipId],
    outcome: !replayed && outcome === "restored" ? "applied" : "unchanged",
    restoration: replayed
      ? { restore_request_id, outcome: "already_processed" }
      : { restore_request_id, outcome, account_status: "ACTIVE", membership_status: "ACTIVE" },
  };
}

export async function restoreHqStudent(
  tx: Prisma.TransactionClient,
  request: RestoreRequest,
  config: ConfigService<ApiEnvironment, true>,
  source: DlabSourceService,
  reconciler: DlabReconcilerService,
) {
  const { externalUserId, input, restoreRequestId, requestId } = request;
  const existingReceipt = await readStudentRestoreReceipt(tx, restoreRequestId);
  if (existingReceipt) {
    return { response: acknowledgeStudentRestore(request, existingReceipt, true), recheck: [] };
  }

  const externalCampusId = input.external_campus_id;
  if (input.user_role !== "student" || input.account_status !== "active" ||
      !dlabEffectiveScope(input.user_role, externalCampusId, input.external_campus_ids).length) {
    throw new DlabError("student_restore_ineligible", 403);
  }
  const mapping = await tx.dlabCampus.findUnique({
    where: { externalCampusId },
    select: { academyId: true },
  });
  const academyId = mapping?.academyId;
  if (!academyId) throw new DlabError("campus_mapping_required", 409);
  await lockAcademyRosters(tx, [academyId]);
  const [lockedUser] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT u.id FROM users u JOIN dlab_identities i ON i.user_id = u.id
    WHERE i.external_user_id = ${externalUserId} FOR UPDATE OF u
  `;
  if (!lockedUser) throw new DlabError("student_restore_target_missing", 409);
  await tx.$queryRaw`
    SELECT id FROM academy_memberships
    WHERE academy_id = ${academyId}::uuid AND user_id = ${lockedUser.id}::uuid
    FOR UPDATE
  `;

  const [snapshot] = await readDlabDirectory(tx, [externalUserId]);
  const user = snapshot?.user;
  const campus = snapshot?.campuses.find((entry) => entry.externalCampusId === externalCampusId);
  const membership = snapshot?.memberships.find((entry) => entry.academyId === academyId);
  const binding = membership?.binding;
  if (!snapshot || !user || !campus || campus.academyId !== academyId ||
      snapshot.externalCampusId !== externalCampusId || !membership || !binding ||
      binding.externalUserId !== externalUserId || binding.externalCampusId !== externalCampusId) {
    throw new DlabError("student_restore_target_mismatch", 409);
  }
  if (user.authUserId !== snapshot.reservedUserId || user.id !== lockedUser.id) {
    throw new DlabError("identity_conflict", 409);
  }
  if (snapshot.userRole !== "student" || user.platformRole !== "USER" ||
      membership.role !== "STUDENT" || membership.extraRoles.length > 0 ||
      !dlabEffectiveScope(snapshot.userRole, snapshot.externalCampusId, snapshot.externalCampusIds).length ||
      campus.academyKind !== "ACADEMY" || campus.localRestriction ||
      !directoryCampusAllowed(config, { ...snapshot, accountStatus: input.account_status }, campus)) {
    throw new DlabError("student_restore_ineligible", 403);
  }
  if (user.status !== "ACTIVE" && user.status !== "DELETED") {
    throw new DlabError("student_restore_restricted", 403);
  }
  await requireRecoverableMembership(tx, membership, {
    externalUserId,
    userId: user.id,
    academyId,
  });

  const { record } = await source.writeUser(tx, externalUserId, input, {
    strict: true,
    deferReconcile: true,
    requestId,
  });
  const renamed = user.displayName !== record.name;
  const restored = user.status !== "ACTIVE" || membership.status !== "ACTIVE" ||
    binding.sourceAccessStatus !== "ALLOWED";
  if (user.status === "DELETED" || renamed) {
    await tx.user.update({
      where: { id: user.id },
      data: { ...(user.status === "DELETED" ? { status: "ACTIVE" } : {}), displayName: record.name },
      select: { id: true },
    });
  }
  if (binding.sourceAccessStatus !== "ALLOWED") {
    await tx.dlabMembershipBinding.update({
      where: { membershipId: membership.id },
      data: { sourceAccessStatus: "ALLOWED" },
      select: { membershipId: true },
    });
  }
  if (membership.status !== "ACTIVE") {
    // Use the same guard as an ordinary membership restore. Source projection
    // may write OS fields, but it must not bypass the membership restore check.
    await tx.$queryRaw`SELECT set_config('cove.dlab_sync', 'off', true)`;
    const result = await restoreBoundDlabMembership(tx, membership.id);
    if (result.status !== "ACTIVE") {
      throw new DlabError("student_restore_restricted", 403);
    }
    // The guarded restore advanced the identity revision. Re-enable source
    // writes for projection of the already validated directory record.
    await sourceWrite(tx);
  }
  const [identity] = await tx.$queryRaw<Array<{ revision: number }>>`
    UPDATE dlab_identities SET provisioning_status = 'READY', projected_revision = revision,
      last_provision_error_code = NULL, last_provision_request_id = ${requestId}::uuid
    WHERE external_user_id = ${externalUserId}
    RETURNING revision
  `;
  if (!identity) throw new DlabError("identity_changed", 409);
  await reconciler.reconcileBatch(tx, [externalUserId], [{
    ...snapshot,
    revision: identity.revision,
    accountStatus: record.accountStatus,
    name: record.name,
    grade: record.grade,
    user: { ...user, status: "ACTIVE", displayName: record.name },
    campuses: [campus],
    memberships: [{
      ...membership,
      status: "ACTIVE",
      binding: { ...binding, localSuspendedAt: null, sourceAccessStatus: "ALLOWED" },
    }],
  }], renamed ? [user.id] : [], { changedAcademyIds: restored ? [academyId] : [] });

  if (restored) {
    await tx.auditLog.create({
      data: {
        academyId,
        action: "academy.membership.restored",
        targetType: "AcademyMembership",
        targetId: membership.id,
        requestId,
        reason: "D.LAB HQ student restoration",
        before: { accountStatus: user.status, status: membership.status },
        after: { accountStatus: "ACTIVE", status: "ACTIVE", restoreRequestId },
      },
      select: { id: true },
    });
  }
  const receipt = await tx.dlabStudentRestoreReceipt.create({
    data: {
      restoreRequestId,
      externalUserId,
      externalCampusId,
      userId: user.id,
      membershipId: membership.id,
      outcome: restored ? "restored" : "already_active",
    },
    select: receiptSelect,
  });
  return {
    response: acknowledgeStudentRestore(request, receipt, false),
    recheck: restored ? [snapshot.reservedUserId] : [],
  };
}

async function requireRecoverableMembership(
  tx: Prisma.TransactionClient,
  membership: DirectoryMember,
  target: { externalUserId: string; userId: string; academyId: string },
) {
  const localSuspension = membership.binding?.localSuspendedAt;
  if (membership.status === "ACTIVE" || membership.status === "SUSPENDED") {
    if (localSuspension) throw new DlabError("student_restore_restricted", 403);
    return;
  }
  if (membership.status !== "LEFT") throw new DlabError("student_restore_restricted", 403);

  const removal = await tx.dlabStudentRemoval.findFirst({
    where: { membershipId: membership.id, status: "PENDING" },
    select: { externalUserId: true, userId: true, academyId: true, origin: true, wasLocallySuspended: true },
  });
  if (removal && (removal.externalUserId !== target.externalUserId ||
      removal.userId !== target.userId || removal.academyId !== target.academyId)) {
    throw new DlabError("student_restore_target_mismatch", 409);
  }
  if (removal?.wasLocallySuspended) throw new DlabError("student_restore_restricted", 403);
  if (!localSuspension || removal?.origin === "LIVE_CAPTURE") return;

  // A nearby timestamp alone cannot distinguish a deletion from an earlier
  // independent suspension. Accept only an exact legacy receipt match.
  const [evidence] = await tx.$queryRaw<Array<{ matches: boolean }>>`
    SELECT created_at = ${localSuspension}::timestamptz AS matches
    FROM people_bulk_operations
    WHERE academy_id = ${target.academyId}::uuid AND kind = 'DELETE' AND status = 'COMPLETED'
      AND result @> jsonb_build_array(jsonb_build_object('membershipId', ${membership.id}::uuid, 'outcome', 'changed'))
    ORDER BY created_at DESC, id DESC LIMIT 1
  `;
  if (!evidence?.matches) throw new DlabError("student_restore_restricted", 403);
}
