// Anti-cheat detections. The game server's guards (fire rate, shot origin,
// movement speed, frag recharge, message + chat rate) are the trust boundary
// against modified clients. Each one used to drop the offending input and say
// nothing; this keeps a record of what tripped, who tripped it and which game
// it happened in, and the admin console polls it at /api/admin/anticheat.
//
// Detections are PERSISTED in `lined_anticheat` (30 days, hard row cap) so a
// restart doesn't erase the evidence a review depends on. Writes go through a
// small buffer flushed every couple of seconds: a message flood can produce
// hundreds of rows a second, and the insert must never stall the socket loop.
// The in-memory ring is the live feed (fixed size so a flood can't grow the
// process); it is hydrated from the table on first use.

import { sqlite } from './sqlite';

export type DetectionKind =
  | 'fire-rate' // shot faster than the weapon's server cooldown
  | 'frag-rate' // frag thrown faster than its recharge
  | 'shot-origin' // shot/throw origin far from the server-side eye
  | 'move-speed' // position upload faster than the movement caps
  | 'msg-flood' // inbound message-rate guard (socket closed)
  | 'chat-rate' // lobby/match chat rate guard
  | 'page-script' // page CSP blocked a script (injected tag, inline handler, eval, worker)
  | 'page-connect' // page CSP blocked a connection (fetch, XHR, WebSocket, beacon)
  | 'session-bot'; // session guard scored a browser session as automation-like (Armed mode)

export const DETECTION_LABEL: Record<DetectionKind, string> = {
  'fire-rate': 'Fire rate',
  'frag-rate': 'Frag rate',
  'shot-origin': 'Shot origin',
  'move-speed': 'Move speed',
  'msg-flood': 'Message flood',
  'chat-rate': 'Chat rate',
  'page-script': 'Blocked script',
  'page-connect': 'Blocked connection',
  'session-bot': 'Automation session',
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
  retainedForMs: number; // how long a ring line survives in the live feed
  persisted: boolean; // rows are being written to lined_anticheat
  keepMs: number; // storage retention window
};

const CAPACITY = 250;
const MAX_PLAYERS = 500;
const QUIET_MS = 5_000;
// A single rejoining flood can otherwise push everything else out of the ring.
const RETAINED_MS = 24 * 60 * 60 * 1000;
// Storage policy: a month of detections, capped by rows so the file can't grow
// without bound on a busy box.
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ROWS = 20_000;
const FLUSH_MS = 2_000;
const FLUSH_BATCH = 40; // buffer size that triggers an immediate flush

const ring: Detection[] = [];
const players = new Map<string, PlayerTally>();
const kindTotals: Record<DetectionKind, number> = {
  'fire-rate': 0,
  'frag-rate': 0,
  'shot-origin': 0,
  'move-speed': 0,
  'msg-flood': 0,
  'chat-rate': 0,
  'page-script': 0,
  'page-connect': 0,
  'session-bot': 0,
};
const lastListed = new Map<string, number>(); // `${key}|${kind}` → ts of the last ring entry
let seq = 0;
let total = 0;

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ── Persistent store ────────────────────────────────────────────────────────
// One row per dropped input (including the repeats inside a quiet window — the
// ring lists one line, but the tallies must count every trip).

type Row = {
  id: number;
  ts: number;
  kind: string;
  account_id: string;
  name: string;
  room_id: string;
  room_name: string;
  map_id: string;
  mode: string;
  detail: string;
};

type PendingRow = Omit<Row, 'id'>;

let storeReady = false;
let hydrated = false;
let storeError = '';
let pending: PendingRow[] = [];
let flushTimer: ReturnType<typeof setInterval> | null = null;
let flushes = 0;

