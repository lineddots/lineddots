// Online bot: plays live matches for an account, using an API key.
//
//   npm run bots:play -- --token lined_<key>
//   npm run bots:play -- --token lined_<key> --url wss://lineddots.win/ws/lined
//                        --mode any|ffa|tdm|duel --difficulty easy|medium|hard
//   LINED_API_KEY=lined_<key> npm run bots:play
// (or `lined run bots:play -- ...` / `linedx scripts/bot-play.ts ...` when the
//  lined toolchain is installed)
//
// The token is an API key from Account → Security → API keys. It is sent as
// `Authorization: Bearer lined_<key>` on the game WebSocket upgrade, so the
// server plays the socket as that account (username, stats, XP, inventory).
// The script quick-matches, joins the room, and drives the real offline bot
// brain (src/game/bot-brain.ts) against the server's snapshots: 64 Hz
// tick-stamped position uploads, lag-compensated rail shots, reloads that
// follow the server-owned magazine, and respawns after the killcam window.
// The token is never logged. A wrong or revoked key connects as a guest; the
// bot warns when the server reports it as one.

import { WebSocket, type RawData } from 'ws';
import { mapById, type ArenaMap } from '../src/game/arena-map-data';
import { BotBrain, type BotShot, type BotTarget } from '../src/game/bot-brain';
import {
  KILLCAM_DURATION_SEC,
  TICK_DT,
  WEAPONS,
  type BotDifficulty,
} from '../src/game/constants';
import { decodeState, encodePosTick, toView } from '../src/game/netcodec';

const DEFAULT_URL = 'wss://lineddots.win/ws/lined';
const RELOAD_BREAK_MS = 420; // matches the brain's 0.4 s break-off reload
const RESPAWN_MARGIN_MS = 120; // small buffer after the server's killcam hide window
const RESUME_MARGIN_MS = 120; // small buffer after a warmup / post-match resume time
const PING_MS = 4000; // keeps the socket under the server's 10 s idle sweep
const TICK_MS = TICK_DT * 1000;
const DIFFICULTIES: readonly BotDifficulty[] = ['easy', 'medium', 'hard'];

type Vec3 = { x: number; y: number; z: number };

type ServerMsg = {
  type?: string;
  clientId?: string;
  serverTime?: number;
  ts?: number;
  roomId?: string;
  mapId?: string;
  mode?: string;
  nodeUrl?: string;
  reason?: string;
  message?: string;
  code?: string;
  team?: number | null;
  spawn?: Vec3;
  resumeAt?: number;
  x?: number;
  y?: number;
  z?: number;
  players?: Array<{ id?: string; name?: string; team?: number | null; guest?: boolean }>;
  killerId?: string;
  killerName?: string;
  victimId?: string;
  victimName?: string;
  respawnPos?: Vec3;
  t?: number;
  id?: string;
  ox?: number;
  oy?: number;
  oz?: number;
  ex?: number;
  ey?: number;
  ez?: number;
};

function arg(name: string): string | undefined {
  const p = `--${name}=`;
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === `--${name}`) return process.argv[i + 1];
    if (a.startsWith(p)) return a.slice(p.length);
  }
  return undefined;
}

function usage() {
  console.log(`Usage: npm run bots:play -- --token lined_<key> [options]

Plays live matches on the account that owns the API key.
Mint a key in Account -> Security -> API keys.

Options:
  --token <key>          API key (or set LINED_API_KEY). Never printed.
  --url <url>            Game socket URL (default ${DEFAULT_URL}).
  --mode <mode>          Quick-match mode: any, ffa, tdm, duel (default any).
  --difficulty <level>   Bot skill: easy, medium, hard (default medium).
  -h, --help             Show this help.`);
}

