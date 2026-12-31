import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { connect } from "node:net";
import { PassThrough } from "node:stream";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { ArtifactLeaseError } from "../src/artifact-store.js";
import { NativeExecutionClient } from "../src/client.js";
import { NativeInfrastructureError, sessionMessageSchema, wireRequestSchema, type NativeSessionTest } from "../src/contract.js";
import { ByteCapture, encodeFrame, FrameDecoder, FrameInbox } from "../src/framing.js";
import { captureTestOutput, endingOf, heldBytes, nearMemoryLimit, withinMemorySlack } from "../src/guest-process.js";
import type { Jail } from "../src/launcher.js";
import { CleanupUncertainError, NativeExecutionService, type NativeBackend, type NativeSession } from "../src/service.js";
import { JailSession, type SessionHost, type TestEnd } from "../src/session.js";
import { gcc, java, manifest, request, result } from "./fixtures.js";

const signal = new AbortController().signal;
const one = { stdin: "1", timeLimitMs: 1000 };
const failed = { ...result, stdout: "", outcome: "RUNTIME_ERROR" as const };

test("only new file cache can explain growth, and shared pages still count", () => {
  const mb = 1024 * 1024;
  const held = (total: number, file: number, shared = 0) =>
    heldBytes(String(total * mb), `shmem ${shared * mb}\nfile_mapped 0\nfile ${file * mb}`);
  const before = held(10, 4);
  assert.equal(withinMemorySlack(before, held(12, 4)), false);
  assert.equal(withinMemorySlack(before, held(12, 6)), true);
  assert.equal(withinMemorySlack(before, held(12, 6, 2)), false);
  assert.equal(withinMemorySlack(before, held(9, 1)), false);
  assert.equal(withinMemorySlack(before, held(11, 4)), true);
  assert.equal(withinMemorySlack(before, held(11, 4) + 1), false);
});
test("incomplete or inconsistent memory accounts never authorize reuse", () => {
  for (const raw of ["", "0", "max", "-1", "1.2", "9007199254740992"])
    assert.throws(() => heldBytes(raw, "file 0\nshmem 0"), NativeInfrastructureError);
  for (const stat of ["file 0", "shmem 0", "file 1\nshmem 2", "file 11\nshmem 1",
    "file 0\nfile 0\nshmem 0", "file bad\nshmem 0", "file 0\nshmem -1"])
    assert.throws(() => heldBytes("10", stat), NativeInfrastructureError);
  assert.throws(() => nearMemoryLimit("", 32), NativeInfrastructureError);
  assert.equal(nearMemoryLimit(String((28 << 20) - 1), 32), false);
  assert.equal(nearMemoryLimit(String(28 << 20), 32), true);
  assert.equal(nearMemoryLimit("0", 32), true);
});

test("only a clean end of the test pipe proves the output is complete", async () => {
  for (const how of ["end", "close", "error"] as const) {
    const pipe = new PassThrough();
    const output = new ByteCapture(100);
    const completed = captureTestOutput(pipe, output);
    pipe.write("partial");
    if (how === "end") pipe.end(" answer");
    else pipe.destroy(how === "error" ? new Error("read failed") : undefined);
    assert.equal(await completed, how === "end");
    assert.equal(output.text(), how === "end" ? "partial answer" : "partial");
  }
});

/** A host that writes down what the session asks of it. */
function host(ends: (TestEnd | Error)[], overrides: Partial<SessionHost> = {}) {
  const log: string[] = [];
  let jails = 0;
  const name = (jail: Jail) => jail.cgroup;
  const session = new JailSession({
    claim: async () => { log.push(`claim ${++jails}`); return { jail: { cgroup: String(jails) } as Jail, prewarmed: jails === 1 }; },
    outlives: () => true,
    test: async (jail, { stdin }) => {
      log.push(`test ${stdin} in ${name(jail)}`);
      const end = ends.shift()!;
      if (end instanceof Error) throw end;
      return end;
    },
    dispose: async (jail) => { log.push(`dispose ${name(jail)}`); },
    alone: async ({ stdin }) => { log.push(`alone ${stdin}`); return result; },
    ...overrides,
  });
  return { session, log };
}
const run = (session: JailSession, stdin: string) => session.run({ ...one, stdin }, signal);

