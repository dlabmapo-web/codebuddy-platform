import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../generated/prisma/client.js';
import { validatePdfReference } from './pdf-reference.js';

const url = process.env.COVE_INTEGRATION_DATABASE_URL;
describe.skipIf(!url)('PDF reference database integrity', () => {
  const courseId = randomUUID(), moduleId = randomUUID(), lectureId = randomUUID();
  const otherLectureId = randomUUID(), assetId = randomUUID(), pdfId = randomUUID(), exerciseId = randomUUID();
  const academyId = randomUUID(), organizationId = randomUUID(), authorId = randomUUID();
  let prisma: PrismaClient;
  beforeAll(async () => {
    if (!['localhost', '127.0.0.1'].includes(new URL(url!).hostname)) throw new Error('Disposable local PostgreSQL required');
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url! }) });
    const name = 'PDF reference', slug = 'pdf-' + academyId;
    await Promise.all([
      prisma.organization.create({ data: { id: organizationId, name, slug } }),
      prisma.user.create({ data: { id: authorId, authUserId: randomUUID(), displayName: 'Author', status: 'ACTIVE' } }),
    ]);
    await prisma.academy.create({ data: { id: academyId, organizationId, name, slug } });
    await prisma.course.create({ data: { id: courseId, academyId, title: 'PDF reference integration ' + courseId, createdByUserId: authorId, isVisible: true,
      modules: { create: { id: moduleId, title: 'Chapter', externalKey: 'chapter', position: 1, isVisible: true,
        lectures: { create: [{ id: lectureId, title: 'Lecture', externalKey: 'lecture', position: 1, isVisible: true },
          { id: otherLectureId, title: 'Other', externalKey: 'other', position: 2, isVisible: true }] } } } } });
    await prisma.pdfAsset.create({ data: { id: assetId, academyId, courseId, lectureId, objectKey: 'integration/' + assetId,
      originalFilename: 'reference.pdf', byteSize: 123, pageCount: 3, checksumSha256: 'fixture', uploaderUserId: authorId, state: 'READY' } });
    await prisma.material.create({ data: { id: pdfId, lectureId, title: 'Theory', position: 2, type: 'PDF_DOCUMENT', isVisible: true,
      pdfDocument: { create: { assetId, placement: 'BOTH' } } } });
    await prisma.material.create({ data: { id: exerciseId, lectureId, title: 'Practice', position: 1, type: 'PROGRAMMING_EXERCISE', isVisible: true,
      programmingExercise: { create: { externalKey: 'practice', difficulty: 'EASY', referencePdfMaterialId: pdfId } } } });
  }, 30_000);
  afterAll(async () => {
    if (!prisma) return;
    try {
      await prisma.$transaction([
        prisma.programmingExercise.updateMany({ where: { materialId: exerciseId }, data: { referencePdfMaterialId: null } }),
        prisma.course.deleteMany({ where: { id: courseId } }),
        prisma.pdfAsset.deleteMany({ where: { id: assetId } }),
        prisma.academy.deleteMany({ where: { id: academyId } }),
        prisma.organization.deleteMany({ where: { id: organizationId } }),
        prisma.user.deleteMany({ where: { id: authorId } }),
      ]);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('accepts a same-lecture supplementary reference', async () => {
    await prisma.$transaction(tx => validatePdfReference(tx, { academyId, courseId, lectureId }, pdfId, true));
  });
  it('supports a reference in another lecture of the same course', async () => {
    await prisma.$transaction(tx => validatePdfReference(tx, { academyId, courseId, lectureId: otherLectureId }, pdfId, true));
  });
  it('refuses a cross-course, cross-academy, or missing document', async () => {
    await expect(prisma.$transaction(tx => validatePdfReference(tx, { academyId, courseId: randomUUID(), lectureId }, pdfId))).rejects.toMatchObject({ code: 'PDF_REFERENCE_INVALID' });
    await expect(prisma.$transaction(tx => validatePdfReference(tx, { academyId: randomUUID(), courseId, lectureId }, pdfId))).rejects.toMatchObject({ code: 'PDF_REFERENCE_INVALID' });
    await expect(prisma.$transaction(tx => validatePdfReference(tx, { academyId, courseId, lectureId }, randomUUID()))).rejects.toMatchObject({ code: 'PDF_REFERENCE_INVALID' });
  });
  it('restricts deleting a referenced PDF at the database boundary', async () => {
    await expect(prisma.material.delete({ where: { id: pdfId } })).rejects.toMatchObject({ code: 'P2003' });
    expect(await prisma.pdfDocument.count({ where: { materialId: pdfId } })).toBe(1);
  });
  it('preserves an existing link on an unrelated update and allows explicit detach', async () => {
    const changed = await prisma.programmingExercise.update({ where: { materialId: exerciseId }, data: { description: 'Updated statement' } });
    expect(changed.referencePdfMaterialId).toBe(pdfId);
    expect(changed.gradingRevision).toBe(1);
    await prisma.programmingExercise.update({ where: { materialId: exerciseId }, data: { referencePdfMaterialId: null } });
    await prisma.material.delete({ where: { id: pdfId } });
  });
});
