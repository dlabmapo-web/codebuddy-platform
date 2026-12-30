import { connect, type Socket } from "node:net";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { nativeAnyRuntimeDescriptorSchema, sameNativeRuntime } from "@cove/shared";
import { gradingDataLimits } from "@cove/shared/grading-limits";
import {
  wireResponseSchema,
  binaryRequestSchema,
  binarySessionRequestSchema,
  compileRequestSchema,
  javaCompileRequestSchema,
  requestSchema,
  sessionRequestSchema,
  sessionTestSchema,
  STDERR_LIMIT,
  nativeRuntimeVersion,
  NativeInfrastructureError,
  type NativeAnyRuntimeDescriptor,
  type NativeBinaryRequest,
  type NativeCompileRequest,
  type NativeCompileResult,
  type NativeExecutionRequest,
  type NativeExecutionResult,
  type NativeHealth,
  type NativeSessionTest,
  type SessionMessage,
  type WireRequest,
  type WireResponse,
} from "./contract.js";
import { FrameDecoder, encodeFrame } from "./framing.js";
import type { Lane } from "./resource-bank.js";
import { GCC_COMPILE_LIMITS } from "./policy.js";
/** Digests of the whole toolchain, then two compiles and two runs. */
const REPROBE_BUDGET_MS = 120_000;
/** The body that answers each operation with a single response. */
const ANSWERS = { run: "result", health: "health", reprobe: "health", compile: "compiled", release: "released" } as const;
/** What the service may need beyond the operation itself to start and clean up. */
const ANSWER_ALLOWANCE_MS = 20_000;
type Body = Pick<WireRequest, "request" | "binary" | "compile" | "release" | "session" | "binarySession">;
/**
 * One connection to the service: each message sent gets one answer. Whatever
 * goes wrong ends it for good, and every later use fails the same way.
 */
class Connection {
  readonly id = randomUUID();
  private readonly socket: Socket;
  private decoder = new FrameDecoder();
  private waiting?: { resolve: (value: unknown) => void; reject: (error: unknown) => void };
  private failure?: unknown;
  constructor(
    socketPath: string,
    private readonly signal: AbortSignal,
    private readonly onEnd: (connection: Connection) => void,
  ) {
    this.socket = connect(socketPath);
    this.socket.on("error", (cause) =>
      this.fail(new NativeInfrastructureError("Native socket failure", { cause })),
    );
    this.socket.once("close", () =>
      this.fail(new NativeInfrastructureError("Native server disconnected before response")),
    );
    this.socket.on("data", (chunk) => {
      try {
        const value = this.decoder.push(chunk);
        if (value === undefined) return;
        if (!this.waiting) throw new NativeInfrastructureError("Native response out of turn");
        this.decoder = new FrameDecoder();
        this.waiting.resolve(value);
      } catch (error) {
        this.fail(error);
      }
    });
    signal.addEventListener("abort", this.cancel, { once: true });
  }
  ask(message: unknown, timeoutMs: number): Promise<unknown> {
    if (this.failure) return Promise.reject(this.failure);
    // Session replies carry the connection ID, not a per-test ID. Preserve
    // the first caller's timer and reply, even if close races its last run.
    if (this.waiting) return Promise.reject(new NativeInfrastructureError("A native request is already in flight"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.fail(new NativeInfrastructureError("Native server deadline exceeded")),
        timeoutMs,
      );
      const settle = () => {
        clearTimeout(timer);
        this.waiting = undefined;
      };
      this.waiting = {
        resolve: (value) => { settle(); resolve(value); },
        reject: (error) => { settle(); reject(error); },
      };
      try {
        this.socket.write(encodeFrame(message));
      } catch (error) {
        this.fail(error);
      }
    });
  }
  fail(error: unknown) {
    if (this.failure) return;
    this.failure = error;
    this.signal.removeEventListener("abort", this.cancel);
    this.socket.destroy();
    this.onEnd(this);
    this.waiting?.reject(error);
  }
  end() {
    this.fail(new NativeInfrastructureError("Native connection ended"));
  }
  private cancel = () =>
    this.fail(new NativeInfrastructureError("Native request cancelled", { cause: this.signal.reason }));
}
/**
 * A case for either runtime. CPython runs `code`; a compiled client runs the
 * artifact its compile leased and ignores `code`.
 */
export type NativeRunRequest = NativeExecutionRequest & {
  artifact?: string;
  lease?: string;
  /** An interactive C/C++ Run: see `binaryRequestSchema.holdStdin`. */
  holdStdin?: boolean;
};
/** What a submission's tests share; each test brings its own input and time limit. */
export type NativeSessionOpening = Omit<NativeRunRequest, "stdin" | "timeLimitMs" | "holdStdin">;
/**
 * One slot of the node, held for the tests of one submission. After a failure
 * nothing is known of the running test, and the session is over.
 */
