// Admin-run bots: accounts created from the admin console, played live by the
// server itself over the normal game WebSocket.
//
// Each bot is a real account (lined_users) with a lined_bots row. The runner
// mints a short-lived API key for the account, opens a game socket to this same
// process with `Authorization: Bearer lined_...`, quick-matches (which opens a
// public match of its own when nobody is online) and drives the offline
// BotBrain against the server snapshots. Bots stay on 64 Hz pose uploads and
// lag-compensated rail shots exactly like the old external bot script, but no
// manual key or process is needed. Enabled bots restart with the server.
//
// Only the admin API (server/admin.ts, session-only) can create, start, stop
// or remove a bot.

import { randomBytes } from 'node:crypto';
import { WebSocket, type RawData } from 'ws';
import { mapById, type ArenaMap } from '../src/game/arena-map-data';
import { botItemAttrs, randomBotLoadout } from '../src/game/bot-loadout';
import { BotBrain, type BotShot, type BotTarget } from '../src/game/bot-brain';
import { itemDef } from '../src/game/items/catalog';
import type { Loadout, Look } from '../src/game/items/types';
import {
  KILLCAM_DURATION_SEC,
  TICK_DT,
  WEAPONS,
  type BotDifficulty,
} from '../src/game/constants';
import { decodeState, encodePosTick, toView } from '../src/game/netcodec';
import {
  API_KEY_PREFIX,
  createUser,
  deleteApiKey,
  deleteBotAccount,
  findUserById,
  findUserByName,
  getBotRow,
  hashApiKey,
  insertApiKey,
  insertBotRow,
  listApiKeys,
  listBotRows,
  setAdmin,
  setBotRowEnabled,
  type BotRow,
} from './db';
import { USERNAME_RE, adminUsernamesFromEnv, genId, hashPw } from './auth';
import { equipSlot, mintItem, resolveEquipped } from './economy';
import { containsProfanity, isReservedName } from './profanity';

export const MAX_BOTS = 10;
const BOT_KEY_LABEL = 'bot-runner';
const DIFFICULTIES: readonly BotDifficulty[] = ['easy', 'medium', 'hard'];
const RELOAD_BREAK_MS = 420;
const RESPAWN_MARGIN_MS = 120;
const RESUME_MARGIN_MS = 120;
const PING_MS = 4000;
const RECONNECT_MS = 3000;
const TICK_MS = TICK_DT * 1000;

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

export type BotStatus = 'stopped' | 'starting' | 'running' | 'reconnecting' | 'error';

export type BotView = BotRow & {
  status: BotStatus;
  roomId: string;
  mapId: string;
  mode: string;
  frags: number;
  deaths: number;
  error: string;
};

type Runtime = {
  rec: BotRow;
  worker: BotWorker | null;
  key: string;
  keyId: string;
  status: BotStatus;
  error: string;
  roomId: string;
  mapId: string;
  mode: string;
  frags: number;
  deaths: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
};

let wsUrl = '';
const runtimes = new Map<string, Runtime>();

export function botRunnerReady(): boolean {
  return !!wsUrl;
}

function makeRuntime(rec: BotRow): Runtime {
  return {
    rec,
    worker: null,
    key: '',
    keyId: '',
    status: rec.enabled ? 'starting' : 'stopped',
    error: '',
    roomId: '',
    mapId: '',
    mode: '',
    frags: 0,
    deaths: 0,
    reconnectTimer: null,
    stopped: !rec.enabled,
  };
}

function mintKey(rt: Runtime): void {
  // Drop any key left by a previous run of this bot account.
  for (const k of listApiKeys(rt.rec.userId)) {
    if (k.label === BOT_KEY_LABEL) deleteApiKey(k.id, rt.rec.userId);
  }
  const key = API_KEY_PREFIX + randomBytes(32).toString('base64url');
  const keyId = randomBytes(9).toString('hex');
  insertApiKey({
    id: keyId,
    userId: rt.rec.userId,
    label: BOT_KEY_LABEL,
    prefix: key.slice(0, 12),
    keyHash: hashApiKey(key),
    createdAt: Date.now(),
    lastUsedAt: 0,
  });
  rt.key = key;
  rt.keyId = keyId;
}

