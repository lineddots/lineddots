// Session guard: continuous, session-based behaviour verification (in the
// spirit of Cloudflare's Precursor). A small client script (src/session-guard.ts)
// watches interaction aggregates over the whole visit and posts a compact window
// every few seconds. The server keeps a per-session record, scores it, and can
// act on it in Armed mode.
//
// Modes (SESSION_GUARD env, or Admin → Anti-cheat):
//   off     — nothing is recorded or scored.
//   monitor — sessions are scored and listed for staff; no consequence.
//   armed   — a flagged session (score >= 50) gets a 0-point "Automation session"
//             line in the anti-cheat feed and a proof-of-work interstitial on
//             its next page loads until it solves one. APIs and the game socket
//             are never gated.
//
// Signals are aggregate counts and timing only (event counts, pointer speed
// variance, key timing variance, untrusted-event count, navigator.webdriver).
// No key values, coordinates or page content leave the browser. Like every
// client-side check this is evidence, not a hard boundary: a modified client
// can omit or fake the script, which is why the flags add 0 enforcement points.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response, type RequestHandler } from 'express';
import { cookieAccountId, sessionTokens } from './auth';
import { findUserById } from './db';
import { recordDetection } from './anticheat';
import { powSatisfied } from './pow';
import { clientIp, RateLimiter } from './security';
import { STATIC_PATH_RE } from './attack-mode';

export type SessionGuardMode = 'off' | 'monitor' | 'armed';
const MODES: readonly SessionGuardMode[] = ['off', 'monitor', 'armed'];

function parseMode(raw: unknown): SessionGuardMode | null {
  return typeof raw === 'string' && (MODES as readonly string[]).includes(raw) ? (raw as SessionGuardMode) : null;
}

const production = process.env.NODE_ENV === 'production';
const ENV_MODE: SessionGuardMode = parseMode((process.env.SESSION_GUARD ?? '').trim().toLowerCase()) ?? 'monitor';
let currentMode: SessionGuardMode = ENV_MODE;

export const GUARD_FLAG_THRESHOLD = 50;
const SESSION_TTL_MS = 30 * 60_000; // sliding window a quiet session stays listed
const MAX_SESSIONS = 20_000;
const MAX_CHALLENGES = 20_000;
const CHALLENGE_TTL = 2 * 60_000;
const PASS_TTL = 30 * 60_000;
const BEACON_WINDOW_MS = 12_000; // keep in sync with src/session-guard.ts
// Resolve a cookie account at most once per session (or every 5 min for a stale
// cookie) — Postgres queries block the shared event loop in production.
const IDENTITY_RECHECK_MS = 5 * 60_000;

const POW_BITS = (() => {
  const raw = process.env.SESSION_GUARD_POW_BITS;
  const n = raw === undefined ? (production ? 14 : 8) : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(24, Math.floor(n))) : 14;
})();

// A per-boot secret is enough: session and pass cookies are short-lived, and a
// restart just starts a fresh session record.
const SECRET = process.env.SESSION_GUARD_SECRET?.trim() || randomBytes(32).toString('hex');
const COOKIE = 'lined_sg';
const PASS_COOKIE = 'lined_sg_pass';
const CHALLENGE_SCRIPT_PATH = '/session-guard.js';
const ID_RE = /^[a-f0-9]{24}$/;
const MAC_RE = /^[a-f0-9]{64}$/;
const NONCE_RE = /^\d{1,10}$/;
const CHALLENGE_ID_RE = /^[a-f0-9]{24}$/;

type SignalKey = 'webdriver' | 'synthetic' | 'robotic-pointer' | 'robotic-keyboard' | 'passive';

const SIGNAL_WEIGHT: Record<SignalKey, string> = {
  webdriver: 'webdriver',
  synthetic: 'synthetic',
  'robotic-pointer': 'robotic pointer',
  'robotic-keyboard': 'robotic keys',
  passive: 'passive',
};

