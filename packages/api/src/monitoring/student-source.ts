import { type WorkspaceVisibility } from "@cove/shared";

import { monitoringKeyPrefix } from "./monitoring.tokens.js";

/** The gateway supplies the authenticated identity, socket id and generation. */
export type SourceSignal = {
  academyId: string;
  studentMembershipId: string;
  socketGeneration: string;
  socketId: string;
  classId: string | null;
  courseId: string | null;
  materialId: string | null;
  visibility: WorkspaceVisibility;
  focused: boolean;
  reason: "initial" | "focus" | "state" | "input" | "heartbeat" | "reconnect";
  sequence: number;
  /** Redis receipt time in microseconds. Internal only, never client supplied. */
  order?: number;
};

export type SourceDecision = {
  current: SourceSignal | null;
  previous: SourceSignal | null;
  revision: number;
  changed: boolean;
  /** Last verified projection when the final candidate leaves. */
  committed?: CommittedLocation;
};

export type SourceIdentity = {
  socketGeneration: string;
  sourceRevision: number;
};

export type VerifiedLocation = Pick<SourceSignal, "classId" | "courseId" | "materialId"> & {
  classIds: string[];
};
export type CommittedLocation = VerifiedLocation & SourceIdentity;

/** Small enough for the per-event authorization check, even with many tabs. */
export function sourceKey(academyId: string, membershipId: string): string {
  return `${monitoringKeyPrefix}student-source:${academyId}:${membershipId}`;
}

export const maxSourceCandidates = 32;

/**
 * Redis orders all incoming signals before any access reads. Only a deliberate
 * foreground action can displace a focused winner. A heartbeat can renew a
 * candidate, but cannot increase its priority. The candidate list outlives a
 * crashed winner so another API process can elect a replacement on its next
 * beat. The smaller selected-source key expires on the winner's own deadline.
 *
 * KEYS: selected source, candidates, persistent revision counter, last verified location.
 * ARGV: generation, signal (empty on disconnect), liveness TTL, capacity.
 */
export const selectSourceScript = `
local clock = redis.call('TIME')
local micros = tonumber(clock[1]) * 1000000 + tonumber(clock[2])
local now = math.floor(micros / 1000)
local generation, ttl, limit = ARGV[1], tonumber(ARGV[3]), tonumber(ARGV[4])
local raw = redis.call('GET', KEYS[2])
local state = raw and cjson.decode(raw) or { tabs = {}, order = 0, retired = {} }
local tabs = state.tabs
local owner = state.owner and tabs[state.owner]
local previous = owner and owner.signal
local current = redis.call('GET', KEYS[1])
local revision = current and cjson.decode(current).revision or 0

for id, tab in pairs(tabs) do
  if tab.expires <= now then tabs[id] = nil end
end
for id, deadline in pairs(state.retired) do
  if deadline <= now then state.retired[id] = nil end
end

local function focused(signal)
  return signal.focused and signal.visibility == 'VISIBLE'
end
local function rank(tab)
  if focused(tab.signal) then return 2 end
  if tab.signal.visibility == 'VISIBLE' then return 1 end
  return 0
end
local function preferred(a, b)
  if rank(a) ~= rank(b) then return rank(a) > rank(b) end
  if a.selected ~= b.selected then return a.selected > b.selected end
  return a.created < b.created
end

state.order = state.order + 1
local claim = nil
if ARGV[2] == '' then
  tabs[generation] = nil
  -- Keep a short, bounded tombstone for delayed signals from closed sockets.
  local oldest, size = nil, 0
  for id, deadline in pairs(state.retired) do
    size = size + 1
    if not oldest or deadline < state.retired[oldest] then oldest = id end
  end
  if size >= limit then state.retired[oldest] = nil end
  state.retired[generation] = now + ttl
else
  local signal = cjson.decode(ARGV[2])
  local tab = tabs[generation]
  if state.retired[generation] or (tab and tab.signal.sequence >= signal.sequence) then return nil end
  local received = signal.order or micros
  -- cjson rounds large numbers to 14 digits. Keep all 16 digits of the
  -- microsecond timestamp in a decimal string across Redis transactions.
  signal.order = nil
  if not tab then tab = { created = state.order, selected = 0 } end
  tab.signal, tab.expires = signal, now + ttl
  tabs[generation] = tab
  if not focused(signal) then tab.pending = nil end
  if focused(signal) and received > tonumber(state.intent or 0) then
    local direct = signal.reason == 'focus' or signal.reason == 'input'
    local opening = signal.reason == 'initial' or signal.reason == 'reconnect'
    if direct or (opening and (not previous or not focused(previous))) then
      claim, state.intent = tab, string.format('%.0f', received)
    elseif opening and state.owner ~= generation then
      -- A new foreground page can connect before the old one's blur arrives.
      -- Retain its claim only while it is still focused and no later intent won.
      tab.pending = string.format('%.0f', received)
    end
  end
  if state.owner == generation and focused(previous) and not focused(signal) then
    for _, candidate in pairs(tabs) do
      if candidate.pending and tonumber(candidate.pending) > tonumber(state.intent or 0)
          and micros - tonumber(candidate.pending) < ttl * 1000 then
        claim, state.intent = candidate, candidate.pending
      end
    end
  end
  -- On a cold start, a hidden tab may register before a visible window that
  -- lacks OS focus. Once a foreground tab was chosen, covering it is harmless.
  if not state.intent and previous and previous.visibility == 'HIDDEN'
      and signal.visibility == 'VISIBLE' and signal.reason == 'initial' then claim = tab end
end

local winner = current and state.owner and tabs[state.owner] or nil
if claim then
  winner = claim
  winner.pending = nil
elseif not winner then
  for _, tab in pairs(tabs) do
    if not winner or preferred(tab, winner) then winner = tab end
  end
end

-- An insertion can exceed the cap by at most one. Always retain the winner.
local count, last = 0, nil
for _, tab in pairs(tabs) do
  count = count + 1
  if tab ~= winner and (not last or preferred(last, tab)) then last = tab end
end
if count > limit then tabs[last.signal.socketGeneration] = nil end

local next = winner and winner.signal
local changed = (previous ~= nil) ~= (next ~= nil)
if next and previous then
  changed = not current or previous.socketGeneration ~= next.socketGeneration
    or previous.classId ~= next.classId or previous.courseId ~= next.courseId
    or previous.materialId ~= next.materialId
end
if changed then
  revision = redis.call('INCR', KEYS[3])
  if winner then winner.selected = state.order end
end
state.owner = next and next.socketGeneration
if not winner then state.intent = nil end
redis.call('PSETEX', KEYS[2], ttl, cjson.encode(state))
local selection = { current = next or cjson.null, revision = revision }
if winner then
  redis.call('PSETEX', KEYS[1], winner.expires - now, cjson.encode(selection))
else
  redis.call('DEL', KEYS[1])
  if changed and ARGV[2] == '' then
    local committed = redis.call('GET', KEYS[4])
    if committed then selection.committed = cjson.decode(committed) end
  end
end
selection.previous, selection.changed = previous or cjson.null, changed
return cjson.encode(selection)
`;

