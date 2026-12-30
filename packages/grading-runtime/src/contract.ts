import { createHash } from "node:crypto";
import { z } from "zod";
import {
  nativeAnyRuntimeDescriptorSchema,
  nativeDigestSchema,
  nativeRuntimeIdentity,
  isCompiledSource,
  sourceFileLimits,
  sourcePathError,
  type NativeAnyRuntimeDescriptor,
  type NativeJavaDescriptor,
  type NativeGccDescriptor,
  type NativeRuntimeDescriptor,
  type InputPromptPolicy,
} from "@cove/shared";
import { gradingDataLimits } from "@cove/shared/grading-limits";
import { POOL_CASE_TIME_LIMIT_MS } from "./policy.js";
export const FRAME_LIMIT = gradingDataLimits.sandboxFrameBytes;
export const STDERR_LIMIT = gradingDataLimits.stderrBytes;
/** GCC's messages kept for one compile: enough for the first errors. */
export const COMPILE_DIAGNOSTICS_LIMIT = 16 * 1024;
/** One attempt's lease on its compiled program: at most a whole job's budget. */
export const MAX_LEASE_MS = 30 * 60_000;
export const requestSchema = z
  .object({
    code: z.string().max(gradingDataLimits.codeChars),
    stdin: z.string().max(gradingDataLimits.testTextChars),
    inputPromptPolicy: z.enum(["INCLUDE", "IGNORE"]).optional(),
    timeLimitMs: z.number().int().min(1).max(120_000),
    memoryLimitMb: z.number().int().min(16).max(4096),
    outputLimitBytes: z
      .number()
      .int()
      .min(1)
      .max(gradingDataLimits.stdoutBytes)
      .optional(),
  })
  .strict();
export type NativeExecutionRequest = z.infer<typeof requestSchema> & {
  signal?: AbortSignal;
};
/** A compiled program's case: the artifact a compile leased, never source. */
export const binaryRequestSchema = z
  .object({
    artifact: nativeDigestSchema,
    lease: z.string().uuid(),
    stdin: z.string().max(gradingDataLimits.testTextChars),
    timeLimitMs: z.number().int().min(1).max(120_000),
    memoryLimitMb: z.number().int().min(16).max(4096),
    outputLimitBytes: z
      .number()
      .int()
      .min(1)
      .max(gradingDataLimits.stdoutBytes)
      .optional(),
    /**
     * An interactive Run: the input stays open after `stdin`, and a program
     * that waits for more ends as `awaitingInput` instead of reading EOF.
     */
    holdStdin: z.boolean().optional(),
  })
  .strict();
export type NativeBinaryRequest = z.infer<typeof binaryRequestSchema> & {
  signal?: AbortSignal;
};
/** What the tests of one submission share: a case without its input and its time limit. */
export const sessionRequestSchema = requestSchema.omit({ stdin: true, timeLimitMs: true });
export const binarySessionRequestSchema = binaryRequestSchema.omit({ stdin: true, timeLimitMs: true, holdStdin: true });
export type NativeSessionRequest = z.infer<typeof sessionRequestSchema>;
export type NativeBinarySessionRequest = z.infer<typeof binarySessionRequestSchema>;
/** One test of a session. A longer one needs a jail of its own. */
export const sessionTestSchema = z
  .object({
    stdin: requestSchema.shape.stdin,
    timeLimitMs: z.number().int().min(1).max(POOL_CASE_TIME_LIMIT_MS),
  })
  .strict();
export type NativeSessionTest = z.infer<typeof sessionTestSchema>;
/** Every message of a session's connection after the one that opened it. */
export const sessionMessageSchema = z.union([
  z.object({ test: sessionTestSchema }).strict(),
  z.object({ close: z.literal(true) }).strict(),
]);
export type SessionMessage = z.infer<typeof sessionMessageSchema>;
/**
 * One compile: a single-file program as `code`, or a multi-file project as
 * `files` and the `sources` among them that are compiled, in order.
 *
 * Paths are checked here again rather than trusted from the API: every path
 * becomes a compiler argument and a file under `/src`, so none may start with
 * `-`, climb out with `..`, or name anything but a C/C++ source or header of
 * the language.
 */
const compileShape = z
  .object({
    language: z.enum(["C", "CPP"]),
    code: z.string().min(1).max(gradingDataLimits.codeChars).optional(),
    files: z
      .array(z.object({ path: z.string().min(1).max(256), content: z.string() }).strict())
      .min(1)
      .max(sourceFileLimits.files)
      .optional(),
    sources: z.array(z.string()).min(1).max(sourceFileLimits.files).optional(),
    leaseMs: z.number().int().min(1000).max(MAX_LEASE_MS),
  })
  .strict();

