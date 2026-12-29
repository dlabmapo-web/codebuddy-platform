import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gcc, java, manifest } from "../../../grading-runtime/test/fixtures.js";
import { ExecutionTelemetry } from "./execution-telemetry.js";
import { renderNativeStatus, startNativeMonitor, type NativeNodeStatus } from "./native-monitor.js";
import { enabledEngines, FamilyHealth, RecoveryLedger } from "./native-node-health.js";

const scope = (languages?: ("PYTHON" | "C" | "CPP" | "JAVA")[]) => ({ contexts: ["live" as const], kinds: ["official" as const], maxCaseTimeLimitMs: 5000, ...(languages ? { languages } : {}) });
const node = { ...manifest, schemaVersion: 2 as const, gcc, java };

describe("the languages a release offers", () => {
  it("reads them from the admission list, where no language means Python", () => {
    expect([...enabledEngines({ ...node, eligibility: [scope()] })]).toEqual(["native-cpython"]);
    expect([...enabledEngines({ ...node, eligibility: [scope(["PYTHON", "C", "CPP"])] })]).toEqual(["native-cpython", "native-gcc"]);
    expect([...enabledEngines({ ...node, eligibility: [scope(["PYTHON"]), scope(["JAVA"])] })]).toEqual(["native-cpython", "native-java"]);
    expect([...enabledEngines({ ...manifest, eligibility: [] })]).toEqual(["native-cpython"]);
  });
});

describe("the health of one language", () => {
  const at = (clock: { ms: number }, enabled = true) => new FamilyHealth("native-gcc", enabled, () => clock.ms);

  it("says since when it is broken, and does not trust an old answer", () => {
    const clock = { ms: 0 }, health = at(clock);
    expect(health.ready).toBe(false);
    clock.ms = 5_000; health.note(true);
    expect([health.ready, health.unreadyMs]).toEqual([true, 0]);
    clock.ms = 10_000; health.note(false);
    clock.ms = 15_000; health.note(false);
    expect([health.ready, health.unreadyMs]).toEqual([false, 5_000]);
    health.note(true);
    clock.ms = 31_000;
    expect([health.ready, health.unreadyMs]).toEqual([false, 16_000]);
  });

  it("is checked again after 30, 60 and 120 seconds, and from the start after a recovery", () => {
    const clock = { ms: 0 }, health = at(clock);
    const due = (until: number) => { const times: number[] = []; for (; clock.ms <= until; clock.ms += 5_000) { health.note(false); if (health.takeReprobe()) times.push(clock.ms / 1000); } return times; };
    expect(due(240_000)).toEqual([30, 90, 210]);
    health.note(true); clock.ms += 5_000; const broken = clock.ms / 1000;
    expect(due(clock.ms + 40_000)).toEqual([broken + 30]);
  });

  it("serves only while Redis lists it, and does not take that for a broken language", () => {
    let now = 0; const health = new FamilyHealth("native-cpython", true, () => now);
    health.note(true);
    expect([health.ready, health.registered, health.serving]).toEqual([true, false, false]);
    health.noteRegistered(true); now = 5_000; health.note(true);
    expect([health.serving, health.notServingMs]).toEqual([true, 0]);
    health.noteRegistered(false); now = 12_000; health.note(true);
    // Unready would make the node restart itself, and a restart cures nothing here.
    expect([health.serving, health.notServingMs, health.unreadyMs]).toEqual([false, 7_000, 0]);
    health.noteRegistered(true); now = 28_000; health.note(true);
    // Nobody renewed it: the entry ended at 27 seconds.
    expect([health.serving, health.notServingMs]).toEqual([false, 1_000]);
  });

  it("never checks a language nobody uses", () => {
    const clock = { ms: 0 }, health = at(clock, false);
    clock.ms = 1_000_000;
    expect(health.takeReprobe()).toBe(false);
  });
});