type GuardSession = {
  id: string;
  accountId: string | null;
  name: string;
  firstSeen: number;
  lastSeen: number;
  beacons: number;
  score: number;
  flagged: boolean;
  flaggedAt: number;
  passedUntil: number;
  detectionLogged: boolean;
  identityCheckedAt: number;
  page: string;
  windows: Record<SignalKey, number>;
  lastSignals: SignalKey[];
};

type Challenge = { ip: string; sid: string; seed: string; expiresAt: number };

const sessions = new Map<string, GuardSession>();
const challenges = new Map<string, Challenge>();
const beaconHits = new RateLimiter(240, 60_000);
const challengeHits = new RateLimiter(30, 60_000);
const verifyHits = new RateLimiter(30, 60_000);
let lastSweep = 0;

export const sessionGuardRouter = Router();

function mac(scope: 'session' | 'pass', id: string, ip: string, exp: number): string {
  return createHmac('sha256', SECRET).update(`${scope}|${id}|${ip}|${exp}`).digest('hex');
}

function signedValue(scope: 'session' | 'pass', id: string, ip: string, exp: number): string {
  return `${id}.${exp}.${mac(scope, id, ip, exp)}`;
}

function parseSigned(raw: unknown, scope: 'session' | 'pass', req: Request, now: number): { id: string; exp: number } | null {
  if (typeof raw !== 'string' || raw.length > 160) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [id, expRaw, given] = parts;
  const exp = Number(expRaw);
  if (!ID_RE.test(id) || !/^\d{1,16}$/.test(expRaw) || !Number.isFinite(exp) || exp <= now || !MAC_RE.test(given)) {
    return null;
  }
  const want = Buffer.from(mac(scope, id, clientIp(req), exp), 'hex');
  const got = Buffer.from(given, 'hex');
  return got.length === want.length && timingSafeEqual(got, want) ? { id, exp } : null;
}

function setCookie(res: Response, name: string, value: string, maxAge: number): void {
  res.cookie(name, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: production,
    maxAge,
    path: '/',
  });
}

function sweep(now: number): void {
  if (now - lastSweep < 60_000 && sessions.size < MAX_SESSIONS && challenges.size < MAX_CHALLENGES) return;
  lastSweep = now;
  for (const [id, s] of sessions) if (now - s.lastSeen > SESSION_TTL_MS) sessions.delete(id);
  for (const [id, c] of challenges) if (now >= c.expiresAt) challenges.delete(id);
  // Map insertion order: drop the oldest entries if still over the cap.
  while (sessions.size > MAX_SESSIONS) {
    const first = sessions.keys().next().value;
    if (first === undefined) break;
    sessions.delete(first);
  }
  while (challenges.size > MAX_CHALLENGES) {
    const first = challenges.keys().next().value;
    if (first === undefined) break;
    challenges.delete(first);
  }
}

function getOrCreateSession(id: string, now: number): GuardSession {
  sweep(now);
  let s = sessions.get(id);
  if (!s) {
    if (sessions.size >= MAX_SESSIONS) {
      const first = sessions.keys().next().value;
      if (first !== undefined) sessions.delete(first);
    }
    s = {
      id,
      accountId: null,
      name: 'visitor',
      firstSeen: now,
      lastSeen: now,
      beacons: 0,
      score: 0,
      flagged: false,
      flaggedAt: 0,
      passedUntil: 0,
      detectionLogged: false,
      identityCheckedAt: 0,
      page: '',
      windows: { webdriver: 0, synthetic: 0, 'robotic-pointer': 0, 'robotic-keyboard': 0, passive: 0 },
      lastSignals: [],
    };
    sessions.set(id, s);
  }
  return s;
}

function scoreOf(windows: Record<SignalKey, number>): number {
  let score = 0;
  if (windows.webdriver > 0) score += 50;
  if (windows.synthetic > 0) score += 55;
  if (windows['robotic-pointer'] > 0) score += 20 + 10 * Math.min(2, windows['robotic-pointer'] - 1);
  if (windows['robotic-keyboard'] > 0) score += 15 + 10 * Math.min(2, windows['robotic-keyboard'] - 1);
  score += Math.min(10, windows.passive * 2);
  return Math.min(100, score);
}

