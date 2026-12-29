import { describe, expect, it } from "vitest";
import { GateStoppedError, NativeJobGate, type GateSlot } from "./native-job-gate.js";

/** The production shape: three slots, one kept for official work. */
const resources = {
  envelopeMemoryMb: 4096, serviceOverheadMb: 1024, physicalMemoryMb: 8192, caseOverheadMb: 128, cpuSlots: 3,
  officialReservedSlots: 1, officialReservedMemoryMb: 656, maxCaseMemoryMb: 512, maxCasePids: 8, scratchMb: 16,
  artifactStoreMb: 512, maxCompilePids: 32,
} as ConstructorParameters<typeof NativeJobGate>[0];

/** A gate on a hand-moved clock, and jobs that end only when told to. */
function harness(shape = resources) {
  let clock = 0;
  const gate = new NativeJobGate(shape, { now: () => clock });
  const started: string[] = [];
  const submit = (name: string, ownerId: string | undefined, lane: "official" | "background" = "official") => {
    let finish!: () => void;
    const end = new Promise<void>(resolve => { finish = resolve; });
    const job = { name, finish: async () => { finish(); await job.done; }, slot: undefined as GateSlot | undefined, done: Promise.resolve() as Promise<unknown> };
    job.done = gate.run({ memoryMb: 128, lane, engine: "native-cpython", ownerId }, async slot => {
      started.push(name);
      job.slot = slot;
      await end;
    });
    job.done.catch(() => undefined);
    return job;
  };
  return { gate, started, submit, advance: (ms: number) => { clock += ms; }, settle: () => new Promise<void>(resolve => setImmediate(resolve)) };
}

describe("one slot per student", () => {
  it("lets a classmate start while one student has three submissions", async () => {
    const h = harness();
    const first = h.submit("a1", "ann"), second = h.submit("a2", "ann"), third = h.submit("a3", "ann");
    const classmate = h.submit("b1", "bob");
    await h.settle();
    expect(h.started).toEqual(["a1", "b1"]);
    await first.finish(); await h.settle();
    expect(h.started).toEqual(["a1", "b1", "a2"]);
    await second.finish(); await h.settle();
    expect(h.started).toEqual(["a1", "b1", "a2", "a3"]);
    await Promise.all([third.finish(), classmate.finish()]);
  });

  it("runs twenty students in the order they arrived", async () => {
    const h = harness();
    const jobs = Array.from({ length: 20 }, (_, i) => h.submit(`s${i}`, `student-${i}`));
    for (const job of jobs) { await h.settle(); await job.finish(); }
    expect(h.started).toEqual(jobs.map(job => job.name));
  });

  it("never gives background work the slot kept for submissions", async () => {
    const h = harness();
    const repairs = [h.submit("r1", undefined, "background"), h.submit("r2", undefined, "background"), h.submit("r3", undefined, "background")];
    await h.settle();
    expect(h.started).toEqual(["r1", "r2"]);
    const live = h.submit("live", "ann");
    await h.settle();
    expect(h.started).toEqual(["r1", "r2", "live"]);
    await Promise.all([...repairs.map(job => job.finish()), live.finish()]);
  });

  it("reports what waits and for how long, by language and lane", async () => {
    const h = harness();
    const jobs = Array.from({ length: 24 }, (_, i) => h.submit(`s${i}`, `student-${i}`));
    await h.settle(); h.advance(1500);
    const late = h.submit("late", undefined, "background");
    h.advance(500);
    expect(h.gate.snapshot()).toEqual([
      { engine: "native-cpython", lane: "official", waiting: 21, oldestWaitMs: 2000 },
      { engine: "native-cpython", lane: "background", waiting: 1, oldestWaitMs: 500 },
    ]);
    for (const job of [...jobs, late]) { await h.settle(); await job.finish(); }
    expect(h.gate.snapshot()).toEqual([]);
  });

  it("tells waiting jobs apart from failures when the worker stops", async () => {
    const h = harness();
    const jobs = Array.from({ length: 5 }, (_, i) => h.submit(`s${i}`, `student-${i}`));
    await h.settle();
    h.gate.stop();
    await expect(jobs[3]!.done).rejects.toBeInstanceOf(GateStoppedError);
    await expect(jobs[4]!.done).rejects.toBeInstanceOf(GateStoppedError);
    await expect(h.gate.run({ memoryMb: 128, lane: "official", engine: "native-cpython" }, async () => 1)).rejects.toBeInstanceOf(GateStoppedError);
    await Promise.all(jobs.slice(0, 3).map(job => job.finish()));
    expect(h.started).toEqual(["s0", "s1", "s2"]);
  });
});