function revokeKey(rt: Runtime): void {
  if (rt.keyId) deleteApiKey(rt.keyId, rt.rec.userId);
  rt.key = '';
  rt.keyId = '';
}

// Give a bot account a random cosmetic loadout the first time it runs. Each
// chosen look is minted as a bound item and equipped, so the server broadcasts
// it in room meta like any player's gear. Existing bots with gear keep it.
function ensureBotLoadout(userId: string, actor: string): void {
  if (!userId) return;
  try {
    if (Object.keys(resolveEquipped(userId).equipped).length > 0) return;
    const looks: Loadout = randomBotLoadout();
    for (const look of Object.values(looks) as (Look | undefined)[]) {
      if (!look) continue;
      const def = itemDef(look.d);
      if (!def || def.default) continue;
      const { attrs, quality } = botItemAttrs(def.slot, look);
      const item = mintItem({
        owner: userId,
        def: def.id,
        quality,
        attrs,
        origin: 'admin',
        tradable: false,
        actor,
        meta: { botLoadout: true },
      });
      equipSlot(userId, def.slot, item.uid);
    }
  } catch (err) {
    console.error('[bots] could not assign bot loadout', err);
  }
}

function startRuntime(rt: Runtime): void {
  if (!wsUrl) return;
  ensureBotLoadout(rt.rec.userId, rt.rec.createdBy || 'bot-runner');
  rt.stopped = false;
  rt.error = '';
  if (rt.reconnectTimer) {
    clearTimeout(rt.reconnectTimer);
    rt.reconnectTimer = null;
  }
  if (rt.worker) {
    rt.worker.stop();
    rt.worker = null;
  }
  if (!rt.keyId) mintKey(rt);
  rt.status = 'starting';
  rt.roomId = '';
  rt.mapId = '';
  rt.mode = '';
  rt.frags = 0;
  rt.deaths = 0;
  const worker = new BotWorker(rt, wsUrl, rt.key, rt.rec.difficulty);
  rt.worker = worker;
  worker.start();
}

function stopRuntime(rt: Runtime): void {
  rt.stopped = true;
  if (rt.reconnectTimer) {
    clearTimeout(rt.reconnectTimer);
    rt.reconnectTimer = null;
  }
  if (rt.worker) {
    rt.worker.stop();
    rt.worker = null;
  }
  revokeKey(rt);
  rt.status = 'stopped';
  rt.error = '';
  rt.roomId = '';
  rt.mapId = '';
  rt.mode = '';
  rt.frags = 0;
  rt.deaths = 0;
}

function scheduleReconnect(rt: Runtime): void {
  if (rt.stopped || rt.reconnectTimer || !rt.rec.enabled) return;
  rt.status = 'reconnecting';
  rt.reconnectTimer = setTimeout(() => {
    rt.reconnectTimer = null;
    if (rt.stopped || !rt.rec.enabled) return;
    startRuntime(rt);
  }, RECONNECT_MS);
  rt.reconnectTimer.unref?.();
}

// Begin running enabled bots. Called once after the HTTP/WS server is
// listening, so bots can open their sockets to this process immediately.
export function startBotRunner(url: string): void {
  if (wsUrl) return;
  wsUrl = url;
  for (const rec of listBotRows()) {
    if (!rec.enabled || !findUserById(rec.userId)) continue;
    const rt = makeRuntime(rec);
    runtimes.set(rec.userId, rt);
    startRuntime(rt);
  }
}

function toBotView(rt: Runtime): BotView {
  const rec = rt.rec;
  const status: BotStatus = rec.enabled === false && rt.status !== 'error' ? 'stopped' : rt.status;
  return {
    ...rec,
    enabled: rec.enabled,
    status,
    roomId: rt.roomId,
    mapId: rt.mapId,
    mode: rt.mode,
    frags: rt.frags,
    deaths: rt.deaths,
    error: rt.error,
  };
}

