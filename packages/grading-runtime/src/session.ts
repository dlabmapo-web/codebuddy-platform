import { ArtifactLeaseError } from "./artifact-store.js";
import type { NativeExecutionResult, NativeSessionTest } from "./contract.js";
import type { Jail } from "./launcher.js";
import { CleanupUncertainError, type NativeSession } from "./service.js";
/** How a test in a shared jail ended. Without a result, nothing may be concluded from it. */
export type TestEnd = {
  result?: NativeExecutionResult;
  /** The program exited by itself and left the jail as it was. */
  reusable: boolean;
  verifyMemory?: never;
} | { reusable: false; result?: never; verifyMemory: true };
export type SessionHost = {
  /** A verified jail with this submission's limits and program, ready for a test. */
  claim(signal: AbortSignal): Promise<{ jail: Jail; prewarmed: boolean }>;
  /** Whether the jail lives long enough for one more test of this length. */
  outlives(jail: Jail, test: NativeSessionTest): boolean;
  test(jail: Jail, test: NativeSessionTest, signal: AbortSignal): Promise<TestEnd>;
  /** Resolves only after cleanup; uncertainty throws `CleanupUncertainError`. */
  dispose(jail: Jail): Promise<void>;
  /** The same test in a jail of its own, as without sessions. */
  alone(test: NativeSessionTest, signal: AbortSignal): Promise<NativeExecutionResult>;
};
/**
 * The tests of one submission, one after another, in as few jails as is safe.
 *
 * A jail is used again only after a test that ended by itself and left nothing.
 * Every other ending (a limit, a signal, a file, too much output) costs the next
 * test a new jail, which is what each test cost before. An ending that is not
 * clear is never judged: that test runs again in a jail of its own.
 */
export class JailSession implements NativeSession {
  private jail?: Jail;
  private singleTests = false;
  private retired: Promise<void> = Promise.resolve();
  constructor(private readonly host: SessionHost) {}
  async run(test: NativeSessionTest, signal: AbortSignal): Promise<NativeExecutionResult> {
    if (this.singleTests) return this.host.alone(test, signal);
    const called = performance.now();
    let prewarmed = true;
    let end: TestEnd | undefined;
    let reason = "its ending was not clear";
    if (this.jail && !this.host.outlives(this.jail, test)) this.retire();
    try {
      if (!this.jail) {
        // The session's one reservation covers one jail: the last must be gone.
        await this.retired;
        ({ jail: this.jail, prewarmed } = await this.host.claim(signal));
      }
      end = await this.host.test(this.jail, test, signal);
    } catch (error) {
      if (signal.aborted || error instanceof CleanupUncertainError || error instanceof ArtifactLeaseError) throw error;
      reason = error instanceof Error ? error.message : String(error);
    }
    if (!end?.reusable) this.retire();
    if (end?.result) {
      const { result } = end;
      const executionMs = result.runtimeMs;
      return { ...result, timings: { startupMs: Math.max(0, performance.now() - called - executionMs), executionMs, cleanupMs: 0, prewarmed } };
    }
    await this.retired;
    signal.throwIfAborted();
    // At most one extra execution for memory per submission session. Once
    // near the limit, use the reference path directly for the remaining tests.
    if (end?.verifyMemory) this.singleTests = true;
    else console.error(`A test runs again in a jail of its own: ${reason}`);
    return this.host.alone(test, signal);
  }
  /** Resolves once no jail of this session is left. */
  async close() {
    this.retire();
    await this.retired;
  }
  private retire() {
    const jail = this.jail;
    if (!jail) return;
    this.jail = undefined;
    this.retired = this.retired.then(() => this.host.dispose(jail));
    // The next claim or `close` reports it.
    this.retired.catch(() => {});
  }
}
