import { arduinoProject, starterBundleFor } from '@cove/shared';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { expect, it } from 'vitest';
import * as Y from 'yjs';

import type { PrismaService } from '../database/prisma.service.js';
import { DraftCoordinator } from '../drafts/draft-coordinator.service.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { CollaborationDocumentService } from './collaboration-document.service.js';
import { MonitoringService } from './monitoring.service.js';

const databaseUrl = process.env.COVE_INTEGRATION_DATABASE_URL;

it.skipIf(!databaseUrl)('saves a live draft in one statement and merges competing replicas before acknowledging durability', async () => {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl! }), log: [{ emit: 'event', level: 'query' }] });
  let statements = 0;
  client.$on('query', () => { statements++; });
  const db = client as unknown as PrismaService;
  const first = new CollaborationDocumentService(db, new DraftCoordinator(db));
  const second = new CollaborationDocumentService(db, new DraftCoordinator(db));
  const id = randomUUID();
  const peer = new Y.Doc();
  const other = new Y.Doc();
  try {
    await client.user.create({ data: { id, authUserId: id, email: id + '@test.invalid', displayName: 'Student' } });
    await client.organization.create({ data: { id, slug: id, name: 'Monitoring test' } });
    await client.academy.create({ data: { id, slug: id, name: 'Monitoring test', organizationId: id } });
    await client.course.create({ data: { id, academyId: id, title: 'Monitoring test', createdByUserId: id } });
    await client.exerciseDraft.create({ data: { id, userId: id, sourceMaterialId: id, courseId: id, code: '' } });
    statements = 0;
    await first.load(id);
    expect(statements).toBe(2);
    peer.getText('code').insert(0, 'code');
    await first.applyUpdate(id, Y.encodeStateAsUpdate(peer));
    statements = 0;
    const initial = await first.flush(id);
    expect(initial.persisted).toBe(true);
    expect(statements).toBe(1);
    expect((await client.exerciseDraft.findUniqueOrThrow({ where: { id } })).code).toBe('code');

    Y.applyUpdate(other, (await second.sync(id, new Uint8Array([0]))).update);
    peer.getText('code').insert(0, 'A');
    other.getText('code').insert(4, 'B');
    await Promise.all([first.applyUpdate(id, Y.encodeStateAsUpdate(peer)), second.applyUpdate(id, Y.encodeStateAsUpdate(other))]);
    statements = 0;
    const writes = await Promise.all([first.flush(id), second.flush(id)]);
    expect(writes.every(write => write.persisted)).toBe(true);
    expect(statements).toBe(4);
    const saved = await client.exerciseDraft.findUniqueOrThrow({ where: { id }, include: { collaborationDocument: true } });
    expect(saved.code).toBe('AcodeB');
    expect(saved.collaborationDocument?.snapshotVersion).toBe(3n);
    const stored = new Y.Doc();
    Y.applyUpdate(stored, saved.collaborationDocument!.yjsState);
    expect(stored.getText('code').toString()).toBe(saved.code);
    stored.destroy();

    // A student can discard a draft on a different replica while a watch
    // still has a pending edit. No successful handoff or later retry is valid.
    first.beginWatch(id, 'old-visit');
    peer.getText('code').insert(0, 'late');
    await first.applyUpdate(id, Y.encodeStateAsUpdate(peer));
    await client.exerciseDraft.delete({ where: { id } });
    const acknowledgements: Array<{ persisted: boolean; discarded?: true }> = [];
    first.onFlush(event => acknowledgements.push(event));
    statements = 0;
    expect(await first.endWatch(id, 'old-visit')).toBeNull();
    expect(acknowledgements).toMatchObject([{ draftId: id, persisted: false, discarded: true }]);
    expect(first.hasUnsavedWork(id)).toBe(false);
    expect(statements).toBe(3);
    statements = 0;
    expect((await first.flush(id)).persisted).toBe(false);
    expect(statements).toBe(0);
    await expect(first.applyUpdate(id, Y.encodeStateAsUpdate(peer)))
      .rejects.toMatchObject({ code: 'MONITORING_STUDENT_UNAVAILABLE' });
    expect(statements).toBe(2);
    expect(await client.exerciseDraft.count({ where: { id } })).toBe(0);

    const project = arduinoProject('void setup() {}\nvoid loop() {}');
    const code = starterBundleFor(project);
    const sketch = randomUUID();
    await client.courseModule.create({ data: { id, courseId: id, externalKey: id, title: 'Arduino', position: 1 } });
    await client.lecture.create({ data: { id, courseModuleId: id, externalKey: id, title: 'Arduino', position: 1 } });
    await client.material.create({ data: {
      id, lectureId: id, title: 'Blink', position: 1, type: 'PROGRAMMING_EXERCISE',
      programmingExercise: { create: {
        language: 'ARDUINO', sourceProject: project, starterCode: code, externalKey: id,
        description: 'Blink', difficulty: 'EASY', submissionPolicy: 'MANUAL_REVIEW',
      } },
    } });
    await client.exerciseDraft.create({ data: { id: sketch, userId: id, sourceMaterialId: id, materialId: id, courseId: id, code } });
    statements = 0;
    const doc = await first.load(sketch);
    expect(statements).toBe(2);
    const fingerprint = first.sketchRules(sketch)!.fingerprint;
    // Measure only the detail readers, after the class scope has been resolved.
    const monitor = new MonitoringService(db, { monitoredMaterialScope: () => ({}) } as never,
      {} as never, {} as never, {} as never, {} as never);
    statements = 0;
    const preview = await monitor['loadPublicExercise']({academyId: id} as never, id);
    expect(preview?.exercise.project?.fingerprint).toEqual(fingerprint);
    expect(statements).toBe(12);
    statements = 0;
    const live = await monitor['loadExercise']({academyId: id} as never, id, id);
    expect(live?.exercise.project).toEqual(preview?.exercise.project);
    expect(statements).toBe(15);
    const editor = new Y.Doc();
    Y.applyUpdate(editor, Y.encodeStateAsUpdate(doc));
    editor.getText('code').insert(code.indexOf('void'), '// shared\n');
    const update = Y.encodeStateAsUpdate(editor);
    editor.destroy();
    statements = 0;
    await first.applyUpdate(sketch, update, fingerprint);
    expect(statements).toBe(1);
    statements = 0;
    expect((await first.flush(sketch)).persisted).toBe(true);
    expect(statements).toBe(1);
    await client.programmingExercise.update({ where: { materialId: id }, data: { sourceProject: arduinoProject('void setup() { }') } });
    await expect(first.applyUpdate(sketch, update, fingerprint)).rejects.toThrow();
  } finally {
    peer.destroy();
    other.destroy();
    await Promise.all([first.onModuleDestroy(), second.onModuleDestroy()]);
    await client.exerciseDraft.deleteMany({ where: { userId: id } });
    await client.course.deleteMany({ where: { id } });
    await client.academy.deleteMany({ where: { id } });
    await client.organization.deleteMany({ where: { id } });
    await client.user.deleteMany({ where: { id } });
    await client.$disconnect();
  }
});
