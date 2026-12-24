import { Injectable, NotFoundException } from "@nestjs/common";
import { lessonVideoIds, rolesHavePermission, type LessonVideoRead, type LessonVideoScope } from "@cove/shared";

import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { learningScopeFor } from "../classes/assigned-course-access.js";
import { PrismaService } from "../database/prisma.service.js";
import { ExamService } from "../exam/exam.service.js";
import { effectivelyVisibleActivityWhere } from "../learn/curriculum-visibility.js";
import type { Prisma } from "../generated/prisma/client.js";
import { ManualService } from "../manual/manual.service.js";
import { videoAssetSummary } from "./video-metadata.js";
import { videoBucket } from "./video-storage.js";

const assetSelect = {
  id: true, academyId: true, state: true, filename: true, byteSize: true,
  durationMs: true, failureCode: true, renditions: true, outputs: true,
} as const;

/** A test's problems open only through an attempt, never as ordinary material. */
const learnerMaterial = (academyId: string): Prisma.MaterialWhereInput => ({
  AND: [effectivelyVisibleActivityWhere(academyId), { lecture: { kind: "STANDARD" } }],
});

/**
 * Videos inside a material's text. Whoever may read the text may play them, so
 * each scope applies the rule its text is read by.
 */
@Injectable()
export class LessonVideoService {
  constructor(
    private readonly db: PrismaService,
    private readonly access: AcademyAccessService,
    private readonly manual: ManualService,
    private readonly exam: ExamService,
  ) {}

  /** Those of `ids` this reader may play here. */
  private async allowed(identity: SupabaseIdentity, scope: LessonVideoScope, ids: string[]) {
    if (scope.kind === "submission" || scope.kind === "attempt") {
      const { academyId, id: materialId, extra } = scope;
      const texts = scope.kind === "attempt"
        ? await this.exam.readableTexts(identity, { academyId, materialId, attemptId: extra })
        : await this.submissionTexts(identity, scope);
      const shown = new Set(lessonVideoIds(...texts));
      return this.assets(ids.filter((id) => shown.has(id)));
    }
    if (scope.kind === "course") {
      await this.access.requirePermission(identity.authUserId, scope.academyId, "curriculum.review");
      return this.db.videoAsset.findMany({
        where: { id: { in: ids }, OR: [
          { academyId: scope.academyId, courseId: scope.id },
          { texts: { some: { material: { lecture: { courseModule: { course: { id: scope.id, academyId: scope.academyId } } } } } } },
        ] },
        select: assetSelect,
      });
    }
    const actor = await this.access.requirePermission(identity.authUserId, scope.academyId, "curriculum.read");
    const reviewer = rolesHavePermission(actor.roles ?? [actor.role], "curriculum.review");
    const learning = learningScopeFor(scope.academyId, actor).material;
    const rows = await this.db.materialVideo.findMany({
      where: {
        materialId: scope.id,
        assetId: { in: ids },
        material: { AND: [
          { lecture: { courseModule: { course: { academyId: scope.academyId } } } },
          learning,
          ...(reviewer ? [] : [learnerMaterial(scope.academyId)]),
        ] },
        // A reviewer also opens answers and old submissions through the material.
        ...(reviewer ? {} : { audience: "PUBLIC", isCurrent: true }),
      },
      select: { assetId: true },
    });
    const found = new Set(rows.map((row) => row.assetId));
    // A graded quiz shows the question as it was when it was answered.
    if (!reviewer && ids.some((id) => !found.has(id))) {
      const snapshots = await this.db.$queryRaw<Array<{ html: string }>>`
        SELECT DISTINCT s.quiz_snapshot->>'description' AS html FROM submissions s
        WHERE s.material_id = ${scope.id}::uuid AND s.user_id = ${actor.userId}::uuid AND s.test_attempt_id IS NULL
          AND s.quiz_snapshot->>'description' LIKE '%data-lesson-video=%'
          AND EXISTS (SELECT 1 FROM material_videos v WHERE v.material_id = s.material_id AND NOT v.is_current)`;
      if (snapshots.length && await this.db.material.count({ where: { id: scope.id, AND: [learning, learnerMaterial(scope.academyId)] } }))
        for (const id of lessonVideoIds(...snapshots.map((row) => row.html))) found.add(id);
    }
    return this.assets(ids.filter((id) => found.has(id)));
  }

  private async submissionTexts(identity: SupabaseIdentity, scope: Extract<LessonVideoScope, { kind: "submission" }>) {
    const input = { academyId: scope.academyId, materialId: scope.id, classId: scope.classId, submissionId: scope.extra };
    const actor = await this.access.requirePermission(identity.authUserId, scope.academyId, "curriculum.read");
    const preview = rolesHavePermission(actor.roles ?? [actor.role], "curriculum.review");
    return this.manual.readableTexts(identity, { ...input, preview });
  }

  private assets(ids: string[]) {
    return ids.length ? this.db.videoAsset.findMany({ where: { id: { in: ids } }, select: assetSelect }) : Promise.resolve([]);
  }

  /** Every video of one text together, so a page asks once however many it shows. */
  async read(identity: SupabaseIdentity, scope: LessonVideoScope, ids: string[]): Promise<LessonVideoRead[]> {
    return (await this.allowed(identity, scope, ids)).map((asset) => {
      const { id, durationMs, masterPath, mp4Path, posterPath, renditions } = videoAssetSummary(asset);
      const state = asset.state === "READY" ? "READY"
        : ["UPLOADING", "VERIFYING", "PROCESSING"].includes(asset.state) ? "PREPARING" : "FAILED";
      return { id, state, durationMs, masterPath, mp4Path, posterPath, renditions };
    });
  }

  /** Never the original upload: only files the encoder published. */
  async mediaKey(identity: SupabaseIdentity, scope: LessonVideoScope, assetId: string, path: string) {
    const [asset] = await this.allowed(identity, scope, [assetId]);
    if (!asset || asset.state !== "READY" || !(asset.outputs as string[]).includes(path)) throw new NotFoundException();
    return { key: `${asset.academyId}/${asset.id}/${path}`, bucket: videoBucket };
  }
}
