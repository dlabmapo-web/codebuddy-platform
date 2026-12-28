import { assertPublishedPdfReferences } from "./pdf-reference.js";
import { recordLocalVisibility } from "../content/course-visibility.js";
import { videoIsMain } from "../videos/video-metadata.js";
import { assertMaterialNotInTrash, assertNotArchived } from "../content/archived-content.js";
import { moveMaterialToTrash } from "../content/material-trash.js";
import { isAssetRetained } from "../library-sync/asset-retention.js";
import { randomUUID } from "node:crypto";
import {
  Injectable,
  Optional,
  type OnModuleInit,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { Request } from "express";
import {
  pdfIsMain,
  type SavePdf,
  type PdfReadResult,
} from "@cove/shared";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma as PrismaValues, type Prisma } from "../generated/prisma/client.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { AuditService } from "../academies/audit.service.js";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AppException } from "../common/app-exception.js";
import { learningScopeFor } from "../classes/assigned-course-access.js";
import {
  bumpContentRevision,
  nextMaterialPosition,
} from "../content/content-positions.js";
import { PdfStorageService } from "./pdf-storage.service.js";
import { receivePdf, renderPdfOpening, safePdfFilename, validatePdf } from "./pdf-files.js";
import { convertPresentation, documentKind } from "./presentation-converter.js";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { withCurriculum } from "../learn/curriculum-read.js";

