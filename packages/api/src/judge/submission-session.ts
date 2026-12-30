import { POOL_CASE_TIME_LIMIT_MS } from "@cove/grading-runtime";
import type { ExecutionEngine, ExecutionSession } from "./execution-engine.js";

/** More input than this is better sent, held and freed one test at a time. */
const SESSION_INPUT_BYTES = 1024 * 1024;

/** The engine that runs one submission's tests, and what it holds between two of them. */
export type SubmissionEngine = {
  engine: ExecutionEngine;
  /** Resolves once nothing of the submission is left on the node. The next test starts again. */
  close(): Promise<void>;
};

/**
 * One session for a submission's tests, where the engine has sessions and the
 * tests fit: opened with the first one, and otherwise each test runs on its own.
 * Whoever judges the tests sees an ordinary engine, so there is one set of rules.
 */
export function submissionEngine(engine: ExecutionEngine, tests: { input: string; limitMs: number }[]): SubmissionEngine {
  const fits = engine.openSession && tests.length >= 2 &&
    tests.every(test => test.limitMs <= POOL_CASE_TIME_LIMIT_MS) &&
    tests.reduce((bytes, test) => bytes + Buffer.byteLength(test.input), 0) <= SESSION_INPUT_BYTES;
  if (!fits) return { engine, close: async () => undefined };
  let session: Promise<ExecutionSession> | undefined;
  return {
    engine: {
      get version() { return engine.version; },
      get timeScale() { return engine.timeScale; },
      run: async ({ stdin, timeLimitMs, holdStdin: _never, ...shared }) => {
        session ??= engine.openSession!(shared);
        return (await session).run({ stdin, timeLimitMs });
      },
      dispose: () => engine.dispose(),
    },
    close: async () => {
      const open = session;
      session = undefined;
      await (await open)?.close();
    },
  };
}
