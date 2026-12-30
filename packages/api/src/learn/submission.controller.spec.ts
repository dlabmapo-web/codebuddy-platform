import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import type { SupabaseAuthService } from "../auth/supabase-auth.service.js";
import type { JudgeQueue } from "../judge/judge.queue.js";
import { SubmissionController } from "./submission.controller.js";
import type { SubmissionService } from "./submission.service.js";

const academyId = "20000000-0000-4000-8000-000000000001";
const submissionId = "50000000-0000-4000-8000-000000000001";
const SECRET = "HIDDEN_EXPECTATION_SENTINEL";

function createController(options?: { ownershipError?: Error }) {
  const events = new EventEmitter();
  const submissions = {
    watch: options?.ownershipError
      ? vi.fn().mockRejectedValue(options.ownershipError)
      : vi.fn().mockResolvedValue({ state: { status: "RUNNING", passedCount: 0, totalCount: 2, executionAttempt: 1 } }),
  } as unknown as SubmissionService;
  const auth = {
    verifyAccessToken: vi.fn().mockResolvedValue({
      authUserId: "10000000-0000-4000-8000-000000000001",
    }),
  } as unknown as SupabaseAuthService;
  const queue = { events } as unknown as JudgeQueue;
  return {
    events,
    submissions,
    controller: new SubmissionController(submissions, auth, queue),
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

    expect(submissions.watch).toHaveBeenCalledWith(
      "10000000-0000-4000-8000-000000000001",
      { academyId, submissionId },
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
    const { controller, events, submissions } = createController();
    const row = (status: string, executionAttempt: number, result?: object) => vi.mocked(submissions.watch).mockResolvedValue({ state: { status, passedCount: 0, totalCount: 2, executionAttempt }, ...(result ? { result } : {}) } as never);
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
    row("PASSED", 2, { submissionId, score: 100 });
    events.emit(`completed:${submissionId}`, { jobId: submissionId });
    expect(await next(4)).toEqual({ status: "PASSED", passedCount: 0, totalCount: 2, submission: { submissionId, score: 100 } });
    subscription.unsubscribe();
  });

  it("gives a reconnecting page the whole result in one event, and listens to nothing", async () => {
    const { controller, events, submissions } = createController();
    vi.mocked(submissions.watch).mockResolvedValue({ state: { status: "FAILED", passedCount: 1, totalCount: 2, executionAttempt: 1 }, result: { submissionId, score: 50 } } as never);
    const received: string[] = []; let ended = false;
    (await controller.stream(submissionId, academyId, "Bearer access-token")).subscribe({ next: event => received.push(event.data), complete: () => { ended = true; } });
    expect(received.map(data => JSON.parse(data))).toEqual([{ status: "FAILED", passedCount: 1, totalCount: 2, submission: { submissionId, score: 50 } }]);
    expect(ended).toBe(true); expect(events.eventNames()).toEqual([]); expect(submissions.watch).toHaveBeenCalledTimes(1);
  });

  it("asks for the result with the state when the grader is done, and finds a lost event within ten seconds", async () => {
    vi.useFakeTimers();
    try {
      const { controller, submissions } = createController();
      const received: string[] = [];
      const subscription = (await controller.stream(submissionId, academyId, "Bearer access-token")).subscribe(event => { if (event.type === "result") received.push(JSON.parse(event.data).status); });
      await vi.advanceTimersByTimeAsync(9_000);
      // Once before it listens and once after: nothing more while nothing happens.
      expect(submissions.watch).toHaveBeenCalledTimes(2);
      vi.mocked(submissions.watch).mockResolvedValue({ state: { status: "PASSED", passedCount: 2, totalCount: 2, executionAttempt: 1 }, result: { submissionId } } as never);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(received).toEqual(["RUNNING", "PASSED"]);
      expect(vi.mocked(submissions.watch).mock.calls.map(([, input]) => input.graded ?? false)).toEqual([false, false, false]);
      subscription.unsubscribe();

      const next = createController(), other = (await next.controller.stream(submissionId, academyId, "Bearer access-token")).subscribe();
      await vi.advanceTimersByTimeAsync(0);
      next.events.emit(`completed:${submissionId}`, { jobId: submissionId });
      await vi.advanceTimersByTimeAsync(0);
      expect(next.submissions.watch).toHaveBeenLastCalledWith(expect.any(String), { academyId, submissionId, graded: true });
      other.unsubscribe();
    } finally { vi.useRealTimers(); }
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