type Target = { academyId: string; courseId: string; lectureId: string };
export async function lockPdfAsset(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM pdf_assets WHERE id = ${id}::uuid FOR UPDATE`;
  const asset = await tx.pdfAsset.findUnique({ where: { id } });
  if (!asset || asset.state !== "READY")
    throw new AppException("PDF_UPLOAD_EXPIRED", 409);
  return asset;
}

/** Lock the course’s PDFs in one ordered read and return their current states. */
export async function readLockedPdfAssetStates(tx: Prisma.TransactionClient, ids: readonly string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await tx.$queryRaw<Array<{ id: string; state: string }>>`
    SELECT id, state::text AS state FROM pdf_assets
    WHERE id = ANY(${[...new Set(ids)]}::uuid[]) ORDER BY id FOR UPDATE`;
  return new Map(rows.map((row) => [row.id, row.state]));
}

@Injectable()
export class PdfDocumentService implements OnModuleInit, OnModuleDestroy {
  private activeUploads = 0;
  private timer?: ReturnType<typeof setInterval>;
  private sweeping = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AcademyAccessService,
    private readonly storage: PdfStorageService,
    private readonly audit: AuditService,
    @Optional() private readonly config?: ConfigService,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      void this.cleanup().catch(() => undefined);
    }, 3_600_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async author(
    identity: SupabaseIdentity,
    target: Target,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const actor = await this.access.requirePermission(
      identity.authUserId,
      target.academyId,
      "curriculum.manage",
    );
    const lecture = await tx.lecture.findFirst({
      where: {
        id: target.lectureId,
        courseModule: {
          courseId: target.courseId,
          course: { academyId: target.academyId },
        },
      },
    });
    if (!lecture) throw new AppException("PDF_NOT_AVAILABLE", 404);
    return actor;
  }
  async upload(
    identity: SupabaseIdentity,
    target: Target,
    filename: string,
    request: Request,
  ) {
    const actor = await this.author(identity, target);
    if (this.activeUploads >= 2) throw new AppException("PDF_BUSY", 429);
    this.activeUploads++;
    let file: Awaited<ReturnType<typeof receivePdf>> | undefined;
    try {
      file = await receivePdf(request);
      // A PowerPoint deck becomes a PDF here, once; readers only ever open
      // the PDF (QA-002). Anything that is neither still fails validation.
      const kind = await documentKind(file.path);
      if (kind === "ppt" || kind === "pptx") {
        const outputPath = join(dirname(file.path), "converted.pdf");
        await convertPresentation({ path: file.path, kind, outputPath }, this.config?.get<string>("PDF_CONVERTER_URL"));
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(outputPath)) hash.update(chunk as Buffer);
        file = { ...file, path: outputPath, byteSize: (await stat(outputPath)).size, checksumSha256: hash.digest("hex") };
        filename = filename.replace(/\.(pptx?|PPTX?)$/, "") + ".pdf";
      }
      const pageCount = await validatePdf(file.path);
      const id = randomUUID();
      const objectKey = `${target.academyId}/${target.courseId}/${id}.pdf`;
      // Persist before storage: failed/disconnected writes remain discoverable by cleanup.
      await this.prisma.pdfAsset.create({
        data: {
          id,
          objectKey,
          originalFilename: safePdfFilename(filename),
          byteSize: file.byteSize,
          checksumSha256: file.checksumSha256,
          pageCount,
          uploaderUserId: actor.userId,
          ...target,
        },
      });
      // The optional rendering has its own process budget. Keep the upload
      // file alive until both readers have finished, even on a storage error.
      const [uploaded, page] = await Promise.allSettled([
        this.storage.upload(objectKey, file.path, file.byteSize),
        renderPdfOpening(file.path),
      ]);
      if (uploaded.status === "rejected") throw uploaded.reason;
      const opening = page.status === "fulfilled" ? page.value : undefined;
      await this.prisma.pdfAsset.update({
        where: { id },
        data: { state: "READY", ...(opening && { firstPage: { create: opening } }) },
      });
      return {
        assetId: id,
        originalFilename: safePdfFilename(filename),
        pageCount,
        byteSize: file.byteSize,
      };
    } finally {
      try {
        await file?.dispose();
      } finally {
        this.activeUploads--;
      }
    }
  }
  async save(identity: SupabaseIdentity, input: SavePdf) {
    const actor = await this.author(identity, input);
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM courses WHERE id = ${input.courseId}::uuid FOR UPDATE`;
        const lecture = await tx.lecture.findFirst({
          where: {
            id: input.lectureId,
            courseModule: {
              courseId: input.courseId,
              course: { academyId: input.academyId },
            },
          },
        });
        if (!lecture) throw new AppException("PDF_NOT_AVAILABLE", 404);
        if (input.materialId) await assertMaterialNotInTrash(tx, input.courseId, input.materialId);
        else await assertNotArchived(tx, input.courseId, { lectureIds: [input.lectureId] });
        if (input.materialId && input.placement === "MAIN") {
          const references = await tx.programmingExercise.count({ where: { referencePdfMaterialId: input.materialId } });
          if (references) throw new AppException("PDF_REFERENCE_IN_USE", 409);
        }
        let assetId = input.assetId;
        let revision = 1;
        if (input.materialId) {
          const current = await tx.material.findFirst({
            where: {
              id: input.materialId,
              lectureId: input.lectureId,
              type: "PDF_DOCUMENT",
            },
            include: { pdfDocument: true },
          });
          if (!current?.pdfDocument)
            throw new AppException("PDF_NOT_AVAILABLE", 404);
          if (current.pdfDocument.revision !== input.revision)
            throw new AppException("PDF_EDIT_STALE", 409);
          revision = current.pdfDocument.revision + 1;
          assetId ??= current.pdfDocument.assetId;
        }
        if (!assetId) throw new AppException("PDF_INVALID");
        if (input.assetId) {
          const asset = await lockPdfAsset(tx, assetId);
          if (
            asset.uploaderUserId !== actor.userId ||
            asset.academyId !== input.academyId ||
            asset.courseId !== input.courseId ||
            asset.lectureId !== input.lectureId ||
            asset.consumedAt ||
            Date.now() - asset.createdAt.getTime() > 3_600_000
          )
            throw new AppException("PDF_UPLOAD_EXPIRED", 409);
          await tx.pdfAsset.update({
            where: { id: assetId },
            data: { consumedAt: new Date() },
          });
        }
        const materialId = input.materialId ?? randomUUID();
        if (input.materialId) {
          await tx.material.update({
            where: { id: materialId },
            data: { title: input.title },
          });
          await tx.pdfDocument.update({
            where: { materialId },
            data: { assetId, placement: input.placement, revision },
          });
        } else {
          await tx.material.create({
            data: {
              id: materialId,
              lectureId: input.lectureId,
              title: input.title,
              type: "PDF_DOCUMENT",
              // Visible by default; students only see a PDF once it is ready.
              isVisible: true,
              isRequired: false,
              position: await nextMaterialPosition(tx, input.lectureId),
              pdfDocument: { create: { assetId, placement: input.placement } },
            },
          });
        }
        await bumpContentRevision(tx, input.courseId);
        await this.audit.write(tx, {
          actorUserId: actor.userId,
          academyId: input.academyId,
          action: input.materialId
            ? "content.pdf.updated"
            : "content.pdf.created",
          targetType: "Material",
          targetId: materialId,
          after: {
            title: input.title,
            placement: input.placement,
            assetId,
            revision,
          },
        });
        return { materialId };
      },
      { timeout: 30_000 },
    );
  }
  async mutate(
    identity: SupabaseIdentity,
    target: Target & { materialId: string },
    visible?: boolean,
  ) {
    const actor = await this.author(identity, target);
    await this.prisma.$transaction(
      async (tx) => {
        if (visible === undefined) {
          await moveMaterialToTrash(tx, { ...target, actorUserId: actor.userId, type: "PDF_DOCUMENT" }, this.audit);
          return;
        }
        await tx.$queryRaw`SELECT id FROM courses WHERE id = ${target.courseId}::uuid FOR UPDATE`;
        const material = await tx.material.findFirst({
          where: {
            id: target.materialId,
            lectureId: target.lectureId,
            type: "PDF_DOCUMENT",
          },
        });
        if (!material) throw new AppException("PDF_NOT_AVAILABLE", 404);
        if (visible === true) await assertNotArchived(tx, target.courseId, { materialIds: [material.id] });
        await recordLocalVisibility(tx, target.courseId, [material.id], visible);
        await tx.material.update({ where: { id: material.id }, data: { isVisible: visible } });
        await assertPublishedPdfReferences(tx, target.courseId);
        await this.audit.write(tx, {
          actorUserId: actor.userId,
          academyId: target.academyId,
          action: "content.pdf.visibility",
          targetType: "Material",
          targetId: material.id,
          after: { isVisible: visible ?? false },
        });
      },
      { timeout: 30_000 },
    );
    return { ok: true };
  }
  async read(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      materialId: string;
      preview?: boolean;
      download?: boolean;
      exerciseMaterialId?: string;
    },
  ): Promise<PdfReadResult> {
    const actor = await this.access.requirePermission(
      identity.authUserId,
      input.academyId,
      input.preview ? "curriculum.review" : "curriculum.read",
    );
    const scope = learningScopeFor(input.academyId, actor);
    const where: Prisma.MaterialWhereInput = input.preview
      ? {
          lecture: { courseModule: { course: { academyId: input.academyId } } },
        }
      : {
          AND: [
            scope.material,
            {
              isVisible: true,
              lecture: {
                isVisible: true,
                courseModule: {
                  isVisible: true,
                  course: { academyId: input.academyId, isVisible: true },
                },
              },
            },
          ],
        };
    // Both materials must be accessible within the same course. Express the
    // two predicates on one course row so different lectures are allowed.
    const contains = (target: Prisma.MaterialWhereInput): Prisma.CourseWhereInput => ({
      modules: { some: { lectures: { some: { materials: { some: { AND: [where, target] } } } } } },
    });
    const conditions = [contains({
      id: input.materialId,
      type: "PDF_DOCUMENT",
      pdfDocument: { asset: { state: "READY" }, ...(input.exerciseMaterialId ? { placement: { not: "MAIN" } } : {}) },
    })];
    if (input.exerciseMaterialId) conditions.push(contains({
      id: input.exerciseMaterialId,
      type: "PROGRAMMING_EXERCISE",
      programmingExercise: { referencePdfMaterialId: input.materialId, quiz: { equals: PrismaValues.DbNull } },
    }));
    const course = await this.prisma.course.findFirst({
      where: { academyId: input.academyId, AND: conditions },
      select: { id: true, title: true },
    });
    if (!course) throw new AppException("PDF_NOT_AVAILABLE", 404);

    // One narrow projection after the access check. Recheck the course and
    // asset state in case the document moved while this request was running.
    const [document, outline] = await Promise.all([
      this.readSignedDocument(input, course.id),
      input.exerciseMaterialId ? null : withCurriculum(this.prisma, course),
    ]);
    const materials: PdfReadResult["materials"] = [];
    for (const module of outline?.modules ?? [])
      for (const lecture of module.lectures)
        for (const row of lecture.materials) {
          if (
            row.type === "EXPLANATION" || row.programmingExercise || row.manualMaterial || videoIsMain(row.videoLesson) ||
            (row.pdfDocument?.asset.state === "READY" &&
              pdfIsMain(row.pdfDocument.placement))
          )
            materials.push({
              materialId: row.id,
              title: row.title,
              type: row.type,
              position: row.position,
              lectureId: lecture.id,
            });
        }
    return {
      ...document,
      course,
      materials,
    };
  }

  private async readSignedDocument(input: { materialId: string; download?: boolean; exerciseMaterialId?: string }, courseId: string) {
    type Row = PdfReadResult["pdf"] & { title: string; lectureId: string; lectureTitle: string; objectKey: string; webp: Uint8Array | null; layout: PdfReadResult["openingPages"] | null };
    const [row] = await this.prisma.$queryRaw<Row[]>`
      SELECT m.title, l.id AS "lectureId", l.title AS "lectureTitle", d.placement, d.revision,
             a.object_key AS "objectKey", a.original_filename AS "originalFilename",
             a.byte_size AS "byteSize", a.page_count AS "pageCount", p.webp, p.layout
      FROM pdf_documents d
      JOIN pdf_assets a ON a.id = d.asset_id AND a.state = 'READY'
      LEFT JOIN pdf_first_pages p ON p.asset_id = a.id AND ${!input.download}
      JOIN materials m ON m.id = d.material_id
      JOIN lectures l ON l.id = m.lecture_id
      JOIN course_modules cm ON cm.id = l.course_module_id
      WHERE d.material_id = ${input.materialId}::uuid AND cm.course_id = ${courseId}::uuid
    `;
    if (!row || (input.exerciseMaterialId && row.placement === "MAIN"))
      throw new AppException("PDF_NOT_AVAILABLE", 404);
    const { title, lectureId, lectureTitle, objectKey, webp, layout, ...pdf } = row;
    return {
      materialId: input.materialId, title, pdf,
      ...(webp && { firstPageWebp: Buffer.from(webp).toString("base64") }),
      ...(layout && { openingPages: layout }),
      lecture: { id: lectureId, title: lectureTitle },
      url: await this.storage.sign(objectKey, input.download ? pdf.originalFilename : undefined),
    };
  }

  async cleanup() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const candidates = await this.prisma.pdfAsset.findMany({
        where: {
          OR: [
            { state: "DELETING" },
            {
              state: { in: ["PENDING", "READY"] },
              createdAt: { lt: new Date(Date.now() - 86_400_000) },
              documents: { none: {} },
            },
          ],
        },
        take: 100,
      });
      const removed: string[] = [];
      for (const candidate of candidates) {
        const claimed = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM pdf_assets WHERE id = ${candidate.id}::uuid FOR UPDATE`;
          const row = await tx.pdfAsset.findUnique({
            where: { id: candidate.id },
            include: { _count: { select: { documents: true } } },
          });
          if (!row || row._count.documents > 0 || row.state === "DELETED")
            return false;
          // A library release (or a sync base/conflict) may be the only thing
          // still referring to it. Keep it readable rather than half-deleted.
          if (await isAssetRetained(tx, "PDF", row.id)) {
            if (row.state === "DELETING")
              await tx.pdfAsset.update({ where: { id: row.id }, data: { state: "READY" } });
            return false;
          }
          await tx.pdfAsset.update({
            where: { id: row.id },
            data: { state: "DELETING" },
          });
          return true;
        });
        if (claimed && (await this.storage.remove(candidate.objectKey))) removed.push(candidate.id);
      }
      // Assets are soft-deleted, so the foreign key cascade alone is insufficient.
      if (removed.length) await this.prisma.$transaction([
        this.prisma.pdfAsset.updateMany({ where: { id: { in: removed }, state: "DELETING" }, data: { state: "DELETED" } }),
        this.prisma.pdfFirstPage.deleteMany({ where: { assetId: { in: removed }, asset: { state: "DELETED" } } }),
      ]);
    } finally {
      this.sweeping = false;
    }
  }
}
