import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  monitoringLimits,
  monitoringTiming,
  resolveLiveState,
  type MonitoringLiveState,
  type PresenceEntry,
  type PresenceSnapshot,
  type WorkspaceVisibility,
} from "@cove/shared";

import {
  MONITORING_REDIS,
  monitoringKeyPrefix,
  type MonitoringRedis,
} from "./monitoring.tokens.js";
import {
  clearSelectedScript,
  commitLocationScript,
  maxSourceCandidates,
  publishSelectedScript,
  selectSourceScript,
  sourceKey,
  updateSelectedScript,
  type CommittedLocation,
  type SourceDecision,
  type SourceIdentity,
  type SourceSignal,
  type VerifiedLocation,
} from "./student-source.js";

export { sourceKey, type CommittedLocation, type SourceDecision, type SourceIdentity, type SourceSignal } from "./student-source.js";

const sourceRevisionKey = `${monitoringKeyPrefix}source-revision`;

/**
 * Who is connected, in Redis, with a TTL.
 *
 * Presence expires on its own. That is the point: an API instance that dies
 * mid-class leaves keys that lapse within a heartbeat or two, where a database
 * flag would leave a roster full of students who went home an hour ago.
 *
 * Every value is written by the server from signals it verified. A client
 * publishes what it is doing, never what state it is in.
 */

type StoredPresence = {
  studentMembershipId: string;
  classId: string;
  /** Distinguishes a reconnect from a second tab of the same student. */
  socketGeneration: string;
  socketId?: string;
  sourceRevision?: number;
  materialId: string | null;
  courseId: string | null;
  visibility: WorkspaceVisibility;
  lastActivityAt: number;
  connectedAt: number;
  interruptedAt: number | null;
  run: PresenceEntry["run"];
  latestSubmissionId: string | null;
};

export type PresenceSignal = {
  academyId: string;
  classId: string;
  studentMembershipId: string;
  socketGeneration: string;
  socketId?: string;
  sourceRevision?: number;
  materialId: string | null;
  courseId: string | null;
  visibility: WorkspaceVisibility;
  /** True when the student did something, not merely that a beat arrived. */
  active: boolean;
};

/**
 * A key expires shortly after the heartbeat that should have refreshed it. Two
 * missed beats plus the recovery grace keeps a brief network stall from
 * blanking a roster while still expiring a genuinely gone connection.
 */
const presenceTtlMs =
  monitoringTiming.presenceHeartbeatMs * 2 + monitoringTiming.recoveryGraceMs;

/**
 * Compare the departing socket generation and mark it interrupted as one Redis
 * operation. A JavaScript read followed by a write can interleave with a new
 * connection's publish and overwrite that newer session with stale state.
 */
const markInterruptedScript = `
local raw = redis.call('GET', KEYS[1])
if not raw then return nil end

local decoded, stored = pcall(cjson.decode, raw)
if not decoded then return nil end
if stored.socketGeneration ~= ARGV[1] or stored.interruptedAt ~= cjson.null then return nil end
-- Only the last tab can start grace, after its election key was removed.
-- This also fences A's old disconnect during B's authorization or after A → B → A.
if stored.sourceRevision and redis.call('EXISTS', KEYS[2]) == 1 then return nil end

stored.interruptedAt = tonumber(ARGV[2])
local updated = cjson.encode(stored)
redis.call('PSETEX', KEYS[1], tonumber(ARGV[3]), updated)
return updated
`;

@Injectable()
export class PresenceRegistry {
  private readonly logger = new Logger(PresenceRegistry.name);
  /** Latched by a failed command so callers stop asking on every event. */
  private degraded = false;

  constructor(
    @Inject(MONITORING_REDIS) private readonly redis: MonitoringRedis,
  ) {
    if (this.redis && typeof this.redis.on === "function") {
      this.redis.on("ready", () => this.recover());
    }
  }

  /** Realtime presence is unavailable, and must be shown as such. */
  get isAvailable(): boolean {
    return this.redis !== null && !this.degraded;
  }