describe("restarts a node asks for itself", () => {
  let directory: string, path: string;
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "cove-ledger-")); path = join(directory, "recovery.json"); });
  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

  it("stops after three in 30 minutes, across restarts, until the node was healthy for as long", async () => {
    let now = 1_000_000;
    // Each open is a new container: only the file carries over.
    for (let restart = 1; restart <= 3; restart++) {
      const ledger = await RecoveryLedger.open(path, () => now);
      expect(await ledger.recordExit()).toBe(true);
      now += 90_000;
    }
    const ledger = await RecoveryLedger.open(path, () => now);
    expect(ledger.total).toBe(3);
    expect(await ledger.recordExit()).toBe(false);
    expect(ledger.stopped).toBe(true);
    // The fault is still there an hour later: a person has to look, not a loop.
    now += 60 * 60_000;
    expect(await ledger.recordExit()).toBe(false);
    await ledger.noteHealthy(29 * 60_000);
    expect(ledger.stopped).toBe(true);
    await ledger.noteHealthy(30 * 60_000);
    expect(ledger.stopped).toBe(false);
    expect(await ledger.recordExit()).toBe(true);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ exits: [now], total: 4 });
  });

  it("allows a restart now and then", async () => {
    let now = 1_000_000;
    for (let i = 0; i < 6; i++) { expect(await (await RecoveryLedger.open(path, () => now)).recordExit()).toBe(true); now += 16 * 60_000; }
  });

  it("starts from a damaged file, but stays up when it cannot count", async () => {
    await writeFile(path, '{"exits":[1');
    expect(await (await RecoveryLedger.open(path)).recordExit()).toBe(true);
    const nowhere = await RecoveryLedger.open(join(directory, "missing", "recovery.json"));
    expect(await nowhere.recordExit()).toBe(false);
    expect(nowhere.stopped).toBe(true);
    expect(await (await RecoveryLedger.open(undefined)).recordExit()).toBe(false);
  });
});

describe("the native monitor", () => {
  const status: NativeNodeStatus = {
    ready: false, redis: true,
    families: [{ engine: "native-cpython", enabled: true, ready: true, runtimeReady: true, unreadyMs: 0 }, { engine: "native-gcc", enabled: true, ready: false, runtimeReady: false, unreadyMs: 61_500 },
      { engine: "native-java", enabled: false, ready: false, runtimeReady: false, unreadyMs: 90_000 }],
    slots: { active: 3, draining: 1, quarantined: 0 },
    gate: [{ engine: "native-cpython", lane: "official", waiting: 21, oldestWaitMs: 2_500 }],
    queues: [{ engine: "native-gcc", kind: "official", waiting: 4, oldestWaitMs: 70_000 }],
    recovery: { exits: 2, stopped: false },
  };
  const secret = "m".repeat(32);
  async function served(options: Partial<Parameters<typeof startNativeMonitor>[0]>, use: (get: (path: string, token?: string) => Promise<Response>) => Promise<void>) {
    // Port 0 means "off" for the monitor, so a free port is asked for first.
    const probe = (await import("node:net")).createServer().listen(0, "127.0.0.1");
    await new Promise(resolve => probe.once("listening", resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise(resolve => probe.close(resolve));
    const monitor = startNativeMonitor({ port, bind: "127.0.0.1", telemetry: new ExecutionTelemetry(), status: () => status, ...options });
    try { await use((path, token) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { connection: "close", ...(token ? { authorization: `Bearer ${token}` } : {}) } })); }
    finally { await monitor.close(); }
  }

  it("names the broken language without a token, and asks for one to read numbers", async () => {
    await served({ bind: "0.0.0.0", secret: () => secret }, async get => {
      const ready = await get("/ready");
      expect(ready.status).toBe(503);
      expect(await ready.json()).toEqual({ ready: false, redis: true, families: { "native-cpython": "ready", "native-gcc": "unready", "native-java": "disabled" } });
      expect((await get("/metrics")).status).toBe(401);
      expect((await get("/metrics", "x".repeat(32))).status).toBe(401);
      const metrics = await get("/metrics", secret);
      expect(metrics.status).toBe(200);
      expect(await metrics.text()).toContain('cove_native_family_ready{engine="native-gcc"} 0');
    });
    await served({ bind: "0.0.0.0" }, async get => { expect((await get("/metrics")).status).toBe(404); });
    await served({}, async get => { expect((await get("/metrics")).status).toBe(200); });
  });

  it("reports work waiting for a slot, which Redis counts as running", () => {
    const text = renderNativeStatus(status);
    for (const line of ['cove_native_gate_waiting{engine="native-cpython",lane="official"} 21', 'cove_native_gate_oldest_wait_seconds{engine="native-cpython",lane="official"} 2.5',
      'cove_native_gate_waiting{engine="native-gcc",lane="official"} 0', 'cove_native_queue_oldest_wait_seconds{engine="native-gcc",kind="official"} 70',
      'cove_native_family_unready_seconds{engine="native-gcc"} 61.5', 'cove_native_family_enabled{engine="native-java"} 0', 'cove_native_slots{state="active"} 3',
      "cove_native_queue_diagnostics_available 1", "cove_native_recovery_exit_total 2", "cove_native_recovery_stopped 0"]) expect(text.split("\n")).toContain(line);
    expect(renderNativeStatus({ ...status, queues: null, slots: null })).toContain("cove_native_queue_diagnostics_available 0");
  });
});
