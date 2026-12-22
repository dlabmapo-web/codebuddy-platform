import { arduinoProject, starterBundleFor } from '@cove/shared';
import { arduinoFingerprint } from '../content/exercise-project.js';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConfigService } from '@nestjs/config';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../database/prisma.service.js';
import type { SupabaseIdentity } from '../auth/auth.types.js';
import { AcademyAccessService } from '../authorization/academy-access.service.js';
import { SupportGrantResolver } from '../authorization/support-grant.resolver.js';
import { AuditService } from '../academies/audit.service.js';
import type { MonitoringRevocationService } from '../monitoring/monitoring-revocation.service.js';
import type { JudgeQueue } from '../judge/judge.queue.js';
import { SubmissionService } from './submission.service.js';
import { ProgrammingReviewService } from './programming-review.service.js';
import { StaffPracticeService } from './staff-practice.service.js';
import { LearningClassContextService } from './learning-class-context.service.js';
import { CurriculumOutlineService } from './curriculum-outline.service.js';
import { LearnService } from './learn.service.js';
import { AnswerRecordsService } from './answer-records.service.js';
import { TeacherProgressAccessService } from '../teach/teacher-progress-access.service.js';
import { TeacherProgressRepository } from '../teach/teacher-progress.repository.js';
import { TeacherProgressService } from '../teach/teacher-progress.service.js';
import { StudentWorkHistoryService } from '../teach/student-work-history.service.js';
import { readClassHistoryMaterials } from './curriculum-read.js';
import { readSubmissionAdmission } from './submission-admission-read.js';
import { SampleCheckService } from './sample-check.service.js';
import { automaticLatestSubmission } from './latest-submission.js';

