// Anti-cheat detections. The game server's guards (fire rate, shot origin,
// movement speed, frag recharge, message + chat rate) are the trust boundary
// against modified clients. Each one used to drop the offending input and say
// nothing; this keeps a record of what tripped, who tripped it and which game
// it happened in, and the admin console polls it at /api/admin/anticheat.
//
// Deliberately in-memory: these are live signals (the same shape as the
// concurrency sampler), not moderation decisions. The feed is a fixed-size
// ring so a flood can't grow the process, while the per-player tallies keep
// accumulating after their events rotate out of the ring.

export type DetectionKind =
  | 'fire-rate' // shot faster than the weapon's server cooldown
  | 'frag-rate' // frag thrown faster than its recharge
  | 'shot-origin' // shot/throw origin far from the server-side eye
  | 'move-speed' // position upload faster than the movement caps
  | 'msg-flood' // inbound message-rate guard (socket closed)
  | 'chat-rate'; // lobby/match chat rate guard

export const DETECTION_LABEL: Record<DetectionKind, string> = {
  'fire-rate': 'Fire rate',
  'frag-rate': 'Frag rate',
  'shot-origin': 'Shot origin',
  'move-speed': 'Move speed',
  'msg-flood': 'Message flood',
  'chat-rate': 'Chat rate',
};

export type Detection = {
  id: number;
  ts: number;
  kind: DetectionKind;
  accountId: string | null; // '' / null for guests
  name: string;
  roomId: string | null;
  roomName: string | null;
  mapId: string | null;
  mode: string | null;
  detail: string;
};

export type PlayerTally = {
  key: string;
  accountId: string | null;
  name: string;
  total: number;
  counts: Partial<Record<DetectionKind, number>>;
  firstTs: number;
  lastTs: number;
  lastKind: DetectionKind;
  roomName: string | null;
  mapId: string | null;
  mode: string | null;
};

export type AnticheatSnapshot = {
  now: number;
  total: number; // detections counted since boot (tallies, not ring size)
  playersSeen: number;
  kindTotals: Record<DetectionKind, number>;
  detections: Detection[]; // newest first, at most `capacity`
  players: PlayerTally[]; // most flagged first
  capacity: number;
  quietMs: number; // repeat window: same player + signal is tallied but not re-listed
  retainedForMs: number;
};

const CAPACITY = 250;
const MAX_PLAYERS = 500;
const QUIET_MS = 5_000;
// A single rejoining flood can otherwise push everything else out of the ring.
const RETAINED_MS = 60 * 60 * 1000;

const ring: Detection[] = [];
const players = new Map<string, PlayerTally>();
const kindTotals: Record<DetectionKind, number> = {
  'fire-rate': 0,
  'frag-rate': 0,
  'shot-origin': 0,
  'move-speed': 0,
  'msg-flood': 0,
  'chat-rate': 0,
};
const lastListed = new Map<string, number>(); // `${key}|${kind}` → ts of the last ring entry
let seq = 0;
let total = 0;

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export type DetectionInput = {
  kind: DetectionKind;
  accountId?: string | null;
  name: string;
  roomId?: string | null;
  roomName?: string | null;
  mapId?: string | null;
  mode?: string | null;
  detail: string;
  ts?: number;
};

export function recordDetection(input: DetectionInput): void {
  const ts = input.ts ?? Date.now();
  const accountId = input.accountId || null;
  const name = cut(input.name.trim() || 'unknown', 32);
  const key = accountId ?? `guest:${name.toLowerCase()}`;
  const detail = cut(input.detail, 200);

  total += 1;
  kindTotals[input.kind] += 1;

  let tally = players.get(key);
  if (!tally) {
    tally = {
      key,
      accountId,
      name,
      total: 0,
      counts: {},
      firstTs: ts,
      lastTs: ts,
      lastKind: input.kind,
      roomName: input.roomName ?? null,
      mapId: input.mapId ?? null,
      mode: input.mode ?? null,
    };
    players.set(key, tally);
    if (players.size > MAX_PLAYERS) {
      // Drop the least recently seen player so the map stays bounded.
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, v] of players) {
        if (v.lastTs < oldestTs) {
          oldestTs = v.lastTs;
          oldestKey = k;
        }
      }
      if (oldestKey !== null && oldestKey !== key) players.delete(oldestKey);
    }
  }
  tally.name = name;
  tally.total += 1;
  tally.counts[input.kind] = (tally.counts[input.kind] ?? 0) + 1;
  tally.lastTs = ts;
  tally.lastKind = input.kind;
  tally.roomName = input.roomName ?? tally.roomName;
  tally.mapId = input.mapId ?? tally.mapId;
  tally.mode = input.mode ?? tally.mode;

  // One line per player+signal per quiet window: the tally above still counts
  // every drop, so a sustained speedhack doesn't bury everything else.
  const listKey = `${key}|${input.kind}`;
  const seen = lastListed.get(listKey);
  if (seen !== undefined && ts - seen < QUIET_MS) return;
  lastListed.set(listKey, ts);

  seq += 1;
  ring.push({
    id: seq,
    ts,
    kind: input.kind,
    accountId,
    name,
    roomId: input.roomId ?? null,
    roomName: input.roomName ?? null,
    mapId: input.mapId ?? null,
    mode: input.mode ?? null,
    detail,
  });
  if (ring.length > CAPACITY) ring.shift();
}

export type PlayerDetections = {
  total: number;
  counts: Partial<Record<DetectionKind, number>>;
  firstTs: number | null;
  lastTs: number | null;
  lines: Detection[]; // newest first
};

// One account's detections, for the admin player-analysis view. Guests have no
// account id, so their trips are not attributable here (they key on the name).
export function detectionsForPlayer(accountId: string, limitRaw = 25): PlayerDetections {
  if (!accountId) return { total: 0, counts: {}, firstTs: null, lastTs: null, lines: [] };
  const limit = Math.max(1, Math.min(CAPACITY, Math.floor(limitRaw)));
  const tally = players.get(accountId);
  const lines = ring.filter((d) => d.accountId === accountId).slice(-limit).reverse();
  return {
    total: tally?.total ?? 0,
    counts: tally ? { ...tally.counts } : {},
    firstTs: tally?.firstTs ?? null,
    lastTs: tally?.lastTs ?? null,
    lines,
  };
}

export function anticheatSnapshot(limitRaw = CAPACITY): AnticheatSnapshot {
  const now = Date.now();
  const limit = Math.max(1, Math.min(CAPACITY, Math.floor(limitRaw)));
  // Forget quiet-window stamps for players that fell out of the map, and empty
  // the ring entries that aged past the retention window.
  while (ring.length > 0 && now - ring[0].ts > RETAINED_MS) ring.shift();
  for (const k of lastListed.keys()) {
    const playerKey = k.slice(0, k.lastIndexOf('|'));
    if (!players.has(playerKey)) lastListed.delete(k);
  }
  const ranked = [...players.values()].sort((a, b) => b.total - a.total || b.lastTs - a.lastTs);
  return {
    now,
    total,
    playersSeen: players.size,
    kindTotals: { ...kindTotals },
    detections: ring.slice(-limit).reverse(),
    players: ranked.slice(0, 50),
    capacity: CAPACITY,
    quietMs: QUIET_MS,
    retainedForMs: RETAINED_MS,
  };
}