function validateSources(request: Omit<z.infer<typeof compileShape>, "language"> & { language: "C" | "CPP" | "JAVA" }, ctx: z.RefinementCtx) {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if ((request.code === undefined) === (request.files === undefined))
    return issue("Exactly one of code and files");
  if ((request.files === undefined) !== (request.sources === undefined))
    return issue("Files and sources go together");
  if (!request.files || !request.sources) return;
  const paths = new Set<string>();
  const keys = new Set<string>();
  let total = 0;
  for (const file of request.files) {
    if (sourcePathError(file.path, request.language)) return issue(`Invalid path ${file.path}`);
    if (keys.has(file.path.toLowerCase())) return issue(`Duplicate path ${file.path}`);
    if (request.language === "JAVA" && [...paths].some(path =>
      path.startsWith(file.path + "/") || file.path.startsWith(path + "/")))
      return issue("Path is both file and directory");
    paths.add(file.path);
    keys.add(file.path.toLowerCase());
    total += file.content.length;
  }
  // A Run appends a few lines to each source; the cap leaves room for them.
  if (total > sourceFileLimits.chars + (request.language === "JAVA" ? 0 : 4096)) issue("Files too large");
  if (new Set(request.sources).size !== request.sources.length) issue("Duplicate source");
  for (const source of request.sources)
    if (!paths.has(source) || (request.language !== "JAVA" && !isCompiledSource(source, request.language)))
      issue(`Invalid source ${source}`);
}
export const compileRequestSchema = compileShape.superRefine(validateSources);
// Java and GCC have disjoint input schemas even though they share the wire format.
export const javaCompileRequestSchema = compileShape.extend({ language: z.literal("JAVA") }).superRefine(validateSources);
export type JavaCompileRequest = z.infer<typeof javaCompileRequestSchema>;
export const compiledRequestSchema = z.union([compileRequestSchema, javaCompileRequestSchema]);
export type NativeCompileRequest = z.infer<typeof compiledRequestSchema> & {
  signal?: AbortSignal;
};
export const releaseRequestSchema = z
  .object({ lease: z.string().uuid() })
  .strict();
export const nativeTimingsSchema = z
  .object({
    startupMs: z.number().finite().nonnegative(),
    executionMs: z.number().finite().nonnegative(),
    cleanupMs: z.number().finite().nonnegative(),
    acquisitionMs: z.number().finite().nonnegative().optional(),
    /** The case claimed a jail started and verified before its request arrived. */
    prewarmed: z.boolean().optional(),
  })
  .strict();
export type NativeTimings = z.infer<typeof nativeTimingsSchema>;
/** Signals a compiled program's ending is reported with; anything else is OTHER. */
export const terminationSignals = [
  "SIGSEGV",
  "SIGFPE",
  "SIGABRT",
  "SIGSYS",
  "SIGBUS",
  "SIGILL",
  "SIGKILL",
  "OTHER",
] as const;
/**
 * How a compiled program ended, from its exec gate's status record. Absent
 * when the host decided the outcome (time, memory, cancellation).
 */
export const terminationSchema = z.union([
  z.object({ exit: z.number().int().min(0).max(255) }).strict(),
  z.object({ signal: z.enum(terminationSignals) }).strict(),
]);
export type NativeTermination = z.infer<typeof terminationSchema>;
export type NativeExecutionResult = {
  stdout: string;
  stderr: string;
  outcome: "PASSED" | "RUNTIME_ERROR" | "TIME_LIMIT" | "MEMORY_LIMIT";
  runtimeMs: number;
  outputTruncated?: boolean;
  termination?: NativeTermination;
  timings?: NativeTimings;
  /** An interactive Run stopped while its program waited for more input. */
  awaitingInput?: true;
};
export const resultSchema = z
  .object({
    stdout: z
      .string()
      .max(gradingDataLimits.stdoutBytes)
      .refine(
        (value) => Buffer.byteLength(value) <= gradingDataLimits.stdoutBytes,
        "stdout exceeds UTF-8 byte limit",
      ),
    stderr: z
      .string()
      .max(STDERR_LIMIT)
      .refine(
        (value) => Buffer.byteLength(value) <= STDERR_LIMIT,
        "stderr exceeds UTF-8 byte limit",
      ),
    outcome: z.enum(["PASSED", "RUNTIME_ERROR", "TIME_LIMIT", "MEMORY_LIMIT"]),
    runtimeMs: z.number().finite().nonnegative(),
    outputTruncated: z.boolean().optional(),
    termination: terminationSchema.optional(),
    timings: nativeTimingsSchema.optional(),
    awaitingInput: z.literal(true).optional(),
  })
  .strict();
const diagnosticsSchema = z
  .string()
  .refine(
    (value) => Buffer.byteLength(value) <= COMPILE_DIAGNOSTICS_LIMIT,
    "diagnostics exceed their byte limit",
  );