// A room hosted on another node names that node's origin; open the socket on it.
function gameUrlAt(origin: string): string {
  const url = new URL('/ws/lined', origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
}

function resolveUrl(raw: string): string {
  const url = new URL(raw);
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = '/ws/lined';
    url.search = '';
  }
  return url.href;
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    usage();
    return;
  }
  const token = (arg('token') ?? process.env.LINED_API_KEY ?? '').trim();
  if (!token) {
    console.error('Missing token: pass --token lined_<key> or set LINED_API_KEY.\n');
    usage();
    process.exitCode = 1;
    return;
  }
  if (!token.startsWith('lined_')) {
    console.error('That token is not an API key (a key starts with lined_). Mint one in Account -> Security -> API keys.');
    process.exitCode = 1;
    return;
  }
  const difficultyArg = (arg('difficulty') ?? 'medium').toLowerCase();
  if (!DIFFICULTIES.includes(difficultyArg as BotDifficulty)) {
    console.error(`Unknown difficulty: ${difficultyArg} (use easy, medium or hard).`);
    process.exitCode = 1;
    return;
  }
  const difficulty = difficultyArg as BotDifficulty;
  const matchMode = (arg('mode') ?? 'any').toLowerCase();
  const startUrl = resolveUrl(arg('url') ?? DEFAULT_URL);

  let ws: WebSocket | null = null;
  let socketUrl = startUrl;
  let stopping = false;
  let loopStarted = false;
  let stepTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let nextTickAt = 0;
  let tick = 0;

  let selfId = '';
  let clockOffset = 0; // server clock minus local Date.now()
  const serverNow = () => Date.now() + clockOffset;
  let warnedGuest = false;
  let introduced = false;
  let selfName = 'bot';

  let joined = false;
  let voting = false;
  let dead = false;
  let deadUntil = 0; // server clock
  let respawnPos: Vec3 | null = null;
  let resumeAt = 0; // server clock; the match is frozen before this
  let pendingJoin = '';

  let roomId = '';
  let mapId = '';
  let map: ArenaMap | null = null;
  let mode = '';
  let team: number | null = null;
  let brain: BotBrain | null = null;
  let frags = 0;
  let deaths = 0;

  // Latest server snapshot (visible players only).
  const snapPlayers = new Map<
    string,
    { id: string; x: number; y: number; z: number; invulnMs: number }
  >();
  let snapT = 0;
  const roster = new Map<string, { name: string; team: number | null }>();

  // The server owns the railgun magazine; mirror it for reloads.
  const rail = WEAPONS.rail;
  let ammo = rail.mag;
  let reloadUntil = 0; // local clock (ms)
  let disengagedSince = 0; // local clock (ms) when the brain lost its target

  const finish = (code: number) => {
    if (stopping) return;
    stopping = true;
    if (stepTimer) clearTimeout(stepTimer);
    if (pingTimer) clearInterval(pingTimer);
    try {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'leave' }));
    } catch {
      // ignore
    }
    try {
      ws?.close();
    } catch {
      // ignore
    }
    setTimeout(() => process.exit(code), 60);
  };

  const sendJson = (msg: unknown) => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  const resetAmmo = () => {
    ammo = rail.mag;
    reloadUntil = 0;
    disengagedSince = 0;
  };

  const startReload = () => {
    if (reloadUntil > 0) return;
    sendJson({ type: 'reload', weapon: 'rail' });
    reloadUntil = Date.now() + rail.reload * 1000;
  };

  const fire = (shot: BotShot) => {
    const localNow = Date.now();
    if (ammo <= 0) {
      startReload();
      return;
    }
    if (localNow < reloadUntil) return;
    const { origin, dir } = shot;
    sendJson({
      type: 'shoot',
      ox: origin.x,
      oy: origin.y,
      oz: origin.z,
      dx: dir.x,
      dy: dir.y,
      dz: dir.z,
      maxDist: rail.range,
      weapon: 'rail',
      // Our latest snapshot: the server rewinds targets to the pose we aimed at.
      ...(snapT > 0 ? { renderTime: snapT } : {}),
    });
    ammo -= 1;
    if (ammo <= 0) startReload();
  };

  const runStep = () => {
    if (!ws || ws.readyState !== WebSocket.OPEN || !joined || !brain || !map) return;
    const localNow = Date.now();
    const sNow = serverNow();

    if (reloadUntil > 0 && localNow >= reloadUntil) {
      ammo = rail.mag;
      reloadUntil = 0;
    }

    // Back in after the killcam hide window, at the spawn the server assigned.
    if (dead && respawnPos && sNow >= deadUntil) {
      dead = false;
      brain.respawn(respawnPos, map);
      resetAmmo();
    }

    if (!dead && !voting && sNow >= resumeAt) {
      const enemies: BotTarget[] = [];
      for (const p of snapPlayers.values()) {
        if (p.id === selfId) continue;
        enemies.push({
          id: p.id,
          pos: { x: p.x, y: p.y, z: p.z },
          team: roster.get(p.id)?.team ?? null,
          invuln: p.invulnMs > 0,
        });
      }
      const shot = brain.step(TICK_DT, map, enemies);
      if (brain.engagedId === null) {
        if (disengagedSince === 0) disengagedSince = localNow;
        if (ammo < rail.mag && reloadUntil === 0 && localNow - disengagedSince > RELOAD_BREAK_MS) {
          startReload();
        }
      } else {
        disengagedSince = 0;
      }
      if (shot) fire(shot);
    }

    // 64 Hz pose upload (holds the spawn pose during warmup and the map vote).
    if (!dead) {
      const p = brain.pos;
      ws.send(encodePosTick(p.x, p.y, p.z, brain.yaw, brain.pitch, tick, 0));
    }
  };

  const loop = () => {
    if (stopping) return;
    const nowMono = performance.now();
    let steps = 0;
    while (nextTickAt <= nowMono && steps < 4) {
      tick += 1;
      runStep();
      nextTickAt += TICK_MS;
      steps += 1;
    }
    if (nowMono - nextTickAt > 200) nextTickAt = nowMono + TICK_MS; // big lag: resync forward
    stepTimer = setTimeout(loop, Math.max(0, nextTickAt - performance.now()));
  };

  const connect = (urlToOpen: string) => {
    if (ws) {
      const old = ws;
      old.removeAllListeners();
      try {
        old.close();
      } catch {
        // ignore
      }
    }
    socketUrl = urlToOpen;
    const sock = new WebSocket(urlToOpen, { headers: { Authorization: `Bearer ${token}` } });
    ws = sock;

    sock.on('open', () => {
      if (ws !== sock) return;
      console.log(`[bot] connected to ${urlToOpen}`);
    });

    sock.on('message', (raw: RawData, isBinary: boolean) => {
      if (ws !== sock) return;

      if (isBinary) {
        const buf: Buffer = Array.isArray(raw)
          ? Buffer.concat(raw)
          : Buffer.isBuffer(raw)
            ? raw
            : Buffer.from(raw as ArrayBuffer);
        const dec = decodeState(toView(buf));
        if (!dec) return;
        snapPlayers.clear();
        for (const p of dec.players) {
          snapPlayers.set(p.id, { id: p.id, x: p.x, y: p.y, z: p.z, invulnMs: p.invulnMs });
        }
        snapT = dec.t;
        return;
      }

      let m: ServerMsg;
      try {
        m = JSON.parse(raw.toString()) as ServerMsg;
      } catch {
        return;
      }

      switch (m.type) {
        case 'welcome': {
          selfId = m.clientId ?? '';
          if (typeof m.serverTime === 'number') clockOffset = m.serverTime - Date.now();
          if (!loopStarted) {
            loopStarted = true;
            nextTickAt = performance.now();
            loop();
          }
          sendJson({ type: 'ping', ts: Date.now() });
          if (pendingJoin) {
            const room = pendingJoin;
            pendingJoin = '';
            sendJson({ type: 'join', roomId: room });
          } else {
            sendJson({ type: 'quickmatch', mode: matchMode });
          }
          break;
        }

        case 'matched': {
          roomId = m.roomId ?? '';
          mapId = m.mapId ?? '';
          console.log(`[bot] matched: room ${roomId} · map ${mapId || '?'} · mode ${m.mode ?? matchMode}`);
          const target = m.nodeUrl ? gameUrlAt(m.nodeUrl) : socketUrl;
          if (new URL(target).href !== new URL(socketUrl).href) {
            pendingJoin = roomId;
            connect(target);
          } else {
            sendJson({ type: 'join', roomId });
          }
          break;
        }

        case 'joined': {
          joined = true;
          voting = false;
          dead = false;
          deadUntil = 0;
          respawnPos = null;
          roomId = m.roomId ?? roomId;
          mapId = m.mapId ?? mapId;
          map = mapById(mapId);
          mode = m.mode ?? '';
          team = typeof m.team === 'number' ? m.team : null;
          const spawn = m.spawn ?? map.spawn;
          brain = new BotBrain(selfId, spawn, difficulty);
          brain.team = team;
          resumeAt =
            typeof m.resumeAt === 'number' && m.resumeAt > 0 ? m.resumeAt + RESUME_MARGIN_MS : 0;
          frags = 0;
          deaths = 0;
          resetAmmo();
          snapPlayers.clear();
          snapT = 0;
          roster.clear();
          console.log(
            `[bot] joined ${mapId} (${mode || 'match'})${team != null ? ` on team ${team}` : ''}`,
          );
          break;
        }

        case 'meta': {
          roster.clear();
          for (const p of m.players ?? []) {
            if (!p || typeof p.id !== 'string') continue;
            roster.set(p.id, { name: p.name ?? '?', team: p.team ?? null });
            if (p.id === selfId) {
              selfName = p.name ?? selfName;
              if (p.team != null) team = p.team;
              if (brain) brain.team = team;
              if (!introduced) {
                introduced = true;
                if (p.guest === true) {
                  warnedGuest = true;
                  console.warn(
                    '[bot] warning: the server sees this socket as a guest — the API key was not accepted (wrong, revoked or expired?).',
                  );
                } else {
                  console.log(`[bot] playing as ${selfName}`);
                }
              }
            }
          }
          break;
        }

        case 'kill': {
          if (m.killerId === selfId) {
            frags += 1;
            console.log(`[bot] frag: you got ${m.victimName ?? 'enemy'} (${frags} / ${deaths})`);
          }
          if (m.victimId === selfId) {
            deaths += 1;
            dead = true;
            respawnPos = m.respawnPos ?? brain?.pos ?? null;
            deadUntil =
              (typeof m.t === 'number' ? m.t : serverNow()) +
              KILLCAM_DURATION_SEC * 1000 +
              RESPAWN_MARGIN_MS;
            snapPlayers.clear();
            snapT = 0;
            console.log(`[bot] fragged by ${m.killerName ?? 'enemy'} (${frags} / ${deaths})`);
          }
          break;
        }

        case 'respawn': {
          if (
            brain &&
            map &&
            typeof m.x === 'number' &&
            typeof m.y === 'number' &&
            typeof m.z === 'number'
          ) {
            brain.respawn({ x: m.x, y: m.y, z: m.z }, map);
            dead = false;
            deadUntil = 0;
            respawnPos = null;
            resetAmmo();
            console.log('[bot] respawned (out of bounds)');
          }
          break;
        }

        case 'beam': {
          // Hear other players' shots, like the offline bots do.
          if (
            brain &&
            typeof m.id === 'string' &&
            m.id !== selfId &&
            typeof m.ox === 'number' &&
            typeof m.oy === 'number' &&
            typeof m.oz === 'number' &&
            typeof m.ex === 'number' &&
            typeof m.ey === 'number' &&
            typeof m.ez === 'number'
          ) {
            brain.hearShot(
              { x: m.ox, y: m.oy, z: m.oz },
              { x: m.ex, y: m.ey, z: m.ez },
              m.id,
              roster.get(m.id)?.team ?? null,
            );
          }
          break;
        }

        case 'vote-start': {
          voting = true;
          snapPlayers.clear();
          snapT = 0;
          console.log(`[bot] match over — waiting for the next map (${frags} frags / ${deaths} deaths)`);
          break;
        }

        case 'vote-result': {
          const nextMap = m.mapId ?? mapId;
          mapId = nextMap;
          map = mapById(nextMap);
          const spawn = m.spawn ?? map.spawn;
          if (brain) {
            brain.respawn(spawn, map);
            brain.team = team;
          }
          resumeAt =
            typeof m.resumeAt === 'number' && m.resumeAt > 0 ? m.resumeAt + RESUME_MARGIN_MS : 0;
          voting = false;
          dead = false;
          deadUntil = 0;
          respawnPos = null;
          frags = 0;
          deaths = 0;
          resetAmmo();
          snapPlayers.clear();
          snapT = 0;
          console.log(`[bot] next map: ${mapId}`);
          break;
        }

        case 'pong': {
          if (typeof m.ts === 'number' && typeof m.serverTime === 'number') {
            const rtt = Date.now() - m.ts;
            if (rtt >= 0 && rtt < 5000) {
              const sample = m.serverTime + rtt / 2 - Date.now();
              clockOffset = clockOffset === 0 ? sample : clockOffset * 0.8 + sample * 0.2;
            }
          }
          break;
        }

        case 'join-failed': {
          console.error(`[bot] join failed: ${m.reason ?? 'unknown'}`);
          finish(1);
          break;
        }

        case 'banned': {
          console.error(`[bot] banned: ${m.reason ?? 'no reason given'}`);
          finish(1);
          break;
        }

        case 'error': {
          console.error(`[bot] server error: ${m.message ?? m.code ?? 'unknown'}`);
          break;
        }

        default:
          break;
      }
    });

    sock.on('close', (code: number, reason: Buffer) => {
      if (ws !== sock || stopping) return;
      const why = reason.length ? `: ${reason.toString()}` : '';
      console.error(`[bot] disconnected (code ${code}${why})`);
      finish(1);
    });

    sock.on('error', (err: Error) => {
      if (ws !== sock) return;
      console.error(`[bot] socket error: ${err.message}`);
    });
  };

  pingTimer = setInterval(() => sendJson({ type: 'ping', ts: Date.now() }), PING_MS);
  process.on('SIGINT', () => finish(0));
  process.on('SIGTERM', () => finish(0));

  console.log(`[bot] starting · mode ${matchMode} · skill ${difficulty} · API key set (hidden)`);
  connect(startUrl);
}

main().catch((err: unknown) => {
  console.error('[bot] fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