describe("a limit on long work", () => {
  it("keeps the slot when nobody waits, and gives it to a short program at the next test", async () => {
    const h = harness();
    const loops = ["l0", "l1", "l2"].map(name => h.submit(name, name));
    await h.settle();
    expect(loops[0]!.slot!.shouldYield()).toBe(false);
    h.advance(4000);
    // Long, but alone: stopping would help nobody.
    expect(loops[0]!.slot!.shouldYield()).toBe(false);

    const short = h.submit("short", "bob");
    await h.settle();
    expect(h.started).not.toContain("short");
    expect(loops[0]!.slot!.shouldYield()).toBe(true);
    const back = loops[0]!.slot!.yield();
    await h.settle();
    expect(h.started).toContain("short");
    // Two long programs still run, so the paused one leaves the free slot to short work.
    h.advance(700); await short.finish(); await h.settle();
    const another = h.submit("another", "cat"); await h.settle();
    expect(h.started).toContain("another");
    await another.finish();
    h.advance(300);
    await loops[1]!.finish();
    expect(await back).toBe(1000);
    await Promise.all([loops[0]!.finish(), loops[2]!.finish()]);
  });

  it("does not stop work that has used under three seconds", async () => {
    const h = harness();
    const jobs = ["a", "b", "c"].map(name => h.submit(name, name));
    await h.settle(); h.advance(2900);
    const waiting = h.submit("d", "d"); await h.settle();
    expect(jobs[0]!.slot!.shouldYield()).toBe(false);
    for (const job of [...jobs, waiting]) { await h.settle(); await job.finish(); }
  });

  it("shares two slots between long programs without starving one", async () => {
    const h = harness();
    const loops = ["l0", "l1", "l2"].map(name => h.submit(name, name));
    await h.settle(); h.advance(4000);
    const fourth = h.submit("l3", "l3"); await h.settle();
    const firstBack = loops[0]!.slot!.yield(); await h.settle();
    expect(h.started).toContain("l3");
    h.advance(4000);
    // All three slots hold long programs now: one of them stops, and its slot stays free for short work.
    expect(loops[1]!.slot!.shouldYield()).toBe(true);
    const secondBack = loops[1]!.slot!.yield(); await h.settle();
    expect(h.gate.slots().active).toBe(2);
    // The next one has had its turn: the program that waits longest takes its place.
    expect(loops[2]!.slot!.shouldYield()).toBe(true);
    const thirdBack = loops[2]!.slot!.yield(); await h.settle();
    await firstBack;
    expect(h.gate.slots().active).toBe(2);
    // It has only just returned: it may run for a while before the next change.
    expect(loops[0]!.slot!.shouldYield()).toBe(false);
    await fourth.finish(); await secondBack; await loops[0]!.finish(); await thirdBack;
    await Promise.all([loops[1]!.finish(), loops[2]!.finish()]);
  });

  it("does not stop a long program for one that has to wait for its own student", async () => {
    const h = harness();
    const ann = h.submit("a1", "ann"), bob = h.submit("b1", "bob");
    await h.settle(); h.advance(4000);
    const again = h.submit("a2", "ann"); await h.settle();
    expect(bob.slot!.shouldYield()).toBe(false);
    for (const job of [ann, bob, again]) { await h.settle(); await job.finish(); }
  });

  it("does not pause for work that could not start anyway", async () => {
    const h = harness();
    const repairs = [h.submit("r1", undefined, "background"), h.submit("r2", undefined, "background")];
    const live = h.submit("live", "ann");
    await h.settle(); h.advance(4000);
    const blockedRepair = h.submit("r3", undefined, "background");
    const sameStudent = h.submit("again", "ann");
    await h.settle();
    expect(live.slot!.shouldYield()).toBe(false);
    // Only submissions pause; a repair or a Run keeps its slot.
    expect(repairs[0]!.slot!.shouldYield()).toBe(false);
    for (const job of [...repairs, live, blockedRepair, sameStudent]) { await h.settle(); await job.finish(); }
  });

  it("frees nothing twice when the worker stops during a pause", async () => {
    const h = harness();
    const loops = ["l0", "l1", "l2"].map(name => h.submit(name, name));
    await h.settle(); h.advance(4000);
    const short = h.submit("short", "bob"); await h.settle();
    const paused = loops[0]!.slot!.yield(); paused.catch(() => undefined);
    await h.settle();
    h.gate.stop();
    await expect(paused).rejects.toBeInstanceOf(GateStoppedError);
    await loops[0]!.finish();
    expect(h.gate.slots().active).toBe(3);
    await Promise.all([short.finish(), loops[1]!.finish(), loops[2]!.finish()]);
    expect(h.gate.slots().active).toBe(0);
  });
});

