import { describe, expect, it } from "vitest";

import {
  monitoringLimits,
  monitoringWatchSummarySchema,
  watchSummaryIndicator,
} from "./monitoring.js";
import {
  documentSyncResultSchema,
  documentUpdatePayloadSchema,
  feedbackSendPayloadSchema,
  monitoringAckSchema,
  monitoringRooms,
  presencePublishPayloadSchema,
  studentSourceChangedSchema,
  resultChangedEventSchema,
  runActivityPayloadSchema,
  watchIdentitySchema,
  watchModePayloadSchema,
  watchStartPayloadSchema,
} from "./events.js";
import { z } from "zod";

const academyId = "11111111-1111-4111-8111-111111111111";
const classId = "22222222-2222-4222-8222-222222222222";
const membershipId = "33333333-3333-4333-8333-333333333333";
const draftId = "44444444-4444-4444-8444-444444444444";
const eventId = "55555555-5555-4555-8555-555555555555";

describe("monitoringRooms", () => {
  it("carries ids only, never names, emails, or code", () => {
    expect(monitoringRooms.classPresence(academyId, classId)).toBe(
      `academy:${academyId}:class:${classId}:presence`,
    );
    expect(monitoringRooms.draft(academyId, draftId)).toBe(
      `academy:${academyId}:draft:${draftId}`,
    );
    expect(monitoringRooms.teacher(academyId, membershipId)).toBe(
      `academy:${academyId}:teacher:${membershipId}`,
    );
    expect(monitoringRooms.student(academyId, membershipId)).toBe(
      `academy:${academyId}:student:${membershipId}`,
    );
  });

  it("scopes every room to one academy", () => {
    for (const room of [
      monitoringRooms.classPresence(academyId, classId),
      monitoringRooms.draft(academyId, draftId),
      monitoringRooms.teacher(academyId, membershipId),
      monitoringRooms.student(academyId, membershipId),
    ]) {
      expect(room.startsWith(`academy:${academyId}:`)).toBe(true);
    }
  });
});

describe("watchStartPayloadSchema", () => {
  const sessionId = "88888888-8888-4888-8888-888888888888";

  it("names the target but never the actor", () => {
    const parsed = watchStartPayloadSchema.parse({
      eventId,
      academyId,
      classId,
      sessionId,
      studentMembershipId: membershipId,
      teacherMembershipId: "66666666-6666-4666-8666-666666666666",
      userId: "77777777-7777-4777-8777-777777777777",
    });
    expect(parsed).not.toHaveProperty("teacherMembershipId");
    expect(parsed).not.toHaveProperty("userId");
  });

  /**
   * The workspace's own id, which is what makes two tabs two watches rather
   * than one replacing the other.
   */
  it("requires a session id", () => {
    expect(() =>
      watchStartPayloadSchema.parse({
        eventId,
        academyId,
        classId,
        studentMembershipId: membershipId,
      }),
    ).toThrow();
  });

  /**
   * Optional in the schema on purpose: an old client has to reach the handler
   * so it can be answered with `MONITORING_REFRESH_REQUIRED` and told that a
   * reload fixes it. Rejecting it here would surface as a generic payload
   * error naming no remedy.
   */
  it("admits a client that sent no protocol version", () => {
    const parsed = watchStartPayloadSchema.parse({
      eventId,
      academyId,
      classId,
      sessionId,
      studentMembershipId: membershipId,
    });
    expect(parsed.protocolVersion).toBeUndefined();
  });
});

describe("watchIdentitySchema", () => {
  const identity = {
    sessionId: "88888888-8888-4888-8888-888888888888",
    visitId: "99999999-9999-4999-8999-999999999999",
    generation: 3,
  };

  it("carries all three values together", () => {
    expect(watchIdentitySchema.parse(identity)).toEqual(identity);
  });

  /** Any one of them missing makes the other two unable to fence anything. */
  it.each(["sessionId", "visitId", "generation"] as const)(
    "rejects an identity missing %s",
    (field) => {
      const partial: Record<string, unknown> = { ...identity };
      delete partial[field];
      expect(() => watchIdentitySchema.parse(partial)).toThrow();
    },
  );
});

