import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { expect, it } from 'vitest';
import * as Y from 'yjs';

import type { PrismaService } from '../database/prisma.service.js';
import { DraftCoordinator } from '../drafts/draft-coordinator.service.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { CollaborationDocumentService } from './collaboration-document.service.js';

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
  } finally {
    peer.destroy();
    other.destroy();
    await Promise.all([first.onModuleDestroy(), second.onModuleDestroy()]);
    await client.exerciseDraft.deleteMany({ where: { id } });
    await client.course.deleteMany({ where: { id } });
    await client.academy.deleteMany({ where: { id } });
    await client.organization.deleteMany({ where: { id } });
    await client.user.deleteMany({ where: { id } });
    await client.$disconnect();
  }
});