/**
 * A class on a hand-moved clock. Each program is a list of test lengths, and
 * asks at every test boundary whether to give way, as grading does.
 */
async function classroom(programs: { name: string; at?: number; tests: number[] }[], shape = resources) {
  const h = harness(shape);
  let now = 0, longNow = 0;
  const timers: { at: number; go: () => void }[] = [];
  const until = (at: number) => new Promise<void>(go => { timers.push({ at, go }); });
  const seen = { ended: {} as Record<string, number>, started: {} as Record<string, number>, mostLong: 0 };
  const running = programs.map(async ({ name, at = 0, tests }) => {
    if (at) await until(at);
    await h.gate.run({ memoryMb: 128, lane: "official", engine: "native-cpython", ownerId: name }, async slot => {
      seen.started[name] = now;
      let used = 0;
      for (const [index, length] of tests.entries()) {
        if (index && slot.shouldYield()) await slot.yield();
        const long = used > 3000;
        if (long) seen.mostLong = Math.max(seen.mostLong, ++longNow);
        await until(now + length);
        if (long) longNow--;
        used += length;
      }
      seen.ended[name] = now;
    });
  });
  while (await h.settle(), timers.length) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift()!;
    h.advance(next.at - now); now = next.at; next.go();
  }
  await Promise.all(running);
  return seen;
}

describe("a class of slow programs", () => {
  const loop = (name: string, at = 0) => ({ name, at, tests: Array<number>(10).fill(2000) });
  const quick = (name: string, at: number) => ({ name, at, tests: Array<number>(10).fill(20) });

  it("runs at most two long programs at once while others wait", async () => {
    expect((await classroom(Array.from({ length: 24 }, (_, i) => loop(`l${i}`)))).mostLong).toBe(2);
  });

  it("starts a short program before long ones that wait already", async () => {
    const seen = await classroom([...Array.from({ length: 24 }, (_, i) => loop(`l${i}`)), quick("short", 60_000)]);
    // Every loop has had its first turn by then: one running test is the longest wait.
    expect(seen.started.short! - 60_000).toBeLessThanOrEqual(2000);
  });

  it("lets a short program that arrives with the class pass once each has had one turn", async () => {
    const seen = await classroom([...Array.from({ length: 24 }, (_, i) => loop(`l${i}`)), quick("short", 1)]);
    // 24 first turns of two tests on three slots.
    expect(seen.started.short).toBeLessThanOrEqual(32_000);
  });

  it("finishes a long program although short ones never stop arriving", async () => {
    const seen = await classroom([loop("long"), loop("other"), ...Array.from({ length: 600 }, (_, i) => ({ name: `s${i}`, at: i * 200, tests: Array<number>(10).fill(40) }))]);
    // They arrive for 120 seconds and need two of the three slots.
    expect(Math.max(seen.ended.long!, seen.ended.other!)).toBeLessThan(90_000);
  });

  it("works on a node with a single slot", async () => {
    const single = { ...resources, cpuSlots: 1 };
    const seen = await classroom([loop("l0"), loop("l1"), quick("short", 5000)], single);
    expect(seen.started.short! - 5000).toBeLessThanOrEqual(6000);
    expect(Object.keys(seen.ended)).toHaveLength(3);
  });
});