test("a memory boundary is decided alone after cleanup and costs at most one replay", async () => {
  const { session, log } = host([{ result, reusable: true }, { reusable: false, verifyMemory: true }]);
  for (const input of ["1", "2", "3"]) assert.equal((await run(session, input)).outcome, result.outcome);
  await session.close();
  assert.deepEqual(log, ["claim 1", "test 1 in 1", "test 2 in 1", "dispose 1", "alone 2", "alone 3"]);
});
test("uncertain cleanup or a cancellation during disposal prevents memory replay", async () => {
  for (const cancel of [true, false]) {
    const controller = new AbortController();
    const { session, log } = host([{ reusable: false, verifyMemory: true }], {
      dispose: async () => {
        if (cancel) controller.abort();
        else throw new CleanupUncertainError("left");
      },
    });
    await assert.rejects(session.run(one, controller.signal), cancel ? /abort/i : CleanupUncertainError);
    assert.deepEqual(log, ["claim 1", "test 1 in 1"]);
  }
});

test("tests that end by themselves share a jail; any other ending costs the next one a new jail", async () => {
  const { session, log } = host([
    { result, reusable: true },
    { result: failed, reusable: true },
    { result: { ...failed, outcome: "TIME_LIMIT" }, reusable: false },
    { result, reusable: true },
  ]);
  assert.equal((await run(session, "a")).timings?.prewarmed, true);
  assert.equal((await run(session, "b")).outcome, "RUNTIME_ERROR");
  assert.equal((await run(session, "c")).outcome, "TIME_LIMIT");
  assert.equal((await run(session, "d")).timings?.prewarmed, false);
  await session.close();
  await session.close();
  assert.deepEqual(log, ["claim 1", "test a in 1", "test b in 1", "test c in 1", "dispose 1", "claim 2", "test d in 2", "dispose 2"]);
});
test("an ending that is not clear is never judged: that test runs again alone, in no other jail", async () => {
  for (const unclear of [{ reusable: false }, new NativeInfrastructureError("Invalid guest test end")]) {
    const { session, log } = host([unclear, { result, reusable: true }]);
    assert.equal((await run(session, "a")).outcome, "PASSED");
    await run(session, "b");
    await session.close();
    assert.deepEqual(log, ["claim 1", "test a in 1", "dispose 1", "alone a", "claim 2", "test b in 2", "dispose 2"]);
  }
});
test("a new jail waits for the last one to be gone, and a jail too old for a test is not used", async () => {
  let old = false, gone!: () => void;
  const log: string[] = [];
  const { session } = host([{ result, reusable: true }, { result, reusable: true }], {
    outlives: () => !old,
    claim: async () => { log.push("claim"); return { jail: { cgroup: "x" } as Jail, prewarmed: false }; },
    dispose: async () => { log.push("disposing"); await new Promise<void>((resolve) => { gone = resolve; }); log.push("gone"); },
  });
  await run(session, "a");
  old = true;
  const second = run(session, "b");
  await delay(10);
  assert.deepEqual(log, ["claim", "disposing"]);
  gone();
  await second;
  assert.deepEqual(log, ["claim", "disposing", "gone", "claim"]);
});
test("cancelling, a lost lease and uncertain cleanup are never answered by running a test again", async () => {
  for (const error of [new CleanupUncertainError("left"), new ArtifactLeaseError("lapsed")]) {
    const { session, log } = host([error]);
    await assert.rejects(run(session, "a"), (thrown) => thrown === error);
    assert.ok(!log.some((entry) => entry.startsWith("alone")));
  }
  const cancelled = new AbortController();
  const { session, log } = host([new NativeInfrastructureError("Native execution cancelled")]);
  cancelled.abort();
  await assert.rejects(session.run(one, cancelled.signal), /cancelled/);
  assert.ok(!log.some((entry) => entry.startsWith("alone")));
  // Uncertain cleanup reaches whoever comes next, and the end of the session.
  const uncertain = host([{ result: failed, reusable: false }], { dispose: async () => { throw new CleanupUncertainError("left"); } });
  await run(uncertain.session, "a");
  await assert.rejects(run(uncertain.session, "b"), CleanupUncertainError);
  await assert.rejects(uncertain.session.close(), CleanupUncertainError);
});
test("the ending comes from field 52 of a zombie's stat, whatever the process called itself", () => {
  const stat = (state: string, status: number, name = "main") =>
    `42 (${name}) ${state} ${Array.from({ length: 48 }, (_, i) => i + 4).join(" ")} ${status}\n`;
  assert.deepEqual(endingOf(stat("Z", 0)), { exit: 0 });
  assert.deepEqual(endingOf(stat("Z", 7 << 8)), { exit: 7 });
  assert.deepEqual(endingOf(stat("Z", 11)), { signal: 11 });
  assert.deepEqual(endingOf(stat("Z", 6 | 0x80)), { signal: 6 });
  assert.deepEqual(endingOf(stat("Z", 1 << 8, "x) Z 1 (0")), { exit: 1 });
  for (const bad of [stat("S", 0), stat("X", 0), "", "42 (main) Z 1 2 3", stat("Z", Number.NaN)])
    assert.throws(() => endingOf(bad), /reports no ending/);
});
test("a connection's messages come one at a time, in any chunks, and end with it", async () => {
  let held = 0;
  const inbox = new FrameInbox((bytes) => { held += bytes; }, () => { held = 0; });
  const frame = encodeFrame({ n: 1 });
  const first = inbox.next();
  for (const byte of frame) inbox.push(Buffer.from([byte]));
  assert.deepEqual(await first, { n: 1 });
  assert.equal(held, 0);
  inbox.push(encodeFrame({ n: 2 }));
  assert.throws(() => inbox.push(encodeFrame({ n: 3 })), /out of turn/);
  assert.deepEqual(await inbox.next(), { n: 2 });
  assert.throws(() => inbox.push(Buffer.concat([frame, frame])), /Trailing/);
  const last = inbox.next();
  inbox.end();
  assert.equal(await last, undefined);
  assert.equal(await inbox.next(), undefined);
});
test("only Python and GCC open a session, with the submission's body and no test in it", () => {
  const wire = { protocol: 2, id: randomUUID(), operation: "session", lane: "official" };
  const session = { code: "print(1)", memoryLimitMb: 128 };
  const binarySession = { artifact: `sha256:${"a".repeat(64)}`, lease: randomUUID(), memoryLimitMb: 128 };
  const valid = (body: object) => wireRequestSchema.safeParse({ ...wire, ...body }).success;
  assert.equal(valid({ descriptor: manifest.descriptor, session }), true);
  assert.equal(valid({ descriptor: gcc, binarySession }), true);
  assert.equal(valid({ descriptor: java, binarySession }), false);
  assert.equal(valid({ descriptor: gcc, session }), false);
  assert.equal(valid({ descriptor: manifest.descriptor, session: { ...session, stdin: "" } }), false);
  assert.equal(valid({ descriptor: manifest.descriptor, session, request }), false);
  const message = (body: object) => sessionMessageSchema.safeParse(body).success;
  assert.equal(message({ test: one }), true);
  assert.equal(message({ close: true }), true);
  for (const bad of [{ test: { ...one, timeLimitMs: 10_001 } }, { test: { ...one, code: "x" } }, { test: one, close: true }, {}])
    assert.equal(message(bad), false);
});

