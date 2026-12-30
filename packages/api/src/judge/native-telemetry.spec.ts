import { expect, it } from "vitest";
import { measuredNativeClient } from "./native-telemetry.js";
import { ExecutionTelemetry, withExecutionKind } from "./execution-telemetry.js";
import type { NativeExecutionClient } from "@cove/grading-runtime";
it("records only trusted stage durations with the active execution kind", async () => {
  const telemetry = new ExecutionTelemetry();
  const client = { version: "native", run: async () => ({ outcome: "PASSED", stdout: "forged timing", timings: { startupMs: 2, executionMs: 3, cleanupMs: 4, acquisitionMs: 1 } }) } as unknown as NativeExecutionClient;
  await withExecutionKind("sample", () => measuredNativeClient(client, telemetry).run({ code: "print(1)", stdin: "", memoryLimitMb: 128, timeLimitMs: 1000 }));
  expect(telemetry.snapshot().map(({ stage, kind, sum }) => [stage, kind, sum])).toEqual([["prepare", "sample", .002], ["execute", "sample", .003], ["cleanup", "sample", .004], ["acquire", "sample", .001]]);
});
it("reports whole-millisecond runtimes like every other engine", async () => {
  const client = { version: "native", run: async () => ({ outcome: "PASSED", stdout: "1\n", stderr: "", runtimeMs: 4.37 }) } as unknown as NativeExecutionClient;
  const result = await measuredNativeClient(client, new ExecutionTelemetry()).run({ code: "print(1)", stdin: "", memoryLimitMb: 128, timeLimitMs: 1000 });
  expect(result.runtimeMs).toBe(4);
  expect(Number.isInteger(result.runtimeMs)).toBe(true);
});

it("counts a Java compile once and forwards release for cached builds", async () => {
  const telemetry = new ExecutionTelemetry();
  let cached = false, released = "";
  const client = measuredNativeClient({
    descriptor: { engine: "native-java" },
    compile: async () => ({ compileMs: cached ? 0 : 10.6, cached }),
    release: async (lease: string) => { released = lease; },
  } as unknown as NativeExecutionClient, telemetry);
  await withExecutionKind("official", async () => {
    const source = { language: "JAVA" as const, code: "class Main {}", leaseMs: 60000 };
    expect((await client.compile!(source)).compileMs).toBe(11);
    cached = true;
    await client.compile!(source);
    await client.release!("java-lease");
  });
  expect(released).toBe("java-lease");
  expect(telemetry.snapshot()).toMatchObject([{ stage: "compile", kind: "official", count: 1 }]);
});

it("offers sessions only when they are on, never for Java, and measures their tests as any other", async () => {
  const telemetry = new ExecutionTelemetry();
  const closed: string[] = [];
  const client = (engine: string) => ({
    descriptor: { engine },
    session: async () => ({
      run: async ({ stdin }: { stdin: string }) => ({ outcome: "PASSED", stdout: stdin, stderr: "", runtimeMs: 4.6, timings: { startupMs: 2, executionMs: 3, cleanupMs: 0, acquisitionMs: 1 } }),
      close: async () => { closed.push(engine); },
    }),
  }) as unknown as NativeExecutionClient;
  expect(measuredNativeClient(client("native-cpython"), telemetry).openSession).toBeUndefined();
  expect(measuredNativeClient(client("native-java"), telemetry, { sessions: true }).openSession).toBeUndefined();
  await withExecutionKind("official", async () => {
    const session = await measuredNativeClient(client("native-gcc"), telemetry, { sessions: true }).openSession!({ code: "", memoryLimitMb: 128 });
    expect(await session.run({ stdin: "a", timeLimitMs: 1000 })).toMatchObject({ stdout: "a", runtimeMs: 5 });
    await session.close();
  });
  expect(closed).toEqual(["native-gcc"]);
  expect(telemetry.snapshot().map(({ stage, sum }) => [stage, sum])).toEqual([["prepare", .002], ["execute", .003], ["cleanup", 0], ["acquire", .001]]);
});
