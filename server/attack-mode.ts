// Under-attack mode: the origin's own answer to a traffic flood.
//
// Cloudflare's "I'm Under Attack" lives at the edge, which is the right place
// for a volumetric attack. This is the same idea at the origin, so the paddle
// switch works even when the request has already reached Railway (a cache-
// missing path, a direct origin URL, or an attack aimed at the API-adjacent
// pages): while the mode is on, every page load must solve a small
// proof-of-work before it is served, and repeat page loads within 30 minutes
// ride a signed, IP-bound pass cookie.
//
// What is deliberately NOT gated: the /ws/lined socket (a player already in a
// match keeps playing, and a reconnect must not be blocked), /api/* (each route
// keeps its own rate limits; a challenge would break the native client), and
// static assets (they are what the CDN caches — see server/cdn.ts).
//
// The switch also works itself: the detector at the bottom counts page requests
// and arms the gate when their rate says "flood", then lifts it once the rate
// says "normal" (a manual toggle always wins).
//
// Honest about the limits: a real browser that runs the script passes, and a
// botnet that runs it pays a fraction of a second of CPU per IP. Against a
// distributed flood the edge is still the tool; this mode raises the cost of
// scraping the HTML and keeps the origin's event loop free for the game.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import { clientIp, RateLimiter } from './security';
import { CDN, setCdnCache } from './cdn';
import { powSatisfied } from './pow';

const production = process.env.NODE_ENV === 'production';

// The pass cookie lasts half an hour, so a challenged visitor is not asked
// again while they browse, then re-checks naturally.
const COOKIE = 'lined_attack';
const PASS_TTL = 30 * 60_000;
const CHALLENGE_TTL = 2 * 60_000;
const MAX_CHALLENGES = 20_000;
const ATTACK_SCRIPT_PATH = '/attack.js';

// Difficulty in leading zero bits. ~32k hashes at 15 — a fraction of a second
// in a browser (SubtleCrypto), real money multiplied across a botnet.
const POW_BITS = (() => {
  const raw = process.env.ATTACK_POW_BITS;
  const n = raw === undefined ? (production ? 15 : 10) : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(24, Math.floor(n))) : 15;
})();

// A per-boot secret is enough: passes live half an hour, and a restart
// invalidating them just means the visitor verifies again.
const SECRET = process.env.ATTACK_SECRET?.trim() || randomBytes(32).toString('hex');

const envEnabled = /^(1|true|on|yes)$/i.test((process.env.ATTACK_MODE ?? '').trim());

type AttackState = {
  enabled: boolean;
  since: number; // when the current window began (0 if it never ran)
  until: number; // auto-off timestamp, 0 = until turned off
  reason: string;
  auto: boolean; // this window was opened by the detector, not a human
};

const state: AttackState = {
  enabled: envEnabled,
  since: envEnabled ? Date.now() : 0,
  until: 0,
  reason: envEnabled ? 'ATTACK_MODE env' : '',
  auto: false,
};

type Challenge = { ip: string; seed: string; expiresAt: number };
const challenges = new Map<string, Challenge>();

const challengeHits = new RateLimiter(20, 60_000);
const verifyHits = new RateLimiter(20, 60_000);

const NONCE_RE = /^\d{1,10}$/;
const CHALLENGE_ID_RE = /^[a-f0-9]{24}$/;

export function attackModeOn(now = Date.now()): boolean {
  if (!state.enabled) return false;
  if (state.until && now >= state.until) {
    state.enabled = false;
    state.until = 0;
    return false;
  }
  return true;
}

export type AttackModeSnapshot = {
  enabled: boolean;
  since: number;
  until: number;
  reason: string;
  remainingMs: number;
  powBits: number;
  auto: boolean; // the current window was opened by the detector
  autoEnabled: boolean; // the detector is running at all (ATTACK_AUTO)
  autoTotalRpm: number; // page requests/min across all addresses that arm it
  autoPerIpRpm: number; // page requests/min from one address that arm it
  autoCalmSeconds: number; // calm needed before it lifts itself
  pageRpm: number; // measured at the last detector tick
  busiestIpRpm: number;
};

export function attackModeState(now = Date.now()): AttackModeSnapshot {
  const enabled = attackModeOn(now);
  return {
    enabled,
    since: state.since,
    until: state.until,
    reason: state.reason,
    remainingMs: enabled && state.until ? Math.max(0, state.until - now) : 0,
    powBits: POW_BITS,
    auto: enabled && state.auto,
    autoEnabled: AUTO_ON,
    autoTotalRpm: AUTO_TOTAL_RPM,
    autoPerIpRpm: AUTO_PER_IP_RPM,
    autoCalmSeconds: AUTO_CALM_SECONDS,
    pageRpm: lastSample.totalRpm,
    busiestIpRpm: lastSample.busiestIpRpm,
  };
}