export const compileResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("COMPILED"),
      artifact: nativeDigestSchema,
      lease: z.string().uuid(),
      /** Warnings, if any. */
      diagnostics: diagnosticsSchema,
      compileMs: z.number().finite().nonnegative(),
      cached: z.boolean(),
    })
    .strict(),
  z
    .object({
      status: z.literal("COMPILE_ERROR"),
      /** LIMITS only from the host's own cgroup and timer evidence. */
      reason: z.enum(["ERRORS", "LIMITS"]),
      diagnostics: diagnosticsSchema,
      compileMs: z.number().finite().nonnegative(),
      cached: z.boolean(),
    })
    .strict(),
]);
export type NativeCompileResult = z.infer<typeof compileResultSchema>;
export const healthSchema = z
  .object({
    ready: z.boolean(),
    generation: z.string().uuid(),
    descriptor: nativeAnyRuntimeDescriptorSchema,
    active: z.number().int().nonnegative(),
    draining: z.number().int().nonnegative(),
    quarantined: z.number().int().nonnegative(),
  })
  .strict();
export type NativeHealth = z.infer<typeof healthSchema>;
/**
 * One request per connection. A body matches its operation and runtime: CPython
 * runs source (`request`); GCC and Java compile (`compile`), run a leased artifact
 * (`binary`) and release the lease (`release`). `reprobe` checks a withdrawn
 * GCC or Java runtime again and answers with its health.
 *
 * `session` alone keeps its connection: it holds one slot for one submission,
 * answers `opened`, and then answers one `SessionMessage` at a time. The end of
 * the connection ends the session. Java has none: each of its tests is a JVM.
 */
export const wireRequestSchema = z
  .object({
    protocol: z.literal(2),
    id: z.string().uuid(),
    descriptor: nativeAnyRuntimeDescriptorSchema,
    operation: z.enum(["run", "health", "compile", "release", "reprobe", "session"]),
    lane: z.enum(["official", "background"]),
    request: requestSchema.optional(),
    binary: binaryRequestSchema.optional(),
    compile: compiledRequestSchema.optional(),
    release: releaseRequestSchema.optional(),
    session: sessionRequestSchema.optional(),
    binarySession: binarySessionRequestSchema.optional(),
  })
  .strict()
  .refine((x) => {
    const bodies = [x.request, x.binary, x.compile, x.release, x.session, x.binarySession].filter(
      (body) => body !== undefined,
    ).length;
    const compiled = x.descriptor.engine !== "native-cpython";
    switch (x.operation) {
      case "health":
        return bodies === 0;
      case "reprobe":
        return bodies === 0 && compiled;
      case "run":
        return bodies === 1 && (compiled ? Boolean(x.binary) : Boolean(x.request));
      case "compile":
        return bodies === 1 && compiled && !!x.compile &&
          (x.descriptor.engine === "native-java") === (x.compile.language === "JAVA");
      case "release":
        return bodies === 1 && compiled && Boolean(x.release);
      case "session":
        return bodies === 1 && x.descriptor.engine !== "native-java" &&
          (compiled ? Boolean(x.binarySession) : Boolean(x.session));
    }
  }, "Request body must match its operation and runtime");
export const wireResponseSchema = z
  .object({
    protocol: z.literal(2),
    id: z.string().uuid(),
    descriptor: nativeAnyRuntimeDescriptorSchema,
    generation: z.string().uuid(),
    result: resultSchema.optional(),
    health: healthSchema.optional(),
    compiled: compileResultSchema.optional(),
    released: z.literal(true).optional(),
    /** A session holds its slot, or has given it back with its cleanup proven. */
    opened: z.literal(true).optional(),
    closed: z.literal(true).optional(),
    error: z
      .enum(["UNAVAILABLE", "INVALID_REQUEST", "INFRASTRUCTURE", "CANCELLED"])
      .optional(),
  })
  .strict()
  .refine(
    (x) =>
      [x.result, x.health, x.compiled, x.released, x.opened, x.closed, x.error].filter(
        (x) => x !== undefined,
      ).length === 1,
    "Exactly one response body",
  );
export type WireRequest = z.infer<typeof wireRequestSchema>;
export type WireResponse = z.infer<typeof wireResponseSchema>;
export class NativeInfrastructureError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "NativeInfrastructureError";
  }
}
/** `native-cpython-…` `native-gcc-…` or `native-java-…`, then the identity's full SHA-256. */
export function nativeRuntimeVersion(
  descriptor: NativeAnyRuntimeDescriptor,
): string {
  return `${descriptor.engine}-${createHash("sha256").update(nativeRuntimeIdentity(descriptor)).digest("hex")}`;
}
export type {
  NativeAnyRuntimeDescriptor,
  NativeJavaDescriptor,
  NativeGccDescriptor,
  NativeRuntimeDescriptor,
  InputPromptPolicy,
};