  async currentSource(academyId: string, classId: string, membershipId: string) {
    const redis = this.client();
    if (!redis) return null;
    try {
      const [raw, elected] = await redis.mget(
        presenceKey(academyId, classId, membershipId),
        sourceKey(academyId, membershipId),
      );
      const row = raw ? parse(raw) : null;
      if (!row?.sourceRevision) return elected ? null : row;
      if (row.interruptedAt !== null) return elected ? null : row;
      return matchesSource(elected, row.socketGeneration, row.sourceRevision) ? row : null;
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  selectSource(signal: SourceSignal): Promise<SourceDecision | null> {
    return this.elect(signal.academyId, signal.studentMembershipId, signal.socketGeneration, signal);
  }

  /** Obtain this before awaiting identity lookups or an earlier socket command. */
  async nextSourceOrder(): Promise<number | null> {
    const redis = this.client();
    if (!redis) return null;
    try {
      const [seconds, microseconds] = await redis.time();
      return Number(seconds) * 1_000_000 + Number(microseconds);
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  dropSource(academyId: string, studentMembershipId: string, socketGeneration: string): Promise<SourceDecision | null> {
    return this.elect(academyId, studentMembershipId, socketGeneration);
  }

  async commitLocation(
    academyId: string,
    membershipId: string,
    source: SourceIdentity,
    location: VerifiedLocation,
  ): Promise<{ previous: CommittedLocation | null; revision: number } | null> {
    const redis = this.client();
    if (!redis) return null;
    const key = sourceKey(academyId, membershipId);
    try {
      const raw = await redis.eval(
        commitLocationScript, 3, `${key}:committed`, key, sourceRevisionKey,
        source.socketGeneration, source.sourceRevision, JSON.stringify(location),
      );
      if (typeof raw !== "string") return null;
      const result = JSON.parse(raw) as { previous: CommittedLocation | null; revision: number };
      if (result.previous) result.previous.classIds ??= [];
      return result;
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  /** Close the last learning interval only when Redis confirms nobody took over. */
  async hasSource(academyId: string, membershipId: string): Promise<boolean> {
    const redis = this.client();
    if (!redis) return true;
    try {
      return await redis.exists(sourceKey(academyId, membershipId)) !== 0;
    } catch (error) {
      this.fail(error);
      return true;
    }
  }

  async isSelected(
    academyId: string,
    studentMembershipId: string,
    socketGeneration: string,
    revision: number,
  ): Promise<boolean> {
    const redis = this.client();
    if (!redis) return false;
    try {
      const elected = await redis.get(sourceKey(academyId, studentMembershipId));
      return matchesSource(elected, socketGeneration, revision);
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  /** Null is a duplicate, out-of-order or retired signal, or degraded Redis. */
  private async elect(
    academyId: string,
    studentMembershipId: string,
    socketGeneration: string,
    signal?: SourceSignal,
  ): Promise<SourceDecision | null> {
    const redis = this.client();
    if (!redis) return null;
    const key = sourceKey(academyId, studentMembershipId);
    try {
      const raw = await redis.eval(
        selectSourceScript,
        4,
        key,
        `${key}:candidates`,
        sourceRevisionKey,
        `${key}:committed`,
        socketGeneration,
        signal ? JSON.stringify(signal) : "",
        presenceTtlMs,
        maxSourceCandidates,
      );
      if (typeof raw !== "string") return null;
      const result = JSON.parse(raw) as SourceDecision;
      if (result.committed) result.committed.classIds ??= [];
      return result;
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  /**
   * Records one student's signals and returns the state the server derived.
   *
   * The stored `lastActivityAt` only moves on real activity, so a student who
   * reads quietly keeps their actual last-activity time while remaining solving.
   */
  async publish(signal: PresenceSignal): Promise<PresenceEntry | null> {
    const redis = this.client();
    if (!redis) return null;
    const now = Date.now();
    if (signal.sourceRevision !== undefined) {
      try {
        const raw = await redis.eval(
          publishSelectedScript,
          3,
          presenceKey(signal.academyId, signal.classId, signal.studentMembershipId),
          sourceKey(signal.academyId, signal.studentMembershipId),
          indexKey(signal.academyId, signal.classId),
          signal.socketGeneration,
          signal.sourceRevision,
          JSON.stringify(signal),
          now,
        );
        const stored = typeof raw === "string" ? parse(raw) : null;
        return stored ? toEntry(stored, now) : null;
      } catch (error) {
        this.fail(error);
        return null;
      }
    }
    const previous = await this.read(
      redis,
      signal.academyId,
      signal.classId,
      signal.studentMembershipId,
    );
    if (previous?.sourceRevision !== undefined) return null;
    const stored: StoredPresence = {
      studentMembershipId: signal.studentMembershipId,
      classId: signal.classId,
      socketGeneration: signal.socketGeneration,
      socketId: signal.socketId,
      materialId: signal.materialId,
      courseId: signal.courseId,
      visibility: signal.visibility,
      lastActivityAt: signal.active ? now : previous?.lastActivityAt ?? now,
      connectedAt: previous?.connectedAt ?? now,
      interruptedAt: null,
      run: previous?.run ?? null,
      latestSubmissionId: previous?.latestSubmissionId ?? null,
    };
    return this.write(redis, signal.academyId, stored, now);
  }

  /** A student's own sample run, attached to the row the roster already shows. */
  async recordRun(
    academyId: string,
    classId: string,
    studentMembershipId: string,
    run: NonNullable<PresenceEntry["run"]>,
    source?: SourceIdentity,
  ): Promise<PresenceEntry | null> {
    if (source) return this.updateSelected(academyId, classId, studentMembershipId, source, "run", run);
    return this.mutate(academyId, classId, studentMembershipId, (stored, now) => ({
      ...stored,
      run,
      lastActivityAt: now,
    }));
  }

  async recordSubmission(
    academyId: string,
    classId: string,
    studentMembershipId: string,
    submissionId: string,
    source?: SourceIdentity,
  ): Promise<PresenceEntry | null> {
    if (source) return this.updateSelected(academyId, classId, studentMembershipId, source, "latestSubmissionId", submissionId);
    return this.mutate(academyId, classId, studentMembershipId, (stored) => ({
      ...stored,
      latestSubmissionId: submissionId,
    }));
  }

  /**
   * Marks a dropped connection as recoverable rather than deleting it.
   *
   * A student whose train enters a tunnel must read as reconnecting for the
   * grace window; deleting the key here would flash the whole class offline on
   * every transient disconnect.
   */
  async markInterrupted(
    academyId: string,
    classId: string,
    studentMembershipId: string,
    socketGeneration: string,
  ): Promise<PresenceEntry | null> {
    const redis = this.client();
    if (!redis) return null;
    const now = Date.now();
    try {
      const raw = await redis.eval(
        markInterruptedScript,
        2,
        presenceKey(academyId, classId, studentMembershipId),
        sourceKey(academyId, studentMembershipId),
        socketGeneration,
        now.toString(),
        presenceTtlMs.toString(),
      );
      // `null` means the key expired or a newer socket generation owns it. In
      // both cases there was no transition, so the gateway must emit no delta.
      if (typeof raw !== "string") return null;
      const stored = parse(raw);
      return stored ? toEntry(stored, now) : null;
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  async clear(
    academyId: string,
    classId: string,
    studentMembershipId: string,
    source?: SourceIdentity,
  ): Promise<void> {
    const redis = this.client();
    if (!redis) return;
    try {
      if (source) {
        await redis.eval(
          clearSelectedScript,
          4,
          presenceKey(academyId, classId, studentMembershipId),
          sourceKey(academyId, studentMembershipId),
          indexKey(academyId, classId),
          versionKey(academyId, classId),
          source.socketGeneration,
          source.sourceRevision,
          studentMembershipId,
        );
        return;
      }
      await redis.del(
        presenceKey(academyId, classId, studentMembershipId),
      );
      await redis.srem(indexKey(academyId, classId), studentMembershipId);
      await redis.incr(versionKey(academyId, classId));
    } catch (error) {
      this.fail(error);
    }
  }

  /**
   * The authoritative current state of one class.
   *
   * Read straight from the keys that are still alive, so an entry whose TTL
   * lapsed is simply absent — there is no separate reaper to fall behind. The
   * index is repaired in the same pass.
   */
  async snapshot(
    academyId: string,
    classId: string,
  ): Promise<PresenceSnapshot | null> {
    const redis = this.client();
    if (!redis) return null;
    const now = Date.now();
    try {
      const members = await redis.smembers(indexKey(academyId, classId));
      const bounded = members.slice(0, monitoringLimits.rosterMaxEnrollments);
      const entries: PresenceEntry[] = [];
      const expired: string[] = [];

      if (bounded.length > 0) {
        const values = await redis.mget(
          ...bounded.map((id) => presenceKey(academyId, classId, id)),
        );
        bounded.forEach((membershipId, index) => {
          const raw = values[index];
          if (!raw) {
            expired.push(membershipId);
            return;
          }
          const stored = parse(raw);
          if (!stored) {
            expired.push(membershipId);
            return;
          }
          entries.push(toEntry(stored, now));
        });
      }
      if (expired.length > 0) {
        await redis.srem(indexKey(academyId, classId), ...expired);
      }

      const version = Number(
        (await redis.get(versionKey(academyId, classId))) ?? 0,
      );
      return {
        classId,
        version,
        entries,
        onlineCount: entries.filter((entry) => entry.state !== "OFFLINE").length,
        solvingCount: entries.filter((entry) => entry.state === "SOLVING").length,
        takenAt: new Date(now).toISOString(),
      };
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  /** The version a delta claims to produce, taken once per change. */
  async nextVersion(academyId: string, classId: string): Promise<number | null> {
    const redis = this.client();
    if (!redis) return null;
    try {
      return await redis.incr(versionKey(academyId, classId));
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  private async updateSelected(
    academyId: string,
    classId: string,
    membershipId: string,
    source: SourceIdentity,
    field: "run" | "latestSubmissionId",
    value: NonNullable<PresenceEntry["run"]> | string,
  ): Promise<PresenceEntry | null> {
    const redis = this.client();
    if (!redis) return null;
    const now = Date.now();
    try {
      const raw = await redis.eval(
        updateSelectedScript,
        2,
        presenceKey(academyId, classId, membershipId),
        sourceKey(academyId, membershipId),
        source.socketGeneration,
        source.sourceRevision,
        field,
        JSON.stringify(value),
        now,
      );
      const stored = typeof raw === "string" ? parse(raw) : null;
      return stored ? toEntry(stored, now) : null;
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  private async mutate(
    academyId: string,
    classId: string,
    studentMembershipId: string,
    change: (stored: StoredPresence, now: number) => StoredPresence,
  ): Promise<PresenceEntry | null> {
    const redis = this.client();
    if (!redis) return null;
    const now = Date.now();
    const stored = await this.read(redis, academyId, classId, studentMembershipId);
    // Nothing to attach a run or an interruption to: the connection already
    // expired, and reviving it here would resurrect a student who left.
    if (!stored || stored.sourceRevision !== undefined) return null;
    return this.write(redis, academyId, change(stored, now), now);
  }

  private async read(
    redis: NonNullable<MonitoringRedis>,
    academyId: string,
    classId: string,
    studentMembershipId: string,
  ): Promise<StoredPresence | null> {
    try {
      const raw = await redis.get(
        presenceKey(academyId, classId, studentMembershipId),
      );
      return raw ? parse(raw) : null;
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  private async write(
    redis: NonNullable<MonitoringRedis>,
    academyId: string,
    stored: StoredPresence,
    now: number,
  ): Promise<PresenceEntry | null> {
    try {
      await redis.set(
        presenceKey(academyId, stored.classId, stored.studentMembershipId),
        JSON.stringify(stored),
        "PX",
        presenceTtlMs,
      );
      await redis.sadd(
        indexKey(academyId, stored.classId),
        stored.studentMembershipId,
      );
      return toEntry(stored, now);
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  private client(): NonNullable<MonitoringRedis> | null {
    return this.isAvailable ? this.redis : null;
  }

  /**
   * One failure latches the registry into degraded rather than retrying on
   * every keystroke. The gateway then refuses new realtime joins and says so,
   * which is the honest alternative to a roster that looks empty.
   */
  private fail(error: unknown): void {
    if (!this.degraded) {
      this.degraded = true;
      // Ids and reasons only: never a payload, a name, or a key value.
      this.logger.error(
        `monitoring presence degraded: ${
          error instanceof Error ? error.name : "unknown error"
        }`,
      );
    }
  }

  /** Lets a recovered connection lift the latch without a process restart. */
  recover(): void {
    this.degraded = false;
  }
}

function matchesSource(raw: string | null, generation: string, revision: number): boolean {
  if (!raw) return false;
  const selected = JSON.parse(raw) as Pick<SourceDecision, "current" | "revision">;
  return selected.revision === revision && selected.current?.socketGeneration === generation;
}

export function presenceKey(
  academyId: string,
  classId: string,
  membershipId: string,
): string {
  return `${monitoringKeyPrefix}presence:${academyId}:${classId}:${membershipId}`;
}

function indexKey(academyId: string, classId: string): string {
  return `${monitoringKeyPrefix}presence-index:${academyId}:${classId}`;
}

function versionKey(academyId: string, classId: string): string {
  return `${monitoringKeyPrefix}presence-version:${academyId}:${classId}`;
}

function parse(raw: string): StoredPresence | null {
  try {
    return JSON.parse(raw) as StoredPresence;
  } catch {
    return null;
  }
}

/**
 * The stored facts, reduced to the label the teacher sees. The reducer is the
 * shared one the client also holds, so both sides describe a student the same
 * way even while a delta is in flight.
 */
function toEntry(stored: StoredPresence, now: number): PresenceEntry {
  const state: MonitoringLiveState = resolveLiveState(
    {
      connection: stored.interruptedAt === null ? "CONNECTED" : "INTERRUPTED",
      interruptedAt: stored.interruptedAt,
      materialId: stored.materialId,
      visibility: stored.visibility,
      lastActivityAt: stored.lastActivityAt,
    },
    now,
  );
  return {
    studentMembershipId: stored.studentMembershipId,
    state,
    materialId: stored.materialId,
    courseId: stored.courseId,
    lastActivityAt: new Date(stored.lastActivityAt).toISOString(),
    stateExpiresAt:
      state === "RECONNECTING" && stored.interruptedAt !== null
        ? new Date(
            stored.interruptedAt + monitoringTiming.recoveryGraceMs,
          ).toISOString()
        : null,
    run: stored.run,
    latestSubmissionId: stored.latestSubmissionId,
  };
}
