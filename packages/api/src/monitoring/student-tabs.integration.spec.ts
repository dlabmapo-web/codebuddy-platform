import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { Redis } from "ioredis";
import type { Server } from "socket.io";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { monitoringProtocolVersion, monitoringRooms, monitoringServerEvents, observationEvents } from "@cove/shared";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { SupportGrantResolver } from "../authorization/support-grant.resolver.js";
import type { PrismaService } from "../database/prisma.service.js";
import { DraftCoordinator } from "../drafts/draft-coordinator.service.js";
import { PrismaClient } from "../generated/prisma/client.js";
import { PointAwardService } from "../points/point-award.service.js";
import { LearningActivityAccumulator } from "../teach/learning-activity.accumulator.js";
import { CollaborationDocumentService } from "./collaboration-document.service.js";
import { MaterialObservationGateway } from "./material-observation.gateway.js";
import { MonitoringAccessService } from "./monitoring-access.service.js";
import { MonitoringMetricsService } from "./monitoring-metrics.service.js";
import { MonitoringVisitService } from "./monitoring-visit.service.js";
import { MonitoringGateway } from "./monitoring.gateway.js";
import { PresenceRegistry } from "./presence.registry.js";
import { monitoringRateRules, SocketRateLimiter } from "./socket-rate-limit.js";
import { WatchSessionRegistry } from "./watch-session.registry.js";

const databaseUrl = process.env.COVE_INTEGRATION_DATABASE_URL;
const redisUrl = process.env.MONITORING_TEST_REDIS_URL;
type StudentSocket = Parameters<MonitoringGateway["presencePublish"]>[0];
type Emission = { room: string; event: string; payload: unknown };

function scenario(tabs: 1 | 3, classes: number) {
  return {
    tabs, authUserId: randomUUID(), userId: randomUUID(), membershipId: randomUUID(),
    classIds: Array.from({ length: classes }, () => randomUUID()),
  };
}

