import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import type { SupabaseAuthService } from "../auth/supabase-auth.service.js";
import type { PrismaService } from "../database/prisma.service.js";
import type { JudgeQueue } from "../judge/judge.queue.js";
import { SubmissionController } from "./submission.controller.js";
import type { SubmissionService } from "./submission.service.js";

const academyId = "20000000-0000-4000-8000-000000000001";
const submissionId = "50000000-0000-4000-8000-000000000001";
const SECRET = "HIDDEN_EXPECTATION_SENTINEL";

function createController(options?: { ownershipError?: Error }) {
  const events = new EventEmitter();
  const submissions = {
    assertOwnership: options?.ownershipError
      ? vi.fn().mockRejectedValue(options.ownershipError)
      : vi.fn().mockResolvedValue(undefined),
  } as unknown as SubmissionService;
  const prisma = {
    submission: {
      findUnique: vi.fn().mockResolvedValue({
        status: "RUNNING",
        passedCount: 0,
        totalCount: 2,
        executionAttempt: 1,
      }),
    },
  } as unknown as PrismaService;
  const auth = {
    verifyAccessToken: vi.fn().mockResolvedValue({
      authUserId: "10000000-0000-4000-8000-000000000001",
    }),
  } as unknown as SupabaseAuthService;
  const queue = { events } as unknown as JudgeQueue;
  return {
    events,
    prisma,
    submissions,
    controller: new SubmissionController(submissions, prisma, auth, queue),
  };
}

describe("SubmissionController.stream", () => {
  it("authorizes ownership before attaching queue listeners", async () => {
    const { controller, submissions } = createController();
    const stream = await controller.stream(
      submissionId,
      academyId,
      "Bearer access-token",
    );
    const subscription = stream.subscribe();

    expect(submissions.assertOwnership).toHaveBeenCalledWith(
      "10000000-0000-4000-8000-000000000001",
      academyId,
      submissionId,
    );
    subscription.unsubscribe();
  });

  it("does not attach when ownership is rejected", async () => {
    const { controller, events } = createController({
      ownershipError: new Error("SUBMISSION_NOT_FOUND"),
    });

    await expect(
      controller.stream(submissionId, academyId, "Bearer access-token"),
    ).rejects.toThrow("SUBMISSION_NOT_FOUND");
    expect(events.listenerCount(`progress:${submissionId}`)).toBe(0);
  });

  it("keeps concurrent students on separate job listeners and detaches each on close", async () => {
    const { controller, events } = createController();
    const streams = await Promise.all(Array.from({ length: 30 }, (_, i) =>
      controller.stream(submissionId + i, academyId, "Bearer access-token")));
    const subscriptions = streams.map(stream => stream.subscribe());
    try {
      for (const name of ["progress", "completed", "failed", "delayed"]) {
        expect(events.listenerCount(name)).toBe(0);
        expect(events.listenerCount(`${name}:${submissionId}0`)).toBe(1);
      }
    } finally {
      subscriptions.forEach(s => s.unsubscribe());
    }
    expect(events.eventNames()).toEqual([]);
  });

  it("says that a submission is checked again, never that it failed, after the first fault", async () => {
    const { controller, events, prisma } = createController();
    const row = (status: string, executionAttempt: number) => vi.mocked(prisma.submission.findUnique).mockResolvedValue({ status, passedCount: 0, totalCount: 2, executionAttempt } as never);
    const stream = await controller.stream(submissionId, academyId, "Bearer access-token");
    const received: Array<{ status: string; retry?: number }> = [];
    const subscription = stream.subscribe(event => received.push(JSON.parse(event.data)));
    const next = async (count: number) => { await vi.waitFor(() => expect(received).toHaveLength(count)); return received.at(-1); };
    expect(await next(1)).toEqual({ status: "RUNNING", passedCount: 0, totalCount: 2 });
    row("QUEUED", 1);
    events.emit(`delayed:${submissionId}`, { jobId: submissionId });
    expect(await next(2)).toEqual({ status: "QUEUED", passedCount: 0, totalCount: 2, retry: 1 });
    row("RUNNING", 2);
    events.emit(`completed:${submissionId}`, { jobId: submissionId });
    expect(await next(3)).toMatchObject({ status: "RUNNING", retry: 1 });
    row("PASSED", 2);
    events.emit(`completed:${submissionId}`, { jobId: submissionId });
    expect(await next(4)).toEqual({ status: "PASSED", passedCount: 0, totalCount: 2 });
    subscription.unsubscribe();
  });

  it("strips every non-contract field from progress events", async () => {
    const { controller, events } = createController();
    const stream = await controller.stream(
      submissionId,
      academyId,
      "Bearer access-token",
    );
    const received: Array<{ type: string; data: string }> = [];
    const subscription = stream.subscribe((event) => received.push(event));

    events.emit(`progress:${submissionId}`, {
      jobId: submissionId,
      data: {
        submissionId,
        position: 2,
        of: 2,
        outcome: "WRONG_OUTPUT",
        isSample: false,
        input: `${SECRET}_INPUT`,
        expectedOutput: `${SECRET}_OUTPUT`,
      },
    });

    const serialized = JSON.stringify(received);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).toContain("WRONG_OUTPUT");
    subscription.unsubscribe();
  });
});
