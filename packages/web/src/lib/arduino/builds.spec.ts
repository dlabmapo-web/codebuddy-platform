import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { firmware, type Build } from './builds';

const hex = ':0400000001020304F2\n:00000001FF\n';
const artifact = {ok:true, durationMs:100, diagnostics:'', size:hex.length, sha256:createHash('sha256').update(hex).digest('hex')};
const result: Build = {
  id: 'run', status:'succeeded', sourceHash:'snapshot', createdAt:new Date().toISOString(),
  expiresAt:new Date(Date.now() + 60_000).toISOString(),
  targets:[{...artifact, board:'uno'},{...artifact, board:'mega'}],
};
const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe('Arduino firmware delivery', () => {
  it.each(['uno', 'mega'] as const)('requests only the current %s HEX and checks the exact digest', async board => {
    const read = vi.fn().mockResolvedValueOnce(new Response(hex)).mockResolvedValueOnce(new Response(hex.replace('F2','F3')));
    vi.stubGlobal('fetch',read);
    await expect(firmware(result, board, signal)).resolves.toBe(hex);
    expect(read).toHaveBeenCalledWith(`/api/arduino/builds/run/firmware/${board}`, expect.objectContaining({cache:'no-store', redirect:'error'}));
    await expect(firmware(result, board, signal)).rejects.toThrow();
  });
  it('rejects an expired Run, a partial success and a failed run before delivery', async () => {
    const read = vi.fn();
    vi.stubGlobal('fetch',read);
    await expect(firmware({...result, expiresAt:'2020-01-01T00:00:00Z'}, 'uno', signal)).rejects.toThrow();
    await expect(firmware({...result, targets:result.targets.slice(0,1)}, 'uno', signal)).rejects.toThrow();
    await expect(firmware({...result, status:'failed'}, 'uno', signal)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
});
