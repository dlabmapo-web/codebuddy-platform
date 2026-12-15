import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { monitoringTiming } from "@cove/shared";
import { MaterialObservationGateway } from "./material-observation.gateway.js";
import {
  PresenceRegistry,
  presenceKey,
  sourceKey,
  type SourceSignal,
} from "./presence.registry.js";
import { maxSourceCandidates } from "./student-source.js";

// The Lua and cross-instance ordering require a disposable Redis.
const url = process.env.MONITORING_TEST_REDIS_URL;
describe.skipIf(!url)("student source election across API instances", () => {
  const academyId = randomUUID();
  let classId: string;
  const courseId = randomUUID();
  const materialId = randomUUID();
  const run = {
    lifecycle: "COMPLETED" as const, passedCount: 1, sampleCount: 1, at: new Date().toISOString(),
  };
  let membership: string;
  let first: Redis;
  let second: Redis;
  let a: PresenceRegistry;
  let b: PresenceRegistry;

  beforeAll(() => {
    first = new Redis(url!);
    second = new Redis(url!);
    a = new PresenceRegistry(first);
    b = new PresenceRegistry(second);
  });
  beforeEach(() => {
    classId = randomUUID();
    membership = randomUUID();
  });
  afterAll(async () => { await Promise.all([first.quit(), second.quit()]); });

  function tab(generation: string, sequence = 1, change: Partial<SourceSignal> = {}): SourceSignal {
    return {
      academyId, studentMembershipId: membership, socketGeneration: generation, socketId: `socket-${generation}`,
      classId, courseId, materialId, visibility: "VISIBLE", focused: true, reason: "focus", sequence, ...change,
    };
  }
  const hidden = { visibility: "HIDDEN" as const, focused: false };
  const dashboard = { classId: null, courseId: null, materialId: null };
  function row(signal: SourceSignal, sourceRevision: number) {
    return { ...signal, classId, active: false, sourceRevision };
  }

  it("changes revision on same-tab revocation and restoration while fencing stale location commits", async () => {
    const selected = (await a.selectSource(tab("A")))!;
    const location = { classId, courseId, materialId, classIds: [classId] };
    const source = { socketGeneration: "A", sourceRevision: selected.revision };
    expect(await a.commitLocation(academyId, membership, source, location))
      .toEqual({ previous: null, revision: selected.revision });
    expect(await first.pttl(`${sourceKey(academyId, membership)}:committed`)).toBeGreaterThan(0);
    await a.publish(row(selected.current!, selected.revision));
    const denied = (await a.commitLocation(academyId, membership, source, { ...dashboard, classIds: [] }))!;
    expect(denied.previous).toEqual({ ...location, ...source });
    expect(denied.revision).toBeGreaterThan(selected.revision);
    expect(await b.currentSource(academyId, classId, membership)).toBeNull();
    expect(await b.commitLocation(academyId, membership, source, location)).toBeNull();
    const beat = (await a.selectSource(tab("A", 2, { reason: "heartbeat" })))!;
    expect(beat).toMatchObject({ revision: denied.revision, changed: false });
    const afterDenial = { ...source, sourceRevision: denied.revision };
    const restored = (await a.commitLocation(academyId, membership, afterDenial, location))!;
    expect(restored.previous).toEqual({ ...dashboard, classIds: [], ...afterDenial });
    expect(restored.revision).toBeGreaterThan(denied.revision);
    const fresh = { ...source, sourceRevision: restored.revision };
    expect(await a.commitLocation(academyId, membership, fresh, location))
      .toEqual({ previous: { ...location, ...fresh }, revision: restored.revision });
    expect(await a.publish(row(selected.current!, restored.revision))).toMatchObject({ state: "SOLVING" });
  });

  it("keeps the committed source for final disconnect when the fallback closes before authorization", async () => {
    const selected = (await a.selectSource(tab("A")))!;
    const source = { socketGeneration: "A", sourceRevision: selected.revision };
    const location = { classId, courseId, materialId, classIds: [classId, randomUUID()] };
    await a.commitLocation(academyId, membership, source, location);
    await a.publish(row(selected.current!, selected.revision));
    await b.selectSource(tab("B", 1, { ...hidden, ...dashboard, reason: "initial" }));
    const promotion = (await a.dropSource(academyId, membership, "A"))!;
    expect(promotion.current?.socketGeneration).toBe("B");
    expect(promotion.committed).toBeUndefined();
    expect(await a.commitLocation(academyId, membership, source, location)).toBeNull();
    const last = (await b.dropSource(academyId, membership, "B"))!;
    expect(last.current).toBeNull();
    expect(last.committed).toEqual({ ...location, ...source });
    expect(await b.markInterrupted(academyId, classId, membership, last.committed!.socketGeneration))
      .toMatchObject({ state: "RECONNECTING" });
    expect((await b.dropSource(academyId, membership, "B"))?.committed).toBeUndefined();
  });

  it("returns the prior verified course on a fallback confirmation without a second revision bump", async () => {
    const selected = (await a.selectSource(tab("A")))!;
    const source = { socketGeneration: "A", sourceRevision: selected.revision };
    const location = { classId, courseId, materialId, classIds: [classId] };
    await a.commitLocation(academyId, membership, source, location);
    await b.selectSource(tab("B", 1, { ...dashboard, ...hidden, reason: "initial" }));
    const fallback = (await a.dropSource(academyId, membership, "A"))!;
    const confirmed = (await b.selectSource(tab("B", 2, { ...dashboard, ...hidden, reason: "state" })))!;
    expect(confirmed.changed).toBe(false);
    const winner = { socketGeneration: "B", sourceRevision: confirmed.revision };
    expect(await b.commitLocation(academyId, membership, winner, { ...dashboard, classIds: [classId] }))
      .toEqual({ previous: { ...source, ...location }, revision: fallback.revision });
  });

  it("retains the foreground tab through hidden loads, heartbeats, reconnects and quiet reading", async () => {
    const primary = tab("A");
    const selection = (await a.selectSource(primary))!;
    expect(selection).toMatchObject({ current: primary, previous: null, changed: true });
    await a.publish(row(primary, selection.revision));
    const other = randomUUID();
    for (const [index, reason] of (["initial", "heartbeat", "reconnect", "input", "focus"] as const).entries()) {
      const update = tab("B", index + 1, { materialId: other, ...hidden, reason });
      expect(await b.selectSource(update)).toMatchObject({ current: primary, changed: false, revision: selection.revision });
      expect(await b.selectSource(tab("dashboard", index + 1, { ...dashboard, ...hidden, reason })))
        .toMatchObject({ current: primary, changed: false });
    }
    expect(await a.selectSource(tab("A", 2, { ...hidden, reason: "state" })))
      .toMatchObject({ current: { socketGeneration: "A" }, changed: false });
    expect(await b.dropSource(academyId, membership, "B")).toMatchObject({ changed: false });
    expect(await b.selectSource(tab("B", 6))).toBeNull();
    expect(await a.snapshot(academyId, classId)).toMatchObject({
      onlineCount: 1, solvingCount: 1, entries: [{ materialId, state: "SOLVING" }],
    });
  });

  it("permits a focused initial page and a focused reconnect to replace a hidden fallback", async () => {
    await a.selectSource(tab("A", 1, { ...hidden, reason: "initial" }));
    expect(await b.selectSource(tab("B", 1, { reason: "initial" })))
      .toMatchObject({ current: { socketGeneration: "B" }, changed: true });
    expect(await a.selectSource(tab("C", 1, { reason: "reconnect" })))
      .toMatchObject({ current: { socketGeneration: "B" }, changed: false });
    // C has lost focus before B blurs. It cannot inherit that late blur.
    await a.selectSource(tab("C", 2, { ...hidden, reason: "state" }));
    expect(await b.selectSource(tab("B", 2, { ...hidden, reason: "state" })))
      .toMatchObject({ current: { socketGeneration: "B" }, changed: false });
    expect(await a.selectSource(tab("D", 1, { reason: "reconnect" })))
      .toMatchObject({ current: { socketGeneration: "D" }, changed: true });
  });

  it("prefers a visible initial window until someone deliberately selects a tab", async () => {
    await a.selectSource(tab("A", 1, { ...hidden, reason: "initial" }));
    const noFocus = { focused: false, reason: "initial" as const };
    expect(await b.selectSource(tab("B", 1, noFocus))).toMatchObject({ current: { socketGeneration: "B" } });
    await a.selectSource(tab("A", 2));
    await a.selectSource(tab("A", 3, { ...hidden, reason: "state" }));
    expect(await b.selectSource(tab("C", 1, noFocus))).toMatchObject({ current: { socketGeneration: "A" } });
  });

  it("picks a newly focused page even when its initial signal arrives before the old tab's blur", async () => {
    const selected = (await a.selectSource(tab("A")))!;
    expect(await b.selectSource(tab("B", 1, { reason: "initial" })))
      .toMatchObject({ current: { socketGeneration: "A" }, changed: false });
    const promoted = (await a.selectSource(tab("A", 2, { ...hidden, reason: "state" })))!;
    expect(promoted).toMatchObject({ current: { socketGeneration: "B" }, previous: { socketGeneration: "A" }, changed: true });
    expect(promoted.revision).toBeGreaterThan(selected.revision);
  });

  it("keeps a later foreground claim when a slow initial membership read reorders receipt by one microsecond", async () => {
    const received = (await a.nextSourceOrder())!;
    expect(Number.isSafeInteger(received)).toBe(true);
    expect(await b.nextSourceOrder()).toBeGreaterThanOrEqual(received);
    await b.selectSource(tab("B", 1, { order: received + 1 }));
    expect(await a.selectSource(tab("A", 1, { order: received })))
      .toMatchObject({ current: { socketGeneration: "B" }, changed: false });
    await a.selectSource(tab("A", 2, { reason: "initial", order: received + 2 }));
    await b.selectSource(tab("B", 2, { reason: "input", order: received + 3 }));
    expect(await b.selectSource(tab("B", 3, { ...hidden, reason: "state", order: received + 4 })))
      .toMatchObject({ current: { socketGeneration: "B" }, changed: false });
  });

  it("uses foreground intent between visible windows and rejects reordered or duplicate signals", async () => {
    await a.selectSource(tab("A"));
    await b.selectSource(tab("B"));
    const same = await a.selectSource(tab("A", 4, { reason: "heartbeat" }));
    expect(same?.current?.socketGeneration).toBe("B");
    expect(await a.selectSource(tab("A", 3))).toBeNull();
    expect(await a.selectSource(tab("A", 4))).toBeNull();
    const selected = await a.selectSource(tab("A", 5, { reason: "input" }));
    expect(selected).toMatchObject({ current: { socketGeneration: "A" }, previous: { socketGeneration: "B" }, changed: true });
    expect(selected!.revision).toBeGreaterThan(same!.revision);
    const online = (await b.selectSource(tab("B", 2, dashboard)))!;
    expect(online.current?.materialId).toBeNull();
    expect(await b.publish(row(online.current!, online.revision))).toMatchObject({ state: "ONLINE", materialId: null });
    const navigation = (await b.selectSource(tab("B", 3, { reason: "state" })))!;
    expect(navigation.revision).toBeGreaterThan(online.revision);
    expect(navigation.changed).toBe(true);
    expect(await b.publish(row(navigation.current!, navigation.revision))).toMatchObject({ state: "SOLVING", materialId });
  });

  it("fences stale authorization, run, submission and removal across A → B → A on one draft", async () => {
    const firstA = (await a.selectSource(tab("A")))!;
    const stale = { socketGeneration: "A", sourceRevision: firstA.revision };
    await a.publish(row(firstA.current!, firstA.revision));
    expect(await a.recordRun(academyId, classId, membership, run, stale)).toMatchObject({ run });
    const next = (await b.selectSource(tab("B")))!;
    expect(await a.currentSource(academyId, classId, membership)).toBeNull();
    expect(await b.publish(row(next.current!, next.revision))).toMatchObject({ run: null });
    const returned = (await a.selectSource(tab("A", 2)))!;
    expect(returned.revision).toBeGreaterThan(next.revision);
    expect(await b.isSelected(academyId, membership, "A", firstA.revision)).toBe(false);
    expect(await b.isSelected(academyId, membership, "A", returned.revision)).toBe(true);
    const fresh = { socketGeneration: "A", sourceRevision: returned.revision };
    const [lateAuthorization, lateRun, lateSubmission, , valid] = await Promise.all([
      b.publish(row(firstA.current!, firstA.revision)),
      b.recordRun(academyId, classId, membership, run, stale),
      b.recordSubmission(academyId, classId, membership, randomUUID(), stale),
      b.clear(academyId, classId, membership, stale),
      a.publish(row(returned.current!, returned.revision)),
    ]);
    expect([lateAuthorization, lateRun, lateSubmission]).toEqual([null, null, null]);
    expect(valid?.state).toBe("SOLVING");
    expect(await b.currentSource(academyId, classId, membership)).toMatchObject({
      socketId: "socket-A", sourceRevision: returned.revision, run: null, latestSubmissionId: null,
    });
    expect(await b.markInterrupted(academyId, classId, membership, "A")).toBeNull();
    const submission = randomUUID();
    await Promise.all([
      a.recordRun(academyId, classId, membership, run, fresh),
      b.recordSubmission(academyId, classId, membership, submission, fresh),
      b.publish(row(returned.current!, returned.revision)),
    ]);
    expect(await b.currentSource(academyId, classId, membership)).toMatchObject({ run, latestSubmissionId: submission });
    await a.clear(academyId, classId, membership, fresh);
    expect(await b.snapshot(academyId, classId)).toMatchObject({ entries: [] });
  });

  it("only projects work into the selected class", async () => {
    const selected = (await a.selectSource(tab("A")))!;
    const another = randomUUID();
    const signal = { ...row(selected.current!, selected.revision), classId: another };
    expect(await a.publish(signal)).toBeNull();
    expect(await a.publish({ ...signal, materialId: null })).toBeNull();
    expect(await a.publish({ ...signal, materialId: null, courseId: null })).toMatchObject({ state: "ONLINE" });
    expect(await b.recordRun(academyId, another, membership, run,
      { socketGeneration: "A", sourceRevision: selected.revision })).toBeNull();
  });

  it("rejects observation work superseded during authorization and accepts fresh work on return to A", async () => {
    const initial = (await a.selectSource(tab("A")))!;
    await a.publish(row(initial.current!, initial.revision));
    let switchBeforeCommit = false;
    const gateway = new MaterialObservationGateway({
      classEnrollment: { findFirst: async () => {
        // A still has the old committed class row when B wins the election.
        if (switchBeforeCommit) await b.selectSource(tab("B"));
        return { classId };
      } },
      material: { findUnique: async () => ({ type: "PDF_DOCUMENT" }) },
    } as never, { requireStudentSelf: async () => ({ membershipId: membership }) } as never,
    a, {} as never, {} as never, first);
    const socket = { data: { generation: "A", identity: {}, limiter: { take: () => true } } } as never;
    const send = (sourceRevision: number, revision: number) => gateway.publish(socket,
      { academyId, classId, materialId, sourceRevision, revision, work: { pdfPage: revision } });
    expect(await send(initial.revision, 4)).toBe(true);
    expect(await send(initial.revision, 4)).toBe(false);
    switchBeforeCommit = true;
    expect(await send(initial.revision, 5)).toBe(false);
    switchBeforeCommit = false;
    const returned = (await a.selectSource(tab("A", 2)))!;
    await a.publish(row(returned.current!, returned.revision));
    const snapshot = () => gateway.snapshot({ academyId, classId, membershipId: membership },
      { ...row(returned.current!, returned.revision), courseId, materialId, type: "PDF_DOCUMENT", path: {
        course: { id: courseId, title: "Course" }, module: { id: randomUUID(), title: "Module" },
        lecture: { id: randomUUID(), title: "Lecture" }, exercise: { materialId, title: "Lesson" },
      } });
    expect(await snapshot()).toMatchObject({ sourceRevision: returned.revision, work: null });
    expect(await send(returned.revision, 1)).toBe(true);
    expect(await snapshot()).toMatchObject({ sourceRevision: returned.revision, revision: 1, work: { pdfPage: 1 } });
  });

  it("promotes focused, visible, then recently selected hidden tabs and preserves the final grace period", async () => {
    await a.selectSource(tab("hidden1", 1, { ...hidden, reason: "initial" }));
    await a.selectSource(tab("hidden2"));
    await a.selectSource(tab("hidden2", 2, { ...hidden, reason: "state" }));
    await b.selectSource(tab("visible", 1, { focused: false, reason: "initial" }));
    await b.selectSource(tab("focused"));
    await a.selectSource(tab("active"));
    expect(await b.hasSource(academyId, membership)).toBe(true);
    for (const [departing, selected] of [
      ["active", "focused"], ["focused", "visible"], ["visible", "hidden2"], ["hidden2", "hidden1"],
    ] as const) {
      const promoted = (await b.dropSource(academyId, membership, departing))!;
      expect(promoted.current?.socketGeneration).toBe(selected);
      expect(promoted.changed).toBe(true);
      await a.publish(row(promoted.current!, promoted.revision));
      expect(await b.markInterrupted(academyId, classId, membership, departing)).toBeNull();
    }
    expect(await a.dropSource(academyId, membership, "hidden1")).toMatchObject({ current: null, changed: true });
    expect(await b.hasSource(academyId, membership)).toBe(false);
    expect(await a.markInterrupted(academyId, classId, membership, "hidden1")).toMatchObject({ state: "RECONNECTING" });
    expect(await b.markInterrupted(academyId, classId, membership, "hidden1")).toBeNull();
    expect(await b.currentSource(academyId, classId, membership)).toMatchObject({ socketGeneration: "hidden1" });
  });

  it("expires a crashed API's source independently of background renewals", async () => {
    const selected = (await a.selectSource(tab("A")))!;
    const key = sourceKey(academyId, membership);
    const candidates = `${key}:candidates`;
    await a.publish(row(selected.current!, selected.revision));
    await b.selectSource(tab("B", 1, { ...hidden, reason: "initial" }));
    const ttl = monitoringTiming.presenceHeartbeatMs * 2 + monitoringTiming.recoveryGraceMs;
    expect(await first.pttl(key)).toBeGreaterThan(ttl - 5000);
    expect(await first.pttl(candidates)).toBeLessThanOrEqual(ttl);
    // Simulate a dead process missing two beats plus grace without sleeping a minute.
    const state = JSON.parse((await first.get(candidates))!);
    state.tabs.A.expires = 0;
    await first.set(candidates, JSON.stringify(state), "PX", ttl);
    await first.del(key);
    const recovered = (await b.selectSource(tab("B", 2, { ...hidden, reason: "heartbeat" })))!;
    expect(recovered.current?.socketGeneration).toBe("B");
    expect(recovered.revision).toBeGreaterThan(selected.revision);
    expect(await a.publish(row(selected.current!, selected.revision))).toBeNull();
    expect(await b.publish(row(recovered.current!, recovered.revision))).toMatchObject({ state: "SOLVING" });
    expect(await first.pttl(presenceKey(academyId, classId, membership))).toBeGreaterThan(0);
    expect(await b.dropSource(academyId, membership, "B")).toMatchObject({ current: null });
  });

  it("bounds the candidate set while keeping the selected student live", async () => {
    const selected = (await a.selectSource(tab("active")))!;
    await Promise.all(Array.from({ length: maxSourceCandidates + 5 }, (_, i) =>
      b.selectSource(tab(`tab-${i}`, 1, { ...hidden, reason: "initial" }))));
    const state = JSON.parse((await first.get(`${sourceKey(academyId, membership)}:candidates`))!);
    expect(Object.keys(state.tabs)).toHaveLength(maxSourceCandidates);
    expect(await a.isSelected(academyId, membership, "active", selected.revision)).toBe(true);
  });
});
