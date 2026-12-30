import type { NativeExecutionClient, NativeExecutionResult } from "@cove/grading-runtime";
import { ExecutionTelemetry } from "./execution-telemetry.js";
/** Trusted monotonic durations only; no learner output and no cross-machine clock subtraction. */
export function measuredNativeClient(client: NativeExecutionClient, telemetry: ExecutionTelemetry, { sessions = false } = {}) {
  const measured = (result: NativeExecutionResult) => {
    if (result.timings) {
      telemetry.observe("prepare", result.timings.startupMs);
      telemetry.observe("execute", result.timings.executionMs);
      telemetry.observe("cleanup", result.timings.cleanupMs);
      if (result.timings.acquisitionMs !== undefined) telemetry.observe("acquire", result.timings.acquisitionMs);
    }
    // The launcher measures sub-millisecond time. Every engine result is whole
    // milliseconds: stored and published case results, and the cumulative
    // budget that sets the next case's limit, are integers.
    return { ...result, runtimeMs: Math.round(result.runtimeMs) };
  };
  return {
    version: client.version,
    run: async (request: Parameters<NativeExecutionClient["run"]>[0]) => measured(await client.run(request)),
    // Java starts a virtual machine for every test, so it has nothing to share.
    ...(sessions && client.descriptor?.engine !== "native-java"
      ? {
          async openSession(request: Parameters<NativeExecutionClient["session"]>[0]) {
            const session = await client.session(request);
            return {
              run: async (test: Parameters<typeof session.run>[0]) => measured(await session.run(test)),
              close: () => session.close(),
            };
          },
        }
      : {}),
    // A compiled language client compiles once per attempt and runs the leased artifact.
    ...(client.descriptor?.engine === "native-gcc" || client.descriptor?.engine === "native-java"
      ? {
          async compile(request: Parameters<NativeExecutionClient["compile"]>[0]) {
            const result = await client.compile(request);
            if (!result.cached) telemetry.observe("compile", result.compileMs);
            return { ...result, compileMs: Math.round(result.compileMs) };
          },
          release: (lease: string) => client.release(lease),
        }
      : {}),
    dispose: () => client.dispose(),
  };
}
