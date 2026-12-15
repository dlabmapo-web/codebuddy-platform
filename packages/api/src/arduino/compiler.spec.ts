import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { arduinoProject, starterBundleFor } from '@cove/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompilerPool } from './compiler.js';

const docker = vi.hoisted(() => ({ spawn: vi.fn(), execFile: vi.fn() }));
vi.mock('node:child_process', () => docker);

const image = 'sha256:' + 'a'.repeat(64);
const code = starterBundleFor(arduinoProject('void setup(){} void loop(){}'));
const result = ['uno', 'mega'].map((board) => ({
  board,
  ok: true,
  diagnostics: '',
  durationMs: 1,
  hex: ':0100000001FE\n:00000001FF\n',
}));
function container() {
  const events = new EventEmitter();
  return Object.assign(events, {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: vi.fn(() => events.emit('close', null)),
  });
}
describe('one-use Arduino containers', () => {
  const processes: ReturnType<typeof container>[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    docker.spawn.mockImplementation(() => {
      const process = container();
      processes.push(process);
      return process;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    processes.length = 0;
  });

  it('overlaps startup but sends each source to a fresh, isolated process exactly once', async () => {
    const pool = new CompilerPool(image, 1);
    expect(processes).toHaveLength(1);
    expect(processes[0].stdin.readableLength).toBe(0);
    const first = pool.compile(code, new AbortController().signal);
    const second = pool.compile(code + ' // edited', new AbortController().signal);
    expect(processes).toHaveLength(3);
    expect(processes[0].stdin.read().toString()).not.toContain('edited');
    expect(processes[1].stdin.read().toString()).toContain('edited');
    expect(processes[2].stdin.readableLength).toBe(0);
    for (const [bin, args] of docker.spawn.mock.calls) {
      expect(bin).toBe('docker');
      expect(args).toEqual(
        expect.arrayContaining([
          '--rm',
          '--network=none',
          '--read-only',
          '--user=65534:65534',
          '--cap-drop=ALL',
          '--memory=1g',
          '--cpus=1',
          '--pids-limit=128',
          '--security-opt=no-new-privileges',
          image,
        ]),
      );
    }
    processes[0].stdout.write(JSON.stringify(result));
    processes[0].emit('close', 0);
    processes[1].stdout.write(JSON.stringify(result));
    processes[1].emit('close', 1);
    await expect(first).resolves.toEqual(result);
    await expect(second).rejects.toThrow('compiler unavailable');
    await pool.close();
    expect(processes[2].kill).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('removes failed or expired standby slots without a respawn loop and limits active time', async () => {
    const pool = new CompilerPool(image, 2);
    processes[0].emit('error', Error('unavailable'));
    await vi.advanceTimersByTimeAsync(120000);
    expect(processes).toHaveLength(2);
    expect(processes[1].kill).toHaveBeenCalledOnce();
    const timed = expect(pool.compile(code, new AbortController().signal)).rejects.toThrow('timeout');
    await vi.advanceTimersByTimeAsync(30000);
    await timed;
    expect(processes[2].kill).toHaveBeenCalledOnce();
    await pool.close();
  });

  it('starts nothing by default until there is valid work and stops on cancel', async () => {
    const pool = new CompilerPool(image, 0);
    await expect(pool.compile('invalid', new AbortController().signal)).rejects.toThrow('Malformed sketch');
    expect(processes).toHaveLength(0);
    const controller = new AbortController();
    const pending = pool.compile(code, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(processes[0].kill).toHaveBeenCalledOnce();
    expect(docker.execFile).toHaveBeenCalledOnce();
    await pool.close();
  });
});
