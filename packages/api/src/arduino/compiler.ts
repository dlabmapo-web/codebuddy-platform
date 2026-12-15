import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { decodeFileBundle } from '@cove/shared';
import { targetSchema, validHex } from './runtime.js';

const response = z
  .array(targetSchema.omit({ cached: true }).extend({ hex: z.string().max(850000).optional() }))
  .length(2);
export type Compiler = (code: string, signal: AbortSignal) => Promise<z.infer<typeof response>>;

/** A disposable compiler with no mounts, network, USB, credentials or shared cache. */
function launch(image: string) {
  const name = 'cove-arduino-' + randomUUID();
  const child = spawn(
    'docker',
    [
      'run',
      '--rm',
      '-i',
      '--name',
      name,
      '--pull=never',
      '--network=none',
      '--read-only',
      '--user=65534:65534',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--cpus=1',
      '--memory=1g',
      '--memory-swap=1g',
      '--pids-limit=128',
      '--log-driver=none',
      '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=512m',
      image,
    ],
    { stdio: ['pipe', 'pipe', 'ignore'] },
  );
  const chunks: Buffer[] = [];
  let length = 0;
  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    child.kill('SIGKILL');
    execFile('docker', ['rm', '-f', name], { timeout: 5000 }, () => {});
  }
  const closed = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  child.stdin.on('error', () => {
    /* handled by close */
  });
  child.stdout.on('data', (chunk: Buffer) => {
    length += chunk.length;
    if (length > 2_100_000) stop();
    else chunks.push(chunk);
  });

  async function consume(input: string, signal: AbortSignal) {
    const timer = setTimeout(stop, 30000);
    signal.addEventListener('abort', stop, { once: true });
    child.stdin.end(input);
    const status = await closed;
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    if (status !== 0 || stopped) throw Error(stopped ? 'timeout' : 'compiler unavailable');
    const results = response.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    for (const [idx, t] of results.entries()) {
      if (t.board !== (idx === 0 ? 'uno' : 'mega')) throw Error('Unexpected target');
      if (t.ok && (!t.hex || !validHex(t.hex, t.board))) throw Error('Invalid application firmware');
    }
    return results;
  }
  return { consume, closed, stop };
}

// Overlap Docker startup with the previous build. Only empty containers
// waiting on stdin enter standby, and each leaves the set before receiving
// any bytes. Never recycle a running compiler or a student's filesystem.
export class CompilerPool {
  private readonly idle = new Map<ReturnType<typeof launch>, NodeJS.Timeout>();
  private closing = false;

  constructor(
    private readonly image: string,
    private readonly standby: number,
  ) {
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw Error('Pin ARDUINO_IMAGE to a local image ID');
    for (let i = 0; i < standby; i++) this.prepare();
  }

  private prepare() {
    if (this.closing || this.idle.size >= this.standby) return;
    const slot = launch(this.image);
    const timer = setTimeout(() => {
      this.idle.delete(slot);
      slot.stop();
    }, 120000);
    this.idle.set(slot, timer);
    // Never auto-respawn an idle process on failure or expiry.
    void slot.closed.then(() => {
      clearTimeout(timer);
      this.idle.delete(slot);
    });
  }

  readonly compile: Compiler = async (code, signal) => {
    signal.throwIfAborted();
    if (this.closing) throw Error('Compiler stopping');
    const files = decodeFileBundle(code);
    if (!files?.length || files.length > 32 || code.length > 100000) throw Error('Malformed sketch');
    const slot = this.idle.keys().next().value ?? launch(this.image);
    clearTimeout(this.idle.get(slot));
    this.idle.delete(slot);
    const result = slot.consume(JSON.stringify(files), signal);
    this.prepare();
    return result;
  };

  async close() {
    this.closing = true;
    await Promise.all(
      Array.from(this.idle.keys(), (slot) => {
        slot.stop();
        return slot.closed;
      }),
    );
  }
}