export function listBotViews(): BotView[] {
  return listBotRows().map((rec) => {
    const rt = runtimes.get(rec.userId);
    if (rt) return toBotView(rt);
    const fresh = makeRuntime(rec);
    fresh.status = rec.enabled ? 'starting' : 'stopped';
    return toBotView(fresh);
  });
}

export async function createBotAccount(
  rawUsername: unknown,
  rawDifficulty: unknown,
  createdBy: string,
): Promise<{ ok: true; bot: BotView } | { ok: false; error: string }> {
  if (!wsUrl) return { ok: false, error: 'no_game' };
  const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';
  const diffRaw = typeof rawDifficulty === 'string' ? rawDifficulty.trim().toLowerCase() : 'medium';
  if (!USERNAME_RE.test(username)) return { ok: false, error: 'bad_username' };
  if (isReservedName(username) || adminUsernamesFromEnv().includes(username.toLowerCase())) {
    return { ok: false, error: 'reserved' };
  }
  if (containsProfanity(username)) return { ok: false, error: 'profane' };
  if (!DIFFICULTIES.includes(diffRaw as BotDifficulty)) {
    return { ok: false, error: 'bad_difficulty' };
  }
  const difficulty = diffRaw as BotDifficulty;
  const lower = username.toLowerCase();
  if (findUserByName(lower)) return { ok: false, error: 'taken' };
  if (listBotRows().length >= MAX_BOTS) return { ok: false, error: 'too_many_bots' };

  const salt = randomBytes(16).toString('hex');
  // No one signs in as a bot; the password is random and never stored in clear.
  const pwHash = (await hashPw(randomBytes(32).toString('base64url'), salt)).toString('hex');
  if (findUserByName(lower)) return { ok: false, error: 'taken' };
  if (listBotRows().length >= MAX_BOTS) return { ok: false, error: 'too_many_bots' };

  const id = genId();
  const now = Date.now();
  try {
    createUser({
      id,
      username,
      usernameLower: lower,
      pwHash,
      pwSalt: salt,
      email: null,
      createdAt: now,
    });
  } catch {
    return { ok: false, error: 'create_failed' };
  }
  // A fresh database promotes its first account to admin; a bot must never be
  // staff even if an admin creates one before registering.
  if (findUserById(id)?.isAdmin) setAdmin(id, false);
  insertBotRow({
    userId: id,
    username,
    difficulty,
    enabled: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  });
  const rec = getBotRow(id);
  if (!rec) return { ok: false, error: 'create_failed' };
  const rt = makeRuntime(rec);
  runtimes.set(id, rt);
  startRuntime(rt);
  return { ok: true, bot: toBotView(rt) };
}

export function startBotById(userId: string): { ok: true } | { ok: false; error: string } {
  if (!wsUrl) return { ok: false, error: 'no_game' };
  const rec = getBotRow(userId);
  if (!rec || !findUserById(userId)) return { ok: false, error: 'not_found' };
  const current = runtimes.get(userId);
  if (
    rec.enabled &&
    current &&
    current.status !== 'stopped' &&
    current.status !== 'error'
  ) {
    return { ok: true };
  }
  if (current) stopRuntime(current);
  setBotRowEnabled(userId, true);
  const fresh: BotRow = { ...rec, enabled: true, updatedAt: Date.now() };
  const rt = makeRuntime(fresh);
  runtimes.set(userId, rt);
  startRuntime(rt);
  return { ok: true };
}

export function stopBotById(userId: string): { ok: true } | { ok: false; error: string } {
  const rec = getBotRow(userId);
  if (!rec) return { ok: false, error: 'not_found' };
  setBotRowEnabled(userId, false);
  const rt = runtimes.get(userId);
  if (rt) {
    rt.rec = { ...rt.rec, enabled: false, updatedAt: Date.now() };
    stopRuntime(rt);
  }
  return { ok: true };
}

export function deleteBotById(userId: string): { ok: true } | { ok: false; error: string } {
  const rec = getBotRow(userId);
  if (!rec) return { ok: false, error: 'not_found' };
  const rt = runtimes.get(userId);
  if (rt) stopRuntime(rt);
  runtimes.delete(userId);
  if (!deleteBotAccount(userId)) return { ok: false, error: 'not_found' };
  return { ok: true };
}

