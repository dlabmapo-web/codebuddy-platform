import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { composeArduinoProject, encodeFileBundle, rolesHavePermission, starterBundleFor } from '@cove/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { AcademyAccessService } from '../authorization/academy-access.service.js';
import { arduinoFingerprint, storedExerciseProject } from '../content/exercise-project.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma, type ArduinoBuild } from '../generated/prisma/client.js';
import { LearningClassContextService } from '../learn/learning-class-context.service.js';
import { readSubmissionAdmission } from '../learn/submission-admission-read.js';
import { staffPracticeMaterialWhere } from '../learn/staff-practice.service.js';
import {
  active,
  Board,
  buildDeadline,
  enabled,
  historyTTL,
  objectPath,
  profile,
  queueDeadline,
  queueName,
  sha,
  sketchHash,
  targetSchema,
} from './runtime.js';

const flag = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .transform((x) => x === true || x === 'true')
  .default(false);
export const scopeSchema = z.object({
  academyId: z.uuid(),
  materialId: z.uuid(),
  classId: z.uuid().nullish(),
  attemptId: z.uuid().nullish(),
  practice: flag,
  preview: flag,
});
export const startSchema = scopeSchema
  .extend({
    requestId: z.uuid(),
    code: z.string().max(100000),
    projectFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
type Scope = z.infer<typeof scopeSchema>;
type Request = z.infer<typeof startSchema>;
const missing = () => new NotFoundException('Arduino exercise unavailable');
const summary = {
  id: true,
  sourceHash: true,
  status: true,
  createdAt: true,
  finishedAt: true,
  expiresAt: true,
  error: true,
} as const;
type BuildSummary = Pick<ArduinoBuild, keyof typeof summary | 'targets'>;
type Admission = BuildSummary & {
  outcome: 'created' | 'replay' | 'conflict' | 'invalid' | 'busy' | 'offline';
};

export function view(row: BuildSummary & { code?: string }, withSource = false) {
  const { id, status, sourceHash, targets, createdAt, finishedAt, expiresAt, error } = row;
  return {
    id,
    status,
    sourceHash,
    targets,
    createdAt,
    finishedAt,
    expiresAt,
    error,
    ...(withSource ? { code: row.code } : {}),
  };
}

@Injectable()
export class ArduinoService {
  private queue?: Queue;
  private pub?: Redis;
  private sub?: Redis;
  private readonly events = new EventEmitter();
  constructor(
    private db: PrismaService,
    private access: AcademyAccessService,
    private classes: LearningClassContextService,
    private config: ConfigService,
  ) {}

  private connect() {
    const url = this.config.get<string>('REDIS_URL');
    if (!url) throw new ServiceUnavailableException();
    this.pub ??= new Redis(url, { maxRetriesPerRequest: 1, commandTimeout: 3000 });
    if (!this.queue) {
      this.queue = new Queue(queueName, { connection: this.pub });
      this.queue.on('error', () => console.warn('Arduino queue connection unavailable'));
    }
    if (!this.sub) {
      this.sub = this.pub.duplicate();
      this.sub.on('message', (_, id) => this.events.emit(id));
      void this.sub.subscribe(queueName).catch(() => {});
    }
    return { queue: this.queue, pub: this.pub };
  }
  async onModuleDestroy() {
    this.sub?.disconnect();
    await this.queue?.close();
    this.pub?.disconnect();
  }
  subscribe(id: string, notify: () => void) {
    this.connect();
    this.events.on(id, notify);
    return () => this.events.off(id, notify);
  }

  private async context(authId: string, scope: Scope, expectedUser?: string) {
    const { academyId, materialId, practice, preview, classId } = scope;
    if ((preview && !practice) || !!classId === practice) throw missing();
    const actor = await this.access.requirePermission(
      authId,
      academyId,
      practice ? 'curriculum.read' : 'submissions.own.create',
    );
    if ((expectedUser && actor.userId !== expectedUser) || actor.via !== 'membership') throw missing();
    if (
      practice &&
      (!rolesHavePermission(actor.roles, 'practice.own.create') ||
        (preview && !rolesHavePermission(actor.roles, 'curriculum.review')))
    )
      throw missing();
    if (scope.attemptId && (practice || !classId)) throw missing();
    const material = await readSubmissionAdmission(this.db, materialId, academyId, {
      preview,
      examBuild: scope.attemptId && classId ? { attemptId: scope.attemptId, classId, userId: actor.userId } : undefined,
    });
    const ex = material?.programmingExercise;
    if (
      !material ||
      material.type !== 'PROGRAMMING_EXERCISE' ||
      ex?.language !== 'ARDUINO' ||
      (material.lecture.kind === 'TEST') !== Boolean(scope.attemptId) ||
      material.lecture.courseModule.course.language !== 'ARDUINO'
    )
      throw missing();
    if (practice) {
      if (
        !(await this.db.material.findFirst({
          where: { id: materialId, ...staffPracticeMaterialWhere(academyId, actor, preview) },
          select: { id: true },
        }))
      )
        throw missing();
    } else {
      await this.classes.resolve({
        academyId,
        userId: actor.userId,
        courseId: material.lecture.courseModule.courseId,
        requestedClassId: classId!,
      });
    }
    return { userId: actor.userId, raw: ex.sourceProject };
  }

  async start(authId: string, input: Request) {
    const { academyId, materialId, requestId, practice, preview } = input;
    const classId = input.classId ?? null;
    if (!enabled('COMPILE', academyId)) throw new ServiceUnavailableException('Compile is disabled');
    const { userId, raw } = await this.context(authId, input);
    const requestHash = sha(
      JSON.stringify([
        academyId,
        materialId,
        classId,
        practice,
        preview,
        input.projectFingerprint,
        input.code,
        ...(input.attemptId ? [input.attemptId] : []),
      ]),
    );
    const { queue, pub } = this.connect();
    // Compose before taking locks. Even an invalid or outdated bundle may be
    // an exact retry of an earlier request, so check the receipt in all cases.
    const project = storedExerciseProject(raw);
    const current = project && arduinoFingerprint(project) === input.projectFingerprint;
    const composed = current && composeArduinoProject(project, input.code);
    const code = composed && composed.ok ? encodeFileBundle(composed.files) : null;
    const isStarter = !!(classId && project && code === starterBundleFor(project));
    const sourceHash = code && sketchHash(profile, input.projectFingerprint, code);
    const online = await pub.exists(queueName + '-online').catch(() => 0);
    const admit = input.attemptId ? Prisma.sql`public.admit_arduino_exam_build` : Prisma.sql`public.admit_arduino_build`;
    const [row] = await this.db.$queryRaw<Admission[]>`
      SELECT outcome, id, status, source_hash AS "sourceHash", targets, error,
             created_at AS "createdAt", finished_at AS "finishedAt", expires_at AS "expiresAt"
      FROM ${admit}(
        ${randomUUID()}::uuid, ${academyId}::uuid, ${userId}::uuid, ${materialId}::uuid,
        ${classId}::uuid, ${practice}, ${preview}, ${requestId}::uuid, ${requestHash},
        ${profile}, ${input.projectFingerprint}, ${code}::text, ${sourceHash}::text,
        ${isStarter}, ${!!online}${input.attemptId ? Prisma.sql`, ${input.attemptId}::uuid` : Prisma.empty})`;
    if (!row) throw missing();
    if (row.outcome === 'conflict') throw new ConflictException();
    if (row.outcome === 'invalid') {
      if (!current) throw new ConflictException('Project changed');
      throw new BadRequestException('Invalid file bundle');
    }
    if (row.outcome === 'busy') throw new HttpException('Compiler busy', 429);
    if (row.outcome === 'offline') throw new ServiceUnavailableException('Compiler offline');
    if (row.outcome === 'created') {
      const id = row.id;
      // A worker reconciles missed dispatches from durable queued rows.
      void queue
        .add('compile', { id }, { jobId: id, removeOnComplete: true, removeOnFail: true })
        .catch(() => {});
    }
    return view(row);
  }

  async list(authId: string, scope: Scope, cursor?: string) {
    const { userId } = await this.context(authId, scope);
    const rows = await this.db.arduinoBuild.findMany({
      where: {
        ...scope,
        attemptId: scope.attemptId ?? null,
        userId,
        classId: scope.classId ?? null,
        createdAt: { gt: new Date(Date.now() - historyTTL) },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 26,
      select: summary,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    return {
      builds: rows.slice(0, 25).map((r) => ({ ...r, targets: [] })),
      next: rows.length > 25 ? rows[24].id : null,
    };
  }

  async owned(authId: string, id: string) {
    const row = await this.db.arduinoBuild.findFirst({
      where: { id, createdAt: { gt: new Date(Date.now() - historyTTL) } },
    });
    if (!row) throw missing();
    const { raw } = await this.context(authId, row, row.userId);
    // A worker outage must not leave the browser waiting indefinitely. A late
    // claim or completion wins if it already changed the observed state.
    const deadline = row.status === 'queued' ? queueDeadline : buildDeadline;
    if (active.includes(row.status) && Date.now() - row.createdAt.getTime() >= deadline) {
      const [expired] = await this.db.arduinoBuild.updateManyAndReturn({
        where: { id, status: row.status },
        data: { status: 'timed_out', finishedAt: new Date(), error: 'Build deadline exceeded.' },
      });
      return { row: expired ?? (await this.db.arduinoBuild.findUniqueOrThrow({ where: { id } })), raw };
    }
    return { row, raw };
  }
  async cancel(authId: string, id: string) {
    const { row } = await this.owned(authId, id);
    if (!active.includes(row.status)) return view(row);
    const [changed] = await this.db.arduinoBuild.updateManyAndReturn({
      where: { id, status: { in: active } },
      data: { status: 'canceled', finishedAt: new Date() },
    });
    if (!changed) return view(await this.db.arduinoBuild.findUniqueOrThrow({ where: { id } }));
    const { pub } = this.connect();
    await Promise.allSettled([pub.publish(queueName + '-cancel', id), pub.publish(queueName, id)]);
    return view(changed);
  }
  async firmware(authId: string, id: string, board: Board) {
    const { row, raw } = await this.owned(authId, id);
    if (!enabled('UPLOAD', row.academyId)) throw missing();
    if (row.status !== 'succeeded' || !row.lease || !row.expiresAt || row.expiresAt.getTime() <= Date.now())
      throw new GoneException();
    if (
      row.profile !== profile ||
      row.fingerprint !== arduinoFingerprint(raw) ||
      row.sourceHash !== sketchHash(profile, row.fingerprint, row.code)
    )
      throw new ConflictException();
    const latest = await this.db.arduinoBuild.findFirst({
      where: {
        userId: row.userId,
        academyId: row.academyId,
        classId: row.classId,
        materialId: row.materialId,
        practice: row.practice,
        preview: row.preview,
        attemptId: row.attemptId,
      },
      select: { id: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (latest?.id !== id) throw new ConflictException();
    const results = z.array(targetSchema).length(2).safeParse(row.targets);
    if (
      !results.success ||
      new Set(results.data.map((t) => t.board)).size !== 2 ||
      !results.data.every((t) => t.ok && t.sha256 && t.size)
    )
      throw new GoneException();
    const target = results.data.find((t) => t.board === board);
    const bytes = await readFile(objectPath(id, row.lease, board)).catch(() => null);
    if (!bytes || bytes.length !== target?.size || sha(bytes) !== target.sha256) throw new GoneException();
    return bytes;
  }
}
