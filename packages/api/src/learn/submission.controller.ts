import { frozenNativeDescriptor } from "../judge/native-admission.js";
import {
  Controller,
  HttpStatus,
  Headers,
  Optional,
  Param,
  Query,
  Sse,
} from "@nestjs/common";
import { submissionProgressEventSchema } from "@cove/shared";
import type { QueueEventsListener } from "bullmq";
import { Observable, ReplaySubject, of } from "rxjs";

import { AppException } from "../common/app-exception.js";
import { JudgeQueue } from "../judge/judge.queue.js";
import { SupabaseAuthService } from "../auth/supabase-auth.service.js";
import { SubmissionService } from "./submission.service.js";

// BullMQ publishes both queue-wide and job-specific events. Subscribe only
// to this job so a classroom burst does not fan each case out to every tab.
type SubmissionEvents = QueueEventsListener & {
  [K in "progress" | "completed" | "failed" | "delayed" as `${K}:${string}`]: QueueEventsListener[K];
};

type StreamEvent = { type: string; data: string };

/** How far a submission is and, once it is graded, the result that `getSubmission` returns. */
function resultEvent({ state, result, latest }: Awaited<ReturnType<SubmissionService["watch"]>>): StreamEvent {
  // Runs that ended by a fault of ours. The page drops the cases it has shown
  // and says that the code is being checked again.
  const retry = result ? 0 : state.executionAttempt - Number(state.status === "RUNNING");
  return { type: "result", data: JSON.stringify({ status: state.status, passedCount: state.passedCount, totalCount: state.totalCount,
    ...(retry > 0 ? { retry } : {}), ...(result ? { submission: result, latest } : {}) }) };
}

/** Comment frames keep proxies from closing an idle stream. */
const KEEP_ALIVE_MS = 15_000;
/** Finds a verdict whose queue event was lost. The events themselves are read at once. */
const CHECK_MS = 10_000;
/** A verdict always arrives well inside this; it bounds a leaked connection. */
const MAX_STREAM_MS = 5 * 60_000;

/**
 * Live submission results.
 *
 * A plain controller rather than an oRPC procedure: SSE does not fit the
 * contract model, so enqueue, fetch, and list stay in oRPC and only the stream
 * lives here. The last event carries the whole result, so a page that receives
 * it asks for nothing more. Replaces v1's polling loop, which ran up to 400 status queries
 * per submission and still left the student waiting after the result existed.
 */
// `main.ts` sets a global `api` prefix, so this must not repeat it — the route
// resolved to `/api/api/submissions/...`, the stream 404'd on every submit, and
// the client fell back to its single delayed poll. Grading took under a second
// while students waited fifteen. `AppController` uses the same bare form.
@Controller("submissions")
export class SubmissionController {
  constructor(
    private readonly submissions: SubmissionService,
    private readonly auth: SupabaseAuthService,
    @Optional() private readonly queue?: JudgeQueue,
  ) {}

