export type ArduinoScope = {
  userId: string;
  academyId: string;
  materialId: string;
  classId?: string;
  attemptId?: string;
  practice?: boolean;
  preview?: boolean;
  projectFingerprint: string;
};

export type Board = 'uno' | 'mega';
export const boards = { uno: 'Uno R3', mega: 'Mega 2560' } as const;
export type BuildTarget = {
  board: Board;
  ok: boolean;
  durationMs: number;
  cached?: boolean;
  diagnostics: string;
  sha256?: string;
  size?: number;
};
export type Build = {
  id: string;
  status: 'queued' | 'building' | 'succeeded' | 'failed' | 'canceled' | 'timed_out';
  createdAt: string;
  finishedAt?: string;
  expiresAt?: string;
  code?: string;
  sourceHash: string;
  error?: string;
  targets: BuildTarget[];
};

export class BuildError extends Error {
  constructor(readonly reason: 'expired' | 'unavailable' | 'busy' | 'staleProject') {
    super(reason);
  }
}

const base = '/api/arduino/builds';
const pathFor = (id: string) => `${base}/${encodeURIComponent(id)}`;

type HistoryScope = Omit<ArduinoScope, 'userId' | 'projectFingerprint'>;
type HistoryPage = { builds: Build[]; next: string | null };

function context({ academyId, materialId, classId, attemptId, practice, preview }: HistoryScope) {
  return { academyId, materialId, classId, attemptId, practice, preview };
}

async function request(path: string, signal: AbortSignal, payload?: unknown): Promise<Response> {
  const response = await fetch(path, {
    signal, cache: 'no-store', redirect: 'error', credentials: 'same-origin',
    ...(payload === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }),
  });
  if (response.ok) return response;
  throw new BuildError(response.status === 410 ? 'expired' : response.status === 409 ? 'staleProject'
    : response.status === 429 ? 'busy' : 'unavailable');
}

export async function startBuild(scope: ArduinoScope, code: string, requestId: string, signal: AbortSignal): Promise<Build> {
  return (await request(base, signal, { ...context(scope), code, projectFingerprint: scope.projectFingerprint, requestId })).json();
}

export async function getBuild(id: string, signal: AbortSignal): Promise<Build> {
  return (await request(pathFor(id), signal)).json();
}

export async function cancelBuild(id: string, signal: AbortSignal): Promise<Build> {
  return (await request(`${pathFor(id)}/cancel`, signal, {})).json();
}

export async function listBuilds(scope: HistoryScope, signal: AbortSignal, cursor?: string): Promise<HistoryPage> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(context(scope))) {
    if (value !== undefined) query.set(key, String(value));
  }
  if (cursor) query.set('cursor', cursor);
  return (await request(`${base}?${query}`, signal)).json();
}

export function active(build: Build) {
  return build.status === 'queued' || build.status === 'building';
}

/** EventSource reconnects automatically. A slow proxy may buffer an entire
 * stream, so make a single status read on each 15-second silence. */
export function observeBuild(initial: Build, signal: AbortSignal, receive: (build: Build) => void, fail: () => void) {
  if (signal.aborted) return;
  receive(initial);
  if (!active(initial)) return;
  const events = new EventSource(`${pathFor(initial.id)}/events`);
  let timer: ReturnType<typeof setTimeout>;
  let closed = false;
  let current = initial;
  const close = () => {
    closed = true;
    clearTimeout(timer);
    events.close();
    signal.removeEventListener('abort', close);
  };
  const fallback = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void getBuild(initial.id, signal).then(accept).catch(() => {
        if (!closed) { close(); fail(); }
      });
    }, 15_000);
  };
  const accept = (build: Build) => {
    if (closed || build.id !== initial.id || (current.status === 'building' && build.status === 'queued')) return;
    current = build;
    if (active(build)) fallback();
    else close();
    receive(build);
  };
  signal.addEventListener('abort', close, { once: true });
  events.onmessage = event => {
    try { accept(JSON.parse(event.data)); }
    catch { close(); fail(); }
  };
  fallback();
}

export async function firmware(build: Build, board: Board, signal: AbortSignal): Promise<string> {
  const target = build.targets.find(t => t.board === board);
  if (build.status !== 'succeeded' || !build.expiresAt || !(Date.parse(build.expiresAt) > Date.now()) ||
    !target?.ok || !target.sha256 || !target.size || target.size > 1024 * 1024) {
    throw new BuildError('expired');
  }
  if (build.targets.length !== 2 || !build.targets.every(t => t.ok) || new Set(build.targets.map(t => t.board)).size !== 2) throw new BuildError('unavailable');
  const bytes = await (await request(`${pathFor(build.id)}/firmware/${board}`, signal)).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (bytes.byteLength !== target.size || Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== target.sha256) {
    throw new BuildError('unavailable');
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