const url = process.env.COVE_INTEGRATION_DATABASE_URL;
describe.skipIf(!url)('manual programming assessment on disposable PostgreSQL', () => {
  const academyId=randomUUID(), courseId=randomUUID(), lectureId=randomUUID(), classId=randomUUID(), materialId=randomUUID();
  const people = Object.fromEntries(['student','teacher','assistant','lead','manager','stranger'].map(name => [name,{id:randomUUID(), auth:randomUUID(), membership:randomUUID()}]));
  const createClient = () => new PrismaClient({adapter:new PrismaPg({connectionString:url!}),log:[{emit:"event",level:"query"}]});
  let db: ReturnType<typeof createClient>, prisma: PrismaService, submit: SubmissionService, review: ProgrammingReviewService,
    practice: StaffPracticeService, outline: CurriculumOutlineService, learn: LearnService, records: AnswerRecordsService,
    teacher: TeacherProgressService, history: StudentWorkHistoryService;
  let sqlCount=0;
  let statements: string[]=[];
  const counts: Record<string, unknown> = {};
  const queue = {enqueue: vi.fn(), enqueuePractice: vi.fn(), consumeSubmissionToken: vi.fn().mockResolvedValue(true)};
  const events = {publishProgrammingAssessment: vi.fn()};
  const identity = (name: string) => ({authUserId: people[name]!.auth} as SupabaseIdentity);
  const request = (code='print("manual")') => ({academyId,classId,materialId,code,requestId:randomUUID(),manualAssessmentVersion:1 as const});
  const grade = (submissionId: string, overrides = {}) => ({academyId,classId,submissionId,expectedVersion:0,requestId:randomUUID(),scoreHundredths:8000,completed:true,feedback:'Use a while loop.',reason:'',...overrides});
  beforeAll(async () => {
    if (!['localhost','127.0.0.1'].includes(new URL(url!).hostname)) throw new Error('Disposable local PostgreSQL required');
    db = createClient();
    db.$on('query',event=>{sqlCount++;statements.push(event.query);}); prisma=db as unknown as PrismaService;
    const org=await db.organization.create({data:{name:'Manual fixture',slug:`manual-${academyId}`}});
    await db.academy.create({data:{id:academyId,organizationId:org.id,name:'Manual fixture',slug:`manual-${academyId}`,status:'ACTIVE'}});
    await db.user.createMany({data:Object.entries(people).map(([name,p])=>({id:p.id,authUserId:p.auth,displayName:name,status:'ACTIVE' as const}))});
    await db.academyMembership.createMany({data:Object.entries(people).map(([name,p])=>({id:p.membership,userId:p.id,academyId,status:'ACTIVE' as const,
      role:name==='student'?'STUDENT' as const:name==='manager'?'MANAGER' as const:name==='lead'?'TEAM_LEAD' as const:'TEACHER' as const}))});
    await db.course.create({data:{id:courseId,academyId,createdByUserId:people.manager!.id,title:'Manual programming',isVisible:true,
      modules:{create:{externalKey:'module',title:'Module',position:1,isVisible:true,
        lectures:{create:{id:lectureId,externalKey:'lecture',title:'Lecture',position:1,isVisible:true,
          materials:{create:{id:materialId,type:'PROGRAMMING_EXERCISE',title:'Rock paper scissors',position:1,isVisible:true,
            programmingExercise:{create:{externalKey:'manual',difficulty:'EASY',submissionPolicy:'MANUAL_REVIEW',manualIncludeInScore:true}}}}}}}}}});
    await db.class.create({data:{id:classId,academyId,name:'Manual class',createdByUserId:people.manager!.id,teacherMembershipId:people.teacher!.membership,
      assistantTeachers:{create:{membershipId:people.assistant!.membership}},
      courseAssignments:{create:{courseId,assignedByUserId:people.manager!.id}},
      enrollments:{create:{membershipId:people.student!.membership,enrolledByUserId:people.manager!.id}}}});
    const access=new AcademyAccessService(prisma,new SupportGrantResolver(prisma));
    const classes=new LearningClassContextService(prisma);
    submit=new SubmissionService(prisma,access,new ConfigService({SUBMISSION_RATE_LIMIT:10000}),classes,queue as unknown as JudgeQueue);
    review=new ProgrammingReviewService(prisma,access,new AuditService(),events as unknown as MonitoringRevocationService);
    practice=new StaffPracticeService(prisma,access,new ConfigService({SUBMISSION_RATE_LIMIT:10000}),queue as unknown as JudgeQueue);
    outline=new CurriculumOutlineService(prisma);
    learn=new LearnService(prisma,{} as never,access,outline,submit,classes,practice);
    records=new AnswerRecordsService(prisma,access);
    const teacherAccess=new TeacherProgressAccessService(prisma,access), repo=new TeacherProgressRepository(prisma);
    teacher=new TeacherProgressService(teacherAccess,repo);
    history=new StudentWorkHistoryService(prisma,teacherAccess,repo,teacher);
  },30000);
  afterAll(async()=>{if(process.env.COVE_MANUAL_EVIDENCE_PATH) await writeFile(process.env.COVE_MANUAL_EVIDENCE_PATH,JSON.stringify(counts,null,2)+'\n');await db?.$disconnect();});

  it('records code without a grader, no cases and no fabricated score; duplicate requests consume one token',async()=>{
    queue.consumeSubmissionToken.mockClear();
    const input=request(); const [a,b]=await Promise.all([submit.submit(identity('student'),input),submit.submit(identity('student'),input)]);
    expect(a.submissionId).toBe(b.submissionId); expect(queue.consumeSubmissionToken).toHaveBeenCalledTimes(1);
    expect(a.result).toMatchObject({status:'RECORDED',score:null,totalCount:0,manualAssessment:{state:'AWAITING_REVIEW',scoreHundredths:null}});
    expect(queue.enqueue).not.toHaveBeenCalled();
    expect(await db.submissionGradingCase.count({where:{submissionId:a.submissionId}})).toBe(0);
    const row=await db.submission.findUniqueOrThrow({where:{id:a.submissionId}});
    expect(row).toMatchObject({code:input.code,score:null,status:'RECORDED',executionQueue:null,gradedAt:null});
    expect(automaticLatestSubmission(row)).toMatchObject({status:'AWAITING_REVIEW',scoreHundredths:null});
    await expect(submit.submit(identity('student'),{...input,code:'different'})).rejects.toThrow();
  });
  it.each(['teacher','assistant','lead','manager'])('%s publishes a grade under the existing class inheritance policy',async name=>{
    const accepted=await submit.submit(identity('student'),request(name));
    const result=await review.publish(identity(name),grade(accepted.submissionId));
    expect(result.assessment).toMatchObject({state:'GRADED',scoreHundredths:8000,completed:true,reviewerName:name,reviewVersion:1});
    expect(await submit.get(identity('student'),{academyId,submissionId:accepted.submissionId})).toMatchObject({score:null,manualAssessment:{scoreHundredths:8000}});
    expect((await db.submission.findUniqueOrThrow({where:{id:accepted.submissionId}})).score).toBeNull();
  });
  it('denies an unassigned Teacher, students and wrong class identifiers',async()=>{
    const accepted=await submit.submit(identity('student'),request());
    for(const name of ['stranger','student']) await expect(review.publish(identity(name),grade(accepted.submissionId))).rejects.toThrow();
    await expect(review.publish(identity('manager'),grade(accepted.submissionId,{classId:randomUUID()}))).rejects.toThrow();
    expect(await db.programmingSubmissionReview.count({where:{submissionId:accepted.submissionId}})).toBe(0);
  });
  it('permits lead/manager grading without an assigned teacher and rejects archived classes',async()=>{
    const accepted=await submit.submit(identity('student'),request());
    await db.class.update({where:{id:classId},data:{teacherMembershipId:null}});
    expect((await review.publish(identity('lead'),grade(accepted.submissionId))).assessment.reviewVersion).toBe(1);
    await db.class.update({where:{id:classId},data:{status:'ARCHIVED'}});
    await expect(review.publish(identity('manager'),grade(accepted.submissionId,{expectedVersion:1,reason:'Correct'}))).rejects.toThrow();
    await db.class.update({where:{id:classId},data:{status:'ACTIVE',teacherMembershipId:people.teacher!.membership}});
  });
  it('preserves review versions, exact zero, reason and idempotent replay after later corrections',async()=>{
    const accepted=await submit.submit(identity('student'),request());
    await expect(review.publish(identity('teacher'),grade(accepted.submissionId,{scoreHundredths:10001}))).rejects.toThrow();
    const first=grade(accepted.submissionId,{scoreHundredths:0,completed:false});
    expect((await review.publish(identity('teacher'),first)).assessment.scoreHundredths).toBe(0);
    const corrected=await review.publish(identity('lead'),grade(accepted.submissionId,{expectedVersion:1,scoreHundredths:9012,reason:'Partial-credit correction'}));
    expect(corrected.reviews.map(r=>r.scoreHundredths)).toEqual([9012,0]);
    expect(corrected.reviews[0]).toMatchObject({previousScoreHundredths:0,deltaHundredths:9012,reason:'Partial-credit correction'});
    expect((await review.publish(identity('teacher'),first)).assessment.scoreHundredths).toBe(0);
    await expect(review.publish(identity('teacher'),{...first,scoreHundredths:1})).rejects.toThrow();
    await expect(review.publish(identity('teacher'),grade(accepted.submissionId,{expectedVersion:2,reason:'',scoreHundredths:10001}))).rejects.toThrow();
  });
  it.each(['teacher','lead','manager'])('%s completes the problem when publishing or correcting a score without a reason',async name=>{
    const accepted=await submit.submit(identity('student'),request('completion-only correction'));
    expect((await review.publish(identity(name),grade(accepted.submissionId,{scoreHundredths:7900,completed:false}))).assessment.completed).toBe(true);
    const correction=grade(accepted.submissionId,{expectedVersion:1,scoreHundredths:7900,completed:true});
    const result=await review.publish(identity(name),correction);
    expect(result.assessment).toMatchObject({scoreHundredths:7900,completed:true,reviewVersion:2});
    expect(result.reviews[0]).toMatchObject({reason:'',previousScoreHundredths:7900,scoreHundredths:7900,deltaHundredths:0,completed:true});
    expect(result.reviews).toHaveLength(2);
    expect((await review.publish(identity(name),correction)).assessment.reviewVersion).toBe(2);
  });
  it('serializes concurrent reviewers and checks revocation on publication',async()=>{
    const accepted=await submit.submit(identity('student'),request());
    const results=await Promise.allSettled(['teacher','manager'].map(name=>review.publish(identity(name),grade(accepted.submissionId))));
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    await db.academyMembership.update({where:{id:people.lead!.membership},data:{status:'SUSPENDED'}});
    await expect(review.publish(identity('lead'),grade(accepted.submissionId,{expectedVersion:1,reason:'Changed'}))).rejects.toThrow();
    await db.academyMembership.update({where:{id:people.lead!.membership},data:{status:'ACTIVE'}});
  });
  it('keeps staff receipts private and out of review endpoints, without grading jobs',async()=>{
    const accepted=await practice.submit(identity('manager'),{academyId,materialId,code:'private',requestId:randomUUID()});
    expect(accepted.result).toMatchObject({status:'RECORDED',score:null,manualAssessment:null});
    await expect(review.get(identity('manager'),{academyId,classId,submissionId:accepted.submissionId})).rejects.toThrow();
    expect(queue.enqueuePractice).not.toHaveBeenCalled();
    expect(await practice.latest(identity('manager'),{academyId,materialId})).toMatchObject({status:'RECORDED',scoreHundredths:null});
  });
  it('a zero teacher score completes the problem and updates history totals without a separate choice',async()=>{
    const accepted=await submit.submit(identity('student'),request('score completes problem'));
    const read=()=>history.listStudentMaterials(identity('manager'),{academyId,classId,membershipId:people.student!.membership,page:1});
    expect((await read()).rows.find(row=>row.materialId===materialId)).toMatchObject({status:'pending',manualReview:{state:'AWAITING_REVIEW',completed:null}});
    await review.publish(identity('teacher'),grade(accepted.submissionId,{scoreHundredths:0,completed:false}));
    const rows=(await read()).rows;
    expect(rows.find(row=>row.materialId===materialId)).toMatchObject({status:'completed',score:0,manualReview:{state:'GRADED',completed:true},lectureCompleted:1});
    expect((await outline.statusByMaterial(people.student!.id,[materialId],classId)).get(materialId)).toMatchObject({status:'SOLVED',scoreHundredths:0});
  });
  it('counts legacy graded snapshots as complete without rewriting their immutable review history or breaking replay',async()=>{
    const accepted=await submit.submit(identity('student'),request('legacy reviewed code'));
    const requestId=randomUUID(),now=new Date();
    const legacy={version:1,messageVersion:1,maximumHundredths:10000,includeInScore:true,state:'GRADED',scoreHundredths:7900,completed:false,feedback:'Legacy feedback',reviewerName:'teacher',reviewedAt:now.toISOString(),reviewVersion:1};
    await db.programmingSubmissionReview.create({data:{id:randomUUID(),submissionId:accepted.submissionId,reviewerId:people.teacher!.id,reviewerName:'teacher',version:1,requestId,scoreHundredths:7900,completed:false,feedback:legacy.feedback,reason:'',createdAt:now}});
    await db.submission.update({where:{id:accepted.submissionId},data:{reviewVersion:1,manualReviewResult:legacy}});
    const rows=(await history.listStudentMaterials(identity('manager'),{academyId,classId,membershipId:people.student!.membership,page:1})).rows;
    expect(rows.find(row=>row.materialId===materialId)).toMatchObject({status:'completed',score:79,lectureCompleted:1});
    expect((await outline.statusByMaterial(people.student!.id,[materialId],classId)).get(materialId)).toMatchObject({status:'SOLVED',scoreHundredths:7900});
    const replay=await review.publish(identity('teacher'),grade(accepted.submissionId,{requestId,scoreHundredths:7900,completed:false,feedback:legacy.feedback}));
    expect(replay.assessment).toMatchObject({completed:true,scoreHundredths:7900,reviewVersion:1});
    expect(replay.reviews).toHaveLength(1);expect(replay.reviews[0]?.completed).toBe(false);
    expect((await db.submission.findUniqueOrThrow({where:{id:accepted.submissionId}})).manualReviewResult).toMatchObject({completed:false});
  });
  it('uses newest submission for pending/graded summaries and excluded course totals',async()=>{
    const accepted=await submit.submit(identity('student'),request()); await review.publish(identity('teacher'),grade(accepted.submissionId));
    const newer=await submit.submit(identity('student'),request('new code'));
    expect(await learn.getLatestSubmission(identity('student'),{academyId,materialId,classId,mode:'student'})).toMatchObject({submissionId:newer.submissionId,status:'AWAITING_REVIEW'});
    let course=await outline.outlineForCourse(courseId,academyId,people.student!.id);
    // Class attribution is required for assessed progress.
    const scoped=await outline.statusByMaterial(people.student!.id,[materialId],classId);
    expect(scoped.get(materialId)?.scoreHundredths).toBeUndefined();
    await review.publish(identity('teacher'),grade(newer.submissionId));
    expect((await outline.statusByMaterial(people.student!.id,[materialId],classId)).get(materialId)).toMatchObject({status:'SOLVED',scoreHundredths:8000});
    await db.programmingExercise.update({where:{materialId},data:{manualIncludeInScore:false,gradingRevision:{increment:1}}});
    const excluded=await submit.submit(identity('student'),request('excluded')); await review.publish(identity('manager'),grade(excluded.submissionId));
    const bootstrap=await learn.getExerciseBootstrap(identity('student'),{academyId,materialId,classId,mode:'student'});
    expect(bootstrap.workspace.latestResult?.manualAssessment?.scoreHundredths).toBe(8000);
    expect(bootstrap.navigator.course.progress.total).toBe(0);
    await db.programmingExercise.update({where:{materialId},data:{manualIncludeInScore:true,gradingRevision:{increment:1}}});
    expect((await review.get(identity('teacher'),{academyId,classId,submissionId:newer.submissionId})).assessment.maximumHundredths).toBe(10000);
  });
  it('rejects hidden ancestors, cross-academy admission and manual sample grading',async()=>{
    const course=await db.course.findUniqueOrThrow({where:{id:courseId},select:{modules:{select:{id:true}}}});
    for (const [model,id] of [[db.material,materialId],[db.lecture,lectureId],[db.courseModule,course.modules[0]!.id],[db.course,courseId]] as const) {
      await (model.update as Function)({where:{id},data:{isVisible:false}});
      expect(await readSubmissionAdmission(db,materialId,academyId)).toBeNull();
      await expect(submit.submit(identity('student'),request())).rejects.toThrow();
      await (model.update as Function)({where:{id},data:{isVisible:true}});
    }
    expect(await readSubmissionAdmission(db,materialId,randomUUID())).toBeNull();
    const access=new AcademyAccessService(prisma,new SupportGrantResolver(prisma));
    const samples=new SampleCheckService(prisma,access,new ConfigService(),new LearningClassContextService(prisma),{...queue,redis:vi.fn()} as unknown as JudgeQueue);
    await expect(samples.start(identity('student'),{academyId,classId,materialId,position:1,workspaceRevision:1,code:'print(1)',clientRequestId:randomUUID()})).rejects.toThrow();
  });
  it('keeps manual assessment out of automatic completion and acceptance metrics',async()=>{
    const automatic = await teacher.listStudents(identity('manager'),{academyId,classId});
    expect(automatic.summary.eligiblePairs).toBe(0);
    expect(automatic.rows[0]).toMatchObject({attempts:0,acceptedPercent:0,solvedProblems:0});
    const mixed=await history.listStudentMaterials(identity('manager'),{academyId,classId,membershipId:people.student!.membership,page:1});
    expect(mixed.rows.find(row=>row.materialId===materialId)).toMatchObject({status:'previous_revision',score:null});
  });
  it('enforces receipt constraints and hides review tables from browser roles',async()=>{
    const accepted=await submit.submit(identity('student'),request());
    await expect(db.submission.update({where:{id:accepted.submissionId},data:{score:0}})).rejects.toThrow();
    await expect(db.submission.update({where:{id:accepted.submissionId},data:{code:'Changed after submit'}})).rejects.toThrow();
    await review.publish(identity('teacher'),grade(accepted.submissionId));
    await expect(db.programmingSubmissionReview.updateMany({where:{submissionId:accepted.submissionId},data:{scoreHundredths:1}})).rejects.toThrow();
    const result=await db.$queryRaw<Array<{relrowsecurity:boolean}>>`SELECT relrowsecurity FROM pg_class WHERE relname='programming_submission_reviews'`;
    expect(result[0]?.relrowsecurity).toBe(true);
  });
  it('keeps SQL statement counts fixed for 1 and 20 materials/students/attempts/review versions',async()=>{
    await db.programmingSubmissionReview.deleteMany({where:{submission:{courseId}}});
    await db.submission.deleteMany({where:{courseId}});
    const accepted=await submit.submit(identity('student'),request());
    async function reads() {
      const measured: Record<string,number>={};
      async function measure(name:string,read:()=>Promise<unknown>){sqlCount=0;await read();measured[name]=sqlCount;}
      await measure('student_result',()=>submit.get(identity('student'),{academyId,submissionId:accepted.submissionId}));
      await measure('staff_review',()=>review.get(identity('manager'),{academyId,classId,submissionId:accepted.submissionId}));
      await measure('student_history',()=>records.listAnswerRecords(identity('student'),{academyId}));
      await measure('teacher_attempts',()=>teacher.listAttempts(identity('teacher'),{academyId,classId,membershipId:people.student!.membership,materialId}));
      await measure('teacher_work_history',()=>history.listAttempts(identity('manager'),{academyId,classId,membershipId:people.student!.membership,materialId}));
      await measure('teacher_history_submission',()=>history.getSubmission(identity('manager'),{academyId,classId,membershipId:people.student!.membership,materialId,kind:'programming',submissionId:accepted.submissionId}));
      await measure('teacher_problem_students',()=>history.listMaterialStudents(identity('manager'),{academyId,classId,materialId}));
      await measure('teacher_student_materials',()=>history.listStudentMaterials(identity('manager'),{academyId,classId,courseId,page:1,membershipId:people.student!.membership}));
      await measure('latest',()=>learn.getLatestSubmission(identity('student'),{academyId,materialId,classId,mode:'student'}));
      await measure('learner_bootstrap',()=>learn.getExerciseBootstrap(identity('student'),{academyId,materialId,classId,mode:'student'}));
      return measured;
    }
    async function publication(name:string,input:ReturnType<typeof grade>) {
      sqlCount=0;statements=[];await review.publish(identity('manager'),input);
      counts[name]={total:sqlCount,reads:statements.filter(q=>/^SELECT/i.test(q)).length,
        writes:statements.filter(q=>/^(INSERT|UPDATE|DELETE)/i.test(q)).length,
        control:statements.filter(q=>!/^(SELECT|INSERT|UPDATE|DELETE)/i.test(q)).length};
    }
    const initial=grade(accepted.submissionId);
    await publication('publication',initial);
    await publication('idempotent_publication',initial);
    const small=await reads();
    for(let i=1;i<20;i++) await review.publish(identity('manager'),grade(accepted.submissionId,{expectedVersion:i,scoreHundredths:i,reason:'Review fixture'}));
    for(let i=1;i<20;i++) await submit.submit(identity('student'),request(`snapshot ${i}`));
    const extra=Array.from({length:19},(_,i)=>({id:randomUUID(),auth:randomUUID(),membership:randomUUID(),material:randomUUID(),index:i}));
    await db.user.createMany({data:extra.map(p=>({id:p.id,authUserId:p.auth,displayName:`Extra ${p.index}`,status:'ACTIVE' as const}))});
    await db.academyMembership.createMany({data:extra.map(p=>({id:p.membership,userId:p.id,academyId,role:'STUDENT' as const,status:'ACTIVE' as const}))});
    await db.classEnrollment.createMany({data:extra.map(p=>({classId,membershipId:p.membership,enrolledByUserId:people.manager!.id}))});
    await db.material.createMany({data:extra.map(p=>({id:p.material,lectureId,type:'PROGRAMMING_EXERCISE' as const,title:`Extra ${p.index}`,position:p.index+2,isVisible:true}))});
    await db.programmingExercise.createMany({data:extra.map(p=>({materialId:p.material,externalKey:`extra-${p.material}`,difficulty:'EASY' as const,submissionPolicy:'MANUAL_REVIEW' as const}))});
    const template=await db.submission.findUniqueOrThrow({where:{id:accepted.submissionId}});
    const {id:unused,requestId,reviewVersion,manualReviewResult,...receipt}=template;
    await db.submission.createMany({data:extra.flatMap(p=>[
      {...receipt,id:randomUUID(),userId:p.id,requestId:randomUUID(),manualAssessmentSnapshot:receipt.manualAssessmentSnapshot!,manualReviewResult:undefined,reviewVersion:0,gradingPolicySnapshot:undefined,executionRuntimeSnapshot:undefined,quizSnapshot:undefined,feedbackPolicy:undefined},
      {...receipt,id:randomUUID(),materialId:p.material,sourceMaterialId:p.material,requestId:randomUUID(),manualAssessmentSnapshot:receipt.manualAssessmentSnapshot!,manualReviewResult:undefined,reviewVersion:0,gradingPolicySnapshot:undefined,executionRuntimeSnapshot:undefined,quizSnapshot:undefined,feedbackPolicy:undefined},
    ])});
    const expanded=await reads(); expect(expanded).toEqual(small);
    expect(small).toEqual({student_result:4,staff_review:6,student_history:12,teacher_attempts:13,
      teacher_work_history:15,teacher_history_submission:20,teacher_problem_students:23,teacher_student_materials:22,latest:6,learner_bootstrap:13});
    counts.reads={small,expanded};
    // The v2 material metadata shape, measured against the same expanded fixture.
    sqlCount=0;
    const legacy=await db.material.findMany({where:{lectureId},select:{id:true,title:true,type:true,position:true,isRequired:true,
      programmingExercise:{select:{gradingRevision:true,submissionPolicy:true,manualMaximumHundredths:true,manualIncludeInScore:true}},
      manualMaterial:{select:{revision:true,includeInScore:true,submitEnabled:true}},
      lecture:{select:{id:true,title:true,position:true,courseModule:{select:{id:true,title:true,position:true,course:{select:{id:true,title:true}}}}}}},
      orderBy:[{lecture:{courseModule:{courseId:'asc'}}},{lecture:{courseModule:{position:'asc'}}},{lecture:{position:'asc'}},{position:'asc'},{id:'asc'}]});
    const baseline=sqlCount;sqlCount=0;
    expect(await readClassHistoryMaterials(db,academyId,classId)).toEqual(legacy);
    counts.material_metadata={v2:baseline,feature:sqlCount,delta:sqlCount-baseline};
    await publication('correction',grade(accepted.submissionId,{expectedVersion:20,scoreHundredths:9000,reason:'Measured correction'}));
  },30000);

  it('freezes Arduino bundles, distinguishes teacher zero, and keeps SQL flat as files grow', async () => {
    const course = randomUUID(), lecture = randomUUID(), sketch = randomUUID(), reading = randomUUID();
    const student = identity('student'), userId = people.student!.id;
    const context = {academyId, classId, materialId: sketch};
    const project = arduinoProject();
    await db.course.create({data: {
      id: course, academyId, createdByUserId: people.manager!.id, title: 'Arduino', language: 'ARDUINO', isVisible: true,
      modules: {create: {externalKey:'board', title:'Module', position:1, isVisible:true,
        lectures:{create:{id:lecture, externalKey:'intro', title:'Lecture', position:1, isVisible:true,
          materials:{create:[
            {id:reading, type:'EXPLANATION', title:'Read', position:1, isVisible:true,
              explanationMaterial:{create:{body:'Connect a board'}}},
            {id:sketch, type:'PROGRAMMING_EXERCISE', title:'Sketch', position:2, isVisible:true,
              programmingExercise:{create:{externalKey:'blink', language:'ARDUINO', difficulty:'EASY',
                submissionPolicy:'MANUAL_REVIEW', manualIncludeInScore:true,
                sourceProject:project, starterCode:starterBundleFor(project)}}},
            {type:'PROGRAMMING_EXERCISE', title:'Practice', position:3, isVisible:true,
              programmingExercise:{create:{externalKey:'practice', language:'ARDUINO', difficulty:'EASY',
                submissionPolicy:'PRACTICE_ONLY', sourceProject:project, starterCode:starterBundleFor(project)}}},
          ]},
        }},
      }},
    }});
    await db.class.update({where:{id:classId},data:{courseAssignments:{create:{courseId:course,assignedByUserId:people.manager!.id}}}});
    await db.studentMaterialView.create({data:{userId,materialId:reading}});
    const read = async () => {
      sqlCount = 0;
      const result = await learn.getExerciseBootstrap(student,{...context,mode:'student'});
      const bootstrap = sqlCount;
      expect(result.workspace.exercise.project?.fingerprint).toBe(arduinoFingerprint(project));
      expect(result.workspace.exercise.starterCode).toBe(starterBundleFor(project));
      sqlCount = 0;
      const summary = await outline.outlineForCourse(course,academyId,userId);
      const outlineCount = sqlCount;
      expect(summary?.progress.total).toBe(2);
      sqlCount = 0;
      const rows = await history.listStudentMaterials(identity('manager'),{academyId,classId,courseId:course,page:1,membershipId:people.student!.membership});
      const teacherHistory = sqlCount;
      expect(rows.rows.find(m => m.materialId === reading)).toMatchObject({status:'completed',lectureEligible:2,lectureCompleted:summary?.progress.solved});
      return {bootstrap, outline: outlineCount, teacherHistory};
    };
    const initial = await read();
    const empty = {...request(starterBundleFor(project)), materialId:sketch, projectFingerprint:arduinoFingerprint(project)};
    await expect(submit.submit(student,empty)).rejects.toMatchObject({code:'EXERCISE_VALIDATION_FAILED'});
    const first = {...empty, code: empty.code + 'void setup() {}'};
    sqlCount = 0;
    const accepted = await submit.submit(student,first);
    const admission = sqlCount;
    expect(accepted.result).toMatchObject({status:'RECORDED',score:null,manualAssessment:{state:'AWAITING_REVIEW'}});
    await review.publish(identity('teacher'), grade(accepted.submissionId,{scoreHundredths:0}));
    expect((await outline.outlineForCourse(course,academyId,userId))?.progress.solved).toBe(2);
    project.files.push(...Array.from({length:31},(_,i) => ({
      ...project.files[0]!, path:'header'+i+'.h', content:'// authored', readOnly:true, openByDefault:false,
    })));
    await db.programmingExercise.update({where:{materialId:sketch},data:{sourceProject:project, starterCode:starterBundleFor(project)}});
    expect((await submit.submit(student,first)).submissionId).toBe(accepted.submissionId);
    await expect(submit.submit(student,{...first,requestId:randomUUID()})).rejects.toMatchObject({code:'CONTENT_EDIT_CONFLICT'});
    const expanded = await read();
    expect(expanded).toEqual(initial);
    const forged = starterBundleFor(project).replace('sketch.ino\n','sketch.ino\nvoid setup() {}\n').replace('// authored','// tampered');
    const input = {...request(forged),materialId:sketch,projectFingerprint:arduinoFingerprint(project)};
    sqlCount = 0;
    const next = await submit.submit(student,input);
    expect(sqlCount).toBe(admission);
    const row = await db.submission.findUniqueOrThrow({where:{id:next.submissionId}});
    expect(row.code).not.toContain('tampered');
    expect(row.code).toContain('header30.h');
    expect(next.result?.manualAssessment?.state).toBe('AWAITING_REVIEW');
    expect((await submit.submit(student,input)).submissionId).toBe(next.submissionId);
    const privateAttempt = await practice.submit(identity('manager'),input);
    expect(privateAttempt.result?.status).toBe('RECORDED');
    expect((await practice.submit(identity('manager'),input)).submissionId).toBe(privateAttempt.submissionId);
    expect({admission,...initial}).toEqual({admission:8,bootstrap:14,outline:8,teacherHistory:22});
    counts.arduino={admission,initial,expanded};
    console.info('ARDUINO_SQL',JSON.stringify(counts.arduino));
  },30000);
});