  @Sse(":submissionId/stream")
  async stream(
    @Param("submissionId") submissionId: string,
    @Query("academyId") academyId: string,
    // `EventSource` cannot set headers, so the browser proxies through the web
    // app, which forwards the bearer token.
    @Headers("authorization") authorization?: string,
  ): Promise<Observable<StreamEvent>> {
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;
    if (!token) {
      throw new AppException("AUTHENTICATION_REQUIRED", HttpStatus.UNAUTHORIZED);
    }

    const identity = await this.auth.verifyAccessToken(token);
    // Authorised before attaching: a subscriber must never receive events for
    // another student's submission.
    const opened = await this.submissions.watch(identity.authUserId, { academyId, submissionId });
    if (opened.result) return of(resultEvent(opened));
    const descriptor = frozenNativeDescriptor(opened.state.executionRuntimeSnapshot);
    const family = descriptor ? this.queue?.forRuntime(descriptor) : this.queue;
    const events = family?.events;

    // Replay one event so a verdict found by the initial database check cannot
    // race ahead of the Observable subscription.
    const subject = new ReplaySubject<StreamEvent>(1);
    const timers: NodeJS.Timeout[] = [];
    let closed = false;

    const finish = () => {
      if (closed) return;
      closed = true;
      timers.forEach(clearInterval);
      timers.forEach(clearTimeout);
      events?.off<SubmissionEvents>(`progress:${submissionId}`, onProgress);
      events?.off<SubmissionEvents>(`completed:${submissionId}`, onCompleted);
      events?.off<SubmissionEvents>(`failed:${submissionId}`, onFailed);
      events?.off<SubmissionEvents>(`delayed:${submissionId}`, onDelayed);
      subject.complete();
    };

    let reading = false;
    let readAgain = false;
    let ended = false;
    /** `graded`: the grader says that it is done, so the result is read with the state. */
    const emitResult = async (graded = false) => {
      if (closed) return;
      ended ||= graded;
      if (reading) { readAgain = true; return; }
      reading = true;
      try {
        do {
          readAgain = false;
          const full = ended; ended = false;
          const seen = await this.submissions.watch(identity.authUserId, { academyId, submissionId, graded: full });
          if (closed) return;
          subject.next(resultEvent(seen));
          // Only durable committed state can terminate a stream.
          if (seen.result) { finish(); return; }
        } while (readAgain && !closed);
      } catch {
        if (!closed) subject.next({ type: "error", data: JSON.stringify({ submissionId, reason: "JUDGE_UNAVAILABLE" }) });
        finish();
      } finally { reading = false; }
    };

    const onProgress = ({ jobId, data }: { jobId: string; data: unknown }) => {
      if (jobId !== submissionId) return;
      if (descriptor?.engine === "native-java" && data && typeof data === "object" && "phase" in data &&
          (data.phase === "compiling" || data.phase === "running")) {
        subject.next({ type: "phase", data: data.phase });
        return;
      }
      const progress = submissionProgressEventSchema.safeParse(data);
      if (!progress.success || progress.data.submissionId !== submissionId) return;
      // Parse through the public schema so extra worker fields can never turn
      // into a hidden-case disclosure.
      subject.next({
        type: "progress",
        data: JSON.stringify(progress.data),
      });
    };
    const onCompleted = ({ jobId }: { jobId: string }) => {
      if (jobId !== submissionId) return;
      void emitResult(true);
    };
    const onFailed = ({ jobId }: {
      jobId: string;
      failedReason: string;
    }) => {
      if (jobId !== submissionId) return;
      void emitResult(true);
    };

    // A job is delayed only to be tried again after an engine failure.
    const onDelayed = ({ jobId }: { jobId: string }) => {
      if (jobId !== submissionId) return;
      void emitResult();
    };

    events?.on<SubmissionEvents>(`progress:${submissionId}`, onProgress);
    events?.on<SubmissionEvents>(`completed:${submissionId}`, onCompleted);
    events?.on<SubmissionEvents>(`failed:${submissionId}`, onFailed);
    events?.on<SubmissionEvents>(`delayed:${submissionId}`, onDelayed);

    // A warm worker can start before the browser subscribes. Replay its latest
    // public phase or case once, including on an EventSource reconnect.
    if (family && descriptor?.engine === "native-java") {
      void family.queue.getJob(submissionId).then(job => {
        if (!closed && job) onProgress({ jobId: submissionId, data: job.progress });
      }).catch(() => undefined);
    }

    // A submission graded between the read above and the listeners would
    // otherwise wait for the next check.
    void emitResult();

    timers.push(
      setInterval(() => subject.next({ type: "ping", data: "" }), KEEP_ALIVE_MS),
    );
    timers.push(setTimeout(finish, MAX_STREAM_MS));
    timers.push(setInterval(() => void emitResult(), CHECK_MS));

    return new Observable<StreamEvent>((subscriber) => {
      const subscription = subject.subscribe(subscriber);
      return () => {
        subscription.unsubscribe();
        finish();
      };
    });
  }
}
