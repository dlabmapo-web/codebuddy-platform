import { createServer } from "node:http";
import type { NativeAnyRuntimeDescriptor } from "@cove/shared";
import type { NativeJobGate } from "./native-job-gate.js";
import type { WorkKind } from "./judge.queue.js";
import { bearerMatches } from "./metrics-token.js";
import { ExecutionTelemetry, renderExecutionTimings } from "./execution-telemetry.js";

type Engine = NativeAnyRuntimeDescriptor["engine"];
export type NativeQueueCensus = { engine: Engine; kind: WorkKind; waiting: number; oldestWaitMs: number }[];
export type NativeNodeStatus = {
  ready: boolean;
  redis: boolean;
  /**
   * Ready: new work can reach this language here. When only `runtimeReady` is
   * true, the language works, and Redis does not have this node on its list.
   */
  families: { engine: Engine; enabled: boolean; ready: boolean; runtimeReady: boolean; unreadyMs: number }[];
  /** Null until the launcher has answered once. */
  slots: { active: number; draining: number; quarantined: number } | null;
  /** Fetched from Redis and waiting for a slot: Redis itself counts these as active. */
  gate: ReturnType<NativeJobGate["snapshot"]>;
  /** Null when the last count is missing or too old to report. */
  queues: NativeQueueCensus | null;
  recovery: { exits: number; stopped: boolean };
};

/** Fixed label values only: no ids, names, source or output. */
export function renderNativeStatus(status: NativeNodeStatus): string {
  const lines = [`cove_native_ready ${Number(status.ready)}`, `cove_native_redis_ready ${Number(status.redis)}`];
  for (const family of status.families) {
    const labels = `{engine="${family.engine}"}`;
    lines.push(`cove_native_family_enabled${labels} ${Number(family.enabled)}`,
      `cove_native_family_ready${labels} ${Number(family.ready)}`,
      `cove_native_family_runtime_ready${labels} ${Number(family.runtimeReady)}`,
      `cove_native_family_unready_seconds${labels} ${family.unreadyMs / 1000}`);
    if (!family.enabled) continue;
    for (const lane of ["official", "background"] as const) {
      const group = status.gate.find(item => item.engine === family.engine && item.lane === lane);
      lines.push(`cove_native_gate_waiting{engine="${family.engine}",lane="${lane}"} ${group?.waiting ?? 0}`,
        `cove_native_gate_oldest_wait_seconds{engine="${family.engine}",lane="${lane}"} ${(group?.oldestWaitMs ?? 0) / 1000}`);
    }
  }
  if (status.slots) for (const state of ["active", "draining", "quarantined"] as const) lines.push(`cove_native_slots{state="${state}"} ${status.slots[state]}`);
  lines.push(`cove_native_queue_diagnostics_available ${Number(status.queues !== null)}`);
  for (const queue of status.queues ?? [])
    lines.push(`cove_native_queue_waiting{engine="${queue.engine}",kind="${queue.kind}"} ${queue.waiting}`,
      `cove_native_queue_oldest_wait_seconds{engine="${queue.engine}",kind="${queue.kind}"} ${queue.oldestWaitMs / 1000}`);
  lines.push(`cove_native_recovery_exit_total ${status.recovery.exits}`, `cove_native_recovery_stopped ${Number(status.recovery.stopped)}`);
  return lines.join("\n");
}

const isLoopback = (address: string) => address === "::1" || address.startsWith("127.");

/**
 * `/ready` for the container's own health check, and `/metrics` for Prometheus.
 * Beyond loopback the metrics need a bearer token; without one they are not
 * served there at all. Disabled when port=0.
 */
export function startNativeMonitor(options: { port: number; bind: string; secret?: () => string | undefined; telemetry: ExecutionTelemetry; status: () => NativeNodeStatus }) {
  const { port, bind, telemetry, status } = options;
  const server = port ? createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.method !== "GET") { response.writeHead(405).end(); return; }
    if (request.url === "/ready") {
      const { ready, redis, families } = status();
      response.writeHead(ready ? 200 : 503, { "Content-Type": "application/json" }).end(JSON.stringify({ ready, redis,
        families: Object.fromEntries(families.map(family => [family.engine, !family.enabled ? "disabled" : family.ready ? "ready" : family.runtimeReady ? "unregistered" : "unready"])) }));
      return;
    }
    const secret = options.secret?.();
    if (request.url !== "/metrics" || (!secret && !isLoopback(bind))) { response.writeHead(404).end(); return; }
    if (secret && !bearerMatches(request.headers.authorization, secret)) { response.writeHead(401).end(); return; }
    response.writeHead(200, { "Content-Type": "text/plain; version=0.0.4" })
      .end([renderNativeStatus(status()), renderExecutionTimings(telemetry.snapshot(), "judge")].filter(Boolean).join("\n") + "\n");
  }).listen(port, bind) : undefined;
  if (server) { server.maxConnections = 32; server.requestTimeout = 5000; server.headersTimeout = 5000; }
  return { address: () => server?.address() ?? null,
    async close() { if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } };
}