describe("watchModePayloadSchema", () => {
  const identity = {
    sessionId: "88888888-8888-4888-8888-888888888888",
    visitId: "99999999-9999-4999-8999-999999999999",
    generation: 3,
  };

  it("names the watch it changes", () => {
    const parsed = watchModePayloadSchema.parse({
      eventId,
      identity,
      mode: "HELPING",
    });
    expect(parsed).toMatchObject({ identity, mode: "HELPING" });
  });

  it("refuses a mode that is not one of the two", () => {
    expect(() =>
      watchModePayloadSchema.parse({ eventId, identity, mode: "ADMIN" }),
    ).toThrow();
  });

  /** A mode change with no watch to change is not a mode change. */
  it("requires an identity", () => {
    expect(() =>
      watchModePayloadSchema.parse({ eventId, mode: "HELPING" }),
    ).toThrow();
  });
});

describe("monitoringWatchSummarySchema", () => {
  const base = {
    classId: null,
    studentMembershipId: membershipId,
    draftId,
    revision: 4,
    watcherCount: 2,
    helpingCount: 1,
    indicator: "HELPING" as const,
  };

  it("carries counts and no tab detail", () => {
    const parsed = monitoringWatchSummarySchema.parse({
      ...base,
      visitIds: ["visit-1", "visit-2"],
      teacherNames: ["Ms Park"],
    });
    expect(parsed).not.toHaveProperty("visitIds");
    expect(parsed).not.toHaveProperty("teacherNames");
  });

  it("allows a student-scoped summary with no class", () => {
    expect(monitoringWatchSummarySchema.parse(base).classId).toBeNull();
  });

  it("refuses a negative count", () => {
    expect(() =>
      monitoringWatchSummarySchema.parse({ ...base, watcherCount: -1 }),
    ).toThrow();
  });
});

describe("watchSummaryIndicator", () => {
  it("prefers helping, which is the stronger claim", () => {
    expect(watchSummaryIndicator({ watcherCount: 5, helpingCount: 1 })).toBe(
      "HELPING",
    );
  });

  it("reports monitoring while anybody is reading", () => {
    expect(watchSummaryIndicator({ watcherCount: 2, helpingCount: 0 })).toBe(
      "MONITORING",
    );
  });

  it("reports nobody when the last watch has gone", () => {
    expect(watchSummaryIndicator({ watcherCount: 0, helpingCount: 0 })).toBe(
      "NONE",
    );
  });
});

describe("presencePublishPayloadSchema", () => {
  const foreground = {
    academyId, classId, materialId: draftId, courseId: null, visibility: "VISIBLE",
    focused: true, reason: "focus", active: false, sequence: 1,
  };
  it("strips client claims about the winner, socket and receipt time", () => {
    expect(presencePublishPayloadSchema.parse({
      ...foreground, selected: true, socketGeneration: "forged", sourceRevision: 20, order: 50,
    })).toEqual(foreground);
  });
  it.each([{ sequence: -1 }, { sequence: 1.5 }, { reason: "claim" }, { focused: "true" }])(
    "rejects invalid browser state %o", invalid => {
      expect(presencePublishPayloadSchema.safeParse({ ...foreground, ...invalid }).success).toBe(false);
    },
  );
  it.each([undefined, 0, -1, 1.5, 2 ** 53])("rejects a decision with revision %s", sourceRevision => {
    expect(studentSourceChangedSchema.safeParse({
      selected: true, classId, materialId: draftId, sourceRevision,
    }).success).toBe(false);
  });
  it("accepts signals rather than a state label", () => {
    const parsed = presencePublishPayloadSchema.parse({
      academyId,
      classId,
      materialId: draftId,
      courseId: null,
      visibility: "VISIBLE",
      active: true,
      state: "SOLVING",
    });
    expect(parsed).not.toHaveProperty("state");
  });

  it("rejects an unsupported visibility", () => {
    expect(
      presencePublishPayloadSchema.safeParse({
        academyId,
        classId,
        materialId: null,
        courseId: null,
        visibility: "MINIMIZED",
        active: false,
      }).success,
    ).toBe(false);
  });
});

describe("documentUpdatePayloadSchema", () => {
  it("accepts a bounded binary update", () => {
    const parsed = documentUpdatePayloadSchema.parse({
      eventId,
      draftId,
      update: new Uint8Array([1, 2, 3]),
    });
    expect(parsed.update.byteLength).toBe(3);
  });

  it("rejects an update over the size limit", () => {
    expect(
      documentUpdatePayloadSchema.safeParse({
        eventId,
        draftId,
        update: new Uint8Array(monitoringLimits.documentUpdateMaxBytes + 1),
      }).success,
    ).toBe(false);
  });

  it("rejects a plain-string document, which is what v1 broadcast", () => {
    expect(
      documentUpdatePayloadSchema.safeParse({
        eventId,
        draftId,
        update: "print(1)",
      }).success,
    ).toBe(false);
  });
});

