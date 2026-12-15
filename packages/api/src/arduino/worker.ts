import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { PrismaService } from '../database/prisma.service.js';
import { redisConnection } from '../judge/judge.queue.js';
import { CompilerPool } from './compiler.js';
import { CompileCache } from './compile-cache.js';
import {
  artifactTTL,
  buildDeadline,
  enabled,
  historyTTL,
  objectPath,
  profile,
  queueDeadline,
  queueName,
  sha,
  sketchHash,
  storeRoot,
} from './runtime.js';

// Run as a separate supervisor on a dedicated Docker host, never in the HTTP process.
const url = process.env.REDIS_URL;
if (!url || !process.env.DATABASE_URL || !process.env.ARDUINO_IMAGE)
  throw Error('Missing build worker configuration');
// Fail before advertising a slot for a mismatched, missing or unpinned compiler.
const image = process.env.ARDUINO_IMAGE;
if (
  !/^sha256:[a-f0-9]{64}$/.test(image) ||
  sha(
    execFileSync(
      'docker',
      [
        'run',
        '--rm',
        '--pull=never',
        '--network=none',
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--entrypoint=cat',
        image,
        '/opt/avr-v1.json',
      ],
      { timeout: 20000 },
    ),
  ) !== profile
)
  throw Error('The Arduino worker requires the pinned avr-v1 compiler');
const concurrency = Number(process.env.ARDUINO_SLOTS ?? '1');
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32)
  throw Error('Invalid worker slots');
const root = storeRoot();
await mkdir(root, { recursive: true, mode: 0o700 });
const db = new PrismaService(
  new ConfigService({ DATABASE_URL: process.env.DATABASE_URL, DATABASE_POOL_MAX: 4 }),
);
const connection = redisConnection(url);
const queue = new Queue(queueName, { connection });
const pub = new Redis(url);
const sub = new Redis(url);
const standby = Number(process.env.ARDUINO_STANDBY ?? '0');
if (!Number.isInteger(standby) || standby < 0 || standby > concurrency) throw Error('Invalid standby slots');
const pool = new CompilerPool(image, standby);
const cache = new CompileCache(pool.compile);
const live = new Map<string, AbortController>();
const notify = (id: string) => pub.publish(queueName, id).catch(() => 0);
await sub.subscribe(queueName + '-cancel');
sub.on('message', (_, id) => live.get(id)?.abort());

const worker = new Worker<{ id: string }>(
  queueName,
  async (job) => {
    const { id } = job.data;
    const lease = randomUUID();
    const controller = new AbortController();
    const owned = { id, lease, status: 'building' };
    const claim = await db.arduinoBuild.updateManyAndReturn({
      where: { id, profile, status: 'queued', createdAt: { gt: new Date(Date.now() - queueDeadline) } },
      data: { status: 'building', lease },
      select: {
        code: true,
        academyId: true,
        fingerprint: true,
        sourceHash: true,
        userId: true,
        classId: true,
        materialId: true,
        practice: true,
        preview: true,
        isStarter: true,
      },
    });
    const row = claim[0];
    if (!row) return;
    live.set(id, controller);
    const paths: string[] = [];
    let published = false;
    try {
      await notify(id);
      if (!enabled('COMPILE', row.academyId)) throw Error('disabled');
      if (sketchHash(profile, row.fingerprint, row.code) !== row.sourceHash) throw Error('Invalid snapshot');
      const results = await cache.run(row, controller.signal);
      controller.signal.throwIfAborted();
      const success = results.every((r) => r.ok);
      const targets = results.map(({ hex, ...target }) =>
        success && hex ? { ...target, sha256: sha(hex), size: Buffer.byteLength(hex) } : target,
      );
      if (success) {
        for (const result of results) {
          const path = objectPath(id, lease, result.board);
          paths.push(path);
          await writeFile(path, result.hex!, { flag: 'wx', mode: 0o600 });
        }
      }
      const timedOut = results.some((t) => t.diagnostics === 'Compilation timed out.');
      const updated = await db.arduinoBuild.updateMany({
        where: owned,
        data: {
          status: success ? 'succeeded' : timedOut ? 'timed_out' : 'failed',
          targets,
          finishedAt: new Date(),
          expiresAt: success ? new Date(Date.now() + artifactTTL) : null,
        },
      });
      published = success && updated.count === 1;
    } catch (error) {
      const timeout = error instanceof Error && error.message === 'timeout';
      await db.arduinoBuild.updateMany({
        where: owned,
        data: {
          status: timeout ? 'timed_out' : 'failed',
          error: timeout ? 'Compilation timed out.' : 'Build service unavailable. Please retry.',
          finishedAt: new Date(),
        },
      });
    } finally {
      live.delete(id);
      if (!published) await Promise.allSettled(paths.map((path) => rm(path, { force: true })));
      await notify(id);
    }
  },
  { connection, concurrency, lockDuration: 45000, maxStalledCount: 0 },
);
worker.on('error', () => console.error('Arduino worker lost its queue connection'));

// Reconcile a durable admission if the API died before delivery. Job IDs deduplicate
// simultaneous sweeps. Expired leases cannot publish files over a newer result.
let sweeping = false;
async function sweep() {
  if (sweeping) return;
  sweeping = true;
  try {
    const counts = cache.sweep();
    if (counts.compiled || counts.joined || counts.cached)
      console.log('Arduino builds', JSON.stringify(counts));
    const now = Date.now();
    await pub.set(queueName + '-online', '1', 'EX', 45);
    const [expired, abandoned] = await Promise.all([
      db.arduinoBuild.updateManyAndReturn({
        where: {
          // Expiry must also release active slots from retired compiler profiles.
          OR: [
            { status: 'queued', createdAt: { lt: new Date(now - queueDeadline) } },
            { status: 'building', createdAt: { lt: new Date(now - buildDeadline) } },
          ],
        },
        data: { status: 'timed_out', finishedAt: new Date(), error: 'Build deadline exceeded.' },
        select: { id: true },
      }),
      db.arduinoBuild.findMany({
        where: {
          profile,
          status: 'queued',
          createdAt: { lt: new Date(now - 5000), gt: new Date(now - queueDeadline) },
        },
        select: { id: true },
        take: 500,
        orderBy: { createdAt: 'asc' },
      }),
      db.arduinoBuild.deleteMany({ where: { createdAt: { lt: new Date(now - historyTTL) } } }),
    ]);
    await Promise.all(expired.map((r) => notify(r.id)));
    if (abandoned.length)
      await queue.addBulk(
        abandoned.map((row) => ({
          name: 'compile',
          data: row,
          opts: { jobId: row.id, removeOnComplete: true, removeOnFail: true },
        })),
      );
    for (const file of await readdir(root)) {
      if (!/^[a-f0-9-]{73}-(uno|mega)\.hex$/.test(file)) continue;
      const path = join(root, file);
      const meta = await stat(path).catch(() => null);
      if (meta && meta.mtimeMs + artifactTTL + 5000 < now) await rm(path, { force: true });
    }
  } finally {
    sweeping = false;
  }
}
await sweep();
console.log('Arduino compiler ready, slots', concurrency);
const timer = setInterval(
  () => void sweep().catch(() => console.error('Arduino reconciliation failed')),
  15000,
);
async function shutdown() {
  clearInterval(timer);
  await worker.close();
  await pool.close();
  await Promise.all([pub.quit(), sub.quit(), queue.close(), db.$disconnect()]);
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
