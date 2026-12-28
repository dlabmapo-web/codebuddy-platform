import { writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConfigService } from '@nestjs/config';
import type { ApiEnvironment } from '../config/env.schema.js';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { arduinoProject, learnExerciseBootstrapSchema, starterBundleFor } from '@cove/shared';
import { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../database/prisma.service.js';
import type { SupabaseIdentity } from '../auth/auth.types.js';
import { AcademyAccessService } from '../authorization/academy-access.service.js';
import { SupportGrantResolver } from '../authorization/support-grant.resolver.js';
import { SubmissionService } from './submission.service.js';
import { StaffPracticeService } from './staff-practice.service.js';
import { LearningClassContextService } from './learning-class-context.service.js';
import { CurriculumOutlineService } from './curriculum-outline.service.js';
import { LearnService } from './learn.service.js';
import { ManualService } from '../manual/manual.service.js';
import { ManualAssetsService } from '../manual/manual-assets.service.js';
import { ExplanationService } from '../explanations/explanation.service.js';
import { LessonImageService } from '../lesson-images/lesson-image.service.js';
import { PdfDocumentService } from '../documents/pdf-document.service.js';
import { AuditService } from '../academies/audit.service.js';
import { readSubmissionAdmission } from './submission-admission-read.js';

const url = process.env.COVE_INTEGRATION_DATABASE_URL;
describe.skipIf(!url)('material loading on disposable PostgreSQL', () => {
  const academyId=randomUUID(), courseId=randomUUID(), lectureId=randomUUID(), classId=randomUUID(), materialId=randomUUID(), pdfId=randomUUID();
  const people=Object.fromEntries(['student','teacher','lead','manager'].map(name=>[name,{id:randomUUID(),auth:randomUUID(),membership:randomUUID()}]));
  const client=()=>new PrismaClient({adapter:new PrismaPg({connectionString:url!}),log:[{emit:'event',level:'query'}]});
  let db:ReturnType<typeof client>, learn:LearnService, count=0, selects=0;
  let queryCounts: Record<string,number> = {};
  let documents: PdfDocumentService;
  const storage = {
    sign: vi.fn().mockResolvedValue('signed'),
    upload: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(true),
  };
  const identity=(name:string)=>({authUserId:people[name]!.auth} as SupabaseIdentity);
  const input={academyId,materialId,classId};
  beforeAll(async()=>{
    if(!['localhost','127.0.0.1'].includes(new URL(url!).hostname)) throw new Error('Disposable local PostgreSQL required');
    db=client(); db.$on('query',event=>{count++;if(/^\s*(SELECT|WITH)\b/i.test(event.query)) selects++;});
    const org=await db.organization.create({data:{name:'Material reliability',slug:`reliability-${academyId}`}});
    await db.academy.create({data:{id:academyId,organizationId:org.id,name:'Material reliability',slug:`reliability-${academyId}`}});
    await db.user.createMany({data:Object.entries(people).map(([name,p])=>({id:p.id,authUserId:p.auth,displayName:name,status:'ACTIVE' as const}))});
    await db.academyMembership.createMany({data:Object.entries(people).map(([name,p])=>({id:p.membership,userId:p.id,academyId,status:'ACTIVE' as const,role:name==='student'?'STUDENT' as const:name==='manager'?'MANAGER' as const:name==='lead'?'TEAM_LEAD' as const:'TEACHER' as const}))});
    await db.course.create({data:{id:courseId,academyId,createdByUserId:people.manager!.id,title:'PDF coding',isVisible:true,modules:{create:{externalKey:randomUUID(),title:'Module',position:1,isVisible:true,lectures:{create:{id:lectureId,externalKey:randomUUID(),title:'Lecture',position:1,isVisible:true}}}}}});
    await db.material.createMany({data:[{id:materialId,lectureId,title:'Addition',type:'PROGRAMMING_EXERCISE',position:1,isVisible:true},{id:pdfId,lectureId,title:'Reference PDF — 한글 제목',type:'PDF_DOCUMENT',position:2,isVisible:true}]});
    const asset=await db.pdfAsset.create({data:{objectKey:randomUUID(),originalFilename:'notes.pdf',byteSize:880,checksumSha256:'0'.repeat(64),pageCount:2,uploaderUserId:people.manager!.id,academyId,courseId,lectureId,state:'READY'}});
    await db.pdfDocument.create({data:{materialId:pdfId,assetId:asset.id,placement:'BOTH'}});
    await db.pdfFirstPage.create({ data: {
      assetId: asset.id, webp: new Uint8Array([1, 2, 3]), layout: [{ width: 612, height: 792, text: [] }],
    } });
    await db.programmingExercise.create({data:{materialId,externalKey:randomUUID(),difficulty:'EASY',description:'Add numbers',starterCode:'# student draft',solutionCode:'PRIVATE SOLUTION',referencePdfMaterialId:pdfId,testCases:{createMany:{data:[{position:1,input:'2 3',expectedOutput:'5',visibility:'SAMPLE'},{position:2,input:'secret',expectedOutput:'PRIVATE EXPECTED',visibility:'HIDDEN'}]}}}});
    await db.class.create({data:{id:classId,academyId,name:'Class',createdByUserId:people.manager!.id,teacherMembershipId:people.teacher!.membership,courseAssignments:{create:{courseId,assignedByUserId:people.manager!.id}},enrollments:{create:{membershipId:people.student!.membership,enrolledByUserId:people.manager!.id}}}});
    const prisma=db as unknown as PrismaService, access=new AcademyAccessService(prisma,new SupportGrantResolver(prisma));
    const classes=new LearningClassContextService(prisma), config=new ConfigService<ApiEnvironment,true>({SUBMISSION_RATE_LIMIT:10000});
    const queue={consumeSubmissionToken:vi.fn().mockResolvedValue(true)} as never;
    documents = new PdfDocumentService(prisma, access, storage as never, new AuditService());
    learn=new LearnService(prisma,{} as never,access,new CurriculumOutlineService(prisma),new SubmissionService(prisma,access,config,classes,queue),classes,new StaffPracticeService(prisma,access,new ConfigService({SUBMISSION_RATE_LIMIT:10000}),queue));
  },30000);
  afterAll(async()=>{if(process.env.COVE_MATERIAL_LOADING_COUNTS_PATH) await writeFile(process.env.COVE_MATERIAL_LOADING_COUNTS_PATH,JSON.stringify(queryCounts,null,2)+'\n');await db?.$disconnect();});
  it.each(['student','teacher','lead','manager'])('returns a contract-valid PDF exercise for %s',async role=>{
    const result=await learn.getExerciseBootstrap(identity(role),input);
    expect(learnExerciseBootstrapSchema.safeParse(result).success).toBe(true);
    expect(result.workspace.exercise.referencePdf).toEqual({title:'Reference PDF — 한글 제목',materialId:pdfId,pageCount:2,revision:1,originalFilename:'notes.pdf',byteSize:880});
    const serialized=JSON.stringify(result);
    expect(serialized).not.toContain('PRIVATE SOLUTION'); expect(serialized).not.toContain('PRIVATE EXPECTED');
  });
  it('keeps query counts fixed when the curriculum grows',async()=>{
    count=selects=0; await readSubmissionAdmission(db,materialId,academyId,{workspace:true}); const admission=count;
    const admissionSelects=selects;
    count=selects=0; await learn.getExerciseBootstrap(identity('student'),input); const small=count, smallSelects=selects;
    await db.material.createMany({data:Array.from({length:100},(_,i)=>({lectureId,title:`Extra ${i}`,position:i+3,type:'EXPLANATION' as const,isVisible:true}))});
    count=selects=0; await learn.getExerciseBootstrap(identity('student'),input); const large=count,largeSelects=selects;
    await db.programmingExercise.update({where:{materialId},data:{referencePdfMaterialId:null}});
    count=selects=0; const plain=await learn.getExerciseBootstrap(identity('student'),input); const noReference=count,noReferenceSelects=selects;
    expect(plain.workspace.exercise.referencePdf).toBeNull();
    await db.programmingExercise.update({where:{materialId},data:{referencePdfMaterialId:pdfId}});
    queryCounts={admission,admissionSelects,bootstrapSmall:small,smallSelects,bootstrapLarge:large,largeSelects,noReference,noReferenceSelects};
    expect(admission).toBe(1); expect(large).toBe(small); expect(large).toBeLessThanOrEqual(20);
    expect(noReference).toBe(large);
  });
  it('loads an Arduino sketch with its PDF in the same statement budget as an ordinary sketch', async () => {
    const courseId = randomUUID(), lectureId = randomUUID(), materialId = randomUUID(), pdfId = randomUUID();
    const author = people.manager!.id;
    const project = arduinoProject('void setup() {}\nvoid loop() { delay(200); }');
    await db.course.create({ data: {
      id: courseId, academyId, createdByUserId: author, title: 'Arduino', language: 'ARDUINO', isVisible: true,
      modules: { create: { title: 'Boards', position: 1, externalKey: 'm', isVisible: true,
        lectures: { create: { id: lectureId, title: 'Blink', position: 1, externalKey: 'l', isVisible: true } } } },
    } });
    await db.classCourse.create({ data: { classId, courseId, assignedByUserId: author } });
    const asset = await db.pdfAsset.create({ data: {
      academyId, courseId, lectureId, uploaderUserId: author, state: 'READY', objectKey: randomUUID(),
      originalFilename: 'wiring.pdf', byteSize: 880, checksumSha256: '0'.repeat(64), pageCount: 2,
    } });
    await db.material.create({ data: { id: pdfId, lectureId, title: 'Wiring', type: 'PDF_DOCUMENT', isVisible: true,
      position: 1, pdfDocument: { create: { assetId: asset.id, placement: 'SUPPLEMENTARY' } } } });
    await db.material.create({ data: { id: materialId, lectureId, title: 'Blink', type: 'PROGRAMMING_EXERCISE', isVisible: true,
      position: 2, programmingExercise: { create: { externalKey: 'blink', difficulty: 'EASY', language: 'ARDUINO',
        submissionPolicy: 'PRACTICE_ONLY', sourceProject: project, starterCode: starterBundleFor(project) } } } });
    const open = () => learn.getExerciseBootstrap(identity('student'), { academyId, materialId, classId });
    count = 0;
    await open();
    const plain = count;
    await db.programmingExercise.update({ where: { materialId }, data: { referencePdfMaterialId: pdfId } });
    count = 0;
    const linked = learnExerciseBootstrapSchema.parse(await open());
    queryCounts.arduinoWithPdf = count;
    expect(count).toBe(plain);
    expect(linked.workspace.exercise).toMatchObject({ language: 'ARDUINO', submissionPolicy: 'PRACTICE_ONLY',
      referencePdf: { materialId: pdfId, pageCount: 2 }, project: { files: [{ path: 'sketch.ino', readOnly: false }] } });
    count = 0;
    await documents.read(identity('student'), { academyId, materialId: pdfId, exerciseMaterialId: materialId });
    queryCounts.arduinoAttachedPdf = count;
    expect(count).toBe(3);
  });
  it('checks and signs a standalone or attached PDF with a fixed read budget', async () => {
    storage.sign.mockClear();
    const target = { academyId, materialId: pdfId };
    count = 0;
    const page = await documents.read(identity('student'), target);
    queryCounts.pdf = count;
    count = 0;
    const reference = await documents.read(identity('student'), { ...target, exerciseMaterialId: materialId });
    queryCounts.attachedPdf = count;
    expect(page.firstPageWebp).toBe('AQID');
    expect(page.openingPages).toEqual([{ width: 612, height: 792, text: [] }]);
    expect(page.pdf).not.toHaveProperty('webp');
    expect(page.pdf).not.toHaveProperty('layout');
    expect(page.materials.slice(0, 2).map(item => item.materialId)).toEqual([materialId, pdfId]);
    expect(reference).toEqual({ ...page, materials: [] });
    expect(reference).toMatchObject({ url: 'signed', course: { id: courseId }, lecture: { id: lectureId }, pdf: { pageCount: 2 } });
    await expect(documents.read(identity('student'), { ...target, exerciseMaterialId: randomUUID() })).rejects.toMatchObject({ status: 404 });
    expect(storage.sign).toHaveBeenCalledTimes(2);
    expect(queryCounts.pdf).toBe(4);
    expect(queryCounts.attachedPdf).toBe(3);
    const download = await documents.read(identity('student'), { ...target, download: true });
    expect(download.firstPageWebp).toBeUndefined();
    expect(download.openingPages).toBeUndefined();
  });
  it('prepares the first page on upload and removes it with an unused PDF', async () => {
    const request = Object.assign(createReadStream('../../e2e/fixtures/lecture-material.pdf'), { headers: {} });
    const { assetId } = await documents.upload(identity('manager'), { academyId, courseId, lectureId },
      'lesson.pdf', request as unknown as Request);
    const where = { assetId };
    const page = await db.pdfFirstPage.findUniqueOrThrow({ where });
    expect(Buffer.from(page.webp).toString('ascii', 8, 12)).toBe('WEBP');
    expect(page.layout).toHaveLength(2);
    await db.pdfAsset.update({ where: { id: assetId }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    await documents.cleanup();
    expect(await db.pdfFirstPage.findUnique({ where })).toBeNull();
    expect((await db.pdfAsset.findUniqueOrThrow({ where: { id: assetId } })).state).toBe('DELETED');
  }, 30_000);
  it('retains historical code, draft ownership and metadata for saved attempts',async()=>{
    const saved=await db.submission.create({data:{userId:people.student!.id,materialId,sourceMaterialId:materialId,courseId,classId,gradingRevision:1,engineVersion:'pyodide-0.27.5',language:'PYTHON',timeLimitMs:2000,memoryLimitMb:128,code:'print("SAVED ATTEMPT")',status:'PASSED',totalCount:1,passedCount:1,score:100,problemTitle:'Addition',courseTitle:'PDF coding',moduleTitle:'Module',lectureTitle:'Lecture',modulePosition:1,lecturePosition:1,problemPosition:1}});
    await db.exerciseDraft.create({data:{userId:people.student!.id,materialId,sourceMaterialId:materialId,courseId,code:'print("MY DRAFT")'}});
    const result=await learn.getExerciseBootstrap(identity('student'),{...input,submissionId:saved.id});
    expect(learnExerciseBootstrapSchema.safeParse(result).success).toBe(true);
    expect(JSON.stringify(result.selectedSubmission)).toContain('SAVED ATTEMPT');
    expect(JSON.stringify(result.workspace.draft)).toContain('MY DRAFT');
    expect(result.workspace.exercise.referencePdf?.title).toBe('Reference PDF — 한글 제목');
  });
  it.each(['PRACTICE_ONLY','MANUAL_REVIEW','AUTOMATIC'] as const)('preserves reference metadata with %s admission',async submissionPolicy=>{
    await db.programmingExercise.update({where:{materialId},data:{submissionPolicy}});
    const result=await learn.getExerciseBootstrap(identity('student'),input);
    expect(learnExerciseBootstrapSchema.safeParse(result).success).toBe(true);
    expect(result.workspace.exercise.referencePdf?.materialId).toBe(pdfId);
    const admission=await readSubmissionAdmission(db,materialId,academyId);
    expect(admission?.programmingExercise?.testCases.length).toBe(submissionPolicy==='AUTOMATIC'?2:0);
    await db.programmingExercise.update({where:{materialId},data:{submissionPolicy:'AUTOMATIC'}});
  });
  it('accepts another lecture in the same course but never a foreign course reference',async()=>{
    const otherLecture=await db.lecture.create({data:{courseModuleId:(await db.lecture.findUniqueOrThrow({where:{id:lectureId},select:{courseModuleId:true}})).courseModuleId,title:'Notes',externalKey:randomUUID(),position:2,isVisible:true}});
    await db.material.update({where:{id:pdfId},data:{lectureId:otherLecture.id}});
    expect((await learn.getExerciseBootstrap(identity('student'),input)).workspace.exercise.referencePdf?.materialId).toBe(pdfId);
    const reference = { academyId, materialId: pdfId, exerciseMaterialId: materialId };
    await expect(documents.read(identity('student'), reference)).resolves.toMatchObject({ lecture: { id: otherLecture.id } });
    const foreignCourse=await db.course.create({data:{academyId,createdByUserId:people.manager!.id,title:'Another course',isVisible:true,modules:{create:{externalKey:randomUUID(),title:'Other',position:1,isVisible:true,lectures:{create:{externalKey:randomUUID(),title:'Other',position:1,isVisible:true}}}}},include:{modules:{include:{lectures:true}}}});
    await db.material.update({where:{id:pdfId},data:{lectureId:foreignCourse.modules[0]!.lectures[0]!.id}});
    expect((await learn.getExerciseBootstrap(identity('student'),input)).workspace.exercise.referencePdf).toBeNull();
    // A reviewer can open both courses separately but the PDF is no longer attached in this course.
    await expect(documents.read(identity('manager'), { academyId, materialId: pdfId, preview: true })).resolves.toMatchObject({ course: { id: foreignCourse.id } });
    await expect(documents.read(identity('manager'), { ...reference, preview: true })).rejects.toMatchObject({ status: 404 });
    await db.material.update({where:{id:pdfId},data:{lectureId}});
  });
  it('omits hidden, unready and main-only references without breaking the contract',async()=>{
    const reference = { academyId, materialId: pdfId, exerciseMaterialId: materialId };
    await db.material.update({where:{id:pdfId},data:{isVisible:false}});
    await expect(documents.read(identity('student'), reference)).rejects.toMatchObject({ status: 404 });
    expect((await learn.getExerciseBootstrap(identity('student'),input)).workspace.exercise.referencePdf).toBeNull();
    await db.material.update({where:{id:pdfId},data:{isVisible:true}});
    await db.pdfDocument.update({where:{materialId:pdfId},data:{placement:'MAIN'}});
    await expect(documents.read(identity('student'), reference)).rejects.toMatchObject({ status: 404 });
    expect((await learn.getExerciseBootstrap(identity('student'),input)).workspace.exercise.referencePdf).toBeNull();
    await db.pdfDocument.update({where:{materialId:pdfId},data:{placement:'BOTH',asset:{update:{state:'PENDING'}}}});
    expect((await learn.getExerciseBootstrap(identity('student'),input)).workspace.exercise.referencePdf).toBeNull();
  });
  it('batches concurrent picture requests without persisting an access decision', async () => {
    const prisma = db as unknown as PrismaService;
    const access = new AcademyAccessService(prisma, new SupportGrantResolver(prisma));
    const assets = new ManualAssetsService(new ConfigService({ SUPABASE_URL: 'http://127.0.0.1:1', SUPABASE_SECRET_KEY: 'test' }), prisma);
    const audit = new AuditService();
    const unused = {} as never;
    const images = new LessonImageService(learn,
      new ManualService(prisma, access, audit, unused, assets, unused, unused, unused),
      new ExplanationService(prisma, access, assets, audit, new CurriculumOutlineService(prisma), unused), assets);
    const ids = Array.from({ length: 20 }, () => randomUUID());
    await db.manualAsset.createMany({ data: ids.map(id => ({
      id, academyId, courseId, name: 'diagram.png', mimeType: 'image/png', byteSize: 8, objectKey: id, sha256: '0'.repeat(64),
    })) });
    const description = ids.map(id => `<img src="cove-asset:${id}" alt="diagram">`).join('');
    const [exercise, manual, explanation] = await Promise.all([
      db.programmingExercise.update({ where: { materialId }, data: { description }, select: { materialId: true } }),
      db.material.create({ data: { lectureId, type: 'WRITTEN_RESPONSE', title: 'Written', position: 103, isVisible: true,
        manualMaterial: { create: { description } } } }),
      db.material.create({ data: { lectureId, type: 'EXPLANATION', title: 'Reading', position: 104, isVisible: true,
        explanationMaterial: { create: { body: description } } } }),
    ]);
    const check = async (kind: 'exercise' | 'manual' | 'explanation', target: string, expected: number) => {
      const scope = { kind, academyId, materialId: target, ...(kind === 'manual' ? { classId } : {}) };
      const file = (id: string) => images.file(identity('student'), scope, id);
      count = 0;
      await file(ids[0]!);
      const one = count;
      count = 0;
      const results = await Promise.all(ids.map(file));
      const many = count;
      expect(results).toHaveLength(20);
      expect([one, many]).toEqual([expected, expected]);
      queryCounts[`${kind}Picture`] = one;
      queryCounts[`${kind}Pictures20`] = many;
      await expect(file(randomUUID())).rejects.toMatchObject({ status: 404 });
    };
    await check('exercise', exercise.materialId, 4);
    await check('manual', manual.id, 7);
    await check('explanation', explanation.id, 4);
    await db.material.update({ where: { id: manual.id }, data: { isVisible: false } });
    await expect(images.file(identity('student'), { kind: 'manual', academyId, classId, materialId: manual.id }, ids[0]!))
      .rejects.toMatchObject({ status: 404 });
  });

  it('keeps hidden ancestors and cross-academy content inaccessible',async()=>{
    await db.lecture.update({where:{id:lectureId},data:{isVisible:false}});
    await expect(learn.getExerciseBootstrap(identity('student'),input)).rejects.toThrow();
    await expect(readSubmissionAdmission(db,materialId,randomUUID(),{workspace:true})).resolves.toBeNull();
    await db.lecture.update({where:{id:lectureId},data:{isVisible:true}});
    const preview=await learn.getExerciseBootstrap(identity('manager'),{...input,preview:true});
    expect(learnExerciseBootstrapSchema.safeParse(preview).success).toBe(true);
  });
});
