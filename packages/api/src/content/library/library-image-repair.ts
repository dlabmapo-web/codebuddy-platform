import { manualAssetsSchema } from "@cove/shared";
import sanitizeHtml from "sanitize-html";
import type { ManualAssetsService } from "../../manual/manual-assets.service.js";
import { lessonImageIds } from "../lesson-images.js";
import type { CourseImportPreviewSource } from "./course-import-preview.js";
import type { PreparedCopyMaterial, validateLibraryImport } from "./library-import-validation.js";

type Candidate = {
  materialId: string;
  revision: number;
  assets: NonNullable<PreparedCopyMaterial["manual"]>["assets"];
  missing: string[];
};

// Derive every ID from the validated source. A string that merely looks like an
// image in a comment, code sample or data attribute cannot grant file access.
export function imageRepairCandidates(
  source: CourseImportPreviewSource,
  { blockers, prepared, repairImages }: Awaited<ReturnType<typeof validateLibraryImport>>,
): Candidate[] {
  const targets = new Set(blockers.filter(b =>
    b.reason === "ASSET_UNREFERENCED" && b.field === "instructions",
  ).map(b => b.materialId));
  if (!targets.size || !repairImages.size) return [];

  const privateIds = new Set<string>();
  const candidates: Candidate[] = [];
  for (const module of source.modules) for (const lecture of module.lectures) for (const material of lecture.materials) {
    const row = material.manualMaterial;
    if (!row) continue;
    const config = prepared.get(material.id)?.manual;
    // An invalid definition could conceal private assets. Resolve that first.
    if (!config) return [];
    for (const asset of config.solutionAssets) privateIds.add(asset.assetId.toLowerCase());
    for (const id of lessonImageIds(config.modelAnswer, config.multipleChoice?.explanation, config.shortAnswer?.explanation))
      privateIds.add(id);
    if (material.type !== "WRITTEN_RESPONSE" || !targets.has(material.id)) continue;
    const { assets, description } = config;
    const attached = new Set(assets.map(a => a.assetId.toLowerCase()));
    const missing = lessonImageIds(description).filter(id => !attached.has(id));
    if (!missing.length || !missing.every(id => repairImages.has(id))) continue;
    if (!manualAssetsSchema.safeParse([...assets, ...missing.map(id => repairImages.get(id))]).success) continue;
    const actual = new Set<string>();
    sanitizeHtml(description, {
      allowedTags: ["img"], allowedAttributes: { img: ["src"] }, allowedSchemes: ["cove-asset"],
      exclusiveFilter(frame) {
        if (frame.tag === "img" && frame.attribs.src)
          actual.add(frame.attribs.src.toLowerCase());
        return false;
      },
    });
    if (missing.every(id => actual.has("cove-asset:" + id)))
      candidates.push({ materialId: material.id, revision: row.revision, assets, missing });
  }
  return candidates.filter(c => c.missing.every(id => !privateIds.has(id)));
}

// Storage I/O happens before the transaction. The caller rechecks the course
// and material revisions before writing. Never partially repair one activity.
export async function verifiedImagePatches(
  storage: ManualAssetsService,
  scope: { academyId: string; courseId: string },
  candidates: Candidate[],
) {
  const ids = [...new Set(candidates.flatMap(c => c.missing))];
  if (!ids.length) return [];
  const verified = await storage.verifiedCourseImages(ids, scope);
  return candidates.flatMap(({ materialId, revision, assets, missing }) => {
    if (!missing.every(id => verified.has(id))) return [];
    const merged = manualAssetsSchema.safeParse([...assets, ...missing.map(id => verified.get(id))]);
    return merged.success ? [{ materialId, revision, assets: merged.data }] : [];
  });
}
