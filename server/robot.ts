// In-house "I'm not a robot" gate for creating accounts and logging in.
//
// No third-party captcha. The server issues a short-lived challenge; the browser
// has to sit through a press-and-hold and then actually burn CPU finding a nonce
// whose hash has N leading zero bits, and only then does the server sign a
// ticket. Tickets are IP-bound, expire in three minutes, and account creation
// uses one up — so scripted signups cost a fresh challenge plus a real
// computation each, on top of the existing per-IP attempt limits.
//
// Honest about the limits: this cannot tell a person from a bot that drives a
// real browser (the hold is measured client-side). What it does do is make mass
// automation pay per attempt and lock out plain HTTP clients that just POST
// username/password.

import { Router, type Request } from 'express';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { clientIp, RateLimiter } from './security';

const CHALLENGE_TTL = 2 * 60_000;
const TICKET_TTL = 3 * 60_000;
const HOLD_MIN = 850;
const HOLD_MAX = 1350;
// A release this many ms early still counts: the browser measures the hold, and
// a real press can end a frame or two before the ring rounds up.
const HOLD_SLACK = 200;
// Nobody gets credit for a 30 second "hold" (a script parking on the page).
const HOLD_CAP = 15_000;
const MAX_RECORDS = 20_000;

const production = process.env.NODE_ENV === 'production';

// Difficulty in leading zero bits. ~130k hashes at 17, ~260k at 18 — a fraction
// of a second in the browser, but a real cost multiplied across a botnet.
const POW_BITS = (() => {
  const raw = process.env.ROBOT_POW_BITS;
  const n = raw === undefined ? (production ? 18 : 12) : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(24, Math.floor(n))) : 18;
})();

// A per-boot secret is enough: tickets only live for three minutes, and a restart
// invalidating them just means the client verifies again.
const SECRET = process.env.ROBOT_SECRET?.trim() || randomBytes(32).toString('hex');

type Challenge = { ip: string; seed: string; holdMs: number; expiresAt: number };
type Ticket = { ip: string; expiresAt: number; used: boolean };

const challenges = new Map<string, Challenge>();
const tickets = new Map<string, Ticket>();

const challengeHits = new RateLimiter(20, 60_000);
const verifyHits = new RateLimiter(12, 60_000);

// Expired records are dropped lazily; the hard cap keeps a flood of challenges
// from growing the maps without bound.
function sweep(now: number): void {
  if (challenges.size < MAX_RECORDS && tickets.size < MAX_RECORDS) return;
  for (const [k, c] of challenges) if (now >= c.expiresAt) challenges.delete(k);
  for (const [k, t] of tickets) if (t.used || now >= t.expiresAt) tickets.delete(k);
}

const sign = (id: string, ip: string, exp: number): string =>
  createHmac('sha256', SECRET).update(`${id}|${ip}|${exp}`).digest('hex');

function zeroBits(digest: Buffer): number {
  let bits = 0;
  for (let i = 0; i < digest.length; i++) {
    const b = digest[i];
    if (b === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(b) - 24;
    break;
  }
  return bits;
}

const TICKET_ID_RE = /^[a-f0-9]{16,64}$/;
const NONCE_RE = /^\d{1,10}$/;

export const robotRouter = Router();

// Hand out a challenge: id, PoW seed and difficulty, and how long to hold.
robotRouter.post('/auth/robot/challenge', (req, res) => {
  const now = Date.now();
  const ip = clientIp(req);
  if (!challengeHits.allow(ip, now)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }
  sweep(now);
  const id = randomBytes(12).toString('hex');
  const challenge: Challenge = {
    ip,
    seed: randomBytes(16).toString('hex'),
    holdMs: HOLD_MIN + Math.floor(Math.random() * (HOLD_MAX - HOLD_MIN + 1)),
    expiresAt: now + CHALLENGE_TTL,
  };
  challenges.set(id, challenge);
  res.json({
    id,
    seed: challenge.seed,
    bits: POW_BITS,
    holdMs: challenge.holdMs,
    expiresAt: challenge.expiresAt,
  });
});

// Check the hold and the proof of work, then sign a ticket. The challenge is
// single-use either way, so a failed attempt has to start again from scratch.
robotRouter.post('/auth/robot/verify', (req, res) => {
  const now = Date.now();
  const ip = clientIp(req);
  if (!verifyHits.allow(ip, now)) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const id = typeof body.id === 'string' ? body.id.slice(0, 64) : '';
  const nonce = typeof body.nonce === 'string' ? body.nonce.slice(0, 16) : '';
  const heldMs = typeof body.heldMs === 'number' && Number.isFinite(body.heldMs) ? body.heldMs : -1;
  const challenge = id ? challenges.get(id) : undefined;
  if (!challenge || challenge.ip !== ip || now >= challenge.expiresAt) {
    res.status(400).json({ error: 'robot_expired' });
    return;
  }
  challenges.delete(id);
  if (heldMs + HOLD_SLACK < challenge.holdMs || heldMs > HOLD_CAP || !NONCE_RE.test(nonce)) {
    res.status(400).json({ error: 'robot_failed' });
    return;
  }
  const digest = createHash('sha256').update(`${challenge.seed}:${nonce}`).digest();
  if (zeroBits(digest) < POW_BITS) {
    res.status(400).json({ error: 'robot_failed' });
    return;
  }
  const expiresAt = now + TICKET_TTL;
  const ticketId = randomBytes(12).toString('hex');
  tickets.set(ticketId, { ip, expiresAt, used: false });
  res.json({ ticket: `${ticketId}.${expiresAt}.${sign(ticketId, ip, expiresAt)}`, expiresAt });
});

type Decoded = { ticket: Ticket } | { error: string };

function decode(req: Request, raw: unknown): Decoded {
  if (typeof raw !== 'string' || raw.length > 200) return { error: 'robot_required' };
  const parts = raw.split('.');
  if (parts.length !== 3) return { error: 'robot_required' };
  const [id, expRaw, mac] = parts;
  const exp = Number(expRaw);
  if (!TICKET_ID_RE.test(id) || !/^\d{1,16}$/.test(expRaw) || !Number.isFinite(exp)) {
    return { error: 'robot_required' };
  }
  const ip = clientIp(req);
  const expected = Buffer.from(sign(id, ip, exp), 'hex');
  const given = Buffer.from(mac, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { error: 'robot_failed' };
  }
  const ticket = tickets.get(id);
  if (!ticket || ticket.ip !== ip) return { error: 'robot_failed' };
  if (Date.now() >= ticket.expiresAt) return { error: 'robot_expired' };
  return { ticket };
}

// '' when the ticket is good, else the code the client should show. Nothing is
// consumed: a wrong password should not force another human check.
export function robotError(req: Request, raw: unknown): string | null {
  const decoded = decode(req, raw);
  if ('error' in decoded) return decoded.error;
  return decoded.ticket.used ? 'robot_expired' : null;
}

// Account creation spends its ticket (call this only once the account is really
// being written, so a taken username doesn't burn the check).
export function consumeRobotTicket(raw: unknown): void {
  if (typeof raw !== 'string') return;
  const ticket = tickets.get(raw.split('.')[0]);
  if (ticket) ticket.used = true;
}