// Turn the mode on or off. `minutes` (0 = until turned off) bounds the window so
// a forgotten switch cannot keep challenging players for days.
export function setAttackMode(opts: {
  enabled: boolean;
  minutes?: number;
  reason?: string;
  auto?: boolean;
  now?: number;
}): AttackModeSnapshot {
  const now = opts.now ?? Date.now();
  const minutes = Math.max(0, Math.min(1440, Math.floor(opts.minutes ?? 0)));
  state.auto = opts.auto === true;
  if (!state.auto) {
    // A human switch always wins: an admin turning it off means "this traffic
    // is legitimate", so the detector stands down for a while instead of
    // flipping the gate straight back on.
    suppressUntil = opts.enabled ? 0 : now + AUTO_SUPPRESS_MS;
    calmTicks = 0;
  }
  if (opts.enabled) {
    state.enabled = true;
    state.since = now;
    state.until = minutes > 0 ? now + minutes * 60_000 : 0;
    state.reason = (opts.reason ?? '').trim().slice(0, 200);
    challenges.clear(); // old seeds stay valid for 2 min either way; start clean
  } else {
    state.enabled = false;
    state.until = 0;
    state.reason = (opts.reason ?? '').trim().slice(0, 200);
  }
  console.log(
    `[attack] mode ${state.enabled ? 'ON' : 'OFF'}${state.auto ? ' (automatic)' : ''}` +
      (state.enabled
        ? ` until ${state.until ? new Date(state.until).toISOString() : 'manually turned off'}` +
          (state.reason ? ` — ${state.reason}` : '')
        : ''),
  );
  return attackModeState(now);
}

// ── Automatic detection ─────────────────────────────────────────────────────
// The same switch, worked by the server. The signal is the one the origin
// already owns: how fast page requests arrive. Two 30-second buckets give an
// approximate per-minute rate in O(1) per request and one short pass per tick,
// so the detector costs nothing on the request path and keeps no history.
//
// It arms itself when, within about a minute, the origin serves
// ATTACK_AUTO_TOTAL_RPM page requests in total or ATTACK_AUTO_PER_IP_RPM from a
// single address — far above a human browsing the site, well below a useful
// flood. It lifts itself only after ATTACK_AUTO_CALM_SECONDS back under those
// numbers, and only for a window it opened: a manual switch in either direction
// wins, and a manual "off" is respected for ten minutes so an admin can declare
// a legitimate surge without the detector arguing.
//
// Deliberately blind to the API and the socket: those keep their own per-IP
// limits, and gating pages is not what fixes a flood there.

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}

const AUTO_ON = !/^(0|false|off|no)$/i.test((process.env.ATTACK_AUTO ?? '1').trim());
const AUTO_TOTAL_RPM = envInt('ATTACK_AUTO_TOTAL_RPM', 1200, 3, 1_000_000);
const AUTO_PER_IP_RPM = envInt('ATTACK_AUTO_PER_IP_RPM', 90, 3, 100_000);
const AUTO_MINUTES = envInt('ATTACK_AUTO_MINUTES', 15, 1, 1440);
const AUTO_CALM_SECONDS = envInt('ATTACK_AUTO_CALM_SECONDS', 60, 10, 3600);
const AUTO_SUPPRESS_MS = 10 * 60_000;
const BUCKET_MS = 30_000;
const TICK_MS = 10_000;
const RELEASE_TICKS = Math.max(1, Math.ceil((AUTO_CALM_SECONDS * 1000) / TICK_MS));
const MAX_TRACKED_IPS = 50_000;

type Counter = { start: number; cur: number; prev: number };

const totalHits: Counter = { start: 0, cur: 0, prev: 0 };
const ipHits = new Map<string, Counter>();
const lastSample = { totalRpm: 0, busiestIpRpm: 0 };
let calmTicks = 0;
let suppressUntil = 0;
let detector: NodeJS.Timeout | null = null;

// Roll a two-bucket counter to `bucket`, keeping the previous bucket's count so
// `cur + prev` always spans between 30 and 60 seconds.
function rotate(c: Counter, bucket: number): void {
  if (bucket === c.start) return;
  const steps = Math.floor((bucket - c.start) / BUCKET_MS);
  if (steps >= 1) {
    c.prev = steps === 1 ? c.cur : 0;
    c.cur = 0;
    c.start = bucket;
  }
}