export type NativeClientSession = {
  run(test: NativeSessionTest): Promise<NativeExecutionResult>;
  /** Resolves once the service has proven the session's jails gone. Fails as the session did. */
  close(): Promise<void>;
};
export class NativeExecutionClient {
  readonly version: string;
  readonly descriptor: NativeAnyRuntimeDescriptor;
  private connections = new Set<Connection>();
  private disposed = false;
  private shutdown = new AbortController();
  constructor(
    private readonly options: {
      socketPath: string;
      descriptor: NativeAnyRuntimeDescriptor;
      lane: Lane;
      acquisitionTimeoutMs?: number;
      requestTimeoutMs?: number;
    },
  ) {
    this.descriptor = nativeAnyRuntimeDescriptorSchema.parse(options.descriptor);
    const freeze = (x: object) => {
      Object.values(x).forEach((v) => {
        if (v && typeof v === "object") freeze(v);
      });
      Object.freeze(x);
    };
    freeze(this.descriptor);
    this.options = { ...options };
    this.version = nativeRuntimeVersion(this.descriptor);
  }
  private connection(signal?: AbortSignal): Connection {
    if (this.disposed) throw new NativeInfrastructureError("Native client disposed");
    const combined = signal
      ? AbortSignal.any([signal, this.shutdown.signal])
      : this.shutdown.signal;
    combined.throwIfAborted();
    const connection = new Connection(this.options.socketPath, combined, (ended) => this.connections.delete(ended));
    this.connections.add(connection);
    return connection;
  }
  /** Sends one message and returns the service's answer, checked. A wrong one ends the connection. */
  private async answer(
    connection: Connection,
    message: WireRequest | SessionMessage,
    expected: { body: "health" | "result" | "compiled" | "released" | "opened" | "closed"; outputLimitBytes?: number },
    budgetMs: number,
  ): Promise<WireResponse> {
    const raw = await connection.ask(message, this.options.requestTimeoutMs ?? budgetMs + ANSWER_ALLOWANCE_MS);
    try {
      const response = wireResponseSchema.parse(raw);
      if (
        response.id !== connection.id ||
        !sameNativeRuntime(response.descriptor, this.descriptor)
      )
        throw new NativeInfrastructureError("Native response identity mismatch");
      if (
        response.health &&
        (expected.body !== "health" ||
          response.health.generation !== response.generation ||
          !sameNativeRuntime(response.health.descriptor, this.descriptor))
      )
        throw new NativeInfrastructureError("Invalid native readiness identity");
      if (!response.error && response[expected.body] === undefined)
        throw new NativeInfrastructureError("Unexpected native response body");
      if (
        response.result &&
        (Buffer.byteLength(response.result.stdout) >
          (expected.outputLimitBytes ?? gradingDataLimits.stdoutBytes) ||
          Buffer.byteLength(response.result.stderr) > STDERR_LIMIT)
      )
        throw new NativeInfrastructureError("Native result exceeded byte limits");
      return response;
    } catch (error) {
      connection.fail(error);
      throw error;
    }
  }
  private request(connection: Connection, operation: WireRequest["operation"], body: Body): WireRequest {
    return {
      protocol: 2,
      id: connection.id,
      descriptor: this.descriptor,
      operation,
      lane: this.options.lane,
      ...body,
    };
  }
  /** One operation on a connection of its own. */
  private async exchange(
    operation: keyof typeof ANSWERS,
    body: Body,
    signal?: AbortSignal,
    budgetMs = 0,
  ): Promise<WireResponse> {
    const connection = this.connection(signal);
    try {
      return await this.answer(
        connection,
        this.request(connection, operation, body),
        { body: ANSWERS[operation], outputLimitBytes: (body.request ?? body.binary)?.outputLimitBytes },
        budgetMs,
      );
    } finally {
      connection.end();
    }
  }
  async health(): Promise<NativeHealth> {
    const response = await this.exchange("health", {});
    if (!response.health)
      throw new NativeInfrastructureError("Invalid health response");
    return response.health;
  }
  /**
   * Checks a withdrawn GCC or Java runtime again, as at startup. It holds one
   * slot of the node for some seconds, so the caller must have one free.
   */
  async reprobe(): Promise<NativeHealth> {
    const response = await this.exchange("reprobe", {}, undefined, REPROBE_BUDGET_MS);
    if (!response.health)
      throw new NativeInfrastructureError(`Native reprobe ${response.error ?? "invalid response"}`);
    return response.health;
  }
  /**
   * Retries a healthy busy answer (a slot or the artifact store) within the
   * acquisition budget. A slot frees when a case exits, typically within
   * milliseconds: back off from a short first retry. Acquisition never extends
   * the learner's allowance and no ambiguous execution is retried.
   */
  private async acquire<T>(
    attempt: () => Promise<WireResponse>,
    take: (response: WireResponse) => T | undefined,
    signal?: AbortSignal,
  ): Promise<{ value: T; acquisitionMs: number }> {
    const acquisitionStarted = performance.now();
    const acquisitionEnd =
      performance.now() + (this.options.acquisitionTimeoutMs ?? 30_000);
    let retryMs = 5;
    for (;;) {
      const attemptStarted = performance.now();
      const response = await attempt();
      const value = take(response);
      if (value !== undefined)
        return { value, acquisitionMs: Math.max(0, attemptStarted - acquisitionStarted) };
      if (
        response.error !== "UNAVAILABLE" ||
        performance.now() >= acquisitionEnd
      )
        throw new NativeInfrastructureError(
          `Native execution ${response.error ?? "invalid response"}`,
        );
      await delay(
        Math.min(retryMs, Math.max(1, acquisitionEnd - performance.now())),
        undefined,
        {
          signal: signal
            ? AbortSignal.any([signal, this.shutdown.signal])
            : this.shutdown.signal,
        },
      );
      retryMs = Math.min(100, retryMs * 2);
    }
  }
  async run(request: NativeRunRequest): Promise<NativeExecutionResult> {
    const { signal } = request;
    const limits = {
      stdin: request.stdin,
      timeLimitMs: request.timeLimitMs,
      memoryLimitMb: request.memoryLimitMb,
      ...(request.outputLimitBytes === undefined ? {} : { outputLimitBytes: request.outputLimitBytes }),
    };
    const body: Body =
      this.descriptor.engine !== "native-cpython"
        ? { binary: binaryRequestSchema.parse({ ...limits, artifact: request.artifact, lease: request.lease, ...(request.holdStdin ? { holdStdin: true } : {}) }) }
        : {
            request: requestSchema.parse({
              ...limits,
              code: request.code,
              ...(request.inputPromptPolicy === undefined ? {} : { inputPromptPolicy: request.inputPromptPolicy }),
            }),
          };
    const { value, acquisitionMs } = await this.acquire(
      () => this.exchange("run", body, signal, request.timeLimitMs),
      (response) => response.result,
      signal,
    );
    if (value.timings) value.timings.acquisitionMs = acquisitionMs;
    return value;
  }
  /**
   * Takes one slot for all the tests of one submission, waiting for it as a
   * single case does. The first result reports that wait.
   */
  async session(request: NativeSessionOpening): Promise<NativeClientSession> {
    const { signal, code, artifact, lease, inputPromptPolicy, memoryLimitMb, outputLimitBytes } = request;
    const limits = { memoryLimitMb, ...(outputLimitBytes === undefined ? {} : { outputLimitBytes }) };
    const body: Body =
      this.descriptor.engine !== "native-cpython"
        ? { binarySession: binarySessionRequestSchema.parse({ ...limits, artifact, lease }) }
        : { session: sessionRequestSchema.parse({ ...limits, code, ...(inputPromptPolicy === undefined ? {} : { inputPromptPolicy }) }) };
    let connection: Connection;
    const { acquisitionMs } = await this.acquire(
      async () => {
        connection = this.connection(signal);
        const response = await this.answer(connection, this.request(connection, "session", body), { body: "opened" }, 0);
        if (!response.opened) connection.end();
        return response;
      },
      (response) => response.opened,
      signal,
    );
    let waitedMs = acquisitionMs;
    const ask = async (message: SessionMessage, wanted: "result" | "closed", budgetMs: number) => {
      const response = await this.answer(connection, message, { body: wanted, outputLimitBytes }, budgetMs);
      if (response.error) {
        const error = new NativeInfrastructureError(`Native execution ${response.error}`);
        connection.fail(error);
        throw error;
      }
      if (wanted === "closed") connection.end();
      return response;
    };
    return {
      run: async (test) => {
        // Twice: a test without a clear ending runs again in a jail of its own.
        const budgetMs = 2 * test.timeLimitMs + ANSWER_ALLOWANCE_MS;
        const result = (await ask({ test: sessionTestSchema.parse(test) }, "result", budgetMs)).result!;
        if (result.timings) result.timings.acquisitionMs = waitedMs;
        waitedMs = 0;
        return result;
      },
      close: async () => {
        await ask({ close: true }, "closed", 0);
      },
    };
  }
  /** Compiles or reuses the cached build, leased for this attempt. */
  async compile(request: NativeCompileRequest): Promise<NativeCompileResult> {
    if (this.descriptor.engine === "native-cpython")
      throw new NativeInfrastructureError("Python does not compile native artifacts");
    const { signal, ...data } = request;
    const schema = this.descriptor.engine === "native-java" ? javaCompileRequestSchema : compileRequestSchema;
    const body: Body = { compile: schema.parse(data) };
    const { value } = await this.acquire(
      () => this.exchange("compile", body, signal, GCC_COMPILE_LIMITS.wallMs),
      (response) => response.compiled,
      signal,
    );
    return value;
  }
  /** Ends a lease early; an unknown or expired lease is already released. */
  async release(lease: string): Promise<void> {
    if (this.descriptor.engine === "native-cpython") return;
    const response = await this.exchange("release", { release: { lease } });
    if (!response.released)
      throw new NativeInfrastructureError(
        `Native release ${response.error ?? "invalid response"}`,
      );
  }
  async dispose() {
    this.disposed = true;
    this.shutdown.abort();
    for (const connection of this.connections) connection.end();
  }
}