type Window = {
  visibleMs: number;
  frames: number;
  pointerMoves: number;
  pointerTurns: number;
  pointerSpeedMean: number;
  pointerSpeedStd: number;
  keys: number;
  keyIntervalMean: number;
  keyIntervalStd: number;
  clicks: number;
  touches: number;
  wheel: number;
  untrusted: number;
  webdriver: boolean;
  page: string;
};

const num = (v: unknown, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0;

function readWindow(body: Record<string, unknown>): Window {
  return {
    visibleMs: num(body.visibleMs, 120_000),
    frames: num(body.frames, 60_000),
    pointerMoves: num(body.pointerMoves, 1_000_000),
    pointerTurns: num(body.pointerTurns, 1_000_000),
    pointerSpeedMean: num(body.pointerSpeedMean, 100_000),
    pointerSpeedStd: num(body.pointerSpeedStd, 100_000),
    keys: num(body.keys, 1_000_000),
    keyIntervalMean: num(body.keyIntervalMean, 100_000),
    keyIntervalStd: num(body.keyIntervalStd, 100_000),
    clicks: num(body.clicks, 1_000_000),
    touches: num(body.touches, 1_000_000),
    wheel: num(body.wheel, 1_000_000),
    untrusted: num(body.untrusted, 1_000_000),
    webdriver: body.webdriver === true,
    page: typeof body.page === 'string' ? body.page.slice(0, 80) : '',
  };
}

// Cross-check the aggregates: a real hand curves and changes speed, a real
// typist has an uneven rhythm, and a browser driven by automation often reports
// WebDriver or dispatches untrusted events. Thresholds are deliberately
// conservative — one odd window is not enough unless the signal is strong.
function signalsOf(w: Window): SignalKey[] {
  const out: SignalKey[] = [];
  if (w.webdriver) out.push('webdriver');
  if (w.untrusted > 0) out.push('synthetic');
  const turnsPerMove = w.pointerMoves > 0 ? w.pointerTurns / w.pointerMoves : 1;
  if (
    w.pointerMoves >= 25 &&
    turnsPerMove < 0.05 &&
    w.pointerSpeedMean > 0 &&
    w.pointerSpeedStd <= w.pointerSpeedMean * 0.12
  ) {
    out.push('robotic-pointer');
  }
  if (w.keys >= 8 && w.keyIntervalMean > 0 && w.keyIntervalStd <= w.keyIntervalMean * 0.08) {
    out.push('robotic-keyboard');
  }
  const activity = w.pointerMoves + w.keys + w.clicks + w.touches + w.wheel;
  if (w.visibleMs >= 8000 && w.frames > 0 && activity === 0) out.push('passive');
  return out;
}

function signalSummary(s: GuardSession): string {
  const parts = (Object.keys(s.windows) as SignalKey[])
    .filter((k) => s.windows[k] > 0)
    .map((k) => `${SIGNAL_WEIGHT[k]} ×${s.windows[k]}`);
  return parts.join(', ') || 'behaviour';
}

function logArmedDetection(s: GuardSession): void {
  if (s.detectionLogged) return;
  s.detectionLogged = true;
  recordDetection({
    kind: 'session-bot',
    accountId: s.accountId,
    name: s.name,
    detail: `session score ${s.score}/100: ${signalSummary(s)}`,
  });
}

export function sessionGuardDefault(): SessionGuardMode {
  return ENV_MODE;
}

export function sessionGuardMode(): SessionGuardMode {
  return currentMode;
}

export function setSessionGuardMode(next: SessionGuardMode): SessionGuardMode {
  currentMode = next;
  if (next === 'armed') {
    const now = Date.now();
    sweep(now);
    for (const s of sessions.values()) if (s.flagged) logArmedDetection(s);
  }
  return currentMode;
}

export type SessionGuardSessionView = {
  accountId: string | null;
  name: string;
  firstSeen: number;
  lastSeen: number;
  beacons: number;
  score: number;
  flagged: boolean;
  page: string;
  signals: Record<SignalKey, number>;
  passedUntil: number;
};

export type SessionGuardSnapshot = {
  now: number;
  mode: SessionGuardMode;
  default: SessionGuardMode;
  threshold: number;
  powBits: number;
  windowMs: number;
  total: number;
  flagged: number;
  sessions: SessionGuardSessionView[];
};

export function sessionGuardSnapshot(limitRaw = 50): SessionGuardSnapshot {
  const now = Date.now();
  sweep(now);
  const all = [...sessions.values()].sort(
    (a, b) => Number(b.flagged) - Number(a.flagged) || b.score - a.score || b.lastSeen - a.lastSeen,
  );
  const limit = Math.max(1, Math.min(200, Math.floor(limitRaw)));
  return {
    now,
    mode: currentMode,
    default: ENV_MODE,
    threshold: GUARD_FLAG_THRESHOLD,
    powBits: POW_BITS,
    windowMs: BEACON_WINDOW_MS,
    total: sessions.size,
    flagged: all.filter((s) => s.flagged).length,
    sessions: all.slice(0, limit).map((s) => ({
      accountId: s.accountId,
      name: s.name,
      firstSeen: s.firstSeen,
      lastSeen: s.lastSeen,
      beacons: s.beacons,
      score: s.score,
      flagged: s.flagged,
      page: s.page,
      signals: { ...s.windows },
      passedUntil: s.passedUntil,
    })),
  };
}

// ── Beacon ──────────────────────────────────────────────────────────────────

sessionGuardRouter.post('/api/session-guard/beacon', (req, res) => {
  const now = Date.now();
  const body = req.body;
  if (currentMode === 'off' || !body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(204).end();
    return;
  }
  const ip = clientIp(req);
  if (!beaconHits.allow(ip, now)) {
    res.status(204).end();
    return;
  }
  const parsed = parseSigned(req.cookies?.[COOKIE], 'session', req, now);
  const session = getOrCreateSession(parsed?.id ?? randomBytes(12).toString('hex'), now);
  if (!parsed || parsed.exp - now < SESSION_TTL_MS / 2) {
    setCookie(res, COOKIE, signedValue('session', session.id, ip, now + SESSION_TTL_MS), SESSION_TTL_MS);
  }

  // Attach the signed-in account without touching the database on every
  // beacon: the Postgres bridge blocks the game loop for each query. Guests
  // (no session cookie) cost nothing; a cookie identity is resolved once and
  // kept on the session, and cleared without a query when the cookie is gone.
  if (sessionTokens(req).length === 0) {
    session.accountId = null;
    session.name = 'visitor';
  } else if (
    !session.accountId &&
    (session.identityCheckedAt === 0 || now - session.identityCheckedAt > IDENTITY_RECHECK_MS)
  ) {
    session.identityCheckedAt = now;
    const uid = cookieAccountId(req);
    const account = uid ? findUserById(uid) : undefined;
    if (account) {
      session.accountId = account.id;
      session.name = account.username;
    }
  }

  const win = readWindow(body as Record<string, unknown>);
  session.lastSeen = now;
  session.beacons += 1;
  if (win.page) session.page = win.page;
  const signals = signalsOf(win);
  for (const k of signals) session.windows[k] += 1;
  session.lastSignals = signals;
  session.score = scoreOf(session.windows);

  if (!session.flagged && session.score >= GUARD_FLAG_THRESHOLD) {
    session.flagged = true;
    session.flaggedAt = now;
    session.passedUntil = 0; // a newly flagged session must re-verify
  }
  if (currentMode === 'armed' && session.flagged) logArmedDetection(session);

  res.status(204).end();
});

// ── Armed-mode challenge (same proof-of-work pattern as under-attack mode) ──

const GUARD_SCRIPT = `(function () {
  var statusEl = document.getElementById('sg-status');
  var subEl = document.getElementById('sg-sub');
  var barEl = document.getElementById('sg-bar');
  var challengeId = '';
  function status(text) { if (statusEl) statusEl.textContent = text; }
  function sub(text) { if (subEl) subEl.textContent = text; }
  function bar(f) {
    if (barEl) barEl.style.transform = 'scaleX(' + Math.max(0.02, Math.min(1, f)) + ')';
  }
  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body || {}),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data || {} };
      });
    });
  }
  function leadingZeros(bytes) {
    var bits = 0;
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i];
      if (b === 0) { bits += 8; continue; }
      for (var mask = 128; mask > 0 && (b & mask) === 0; mask = mask >> 1) bits++;
      break;
    }
    return bits;
  }
  var enc = new TextEncoder();
  function solve(seed, bits) {
    var nonce = 0;
    var expected = Math.pow(2, bits);
    function step() {
      return crypto.subtle.digest('SHA-256', enc.encode(seed + ':' + nonce)).then(function (digest) {
        if (leadingZeros(new Uint8Array(digest)) >= bits) return String(nonce);
        nonce++;
        if ((nonce & 255) === 0) {
          bar(nonce / expected);
          sub('Hashed ' + nonce.toLocaleString() + ' of about ' + Math.round(expected).toLocaleString());
          return new Promise(function (resolve) { setTimeout(resolve, 0); }).then(step);
        }
        return step();
      });
    }
    return Promise.resolve().then(step);
  }
  function run() {
    if (!window.crypto || !window.crypto.subtle) {
      status('This browser cannot run the check');
      sub('Open the https:// address of this site in a current browser, then reload.');
      return;
    }
    status('Requesting a challenge…');
    post('/api/session-guard/challenge', {}).then(function (res) {
      if (res.status === 409) { location.reload(); return null; }
      if (!res.ok || !res.data.seed) throw new Error('challenge');
      challengeId = res.data.id;
      status('Solving the challenge…');
      sub('Hashed 0 of about ' + Math.round(Math.pow(2, res.data.bits)).toLocaleString());
      return solve(res.data.seed, res.data.bits);
    }).then(function (nonce) {
      if (nonce === null) return null;
      status('Verifying…');
      bar(0.98);
      return post('/api/session-guard/verify', { id: challengeId, nonce: nonce });
    }).then(function (res) {
      if (res === null) return;
      if (!res.ok) throw new Error(res.data.error || 'verify');
      status('Passed — loading Lined…');
      bar(1);
      setTimeout(function () { location.reload(); }, 300);
    }).catch(function () {
      status('The check did not pass');
      sub('Retrying in a few seconds. If this repeats, reload the page.');
      setTimeout(run, 2500);
    });
  }
  run();
})();
`;

const CHALLENGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="dark">
<title>Checking your session — Lined</title>
<style>
@font-face{font-family:Geist;src:url(/fonts/Geist-var-latin.woff2) format('woff2');font-weight:100 900;font-display:swap}
@font-face{font-family:'Chakra Petch';src:url(/fonts/ChakraPetch-700-latin.woff2) format('woff2');font-weight:700;font-display:swap}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0d13;color:#d9e2ec;font:16px/1.6 Geist,system-ui,sans-serif}
main{width:100%;max-width:430px;padding:28px 26px 26px;border:1px solid rgba(255,255,255,.09);background:rgba(255,255,255,.02)}
.brand{font:700 18px 'Chakra Petch',sans-serif;letter-spacing:.1em;color:#fff}
.brand span{color:#5ce1ff}
.eyebrow{margin-top:18px;font:700 11px 'Chakra Petch',sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#f5b545}
h1{margin:6px 0 8px;font:700 26px/1.2 'Chakra Petch',sans-serif;color:#fff}
p{margin:0 0 6px;font-size:14px;color:rgba(255,255,255,.66)}
.track{margin:20px 0 10px;height:3px;background:rgba(255,255,255,.1);overflow:hidden}
.bar{height:100%;background:#5ce1ff;transform:scaleX(.02);transform-origin:left center;transition:transform .25s linear}
.status{font-size:14px;color:#fff}
.sub{min-height:20px;font-size:12px;color:rgba(255,255,255,.45)}
.note{margin-top:18px;padding-top:14px;border-top:1px solid rgba(255,255,255,.09);font-size:12px;color:rgba(255,255,255,.4)}
</style>
</head>
<body>
<main>
<span class="brand">LINED <span>ARENA</span></span>
<div class="eyebrow">Session check</div>
<h1>Checking your session</h1>
<p>This browser session showed signs of automation. Solve this quick proof-of-work check to continue; it takes a moment and then loads the site.</p>
<div class="track" role="progressbar" aria-label="Challenge progress"><div class="bar" id="sg-bar"></div></div>
<div class="status" id="sg-status" aria-live="polite">Requesting a challenge…</div>
<div class="sub" id="sg-sub"></div>
<noscript><p class="note">This check needs JavaScript. Enable it for this site, then reload.</p></noscript>
<p class="note">No account, cookie or personal data is read for this check. Once passed, it is not repeated for 30 minutes.</p>
</main>
<script src="${CHALLENGE_SCRIPT_PATH}"></script>
</body>
</html>`;

sessionGuardRouter.get(CHALLENGE_SCRIPT_PATH, (_req, res) => {
  res.type('text/javascript');
  res.setHeader('Cache-Control', 'no-store');
  res.send(GUARD_SCRIPT);
});

sessionGuardRouter.post('/api/session-guard/challenge', (req, res) => {
  const now = Date.now();
  if (currentMode !== 'armed') {
    res.status(409).json({ error: 'not_armed' });
    return;
  }
  const ip = clientIp(req);
  if (!challengeHits.allow(ip, now)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }
  const parsed = parseSigned(req.cookies?.[COOKIE], 'session', req, now);
  const session = parsed ? sessions.get(parsed.id) : undefined;
  if (!session || !session.flagged) {
    res.status(409).json({ error: 'not_flagged' });
    return;
  }
  sweep(now);
  const id = randomBytes(12).toString('hex');
  const seed = randomBytes(16).toString('hex');
  challenges.set(id, { ip, sid: session.id, seed, expiresAt: now + CHALLENGE_TTL });
  res.json({ id, seed, bits: POW_BITS, expiresAt: now + CHALLENGE_TTL });
});

sessionGuardRouter.post('/api/session-guard/verify', (req, res) => {
  const now = Date.now();
  if (currentMode !== 'armed') {
    res.status(409).json({ error: 'not_armed' });
    return;
  }
  const ip = clientIp(req);
  if (!verifyHits.allow(ip, now)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const id = typeof body.id === 'string' ? body.id.slice(0, 64) : '';
  const nonce = typeof body.nonce === 'string' ? body.nonce.slice(0, 16) : '';
  const challenge = id && CHALLENGE_ID_RE.test(id) ? challenges.get(id) : undefined;
  if (!challenge || challenge.ip !== ip || now >= challenge.expiresAt) {
    res.status(400).json({ error: 'session_expired' });
    return;
  }
  challenges.delete(id); // single use either way
  if (!NONCE_RE.test(nonce) || !powSatisfied(challenge.seed, nonce, POW_BITS)) {
    res.status(400).json({ error: 'session_failed' });
    return;
  }
  const session = sessions.get(challenge.sid);
  if (!session || !session.flagged) {
    res.status(400).json({ error: 'not_flagged' });
    return;
  }
  const exp = now + PASS_TTL;
  setCookie(res, PASS_COOKIE, signedValue('pass', challenge.sid, ip, exp), PASS_TTL);
  session.passedUntil = exp;
  res.json({ ok: true, passUntil: exp });
});

// ── Gate (page loads only; APIs and game sockets are never gated) ───────────

export const sessionGuardGate: RequestHandler = (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const pathname = req.path;
  if (pathname.startsWith('/api') || pathname === CHALLENGE_SCRIPT_PATH) return next();
  if (STATIC_PATH_RE.test(pathname)) return next();
  if (currentMode !== 'armed') return next();
  const now = Date.now();
  const parsed = parseSigned(req.cookies?.[COOKIE], 'session', req, now);
  const session = parsed ? sessions.get(parsed.id) : undefined;
  if (!session || !session.flagged) return next();
  const pass = parseSigned(req.cookies?.[PASS_COOKIE], 'pass', req, now);
  if (pass && pass.id === session.id) return next();
  res.status(503);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Retry-After', '30');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.type('html').send(CHALLENGE_HTML);
};