// Called by the gate for every request it would gate, before the pass check, so
// a flood that is currently being challenged still registers as traffic.
export function notePageRequest(ip: string, now = Date.now()): void {
  if (!AUTO_ON) return;
  const bucket = Math.floor(now / BUCKET_MS) * BUCKET_MS;
  rotate(totalHits, bucket);
  totalHits.cur++;
  let c = ipHits.get(ip);
  if (!c) {
    if (ipHits.size >= MAX_TRACKED_IPS) return; // total still counts; only per-IP detail is dropped
    c = { start: bucket, cur: 0, prev: 0 };
    ipHits.set(ip, c);
  }
  rotate(c, bucket);
  c.cur++;
}

function sample(now: number): { totalRpm: number; busiestIpRpm: number } {
  const bucket = Math.floor(now / BUCKET_MS) * BUCKET_MS;
  rotate(totalHits, bucket);
  let busiest = 0;
  for (const [ip, c] of ipHits) {
    // Silent for over a minute: nothing left to compare, so drop the entry.
    if (bucket - c.start >= 3 * BUCKET_MS) {
      ipHits.delete(ip);
      continue;
    }
    const rpm = c.cur + c.prev;
    if (rpm > busiest) busiest = rpm;
  }
  lastSample.totalRpm = totalHits.cur + totalHits.prev;
  lastSample.busiestIpRpm = busiest;
  return { totalRpm: lastSample.totalRpm, busiestIpRpm: busiest };
}

// One detector step. Exported through startAttackAutoDetector only; kept out of
// the request path so a flood cannot make the check run more often than it ticks.
function tickAttackAuto(now = Date.now()): void {
  const { totalRpm, busiestIpRpm } = sample(now);
  const over = totalRpm >= AUTO_TOTAL_RPM || busiestIpRpm >= AUTO_PER_IP_RPM;

  if (!state.enabled) {
    calmTicks = 0;
    if (!over || now < suppressUntil) return;
    setAttackMode({
      enabled: true,
      minutes: AUTO_MINUTES,
      reason: `automatic: ${totalRpm} page requests/min, busiest address ${busiestIpRpm}/min`,
      auto: true,
      now,
    });
    return;
  }
  if (!state.auto) return; // a human switch owns this window
  if (over) {
    calmTicks = 0;
    return;
  }
  calmTicks++;
  if (calmTicks < RELEASE_TICKS) return;
  calmTicks = 0;
  setAttackMode({ enabled: false, reason: 'automatic: page traffic back to normal', auto: true, now });
}

// Start the detector once at boot. Returns a stop function (shutdown, tests).
export function startAttackAutoDetector(): () => void {
  if (!AUTO_ON || detector) return () => {};
  console.log(
    `[attack] automatic mode armed: ${AUTO_TOTAL_RPM} page requests/min overall or ` +
      `${AUTO_PER_IP_RPM}/min from one address turns it on for ${AUTO_MINUTES} min; ` +
      `${AUTO_CALM_SECONDS}s of calm turns it off`,
  );
  detector = setInterval(() => tickAttackAuto(), TICK_MS);
  detector.unref();
  return () => {
    if (detector) clearInterval(detector);
    detector = null;
  };
}

// ── Pass cookie ─────────────────────────────────────────────────────────────
// Bound to the resolved client IP the same way the robot tickets are, so a
// copied cookie does not travel to a botnet's other addresses.

function passMac(ip: string, exp: number): string {
  return createHmac('sha256', SECRET).update(`${ip}|${exp}`).digest('hex');
}

function validPass(req: Request, now: number): boolean {
  const raw = req.cookies?.[COOKIE];
  if (typeof raw !== 'string' || raw.length > 80) return false;
  const dot = raw.indexOf('.');
  if (dot < 1) return false;
  const exp = Number(raw.slice(0, dot));
  const mac = raw.slice(dot + 1);
  if (!Number.isFinite(exp) || exp <= now || !/^[a-f0-9]{64}$/.test(mac)) return false;
  const given = Buffer.from(mac, 'hex');
  const want = Buffer.from(passMac(clientIp(req), exp), 'hex');
  return given.length === want.length && timingSafeEqual(given, want);
}

// ── Challenge page ──────────────────────────────────────────────────────────
// CSP is `script-src 'self'`, so the solver is a separate same-origin file
// rather than an inline script — the global policy stays tight.

