import type { Prisma } from "../generated/prisma/client.js";
import { AppException } from "../common/app-exception.js";
import { assertNotArchived } from "../content/archived-content.js";

/** Caller holds the course lock; links never grant access to their target. */
export async function validatePdfReference(
  tx: Prisma.TransactionClient,
  input: { academyId: string; courseId: string; lectureId: string; quiz?: unknown },
  referenceId: string | null | undefined,
  publishing = false,
) {
  if (!referenceId) return;
  if (input.quiz) throw new AppException("PDF_REFERENCE_INVALID", 400);
  const pdf = await tx.pdfDocument.findFirst({
    where: {
      materialId: referenceId,
      placement: { in: ["BOTH", "SUPPLEMENTARY"] },
      asset: { state: "READY" },
      material: { lecture: { courseModule: {
        courseId: input.courseId, course: { academyId: input.academyId },
      } } },
    },
    include: { material: { include: { lecture: { include: { courseModule: true } } } } },
  });
  if (!pdf) throw new AppException("PDF_REFERENCE_INVALID", 400);
  await assertNotArchived(tx, input.courseId, { materialIds: [referenceId] });
  if (publishing && (!pdf.material.isVisible || !pdf.material.lecture.isVisible || !pdf.material.lecture.courseModule.isVisible))
    throw new AppException("PDF_REFERENCE_NOT_READY", 409);
}

/** Safe student metadata. The delivery endpoint reauthorizes before signing. */
export function referencePdfMetadata(pdf: {
  materialId: string; revision: number; placement: string;
  material: { title: string; isVisible: boolean; lecture: {
    isVisible: boolean; courseModule: { courseId: string; isVisible: boolean };
  } };
  asset: { state: string; originalFilename: string; byteSize: number; pageCount: number };
} | null | undefined, courseId: string) {
  if (!pdf || !pdf.material.isVisible || !pdf.material.lecture.isVisible ||
      !pdf.material.lecture.courseModule.isVisible || pdf.material.lecture.courseModule.courseId !== courseId ||
      pdf.placement === "MAIN" || pdf.asset.state !== "READY") return null;
  return { materialId: pdf.materialId, title: pdf.material.title, revision: pdf.revision,
    originalFilename: pdf.asset.originalFilename, byteSize: pdf.asset.byteSize, pageCount: pdf.asset.pageCount };
}

/** Detach deleted exercises, but never lose a surviving exercise's instructions. */
export async function detachSubtreePdfReferences(tx: Prisma.TransactionClient, where: Prisma.MaterialWhereInput) {
  const external = await tx.programmingExercise.count({ where: {
    referencePdf: { material: where }, NOT: { material: where },
  } });
  if (external) throw new AppException("PDF_REFERENCE_IN_USE", 409);
  await tx.programmingExercise.updateMany({ where: { material: where, referencePdfMaterialId: { not: null } }, data: { referencePdfMaterialId: null } });
}

/** Check after an ancestor publication, inside the same transaction (rollback on failure). */
export async function assertPublishedPdfReferences(tx: Prisma.TransactionClient, courseId: string) {
  // Check the final tree in one statement, including local exercises whose
  // reference crosses a module boundary. Return only the first blocked path.
  const [invalid] = await tx.$queryRaw<Array<{ source: string; target: string }>>`
    SELECT concat_ws(' › ', cm.title, l.title, m.title) AS source,
           CASE WHEN pm.course_id=cm.course_id THEN concat_ws(' › ', pm.title, pl.title, p.title) ELSE 'PDF' END AS target
    FROM course_modules cm JOIN lectures l ON l.course_module_id=cm.id
    JOIN materials m ON m.lecture_id=l.id JOIN programming_exercises e ON e.material_id=m.id
    LEFT JOIN pdf_documents d ON d.material_id=e.reference_pdf_material_id
    LEFT JOIN pdf_assets a ON a.id=d.asset_id LEFT JOIN materials p ON p.id=d.material_id
    LEFT JOIN lectures pl ON pl.id=p.lecture_id LEFT JOIN course_modules pm ON pm.id=pl.course_module_id
    WHERE cm.course_id=${courseId}::uuid AND cm.is_visible AND l.is_visible AND m.is_visible
      AND e.reference_pdf_material_id IS NOT NULL
      AND (pm.course_id IS DISTINCT FROM ${courseId}::uuid OR NOT pm.is_visible OR NOT pl.is_visible
        OR NOT p.is_visible OR d.placement='MAIN' OR a.state IS DISTINCT FROM 'READY')
    LIMIT 1`;
  if (invalid) throw new AppException("PDF_REFERENCE_NOT_READY", 409, undefined, invalid);
}