async function fixture(open: (request: unknown) => NativeSession, overrides: Partial<NativeBackend> = {}, options = {}) {
  const directory = await mkdtemp("/tmp/cove-session-");
  const socketPath = join(directory, "s");
  const service = new NativeExecutionService({
    socketPath, manifest,
    backend: { prepare: async () => {}, execute: async () => result, openSession: open, ...overrides },
    ...options,
  });
  await service.listen();
  const client = new NativeExecutionClient({ socketPath, descriptor: manifest.descriptor, lane: "official", acquisitionTimeoutMs: 1000 });
  return {
    service, client, socketPath,
    settled: async () => {
      for (let i = 0; service.bank.snapshot().active + service.bank.snapshot().draining > 0; i++) {
        if (i > 100) throw new Error("capacity was never released");
        await delay(5);
      }
    },
    close: async () => {
      await client.dispose(); await service.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
const opening = { code: "print(1)", memoryLimitMb: 128 };
const echo = (test: NativeSessionTest) => ({ ...result, stdout: test.stdin, timings: { startupMs: 1, executionMs: 1, cleanupMs: 0, prewarmed: true } });

test("overlapping requests cannot replace the outstanding test's reply", async () => {
  const f = await fixture(() => ({ run: async (t) => echo(t), close: async () => {} }));
  try {
    const session = await f.client.session(opening);
    const first = session.run(one);
    // Each message on the socket has the same session ID. A second request
    // must be refused locally while the first one still owns the reply.
    const second = session.run({ ...one, stdin: "2" });
    const closing = session.close();
    await Promise.race([
      Promise.all([
        assert.rejects(second, /in flight/),
        assert.rejects(closing, /in flight/),
        first.then(reply => assert.equal(reply.stdout, "1")),
      ]),
      delay(1000, undefined, { ref: false }).then(() => assert.fail("Lost the first reply")),
    ]);
    assert.equal((await session.run({ ...one, stdin: "2" })).stdout, "2");
    await session.close();
    await f.settled();
  } finally { await f.close(); }
});

test("a backend returning a verdict during cancellation cannot grade the timed-out test", async () => {
  const f = await fixture(() => ({
    run: (t, s) => new Promise((resolve) => s.addEventListener("abort", () => resolve(echo(t)), { once: true })),
    close: async () => {},
  }), {}, { startupAllowanceMs: 10, cleanupAllowanceMs: 10 });
  try {
    const session = await f.client.session(opening);
    await assert.rejects(session.run({ ...one, timeLimitMs: 10 }), /CANCELLED/);
    await f.settled();
    assert.equal(f.service.bank.ready, true);
  } finally { await f.close(); }
});

test("one session answers every test on one slot and gives it back only after cleanup", async () => {
  let cleaned = false;
  const seen: unknown[] = [];
  const f = await fixture((r) => {
    seen.push(r);
    return { run: async (t) => echo(t), close: async () => { await delay(30); cleaned = true; } };
  });
  try {
    const session = await f.client.session({ ...opening, outputLimitBytes: 100 });
    for (const stdin of ["하나", "two", "x".repeat(90)]) {
      assert.equal((await session.run({ stdin, timeLimitMs: 1000 })).stdout, stdin);
      assert.deepEqual([f.service.bank.snapshot().active, f.service.bank.snapshot().draining], [1, 0]);
    }
    const closing = session.close();
    await delay(10);
    assert.deepEqual([f.service.bank.snapshot().active, f.service.bank.snapshot().draining], [1, 0]);
    await closing;
    assert.equal(cleaned, true);
    assert.equal(f.service.bank.snapshot().memoryMb, 0);
    assert.deepEqual(seen, [{ ...opening, outputLimitBytes: 100 }]);
    await assert.rejects(session.run(one), /ended/);
    assert.equal((await f.client.health()).ready, true);
  } finally { await f.close(); }
});
test("a session waits for a slot as a case does, and reports the wait once", async () => {
  const f = await fixture(() => ({ run: async (t) => echo(t), close: async () => {} }));
  try {
    const held = [f.service.bank.acquire(128, "official"), f.service.bank.acquire(128, "official")];
    const waiting = f.client.session(opening);
    await delay(60);
    held[0].cleaned();
    const session = await waiting;
    assert.ok((await session.run(one)).timings!.acquisitionMs! >= 40);
    assert.equal((await session.run(one)).timings!.acquisitionMs, 0);
    await session.close();
    held[1].cleaned();
  } finally { await f.close(); }
});
test("a worker that cancels or disappears ends the session and its running test", async () => {
  for (const leave of ["abort", "dispose"] as const) {
    let aborted = false, closed = false;
    const f = await fixture(() => ({
      run: (_t, s) => new Promise((_, reject) => s.addEventListener("abort", () => { aborted = true; reject(new NativeInfrastructureError("Native execution cancelled")); })),
      close: async () => { closed = true; },
    }));
    try {
      const controller = new AbortController();
      const session = await f.client.session({ ...opening, signal: controller.signal });
      const running = assert.rejects(session.run(one));
      await delay(20);
      if (leave === "abort") controller.abort(); else await f.client.dispose();
      await running;
      await f.settled();
      assert.deepEqual([aborted, closed], [true, true]);
      assert.equal(f.service.bank.ready, true);
    } finally { await f.close(); }
  }
});
test("disconnect holds CPU and memory until cleanup succeeds or quarantines the slot", { timeout: 5000 }, async () => {
  for (const failure of [undefined, new CleanupUncertainError("left"), new Error("close failed")]) {
    let started!: () => void, closing!: () => void, finish!: () => void;
    const running = new Promise<void>(resolve => { started = resolve; });
    const disposing = new Promise<void>(resolve => { closing = resolve; });
    const cleanup = new Promise<void>(resolve => { finish = resolve; });
    const f = await fixture(() => ({
      run: (_test, signal) => new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        started();
      }),
      close: async () => {
        closing();
        await cleanup;
        if (failure) throw failure;
      },
    }));
    const bank = f.service.bank;
    const other = bank.acquire(128, "official");
    try {
      const session = await f.client.session(opening);
      const cancelled = assert.rejects(session.run(one));
      await running;
      const reserved = bank.snapshot().memoryMb;
      await f.client.dispose();
      await Promise.all([cancelled, disposing]);
      assert.equal(bank.idleSlots, 0);
      assert.equal(bank.snapshot().memoryMb, reserved);
      assert.throws(() => bank.acquire(128, "official"), /capacity unavailable/);
      finish();
      other.cleaned();
      await f.settled();
      assert.equal(bank.ready, !failure);
      assert.equal(bank.snapshot().quarantined, failure ? 1 : 0);
      if (failure) {
        assert.ok(bank.snapshot().memoryMb > 0);
        assert.throws(() => bank.acquire(128, "official"), /capacity unavailable/);
      } else {
        assert.equal(bank.snapshot().memoryMb, 0);
        assert.equal(bank.idleSlots, 2);
        bank.acquire(128, "official").cleaned();
      }
    } finally {
      finish();
      other.cleaned();
      await f.close();
    }
  }
});
test("a test that outlasts twice its allowance is cancelled, never judged", async () => {
  const f = await fixture(() => ({
    run: (_t, s) => new Promise((_, reject) => s.addEventListener("abort", () => reject(new NativeInfrastructureError("Native execution cancelled")))),
    close: async () => {},
  }), {}, { startupAllowanceMs: 10, cleanupAllowanceMs: 10 });
  try {
    const session = await f.client.session(opening);
    await assert.rejects(session.run({ stdin: "", timeLimitMs: 20 }), /CANCELLED/);
    await f.settled();
    assert.equal(f.service.bank.ready, true);
  } finally { await f.close(); }
});
test("a broken runtime or uncertain cleanup withdraws the node, as a single case does", async () => {
  for (const [session, state] of [
    [{ run: async () => { throw new NativeInfrastructureError("no jail starts"); }, close: async () => {} }, 0],
    [{ run: async () => result, close: async () => { throw new CleanupUncertainError("left"); } }, 1],
  ] as const) {
    const f = await fixture(() => session);
    try {
      const open = await f.client.session(opening);
      // The caller's own `finally { close }` must not hide what went wrong.
      await assert.rejects(open.run(one).finally(() => open.close()), /INFRASTRUCTURE/);
      assert.equal(f.service.bank.ready, false);
      assert.equal(f.service.bank.snapshot().quarantined, state);
    } finally { await f.close(); }
  }
});
test("a message that is no test ends the connection without judging the runtime", async () => {
  let ran = 0;
  const f = await fixture(() => ({ run: async (t) => { ran++; return echo(t); }, close: async () => {} }));
  try {
    const socket = connect(f.socketPath);
    socket.on("error", () => {});
    const decoder = new FrameDecoder();
    socket.write(encodeFrame({ protocol: 2, id: randomUUID(), descriptor: manifest.descriptor, operation: "session", lane: "official", session: opening }));
    const opened = await new Promise<any>((resolve) => socket.on("data", (chunk) => { const value = decoder.push(chunk); if (value) resolve(value); }));
    assert.equal(opened.opened, true);
    const closed = new Promise((resolve) => socket.once("close", resolve));
    socket.write(encodeFrame({ test: { stdin: "", timeLimitMs: 60_000 } }));
    await closed;
    await f.settled();
    assert.equal(ran, 0);
    assert.equal(f.service.bank.ready, true);
  } finally { await f.close(); }
});
test("a runtime without sessions refuses one", async () => {
  const f = await fixture(() => { throw new Error("never"); }, { openSession: undefined });
  try {
    await assert.rejects(f.client.session(opening), /INVALID_REQUEST/);
    assert.equal(f.service.bank.ready, true);
  } finally { await f.close(); }
});