const ATTACK_SCRIPT = `(function () {
  var statusEl = document.getElementById('atk-status');
  var subEl = document.getElementById('atk-sub');
  var barEl = document.getElementById('atk-bar');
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
    post('/api/attack/challenge', {}).then(function (res) {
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
      return post('/api/attack/verify', { id: challengeId, nonce: nonce });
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
<title>Checking your browser — Lined</title>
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
a{color:#5ce1ff}
</style>
</head>
<body>
<main>
<span class="brand">LINED <span>ARENA</span></span>
<div class="eyebrow">Under attack mode</div>
<h1>Checking your browser</h1>
<p>Lined is absorbing a traffic flood. This one-time check keeps the game playable for everyone else; it takes a moment and then loads the site.</p>
<div class="track" role="progressbar" aria-label="Challenge progress"><div class="bar" id="atk-bar"></div></div>
<div class="status" id="atk-status" aria-live="polite">Requesting a challenge…</div>
<div class="sub" id="atk-sub"></div>
<noscript><p class="note">This check needs JavaScript. Enable it for this site, then reload.</p></noscript>
<p class="note">No account, cookie or personal data is read for this check. Once passed, it is not repeated for 30 minutes.</p>
</main>
<script src="/attack.js"></script>
</body>
</html>`;

// ── Routes ──────────────────────────────────────────────────────────────────
// Mounted at the app root (see server/index.ts) so the solver file is a plain
// same-origin asset; the two POSTs live under /api, so protectApi's origin and
// rate-limit checks apply to them.

export const attackRouter = Router();

attackRouter.get(ATTACK_SCRIPT_PATH, (_req, res) => {
  setCdnCache(res, CDN.file);
  res.type('text/javascript').send(ATTACK_SCRIPT);
});

attackRouter.post('/api/attack/challenge', (req, res) => {
  const now = Date.now();
  const ip = clientIp(req);
  if (!challengeHits.allow(ip, now)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }
  // A tab that rendered the challenge just as the mode was lifted should simply
  // reload rather than solve for nothing.
  if (!attackModeOn(now)) {
    res.status(409).json({ error: 'not_under_attack' });
    return;
  }
  if (challenges.size >= MAX_CHALLENGES) {
    for (const [k, c] of challenges) if (now >= c.expiresAt) challenges.delete(k);
    if (challenges.size >= MAX_CHALLENGES) {
      res.status(429).json({ error: 'busy' });
      return;
    }
  }
  const id = randomBytes(12).toString('hex');
  const seed = randomBytes(16).toString('hex');
  challenges.set(id, { ip, seed, expiresAt: now + CHALLENGE_TTL });
  res.json({ id, seed, bits: POW_BITS, expiresAt: now + CHALLENGE_TTL });
});

attackRouter.post('/api/attack/verify', (req, res) => {
  const now = Date.now();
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
    res.status(400).json({ error: 'attack_expired' });
    return;
  }
  challenges.delete(id); // single use either way
  if (!NONCE_RE.test(nonce) || !powSatisfied(challenge.seed, nonce, POW_BITS)) {
    res.status(400).json({ error: 'attack_failed' });
    return;
  }
  const exp = now + PASS_TTL;
  res.cookie(COOKIE, `${exp}.${passMac(ip, exp)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: production,
    maxAge: PASS_TTL,
    path: '/',
  });
  res.json({ ok: true, passUntil: exp });
});

// ── Gate ────────────────────────────────────────────────────────────────────
// Everything that is not the API, the game socket or a static file has to show
// a pass. Answered 503 like Cloudflare's own interstitial: caches, crawlers and
// retry-happy clients back off instead of treating it as real content.

export const STATIC_PATH_RE =
  /^\/(?:assets|fonts|models|sounds|audio|textures|images)\/|\.(?:js|mjs|css|png|jpe?g|webp|avif|svg|gif|ico|woff2?|ttf|glb|gltf|bin|hdr|ktx2|ogg|mp3|wav|map|txt|xml|webmanifest)$/i;

export const attackGate: RequestHandler = (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const path = req.path;
  if (path.startsWith('/api') || path === ATTACK_SCRIPT_PATH) return next();
  if (STATIC_PATH_RE.test(path)) return next();
  // Counted even while the mode is on: a flood that is being challenged is
  // still a flood, and the detector needs to see it to decide when to lift.
  notePageRequest(clientIp(req));
  if (!attackModeOn()) return next();
  if (validPass(req, Date.now())) {
    // Never let a shared cache store a page served to a passed visitor.
    res.setHeader('CDN-Cache-Control', 'private, no-store');
    next();
    return;
  }
  res.status(503);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Retry-After', '30');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.type('html').send(CHALLENGE_HTML);
};