describe.skipIf(!databaseUrl || !redisUrl)("student tab presence statements on disposable PostgreSQL and Redis", () => {
  const academyId = randomUUID();
  const courseId = randomUUID();
  const first = randomUUID();
  const second = randomUUID();
  const students = [scenario(1, 1), scenario(3, 1), scenario(1, 4), scenario(3, 4)] as const;
  const createClient = (connectionString: string) => new PrismaClient({
    adapter: new PrismaPg({ connectionString }), log: [{ level: "query", emit: "event" }],
  });
  let client: ReturnType<typeof createClient>;
  let redis: Redis;
  let gateway: MonitoringGateway;
  let presence: PresenceRegistry;
  let sql = 0;
  const emissions: Emission[] = [];
  const target = (room: string) => ({
    emit(event: string, payload: unknown) {
      emissions.push({ room, event, payload });
      return true;
    },
  });

  beforeAll(async () => {
    const db = new URL(databaseUrl!);
    if (db.hostname !== "127.0.0.1" || !["/cove_dlab_test", "/cove_navigation"].includes(db.pathname) || new URL(redisUrl!).hostname !== "127.0.0.1") {
      throw new Error("Use the disposable monitoring-reconnect harness");
    }
    client = createClient(databaseUrl!);
    client.$on("query", () => { sql++; });
    redis = new Redis(redisUrl!);
    const prisma = client as unknown as PrismaService;
    const access = new MonitoringAccessService(prisma, new AcademyAccessService(prisma, new SupportGrantResolver(prisma)));
    presence = new PresenceRegistry(redis);
    const visits = new MonitoringVisitService(prisma);
    const watches = new WatchSessionRegistry(redis);
    const observation = new MaterialObservationGateway(prisma, access, presence, watches, visits, redis);
    const activity = new LearningActivityAccumulator(prisma, redis, new PointAwardService(prisma));
    // Begin at the authenticated socket boundary. Keep the actual observation
    // fan-out in the count even when no teacher is editing the student's draft.
    const unused = undefined as never;
    gateway = new MonitoringGateway(prisma, unused, access, presence,
      new CollaborationDocumentService(prisma, new DraftCoordinator(prisma), redis),
      watches, visits, unused, unused, unused, new MonitoringMetricsService(), activity, observation);
    gateway.server = observation.server = { to: target } as unknown as Server;

    const organizationId = randomUUID();
    const teacherId = randomUUID();
    const teacherMembershipId = randomUUID();
    const classIds = students.flatMap(student => student.classIds);
    await client.organization.create({ data: { id: organizationId, name: "Presence tests", slug: `tabs-${organizationId}` } });
    await Promise.all([
      client.academy.create({ data: { id: academyId, organizationId, name: "Presence", slug: `tabs-${academyId}`, status: "ACTIVE" } }),
      client.user.createMany({ data: [
        { id: teacherId, authUserId: randomUUID(), status: "ACTIVE" },
        ...students.map(s => ({ id: s.userId, authUserId: s.authUserId, status: "ACTIVE" as const })),
      ] }),
    ]);
    await Promise.all([
      client.academyFeatureFlag.create({ data: { academyId, feature: "TEACHER_LIVE_MONITORING", isEnabled: true } }),
      client.academyMembership.createMany({ data: [
        { id: teacherMembershipId, userId: teacherId, academyId, role: "TEACHER", status: "ACTIVE" },
        ...students.map(s => ({ id: s.membershipId, userId: s.userId, academyId, role: "STUDENT" as const, status: "ACTIVE" as const })),
      ] }),
      client.course.create({ data: { id: courseId, academyId, createdByUserId: teacherId, isVisible: true, title: "Programming" } }),
    ]);
    const [, module] = await Promise.all([
      client.class.createMany({ data: classIds.map(id => ({ id, academyId, teacherMembershipId, name: `Class ${id}`, createdByUserId: teacherId })) }),
      client.courseModule.create({ data: { courseId, externalKey: randomUUID(), isVisible: true, title: "Chapter", position: 1 } }),
    ]);
    const [lecture] = await Promise.all([
      client.lecture.create({ data: { courseModuleId: module.id, externalKey: randomUUID(), isVisible: true, title: "Lesson", position: 1 } }),
      client.classCourse.createMany({ data: classIds.map(classId => ({ classId, courseId, assignedByUserId: teacherId })) }),
      client.classEnrollment.createMany({ data: students.flatMap(s => s.classIds.map(classId => ({
        classId, membershipId: s.membershipId, enrolledByUserId: teacherId,
      }))) }),
    ]);
    await client.material.createMany({ data: [first, second].map((id, index) => ({
      id, lectureId: lecture.id, type: "PROGRAMMING_EXERCISE" as const, title: "Problem", isVisible: true, position: index + 1,
    })) });
    await client.programmingExercise.createMany({ data: [first, second].map(materialId => ({
      materialId, externalKey: randomUUID(), difficulty: "EASY" as const,
    })) });
  }, 60_000);

  afterAll(async () => { await Promise.all([client?.$disconnect(), redis?.quit()]); });

  async function count(operation: () => Promise<unknown>) {
    const before = sql;
    await operation();
    return sql - before;
  }

  async function measure({ authUserId, membershipId, classIds, tabs }: ReturnType<typeof scenario>) {
    const classId = classIds[0]!;
    const openTab = () => {
      const id = randomUUID();
      const socket = {
        id, connected: true, disconnected: false, join: async () => {}, ...target(id),
        data: {
          identity: { authUserId }, generation: randomUUID(), limiter: new SocketRateLimiter(monitoringRateRules),
          invalidPayloads: 0, awarenessSequence: -1, student: null, teacher: null, watchStarts: Promise.resolve(),
        },
      } as unknown as StudentSocket;
      let sequence = 0;
      return {
        socket,
        send: (reason: "initial" | "input" | "focus" | "heartbeat", materialId: string | null, focused = true) =>
          gateway.presencePublish(socket, {
            protocolVersion: monitoringProtocolVersion, academyId, materialId,
            courseId: materialId ? courseId : null, classId: materialId ? classId : null,
            reason, sequence: ++sequence, focused, active: reason === "input", visibility: focused ? "VISIBLE" : "HIDDEN",
          }),
      };
    };
    const a = openTab();
    const b = tabs === 3 ? openTab() : a;
    const dashboard = tabs === 3 ? openTab() : null;
    const assertCurrent = async (socket: StudentSocket, materialId: string) => {
      expect(socket.data.invalidPayloads).toBe(0);
      expect(await presence.currentSource(academyId, classId, membershipId)).toMatchObject({
        materialId, socketGeneration: socket.data.generation, interruptedAt: null,
      });
      expect(emissions.findLast(e => e.room === socket.id && e.event === monitoringServerEvents.sourceChanged)?.payload)
        .toMatchObject({ selected: true, materialId, classId });
      const room = monitoringRooms.watchContext(academyId, classId, membershipId);
      expect(emissions.findLast(e => e.room === room && e.event === observationEvents.snapshot)?.payload)
        .toMatchObject({ materialId, classId, state: "SOLVING", source: socket.data.generation });
    };

    emissions.length = 0;
    const setup = await count(() => a.send("initial", first));
    await assertCurrent(a.socket, first);
    const classrooms = emissions.filter(e => e.event === monitoringServerEvents.presenceChanged);
    expect(new Set(classrooms.map(e => e.room))).toEqual(new Set(classIds.map(id => monitoringRooms.classPresence(academyId, id))));
    const hiddenSetup = dashboard ? await count(() => Promise.all([
      b.send("initial", second, false), dashboard.send("initial", null, false),
    ])) : 0;
    const active = await count(() => a.send("input", first));
    const visibleBeat = await count(() => a.send("heartbeat", first));
    const hiddenBeats = dashboard ? await count(() => Promise.all([
      b.send("heartbeat", second, false), dashboard.send("heartbeat", null, false),
    ])) : 0;
    if (dashboard) {
      for (const { socket } of [b, dashboard]) {
        expect(socket.data.invalidPayloads).toBe(0);
        expect(emissions.findLast(e => e.room === socket.id && e.event === monitoringServerEvents.sourceChanged)?.payload)
          .toMatchObject({ selected: false, classId: null, materialId: null });
      }
    }
    await assertCurrent(a.socket, first);

    // The same student changes exercises in place or in a second tab.
    const handoff = await count(() => b.send("focus", second));
    await assertCurrent(b.socket, second);
    const afterSwitch = await count(() => b.send("heartbeat", second));
    const oldTabBeats = dashboard ? await count(() => Promise.all([
      a.send("heartbeat", first, false), dashboard.send("heartbeat", null, false),
    ])) : 0;
    await assertCurrent(b.socket, second);
    expect(await presence.snapshot(academyId, classId)).toMatchObject({ onlineCount: 1, solvingCount: 1 });
    const counts = { setup, hiddenSetup, active, visibleBeat, hiddenBeats, handoff, afterSwitch, oldTabBeats };
    console.log("Student presence SQL statements", { tabs, enrolledClasses: classIds.length, ...counts });
    if (dashboard) {
      await dashboard.send("focus", null);
      expect(await presence.snapshot(academyId, classId)).toMatchObject({ onlineCount: 1, solvingCount: 0 });
      await a.send("focus", first);
      await assertCurrent(a.socket, first);
      // A hidden duplicate must not retain an authorized copy of the lesson
      // after the student moves, even when the browser hint never changes.
      const original = a.socket.data.student!.sourceRevision!;
      await client.material.update({ where: { id: first }, data: { isVisible: false } });
      try {
        await a.send("heartbeat", first);
        expect(await presence.currentSource(academyId, classId, membershipId)).toMatchObject({ materialId: null });
        expect(a.socket.data.student!.sourceRevision).toBeGreaterThan(original);
      } finally {
        await client.material.update({ where: { id: first }, data: { isVisible: true } });
      }
      const denied = a.socket.data.student!.sourceRevision!;
      await a.send("heartbeat", first);
      await assertCurrent(a.socket, first);
      expect(a.socket.data.student!.sourceRevision).toBeGreaterThan(denied);
    }
    return counts;
  }

  it("keeps statement counts independent of enrollment size and spends no SQL on steady background tabs", async () => {
    // Isolate measurements from each other since the query log belongs to the whole client.
    const one = await measure(students[0]);
    const three = await measure(students[1]);
    expect(await measure(students[2])).toEqual(one);
    expect(await measure(students[3])).toEqual(three);
    expect(one).toEqual({
      setup: 2, hiddenSetup: 0, active: 3, visibleBeat: 1, hiddenBeats: 0,
      handoff: 1, afterSwitch: 1, oldTabBeats: 0,
    });
    expect(three).toEqual({ ...one, hiddenSetup: 2 });
  }, 30_000);
});
