import { describe, expect, it, vi } from "vitest";
import type { ExecutionEngine, ExecutionResult, SessionRequest } from "./execution-engine.js";
import { submissionEngine } from "./submission-session.js";

const passed: ExecutionResult = { stdout: "", stderr: "", outcome: "PASSED", runtimeMs: 1 };
const tests = (...inputs: string[]) => inputs.map(input => ({ input, limitMs: 1000 }));
const shared: SessionRequest = { code: "print(1)", memoryLimitMb: 128, outputLimitBytes: 4096, inputPromptPolicy: "IGNORE", artifact: "a", lease: "l" };

function engineWith(sessions = true) {
  const log: string[] = [];
  let opened = 0;
  const engine: ExecutionEngine = {
    version: "native-x",
    run: vi.fn(async ({ stdin }) => { log.push(`alone ${stdin}`); return passed; }),
    dispose: async () => undefined,
    ...(sessions ? { openSession: vi.fn(async () => {
      const id = ++opened;
      log.push(`open ${id}`);
      return { run: async ({ stdin }: { stdin: string }) => { log.push(`${stdin} in ${id}`); return passed; }, close: async () => { log.push(`close ${id}`); } };
    }) } : {}),
  };
  return { engine, log };
}

describe("one session for a submission's tests", () => {
  it("opens with the first test, runs every test in it, and starts again after a close", async () => {
    const { engine, log } = engineWith();
    const runner = submissionEngine(engine, tests("a", "b", "c"));
    await runner.close();
    expect(log).toEqual([]);
    for (const stdin of ["a", "b"]) await runner.engine.run({ ...shared, stdin, timeLimitMs: 1000 });
    await runner.close();
    await runner.close();
    await runner.engine.run({ ...shared, lease: "second", stdin: "c", timeLimitMs: 500 });
    await runner.close();
    expect(log).toEqual(["open 1", "a in 1", "b in 1", "close 1", "open 2", "c in 2", "close 2"]);
    // The session is told what the tests share, and no test.
    expect(vi.mocked(engine.openSession!).mock.calls).toEqual([[shared], [{ ...shared, lease: "second" }]]);
  });

  it("leaves one test, long tests, large inputs and other engines as they were", async () => {
    const kib = "x".repeat(1024);
    for (const [label, sessions, cases, used] of [
      ["one test", true, tests("a"), false],
      ["no sessions", false, tests("a", "b"), false],
      ["ten seconds", true, [{ input: "a", limitMs: 10_000 }, { input: "b", limitMs: 1000 }], true],
      ["longer", true, [{ input: "a", limitMs: 10_001 }, { input: "b", limitMs: 1000 }], false],
      ["one MiB", true, tests(kib.repeat(512), kib.repeat(512)), true],
      ["more", true, tests(kib.repeat(512), `${kib.repeat(512)}x`), false],
      ["more in bytes than in characters", true, tests("한".repeat(200_000), "한".repeat(200_000)), false],
    ] as const) {
      const { engine } = engineWith(sessions);
      const runner = submissionEngine(engine, [...cases]);
      await runner.engine.run({ ...shared, stdin: "a", timeLimitMs: 1000 });
      expect(vi.mocked(engine.run).mock.calls.length, label).toBe(used ? 0 : 1);
      await runner.close();
    }
  });

  it("fails as a run does, and says so again when it is closed", async () => {
    const { engine } = engineWith();
    engine.openSession = async () => { throw new Error("Native execution UNAVAILABLE"); };
    const runner = submissionEngine(engine, tests("a", "b"));
    await expect(runner.engine.run({ ...shared, stdin: "a", timeLimitMs: 1000 })).rejects.toThrow("UNAVAILABLE");
    await expect(runner.close()).rejects.toThrow("UNAVAILABLE");
    await runner.close();
  });
});