function ensureStore(): void {
  if (storeReady) return;
  storeReady = true;
  try {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS lined_anticheat (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        ts         INTEGER NOT NULL,
        kind       TEXT NOT NULL,
        account_id TEXT NOT NULL DEFAULT '',
        name       TEXT NOT NULL DEFAULT '',
        room_id    TEXT NOT NULL DEFAULT '',
        room_name  TEXT NOT NULL DEFAULT '',
        map_id     TEXT NOT NULL DEFAULT '',
        mode       TEXT NOT NULL DEFAULT '',
        detail     TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_anticheat_ts ON lined_anticheat(ts);
      CREATE INDEX IF NOT EXISTS idx_anticheat_account ON lined_anticheat(account_id, ts);
    `);
  } catch (err) {
    storeError = err instanceof Error ? err.message : String(err);
    console.warn('[anticheat] store unavailable, keeping detections in memory:', storeError);
  }
}

// Load the last session's tail so the feed and the tallies survive a restart.
function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  ensureStore();
  if (storeError) return;
  try {
    const rows = sqlite
      .prepare(`SELECT * FROM lined_anticheat ORDER BY id DESC LIMIT ?`)
      .all(CAPACITY) as Row[];
    for (const r of rows.reverse()) {
      // Same quiet window as the live path: history lists one line per player +
      // signal per window, not every stored repeat.
      const listKey = `${r.account_id || `guest:${r.name.toLowerCase()}`}|${r.kind}`;
      const prev = lastListed.get(listKey);
      if (prev !== undefined && r.ts - prev < QUIET_MS) continue;
      lastListed.set(listKey, r.ts);
      seq += 1;
      ring.push(toDetection({ ...r, id: seq }));
    }
    const tallies = sqlite
      .prepare(
        `SELECT account_id, name, kind, COUNT(*) AS n, MIN(ts) AS first_ts, MAX(ts) AS last_ts
           FROM lined_anticheat GROUP BY account_id, name, kind`,
      )
      .all() as { account_id: string; name: string; kind: string; n: number; first_ts: number; last_ts: number }[];
    for (const t of tallies) {
      const accountId = t.account_id || null;
      const key = accountId ?? `guest:${t.name.toLowerCase()}`;
      let tally = players.get(key);
      if (!tally) {
        tally = {
          key,
          accountId,
          name: t.name,
          total: 0,
          counts: {},
          firstTs: t.first_ts,
          lastTs: t.last_ts,
          lastKind: t.kind as DetectionKind,
          roomName: null,
          mapId: null,
          mode: null,
        };
        players.set(key, tally);
      }
      tally.total += t.n;
      tally.counts[t.kind as DetectionKind] = (tally.counts[t.kind as DetectionKind] ?? 0) + t.n;
      tally.firstTs = Math.min(tally.firstTs, t.first_ts);
      if (t.last_ts >= tally.lastTs) {
        tally.lastTs = t.last_ts;
        tally.lastKind = t.kind as DetectionKind;
        tally.name = t.name;
      }
      kindTotals[t.kind as DetectionKind] = (kindTotals[t.kind as DetectionKind] ?? 0) + t.n;
      total += t.n;
    }
  } catch (err) {
    storeError = err instanceof Error ? err.message : String(err);
    console.warn('[anticheat] could not read stored detections:', storeError);
  }
}

function toDetection(r: Row): Detection {
  const s = (v: string): string | null => (v ? v : null);
  return {
    id: r.id,
    ts: r.ts,
    kind: r.kind as DetectionKind,
    accountId: s(r.account_id),
    name: r.name,
    roomId: s(r.room_id),
    roomName: s(r.room_name),
    mapId: s(r.map_id),
    mode: s(r.mode),
    detail: r.detail,
  };
}

function flush(): void {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  if (pending.length === 0) return;
  const rows = pending;
  pending = [];
  ensureStore();
  if (storeError) return;
  try {
    const ins = sqlite.prepare(
      `INSERT INTO lined_anticheat (ts, kind, account_id, name, room_id, room_name, map_id, mode, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      ins.run(r.ts, r.kind, r.account_id, r.name, r.room_id, r.room_name, r.map_id, r.mode, r.detail);
    }
    flushes += 1;
    if (flushes % 15 === 0) prune();
  } catch (err) {
    storeError = err instanceof Error ? err.message : String(err);
    console.warn('[anticheat] write failed, detections stay in memory:', storeError);
  }
}

function scheduleFlush(): void {
  if (pending.length >= FLUSH_BATCH) {
    flush();
    return;
  }
  if (flushTimer) return;
  flushTimer = setInterval(flush, FLUSH_MS);
  flushTimer.unref?.();
}

// Retention: drop anything older than the window, then trim the oldest rows
// above the cap (portable LIMIT/OFFSET — the same SQL runs on SQLite and the
// Postgres bridge).
function prune(): void {
  try {
    sqlite.prepare(`DELETE FROM lined_anticheat WHERE ts < ?`).run(Date.now() - KEEP_MS);
    const edge = sqlite.prepare(`SELECT id FROM lined_anticheat ORDER BY id DESC LIMIT 1 OFFSET ?`).get(MAX_ROWS) as
      | { id: number }
      | undefined;
    if (edge) sqlite.prepare(`DELETE FROM lined_anticheat WHERE id <= ?`).run(edge.id);
  } catch (err) {
    console.warn('[anticheat] prune failed:', err instanceof Error ? err.message : String(err));
  }
}

// Flush now (server shutdown / tests). Cheap no-op when nothing is queued.
export function flushDetections(): void {
  flush();
}

// Exposed for tests: drop rows past the retention window and the row cap now.
export function pruneDetections(): void {
  flush();
  prune();
}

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
  hydrate();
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

  // Persist every trip (the ring below only lists one line per quiet window).
  if (!storeError && pending.length < MAX_ROWS) {
    pending.push({
      ts,
      kind: input.kind,
      account_id: accountId ?? '',
      name,
      room_id: input.roomId ?? '',
      room_name: input.roomName ?? '',
      map_id: input.mapId ?? '',
      mode: input.mode ?? '',
      detail,
    });
    scheduleFlush();
  }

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
  hydrate();
  // The table is authoritative (it spans restarts); memory is the fallback if
  // the store is unavailable.
  if (!storeError) {
    try {
      const rows = sqlite
        .prepare(`SELECT * FROM lined_anticheat WHERE account_id = ? ORDER BY id DESC LIMIT ?`)
        .all(accountId, limit) as Row[];
      const agg = sqlite
        .prepare(
          `SELECT kind, COUNT(*) AS n, MIN(ts) AS first_ts, MAX(ts) AS last_ts
             FROM lined_anticheat WHERE account_id = ? GROUP BY kind`,
        )
        .all(accountId) as { kind: string; n: number; first_ts: number; last_ts: number }[];
      const counts: Partial<Record<DetectionKind, number>> = {};
      let total = 0;
      let firstTs: number | null = null;
      let lastTs: number | null = null;
      for (const a of agg) {
        counts[a.kind as DetectionKind] = (counts[a.kind as DetectionKind] ?? 0) + a.n;
        total += a.n;
        firstTs = firstTs === null ? a.first_ts : Math.min(firstTs, a.first_ts);
        lastTs = lastTs === null ? a.last_ts : Math.max(lastTs, a.last_ts);
      }
      // Include rows still sitting in the write buffer so a fresh trip shows up
      // immediately (flush lag is up to FLUSH_MS).
      const queued = pending.filter((r) => r.account_id === accountId);
      if (queued.length) {
        for (const q of queued) {
          counts[q.kind as DetectionKind] = (counts[q.kind as DetectionKind] ?? 0) + 1;
          total += 1;
          firstTs = firstTs === null ? q.ts : Math.min(firstTs, q.ts);
          lastTs = lastTs === null ? q.ts : Math.max(lastTs, q.ts);
        }
        const seen = new Set(rows.map((r) => `${r.ts}|${r.kind}|${r.detail}`));
        for (const q of queued.slice(-limit).reverse()) {
          if (seen.has(`${q.ts}|${q.kind}|${q.detail}`)) continue;
          seq += 1;
          rows.unshift({ ...q, id: -seq });
        }
      }
      // Collapse repeats the same way the live feed does: newest line per kind
      // per quiet window (the counts above still include every stored trip).
      const lastAt = new Map<string, number>();
      const lines: Detection[] = [];
      for (const r of rows) {
        const prev = lastAt.get(r.kind);
        if (prev !== undefined && prev - r.ts < QUIET_MS) continue;
        lastAt.set(r.kind, r.ts);
        lines.push(toDetection(r));
        if (lines.length >= limit) break;
      }
      return { total, counts, firstTs, lastTs, lines };
    } catch (err) {
      storeError = err instanceof Error ? err.message : String(err);
    }
  }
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

export type DetectionWindow = {
  total: number;
  counts: Partial<Record<DetectionKind, number>>;
  firstTs: number | null;
  lastTs: number | null;
};

// Every trip for one account since `sinceTs` — the evidence automatic
// enforcement (./anticheat-enforce.ts) scores. The table is authoritative (it
// spans restarts), the write buffer is included so a burst is visible before the
// next flush, and the live ring is the fallback when the store is unavailable.
export function detectionsSince(accountId: string, sinceTs: number): DetectionWindow {
  if (!accountId) return { total: 0, counts: {}, firstTs: null, lastTs: null };
  hydrate();
  const counts: Partial<Record<DetectionKind, number>> = {};
  let total = 0;
  let firstTs: number | null = null;
  let lastTs: number | null = null;
  const take = (kind: DetectionKind, ts: number): void => {
    counts[kind] = (counts[kind] ?? 0) + 1;
    total += 1;
    firstTs = firstTs === null ? ts : Math.min(firstTs, ts);
    lastTs = lastTs === null ? ts : Math.max(lastTs, ts);
  };
  if (!storeError) {
    try {
      const rows = sqlite
        .prepare(`SELECT kind, ts FROM lined_anticheat WHERE account_id = ? AND ts >= ?`)
        .all(accountId, sinceTs) as { kind: string; ts: number }[];
      for (const r of rows) take(r.kind as DetectionKind, r.ts);
      for (const q of pending) if (q.account_id === accountId && q.ts >= sinceTs) take(q.kind as DetectionKind, q.ts);
      return { total, counts, firstTs, lastTs };
    } catch (err) {
      storeError = err instanceof Error ? err.message : String(err);
    }
  }
  for (const d of ring) if (d.accountId === accountId && d.ts >= sinceTs) take(d.kind, d.ts);
  for (const q of pending) if (q.account_id === accountId && q.ts >= sinceTs) take(q.kind as DetectionKind, q.ts);
  return { total, counts, firstTs, lastTs };
}

export function anticheatSnapshot(limitRaw = CAPACITY): AnticheatSnapshot {
  hydrate();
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
    persisted: !storeError,
    keepMs: KEEP_MS,
  };
}
