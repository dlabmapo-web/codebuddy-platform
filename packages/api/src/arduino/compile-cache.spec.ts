import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompileCache } from './compile-cache.js';
import type { Compiler } from './compiler.js';

const starter = {
  academyId: 'academy',
  classId: 'class',
  materialId: 'lesson',
  userId: 'a',
  practice: false,
  preview: false,
  isStarter: true,
  sourceHash: 'source',
  code: 'void loop() {}',
};
const other = { ...starter, userId: 'b' };
const success = (size = 1) =>
  (['uno', 'mega'] as const).map((board) => ({
    board,
    ok: true,
    diagnostics: '',
    durationMs: 123,
    hex: 'A'.repeat(size),
  }));
const signal = () => new AbortController().signal;

describe('Arduino compilation reuse', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('joins only the exact same class starter and keeps private copies of both results', async () => {
    const compile = vi.fn(async () => success());
    const cache = new CompileCache(compile);
    const [first, second] = await Promise.all([cache.run(starter, signal()), cache.run(other, signal())]);
    first[0].hex = 'mutated';
    expect(second).toEqual(success());
    expect(await cache.run(other, signal())).toEqual(
      success().map((t) => ({ ...t, durationMs: 0, cached: true })),
    );
    expect(cache.sweep()).toEqual({ compiled: 1, joined: 1, cached: 1 });
    expect(cache.sweep()).toEqual({ compiled: 0, joined: 0, cached: 0 });
    for (const change of [
      { academyId: 'other' },
      { classId: 'other' },
      { materialId: 'other' },
      { sourceHash: 'other' },
      { isStarter: false },
      { practice: true, classId: null },
      { practice: true, classId: null, preview: true },
    ])
      await cache.run({ ...starter, ...change }, signal());
    expect(compile).toHaveBeenCalledTimes(8);
    await cache.run({ ...starter, isStarter: false }, signal());
    await cache.run({ ...other, isStarter: false }, signal());
    expect(compile).toHaveBeenCalledTimes(9);
  });

  it('does not stop another student when one cancels', async () => {
    const compile = vi.fn<Compiler>().mockResolvedValue(success());
    const cache = new CompileCache(compile);
    const first = new AbortController();
    const canceled = cache.run(starter, first.signal);
    const live = cache.run(other, signal());
    first.abort();
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' });
    expect(compile.mock.calls[0][1].aborted).toBe(false);
    expect(await live).toEqual(success());
    expect(compile).toHaveBeenCalledOnce();
  });

  it('aborts the last waiter and prevents a late completion from replacing a retry', async () => {
    const build = vi.fn<Compiler>().mockResolvedValueOnce(success(10)).mockResolvedValue(success());
    const cache = new CompileCache(build);
    const controller = new AbortController();
    const canceled = cache.run(starter, controller.signal);
    controller.abort();
    const retry = cache.run(other, signal());
    await expect(canceled).rejects.toThrow();
    expect(build.mock.calls[0][1].aborted).toBe(true);
    expect(await retry).toEqual(success());
    expect((await cache.run(starter, signal()))[0].hex).toBe('A');
  });

  it('retries after exceptions, partial results, timeouts and errors', async () => {
    const partial = success();
    partial[1].ok = false;
    partial[1].diagnostics = 'Compilation timed out.';
    const build = vi
      .fn<Compiler>()
      .mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce(partial)
      .mockResolvedValueOnce(success().slice(0, 1))
      .mockResolvedValue(success());
    const cache = new CompileCache(build);
    await expect(cache.run(starter, signal())).rejects.toThrow('offline');
    await cache.run(starter, signal());
    await cache.run(starter, signal());
    expect(await cache.run(starter, signal())).toEqual(success());
    expect(build).toHaveBeenCalledTimes(4);
  });

  it('expires after two minutes even when accessed and bounds entries and bytes by LRU', async () => {
    vi.useFakeTimers();
    const build = vi.fn(async () => success());
    const cache = new CompileCache(build);
    await cache.run(starter, signal());
    vi.advanceTimersByTime(119999);
    await cache.run(starter, signal());
    vi.advanceTimersByTime(1);
    await cache.run(starter, signal());
    expect(build).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 128; i++) await cache.run({ ...starter, sourceHash: String(i) }, signal());
    await cache.run(starter, signal());
    expect(build).toHaveBeenCalledTimes(131);
    build.mockImplementation(async () => success(850000));
    for (let i = 0; i < 10; i++) await cache.run({ ...starter, sourceHash: 'large' + i }, signal());
    await cache.run({ ...starter, sourceHash: 'large0' }, signal());
    expect(build).toHaveBeenCalledTimes(142);
  });

  it.each(['__TIME__', '__TIMESTAMP__', '__DATE__', 'a ## b', 'a %:%: b', '__TI\\\nME__'])(
    'bypasses cache and in-flight reuse for %s',
    async (code) => {
      const build = vi.fn(async () => success());
      const cache = new CompileCache(build);
      await Promise.all([starter, other].map((row) => cache.run({ ...row, code }, signal())));
      expect(build).toHaveBeenCalledTimes(2);
    },
  );
});
