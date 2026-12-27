import { HttpException, Injectable, NotFoundException } from "@nestjs/common";
import type { LessonImageQuery } from "@cove/shared";

import type { SupabaseIdentity } from "../auth/auth.types.js";
import { ExplanationService } from "../explanations/explanation.service.js";
import { LearnService } from "../learn/learn.service.js";
import { currentViewRole } from "../common/request-context.js";
import { ManualAssetsService, type LessonImageFile } from "../manual/manual-assets.service.js";
import { ManualService } from "../manual/manual.service.js";
import { PictureCache } from "./picture-cache.js";
import { isLargePhoto, mayHaveSmallerCopy, smallerPicture } from "./smaller-picture.js";

/** Whoever may read a text may see its pictures, by the rule that text is read by. */
@Injectable()
export class LessonImageService {
  private readonly pictures = new PictureCache();
  private readonly pending = new Map<string, {
    requested: Set<string>;
    files: Promise<Map<string, LessonImageFile>>;
  }>();
  /** Conversions run one after another, so a busy lesson cannot take the server's processors and memory. */
  private converting: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly learn: LearnService,
    private readonly manual: ManualService,
    private readonly explanations: ExplanationService,
    private readonly assets: ManualAssetsService,
  ) {}

  async file(identity: SupabaseIdentity, query: LessonImageQuery, assetId: string) {
    let file: LessonImageFile;
    try {
      file = await this.authorizedFile(identity, query, assetId, !query.staff && query.preview === "true");
    } catch (error) {
      if (!query.staff || !(error instanceof HttpException) || ![403, 404].includes(error.getStatus())) throw error;
      file = await this.authorizedFile(identity, query, assetId, true);
    }
    const smaller = mayHaveSmallerCopy(file);
    const version = isLargePhoto(file.mimeType, file.byteSize) ? "s3" : "s2";
    return {
      // Browsers holding the original from an earlier release ask again.
      etag: smaller ? `${file.sha256}-${version}` : file.sha256,
      read: () => this.pictures.get(file.sha256, async () => {
        const original = { bytes: await file.read(), mimeType: file.mimeType };
        if (!smaller) return original;
        const converted = this.converting.then(() => smallerPicture(original));
        this.converting = converted;
        return converted;
      }),
    };
  }

  /** The pictures a learner's view of a material shows, so the browser can fetch them before it is opened. */
  shown(identity: SupabaseIdentity, query: LessonImageQuery): Promise<string[]> {
    return this.visibleIds(identity, query, false);
  }

  private visibleIds(identity: SupabaseIdentity, query: LessonImageQuery, preview: boolean) {
    const { academyId, materialId, classId, submissionId } = query;
    if (query.kind === "exercise") return this.learn.exerciseImageIds(identity, { academyId, materialId, preview });
    if (query.kind === "explanation") return this.explanations.shownImageIds(identity, { academyId, materialId, classId, preview });
    return this.manual.shownImageIds(identity, { academyId, materialId, classId, submissionId, preview });
  }

  /** Collect requests only while the permission check is in flight. Later
   * requests always recheck access, even when the bytes are already cached. */
  private async authorizedFile(identity: SupabaseIdentity, query: LessonImageQuery, assetId: string, preview: boolean) {
    const key = JSON.stringify([identity.authUserId, identity.sessionId, currentViewRole(), query, preview]);
    let batch = this.pending.get(key);
    if (!batch) {
      const requested = new Set<string>();
      const files = this.visibleIds(identity, query, preview)
        .finally(() => this.pending.delete(key))
        .then(ids => {
          const visible = new Set(ids);
          const allowed = [...requested].filter(id => visible.has(id));
          return allowed.length ? this.assets.imageFiles(allowed) : new Map<string, LessonImageFile>();
        });
      batch = { requested, files };
      this.pending.set(key, batch);
    }
    batch.requested.add(assetId);
    const file = (await batch.files).get(assetId);
    if (!file) throw new NotFoundException();
    return file;
  }
}