/** Used in every class-row write, in the same operation as the mutation. */
const selectedSource = `
local raw = redis.call('GET', KEYS[2])
if not raw then return nil end
local source = cjson.decode(raw)
if source.revision ~= tonumber(ARGV[2]) or source.current.socketGeneration ~= ARGV[1] then return nil end
`;

/**
 * The candidate is a browser hint. Keep the last verified location separately
 * until the next winner passes its own access checks. A teacher can revoke or
 * restore access without the student changing tabs or navigating at all.
 */
export const commitLocationScript = `
${selectedSource}
local stored = redis.call('GET', KEYS[1])
local previous = stored and cjson.decode(stored)
local location = cjson.decode(ARGV[3])
if previous and previous.socketGeneration == ARGV[1] and previous.sourceRevision == source.revision
    and (previous.materialId ~= location.materialId or previous.classId ~= location.classId
      or previous.courseId ~= location.courseId) then
  source.revision = redis.call('INCR', KEYS[3])
  redis.call('SET', KEYS[2], cjson.encode(source), 'KEEPTTL')
end
location.socketGeneration, location.sourceRevision = ARGV[1], source.revision
-- Redis cjson encodes an empty array as an object. Omit it and restore [] on read.
if #location.classIds == 0 then location.classIds = nil end
redis.call('PSETEX', KEYS[1], math.max(1, redis.call('PTTL', KEYS[2])), cjson.encode(location))
return cjson.encode({previous = previous or cjson.null, revision = source.revision})
`;

export const publishSelectedScript = `
${selectedSource}
local signal, now = cjson.decode(ARGV[3]), tonumber(ARGV[4])
if (signal.materialId ~= cjson.null or signal.courseId ~= cjson.null)
    and signal.classId ~= source.current.classId then return nil end
if signal.materialId ~= cjson.null and signal.materialId ~= source.current.materialId then return nil end
local previous = redis.call('GET', KEYS[1])
local old = previous and cjson.decode(previous) or {}
local sameMaterial = old.materialId == signal.materialId and old.courseId == signal.courseId
local stored = {
  studentMembershipId = signal.studentMembershipId, classId = signal.classId,
  socketGeneration = signal.socketGeneration, sourceRevision = source.revision,
  socketId = source.current.socketId,
  materialId = signal.materialId, courseId = signal.courseId, visibility = signal.visibility,
  lastActivityAt = (signal.active and signal.visibility == 'VISIBLE') and now or old.lastActivityAt or now,
  connectedAt = old.connectedAt or now, interruptedAt = cjson.null,
  run = sameMaterial and old.sourceRevision == source.revision and old.run or cjson.null,
  latestSubmissionId = sameMaterial and old.latestSubmissionId or cjson.null
}
local updated = cjson.encode(stored)
redis.call('PSETEX', KEYS[1], math.max(1, redis.call('PTTL', KEYS[2])), updated)
redis.call('SADD', KEYS[3], signal.studentMembershipId)
return updated
`;

export const updateSelectedScript = `
${selectedSource}
local row = redis.call('GET', KEYS[1])
if not row then return nil end
local stored = cjson.decode(row)
if stored.socketGeneration ~= ARGV[1] or stored.sourceRevision ~= source.revision
    or stored.interruptedAt ~= cjson.null or stored.materialId == cjson.null
    or stored.classId ~= source.current.classId or stored.materialId ~= source.current.materialId then return nil end
stored[ARGV[3]] = cjson.decode(ARGV[4])
if ARGV[3] == 'run' and stored.visibility == 'VISIBLE' then stored.lastActivityAt = tonumber(ARGV[5]) end
local updated = cjson.encode(stored)
redis.call('SET', KEYS[1], updated, 'KEEPTTL')
return updated
`;

export const clearSelectedScript = `
${selectedSource}
redis.call('DEL', KEYS[1])
redis.call('SREM', KEYS[3], ARGV[3])
return redis.call('INCR', KEYS[4])
`;