// Same origin rewrite as the old external bot script: a room placed on another
// game node names that node's origin and the socket reopens there.
function gameUrlAt(origin: string): string {
  const url = new URL('/ws/lined', origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
}

class BotWorker {
  private ws: WebSocket | null = null;
  private socketUrl = '';
  private stopping = false;
  private permanent = false;
  private loopStarted = false;
  private stepTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private nextTickAt = 0;
  private tick = 0;

  private selfId = '';
  private clockOffset = 0;
  private introduced = false;
  private joined = false;
  private voting = false;
  private dead = false;
  private deadUntil = 0;
  private respawnPos: Vec3 | null = null;
  private resumeAt = 0;
  private pendingJoin = '';
  private roomId = '';
  private mapId = '';
  private map: ArenaMap | null = null;
  private team: number | null = null;
  private brain: BotBrain | null = null;
  private frags = 0;
  private deaths = 0;
  private snapT = 0;
  private snapPlayers = new Map<
    string,
    { id: string; x: number; y: number; z: number; invulnMs: number }
  >();
  private roster = new Map<string, { team: number | null }>();
  private ammo = WEAPONS.rail.mag;
  private reloadUntil = 0;
  private disengagedSince = 0;

  constructor(
    private rt: Runtime,
    private startUrl: string,
    private token: string,
    private difficulty: BotDifficulty,
  ) {}

  start(): void {
    this.pingTimer = setInterval(() => this.sendJson({ type: 'ping', ts: Date.now() }), PING_MS);
    this.pingTimer.unref?.();
    this.connect(this.startUrl);
  }

  stop(): void {
    this.stopping = true;
    this.clearTimers();
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'leave' }));
      }
    } catch {
      // ignore
    }
    const sock = this.ws;
    this.ws = null;
    if (sock) {
      sock.removeAllListeners();
      try {
        sock.close();
      } catch {
        // ignore
      }
    }
  }

  private clearTimers(): void {
    if (this.stepTimer) clearTimeout(this.stepTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.stepTimer = null;
    this.pingTimer = null;
    this.retryTimer = null;
  }

  private sendJson(msg: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  // Permanent failure (banned account, rejected key): switch the bot off so the
  // console shows why and the supervisor stops retrying.
  private fail(reason: string): void {
    if (this.rt.stopped) return;
    this.permanent = true;
    this.clearTimers();
    const rt = this.rt;
    rt.status = 'error';
    rt.error = reason;
    rt.roomId = '';
    rt.mapId = '';
    rt.mode = '';
    rt.frags = 0;
    rt.deaths = 0;
    rt.rec = { ...rt.rec, enabled: false, updatedAt: Date.now() };
    setBotRowEnabled(rt.rec.userId, false);
    revokeKey(rt);
    const sock = this.ws;
    this.ws = null;
    if (sock) {
      sock.removeAllListeners();
      try {
        sock.close();
      } catch {
        // ignore
      }
    }
  }

  private scheduleQuickmatch(delay: number): void {
    if (this.retryTimer || this.stopping) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.stopping || this.joined) return;
      this.sendJson({ type: 'quickmatch', mode: 'any' });
    }, delay);
    this.retryTimer.unref?.();
  }

  private resetGameplay(): void {
    this.joined = false;
    this.voting = false;
    this.dead = false;
    this.deadUntil = 0;
    this.respawnPos = null;
    this.snapPlayers.clear();
    this.snapT = 0;
    this.roster.clear();
    this.brain = null;
    this.ammo = WEAPONS.rail.mag;
    this.reloadUntil = 0;
    this.disengagedSince = 0;
  }

  private connect(urlToOpen: string): void {
    if (this.ws) {
      const old = this.ws;
      old.removeAllListeners();
      try {
        old.close();
      } catch {
        // ignore
      }
    }
    this.resetGameplay();
    this.socketUrl = urlToOpen;
    const sock = new WebSocket(urlToOpen, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    this.ws = sock;

    sock.on('message', (raw: RawData, isBinary: boolean) => {
      if (this.ws !== sock || this.stopping) return;
      this.onMessage(raw, isBinary);
    });

    sock.on('close', () => {
      if (this.ws !== sock) return;
      this.clearTimers();
      this.ws = null;
      if (this.stopping || this.permanent || this.rt.stopped) return;
      this.rt.roomId = '';
      this.rt.mapId = '';
      this.rt.mode = '';
      this.rt.frags = 0;
      this.rt.deaths = 0;
      scheduleReconnect(this.rt);
    });

    sock.on('error', (err: Error) => {
      if (this.ws !== sock) return;
      this.rt.error = err.message.slice(0, 200);
    });
  }

  private onMessage(raw: RawData, isBinary: boolean): void {
    if (isBinary) {
      const buf: Buffer = Array.isArray(raw)
        ? Buffer.concat(raw)
        : Buffer.isBuffer(raw)
          ? raw
          : Buffer.from(raw as ArrayBuffer);
      const dec = decodeState(toView(buf));
      if (!dec) return;
      this.snapPlayers.clear();
      for (const p of dec.players) {
        this.snapPlayers.set(p.id, {
          id: p.id,
          x: p.x,
          y: p.y,
          z: p.z,
          invulnMs: p.invulnMs,
        });
      }
      this.snapT = dec.t;
      return;
    }

    let m: ServerMsg;
    try {
      m = JSON.parse(raw.toString()) as ServerMsg;
    } catch {
      return;
    }

    const rt = this.rt;
    switch (m.type) {
      case 'welcome': {
        this.selfId = m.clientId ?? '';
        if (typeof m.serverTime === 'number') this.clockOffset = m.serverTime - Date.now();
        if (!this.loopStarted) {
          this.loopStarted = true;
          this.nextTickAt = Date.now();
          this.loop();
        }
        this.sendJson({ type: 'ping', ts: Date.now() });
        if (this.pendingJoin) {
          const room = this.pendingJoin;
          this.pendingJoin = '';
          this.sendJson({ type: 'join', roomId: room });
        } else {
          this.sendJson({ type: 'quickmatch', mode: 'any' });
        }
        break;
      }

      case 'matched': {
        this.roomId = m.roomId ?? '';
        this.mapId = m.mapId ?? '';
        rt.roomId = this.roomId;
        rt.mapId = this.mapId;
        rt.mode = m.mode ?? '';
        const target = m.nodeUrl ? gameUrlAt(m.nodeUrl) : this.socketUrl;
        if (new URL(target).href !== new URL(this.socketUrl).href) {
          this.pendingJoin = this.roomId;
          this.connect(target);
        } else {
          this.sendJson({ type: 'join', roomId: this.roomId });
        }
        break;
      }

      case 'joined': {
        this.joined = true;
        this.voting = false;
        this.dead = false;
        this.deadUntil = 0;
        this.respawnPos = null;
        this.roomId = m.roomId ?? this.roomId;
        this.mapId = m.mapId ?? this.mapId;
        this.map = mapById(this.mapId);
        this.team = typeof m.team === 'number' ? m.team : null;
        const spawn = m.spawn ?? this.map.spawn;
        this.brain = new BotBrain(this.selfId, spawn, this.difficulty);
        this.brain.team = this.team;
        this.resumeAt =
          typeof m.resumeAt === 'number' && m.resumeAt > 0
            ? m.resumeAt + RESUME_MARGIN_MS
            : 0;
        this.frags = 0;
        this.deaths = 0;
        this.ammo = WEAPONS.rail.mag;
        this.reloadUntil = 0;
        this.disengagedSince = 0;
        this.snapPlayers.clear();
        this.snapT = 0;
        this.roster.clear();
        rt.status = 'running';
        rt.error = '';
        rt.roomId = this.roomId;
        rt.mapId = this.mapId;
        rt.mode = m.mode ?? rt.mode;
        rt.frags = 0;
        rt.deaths = 0;
        break;
      }

      case 'meta': {
        this.roster.clear();
        for (const p of m.players ?? []) {
          if (!p || typeof p.id !== 'string') continue;
          this.roster.set(p.id, { team: p.team ?? null });
          if (p.id === this.selfId) {
            if (p.team != null) this.team = p.team;
            if (this.brain) this.brain.team = this.team;
            if (!this.introduced) {
              this.introduced = true;
              if (p.guest === true) this.fail('auth');
            }
          }
        }
        break;
      }

      case 'kill': {
        if (m.killerId === this.selfId) {
          this.frags += 1;
          rt.frags = this.frags;
        }
        if (m.victimId === this.selfId) {
          this.deaths += 1;
          rt.deaths = this.deaths;
          this.dead = true;
          this.respawnPos = m.respawnPos ?? this.brain?.pos ?? null;
          this.deadUntil =
            (typeof m.t === 'number' ? m.t : Date.now() + this.clockOffset) +
            KILLCAM_DURATION_SEC * 1000 +
            RESPAWN_MARGIN_MS;
          this.snapPlayers.clear();
          this.snapT = 0;
        }
        break;
      }

      case 'respawn': {
        if (
          this.brain &&
          this.map &&
          typeof m.x === 'number' &&
          typeof m.y === 'number' &&
          typeof m.z === 'number'
        ) {
          this.brain.respawn({ x: m.x, y: m.y, z: m.z }, this.map);
          this.dead = false;
          this.deadUntil = 0;
          this.respawnPos = null;
          this.ammo = WEAPONS.rail.mag;
          this.reloadUntil = 0;
          this.disengagedSince = 0;
        }
        break;
      }

      case 'beam': {
        if (
          this.brain &&
          typeof m.id === 'string' &&
          m.id !== this.selfId &&
          typeof m.ox === 'number' &&
          typeof m.oy === 'number' &&
          typeof m.oz === 'number' &&
          typeof m.ex === 'number' &&
          typeof m.ey === 'number' &&
          typeof m.ez === 'number'
        ) {
          this.brain.hearShot(
            { x: m.ox, y: m.oy, z: m.oz },
            { x: m.ex, y: m.ey, z: m.ez },
            m.id,
            this.roster.get(m.id)?.team ?? null,
          );
        }
        break;
      }

      case 'vote-start': {
        this.voting = true;
        this.snapPlayers.clear();
        this.snapT = 0;
        break;
      }

      case 'vote-result': {
        const nextMap = m.mapId ?? this.mapId;
        this.mapId = nextMap;
        this.map = mapById(nextMap);
        const spawn = m.spawn ?? this.map.spawn;
        if (this.brain) {
          this.brain.respawn(spawn, this.map);
          this.brain.team = this.team;
        }
        this.resumeAt =
          typeof m.resumeAt === 'number' && m.resumeAt > 0
            ? m.resumeAt + RESUME_MARGIN_MS
            : 0;
        this.voting = false;
        this.dead = false;
        this.deadUntil = 0;
        this.respawnPos = null;
        this.frags = 0;
        this.deaths = 0;
        this.ammo = WEAPONS.rail.mag;
        this.reloadUntil = 0;
        this.disengagedSince = 0;
        this.snapPlayers.clear();
        this.snapT = 0;
        rt.mapId = nextMap;
        rt.frags = 0;
        rt.deaths = 0;
        break;
      }

      case 'pong': {
        if (typeof m.ts === 'number' && typeof m.serverTime === 'number') {
          const rtt = Date.now() - m.ts;
          if (rtt >= 0 && rtt < 5000) {
            const sample = m.serverTime + rtt / 2 - Date.now();
            this.clockOffset =
              this.clockOffset === 0 ? sample : this.clockOffset * 0.8 + sample * 0.2;
          }
        }
        break;
      }

      case 'join-failed': {
        this.joined = false;
        rt.roomId = '';
        rt.mapId = '';
        if (m.reason === 'full' || m.reason === 'gone') {
          rt.status = 'starting';
          this.scheduleQuickmatch(800);
        } else {
          this.fail(`join_${m.reason ?? 'failed'}`);
        }
        break;
      }

      case 'banned': {
        this.fail('banned');
        break;
      }

      case 'error': {
        // A staff kick/end leaves the room but keeps the socket open; queue
        // again for a match. An inactivity kick closes the socket right after.
        if (m.code === 'staff') {
          this.resetGameplay();
          this.joined = false;
          rt.roomId = '';
          rt.mapId = '';
          rt.status = 'starting';
          this.scheduleQuickmatch(600);
        }
        break;
      }

      default:
        break;
    }
  }

  private startReload(): void {
    if (this.reloadUntil > 0) return;
    this.sendJson({ type: 'reload', weapon: 'rail' });
    this.reloadUntil = Date.now() + WEAPONS.rail.reload * 1000;
  }

  private fire(shot: BotShot): void {
    const rail = WEAPONS.rail;
    const localNow = Date.now();
    if (this.ammo <= 0) {
      this.startReload();
      return;
    }
    if (localNow < this.reloadUntil) return;
    const { origin, dir } = shot;
    this.sendJson({
      type: 'shoot',
      ox: origin.x,
      oy: origin.y,
      oz: origin.z,
      dx: dir.x,
      dy: dir.y,
      dz: dir.z,
      maxDist: rail.range,
      weapon: 'rail',
      ...(this.snapT > 0 ? { renderTime: this.snapT } : {}),
    });
    this.ammo -= 1;
    if (this.ammo <= 0) this.startReload();
  }

  private runStep(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.joined) return;
    if (!this.brain || !this.map) return;
    const rail = WEAPONS.rail;
    const localNow = Date.now();
    const sNow = localNow + this.clockOffset;

    if (this.reloadUntil > 0 && localNow >= this.reloadUntil) {
      this.ammo = rail.mag;
      this.reloadUntil = 0;
    }

    if (this.dead && this.respawnPos && sNow >= this.deadUntil) {
      this.dead = false;
      this.brain.respawn(this.respawnPos, this.map);
      this.ammo = rail.mag;
      this.reloadUntil = 0;
      this.disengagedSince = 0;
    }

    if (!this.dead && !this.voting && sNow >= this.resumeAt) {
      const enemies: BotTarget[] = [];
      for (const p of this.snapPlayers.values()) {
        if (p.id === this.selfId) continue;
        enemies.push({
          id: p.id,
          pos: { x: p.x, y: p.y, z: p.z },
          team: this.roster.get(p.id)?.team ?? null,
          invuln: p.invulnMs > 0,
        });
      }
      const shot = this.brain.step(TICK_DT, this.map, enemies);
      if (this.brain.engagedId === null) {
        if (this.disengagedSince === 0) this.disengagedSince = localNow;
        if (
          this.ammo < rail.mag &&
          this.reloadUntil === 0 &&
          localNow - this.disengagedSince > RELOAD_BREAK_MS
        ) {
          this.startReload();
        }
      } else {
        this.disengagedSince = 0;
      }
      if (shot) this.fire(shot);
    }

    if (!this.dead) {
      const p = this.brain.pos;
      if (this.ws.readyState === WebSocket.OPEN) {
        // BotBrain yaw 0 looks down +Z (atan2(dx, dz)); the online player model
        // faces -Z at yaw 0, so the pose upload is turned 180° to match.
        this.ws.send(
          encodePosTick(
            p.x,
            p.y,
            p.z,
            this.brain.yaw + Math.PI,
            this.brain.pitch,
            this.tick,
            0,
          ),
        );
      }
    }
  }

  private loop = (): void => {
    if (this.stopping) return;
    const nowMono = Date.now();
    let steps = 0;
    while (this.nextTickAt <= nowMono && steps < 4) {
      this.tick += 1;
      this.runStep();
      this.nextTickAt += TICK_MS;
      steps += 1;
    }
    if (nowMono - this.nextTickAt > 200) this.nextTickAt = nowMono + TICK_MS;
    this.stepTimer = setTimeout(this.loop, Math.max(0, this.nextTickAt - Date.now()));
    this.stepTimer.unref?.();
  };
}
