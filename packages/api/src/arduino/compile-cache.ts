import type { Compiler } from './compiler.js';
import type { ArduinoBuild } from '../generated/prisma/client.js';

type Snapshot = Pick<
  ArduinoBuild,
  | 'academyId'
  | 'classId'
  | 'materialId'
  | 'practice'
  | 'preview'
  | 'userId'
  | 'isStarter'
  | 'sourceHash'
  | 'code'
>;
type Results = Awaited<ReturnType<Compiler>>;
type Entry = { results: Results; expires: number; bytes: number };
type Flight = { controller: AbortController; waiting: number; promise: Promise<Results> };

const ttl = 120_000;
const maxBytes = 16 * 1024 * 1024;
const maxEntries = 128;

// One instance per pinned image in one worker. sourceHash is verified before
// lookup and includes both FQBNs, profile, project version and canonical bytes.
// A Redis message never decides whether a bundle is the published starter.
export class CompileCache {
  private readonly ready = new Map<string, Entry>();
  private readonly running = new Map<string, Flight>();
  private bytes = 0;
  private counts = { compiled: 0, joined: 0, cached: 0 };

  constructor(private readonly build: Compiler) {}

  private remove(key: string, entry: Entry) {
    this.ready.delete(key);
    this.bytes -= entry.bytes;
  }

  sweep() {
    const now = Date.now();
    for (const [key, entry] of this.ready) {
      if (entry.expires <= now) this.remove(key, entry);
    }
    const counts = this.counts;
    this.counts = { compiled: 0, joined: 0, cached: 0 };
    return counts;
  }

  private remember(key: string, results: Results) {
    if (results.length !== 2 || !results.every((t) => t.ok && t.hex)) return;
    const bytes = Buffer.byteLength(JSON.stringify(results));
    if (bytes > maxBytes) return;
    for (const [oldKey, entry] of this.ready) {
      if (this.ready.size < maxEntries && this.bytes + bytes <= maxBytes) break;
      this.remove(oldKey, entry);
    }
    // Retain only the compiler's validated output. No Run IDs, leases,
    // student source, file paths or download permissions are cached.
    this.ready.set(key, { results, expires: Date.now() + ttl, bytes });
    this.bytes += bytes;
  }

  async run(row: Snapshot, signal: AbortSignal): Promise<(Results[number] & { cached?: boolean })[]> {
    signal.throwIfAborted();
    // Time macros, token pasting and line splices can make identical source
    // produce different firmware. Preserve the CLI's real clock in that case.
    if (/__(?:DATE|TIME|TIMESTAMP)__|##|%:%:|\\[ \t]*[\r\n]|\?\?[=/]/.test(row.code)) {
      this.counts.compiled++;
      return this.build(row.code, signal);
    }
    const shared = row.isStarter && row.classId && !row.practice && !row.preview;
    const key = JSON.stringify([
      row.academyId,
      row.classId,
      row.materialId,
      row.practice,
      row.preview,
      shared ? null : row.userId,
      row.sourceHash,
    ]);
    const entry = this.ready.get(key);
    if (entry) {
      if (entry.expires > Date.now()) {
        this.ready.delete(key);
        this.ready.set(key, entry);
        this.counts.cached++;
        return entry.results.map((t) => ({ ...t, durationMs: 0, cached: true }));
      }
      this.remove(key, entry);
    }

    let flight = this.running.get(key);
    if (!flight) {
      this.counts.compiled++;
      const controller = new AbortController();
      const promise = this.build(row.code, controller.signal)
        .then((results) => {
          if (!controller.signal.aborted) this.remember(key, results);
          return results;
        })
        .finally(() => {
          if (this.running.get(key)?.controller === controller) this.running.delete(key);
        });
      flight = { controller, waiting: 0, promise };
      this.running.set(key, flight);
    } else {
      this.counts.joined++;
    }
    const current = flight;
    current.waiting++;
    const cancel = () => {
      if (--current.waiting === 0) {
        if (this.running.get(key) === current) this.running.delete(key);
        current.controller.abort();
      }
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      // Keep the slot charged until the compiler actually exits, even on abort.
      const results = await current.promise;
      signal.throwIfAborted();
      return results.map((t) => ({ ...t }));
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
}