describe("documentSyncResultSchema", () => {
  it("accepts both Socket.IO binary response representations", () => {
    expect(
      documentSyncResultSchema.parse({
        draftId,
        update: new Uint8Array([1, 2, 3]),
        stateVector: new ArrayBuffer(2),
      }),
    ).toEqual({
      draftId,
      update: new Uint8Array([1, 2, 3]),
      stateVector: new ArrayBuffer(2),
    });
  });

  it("rejects incomplete and oversized sync results", () => {
    expect(
      documentSyncResultSchema.safeParse({
        draftId,
        update: new Uint8Array(),
      }).success,
    ).toBe(false);
    expect(
      documentSyncResultSchema.safeParse({
        draftId,
        update: new ArrayBuffer(monitoringLimits.documentUpdateMaxBytes + 1),
        stateVector: new Uint8Array(),
      }).success,
    ).toBe(false);
  });
});

describe("runActivityPayloadSchema", () => {
  it("has no field for a hidden case or its expected output", () => {
    const parsed = runActivityPayloadSchema.parse({
      draftId,
      clientRunId: eventId,
      lifecycle: "COMPLETED",
      sampleCount: 2,
      passedCount: 1,
      output: "1\n",
      at: "2026-08-04T09:00:00.000Z",
      hiddenCases: [{ input: "9", expectedOutput: "81" }],
    });
    expect(parsed).not.toHaveProperty("hiddenCases");
  });

  it("bounds the echoed output", () => {
    expect(
      runActivityPayloadSchema.safeParse({
        draftId,
        clientRunId: eventId,
        lifecycle: "COMPLETED",
        sampleCount: 1,
        passedCount: 1,
        output: "a".repeat(monitoringLimits.runOutputMaxLength + 1),
        at: "2026-08-04T09:00:00.000Z",
      }).success,
    ).toBe(false);
  });
});

describe("resultChangedEventSchema", () => {
  it("summarizes a verdict without the judge's internals", () => {
    const parsed = resultChangedEventSchema.parse({
      draftId,
      submissionId: eventId,
      materialId: classId,
      status: "FAILED",
      score: 50,
      passedCount: 1,
      totalCount: 2,
      runtimeMs: 120,
      gradedAt: "2026-08-04T09:00:00.000Z",
      failureReason: "worker OOM",
      cases: [{ input: "9", expectedOutput: "81" }],
    });
    expect(parsed).not.toHaveProperty("failureReason");
    expect(parsed).not.toHaveProperty("cases");
  });
});

describe("feedbackSendPayloadSchema", () => {
  it("requires an idempotency key so a retry stores one row", () => {
    expect(
      feedbackSendPayloadSchema.safeParse({
        eventId,
        draftId,
        identity: { sessionId: eventId, visitId: draftId, generation: 1 },
        body: "try a loop",
      }).success,
    ).toBe(false);
  });

  it("trims and bounds the body", () => {
    const parsed = feedbackSendPayloadSchema.parse({
      eventId,
      draftId,
      identity: { sessionId: eventId, visitId: draftId, generation: 1 },
      idempotencyKey: eventId,
      body: "  try a loop  ",
    });
    expect(parsed.body).toBe("try a loop");
  });
});

describe("monitoringAckSchema", () => {
  const ack = monitoringAckSchema(z.object({ draftId: z.uuid() }));

  it("carries the event id back on success", () => {
    expect(ack.parse({ ok: true, eventId, data: { draftId } })).toEqual({
      ok: true,
      eventId,
      data: { draftId },
    });
  });

  it("carries a public error code and nothing else on failure", () => {
    const parsed = ack.parse({
      ok: false,
      eventId,
      code: "MONITORING_ACCESS_DENIED",
      message: 'relation "classes" does not exist',
      stack: "at PrismaClient",
    });
    expect(parsed).toEqual({ ok: false, eventId, code: "MONITORING_ACCESS_DENIED" });
  });

  it("rejects an error code outside the public vocabulary", () => {
    expect(
      ack.safeParse({ ok: false, eventId, code: "P2002" }).success,
    ).toBe(false);
  });
});
