// Automatic enforcement for anti-cheat detections.
//
// server/lined-game.ts is the trust boundary: its guards drop the offending
// input, and server/anticheat.ts records what tripped. Recording alone only
// tells staff afterwards; this module turns that record into a consequence on
// the ACCOUNT, the same two a moderator would apply by hand:
//
//   kick — a burst (KICK_TRIPS guard trips inside KICK_WINDOW_MS) drops the
//          account out of its live match. One trip can be a jittery tick; four
//          inside two minutes is a modified client.
//   ban  — a day's evidence worth BAN_POINTS bans the account through the same
//          setBanned() path staff use: every session is revoked, live game
//          sockets are closed by the caller, and the reason is stored on the
//          account so the Bans tab and the audit log agree on why.
//
// The burst clock is in memory (a client that dumps four trips into one tick
// and goes quiet must still be caught); the 24h score is read from the
// persisted detection table, which is what survives a restart. Evaluations are
// throttled per account so a fire-rate flood can't turn into a query flood.
//
// Guests have no account and no session, so only the guards' own drops apply to
// them. Nothing here changes how a guard decides: it is additive, and the
// guards never wait on it. ANTICHEAT_ENFORCE=off is the kill switch — needed
// when a tuning change produces false positives and staff want to clear the
// evidence by hand before the window rolls over.

import { detectionsSince, type DetectionKind } from './anticheat';
import { findUserById, logEvent, setBanned } from './db';

export const ENFORCE_WINDOW_MS = 24 * 60 * 60_000; // the evidence window a ban scores
export const KICK_WINDOW_MS = 2 * 60_000; // the burst window a kick watches
export const KICK_TRIPS = 4; // trips inside that window before the match is dropped
export const BAN_POINTS = 150; // weighted evidence inside ENFORCE_WINDOW_MS
const SCAN_MS = 2_000; // per-account throttle on the store reads
const RECENT_MAX = 100;
const MAPS_MAX = 512;

// What a trip is worth over a day. Movement/aim guards are the ones a modified
// client cannot avoid tripping; rate guards are noise that stacks up.
export const DETECTION_POINTS: Record<DetectionKind, number> = {
  'move-speed': 30,
  'shot-origin': 25,
  'fire-rate': 9,
  'frag-rate': 7,
  'msg-flood': 3,
  'chat-rate': 2,
  // Client-side page reports (CSP) and session-guard flags are browser-submitted
  // evidence, not a server guard: anyone can forge a POST, so they never add
  // points toward a kick/ban. A session-guard flag only drives its own Armed-mode
  // interstitial for that browser session.
  'page-script': 0,
  'page-connect': 0,
  'session-bot': 0,
};

const ENV_ENABLED = (process.env.ANTICHEAT_ENFORCE ?? '').trim().toLowerCase() !== 'off';

// Runtime switch: an admin can turn automatic enforcement off (and back on) from
// the Anti-cheat tab without a redeploy. It starts at the deployment default and
// goes back to it on restart. The guards keep running either way — only the
// kicks and bans they trigger are silenced.
let enabled = ENV_ENABLED;

export function setEnforcementEnabled(on: boolean): boolean {
  enabled = on;
  return enabled;
}

export function enforcementDefault(): boolean {
  return ENV_ENABLED;
}

export type EnforcementAction = 'none' | 'kick' | 'ban';

export type EnforcementVerdict = {
  action: EnforcementAction;
  score: number; // weighted evidence in the last ENFORCE_WINDOW_MS
  reason: string; // staff-facing: stored on the account and in the audit log
  clientReason: string; // short text the player's client can show
};

const NO_ACTION: EnforcementVerdict = { action: 'none', score: 0, reason: '', clientReason: '' };

export type EnforcementEvent = {
  ts: number;
  accountId: string;
  name: string;
  action: 'kick' | 'ban';
  score: number;
  reason: string;
};

const recent: EnforcementEvent[] = [];
const recentTrips = new Map<string, number[]>(); // accountId → trip timestamps inside KICK_WINDOW_MS
const lastScan = new Map<string, number>();

export function enforcementEnabled(): boolean {
  return enabled;
}

// Weighted evidence for a set of detection counts.
export function enforcementScore(counts: Partial<Record<DetectionKind, number>>): number {
  let score = 0;
  for (const kind of Object.keys(counts) as DetectionKind[]) {
    score += (counts[kind] ?? 0) * (DETECTION_POINTS[kind] ?? 0);
  }
  return score;
}

function summaryOf(counts: Partial<Record<DetectionKind, number>>): string {
  return (Object.keys(counts) as DetectionKind[])
    .filter((kind) => (counts[kind] ?? 0) > 0 && (DETECTION_POINTS[kind] ?? 0) > 0)
    .sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0))
    .map((kind) => `${kind} ×${counts[kind]}`)
    .join(', ');
}

function remember(event: EnforcementEvent): void {
  recent.push(event);
  if (recent.length > RECENT_MAX) recent.shift();
}

// The policy + the actions it has taken, for the admin Anti-cheat tab. Newest
// action first.
export function enforcementSnapshot(): {
  enabled: boolean;
  windowMs: number;
  banPoints: number;
  kickTrips: number;
  kickWindowMs: number;
  points: Record<DetectionKind, number>;
  recent: EnforcementEvent[];
} {
  return {
    enabled,
    windowMs: ENFORCE_WINDOW_MS,
    banPoints: BAN_POINTS,
    kickTrips: KICK_TRIPS,
    kickWindowMs: KICK_WINDOW_MS,
    points: { ...DETECTION_POINTS },
    recent: recent.slice().reverse(),
  };
}

// Keep the per-account maps from growing with every account that ever tripped.
function sweep(now: number): void {
  if (recentTrips.size > MAPS_MAX) {
    for (const [key, trips] of recentTrips) {
      const last = trips[trips.length - 1] ?? 0;
      if (now - last > KICK_WINDOW_MS) recentTrips.delete(key);
    }
  }
  if (lastScan.size > MAPS_MAX) {
    for (const [key, ts] of lastScan) if (now - ts > SCAN_MS * 10) lastScan.delete(key);
  }
}

// Called for every guard trip that has an account behind it. Returns the action
// the caller must carry out (kicking the socket / dropping the slot); the ban
// itself is applied here because revoking sessions is not socket-scoped.
export function enforceAccount(
  accountId: string | null | undefined,
  name: string,
  now = Date.now(),
): EnforcementVerdict {
  if (!enabled || !accountId) return NO_ACTION;

  // Burst clock first: it is memory only, so consecutive trips inside one tick
  // still count before the throttle below can skip a scan.
  const trips = (recentTrips.get(accountId) ?? []).filter((ts) => now - ts <= KICK_WINDOW_MS);
  trips.push(now);
  recentTrips.set(accountId, trips);
  sweep(now);

  // A completed burst skips the throttle: four trips inside one tick and then
  // silence must still be caught, and the burst count itself is free.
  const burstReady = trips.length >= KICK_TRIPS;
  const last = lastScan.get(accountId) ?? 0;
  if (!burstReady && now - last < SCAN_MS) return NO_ACTION;
  lastScan.set(accountId, now);

  const account = findUserById(accountId);
  // Staff accounts are never auto-banned; a demotion is a human decision.
  if (!account || account.isBanned || account.isAdmin) return NO_ACTION;

  const day = detectionsSince(accountId, now - ENFORCE_WINDOW_MS);
  const score = enforcementScore(day.counts);
  const summary = summaryOf(day.counts);

  if (score >= BAN_POINTS) {
    const reason = `anti-cheat: ${summary} (${score}/${BAN_POINTS} points in 24h)`.slice(0, 200);
    // setBanned also revokes every live session, so the next HTTP request is a
    // guest; the caller closes the live game sockets.
    if (setBanned(accountId, true, reason, now)) {
      const event: EnforcementEvent = { ts: now, accountId, name: name || account.username, action: 'ban', score, reason };
      remember(event);
      logEvent({
        event: 'anticheat.ban',
        actorId: accountId,
        actorName: event.name,
        targetId: accountId,
        detail: { reason, score, counts: day.counts, windowMs: ENFORCE_WINDOW_MS },
        now,
      });
      recentTrips.delete(accountId);
      return {
        action: 'ban',
        score,
        reason,
        clientReason: 'This account has been banned by the anti-cheat.',
      };
    }
    return NO_ACTION;
  }

  if (trips.length >= KICK_TRIPS) {
    recentTrips.set(accountId, []); // a new burst is needed for the next kick
    const minutes = Math.max(1, Math.round(KICK_WINDOW_MS / 60_000));
    // Describe the guards that fired inside the burst window (the day summary
    // also includes older trips, which reads wrong for a kick).
    const burst = detectionsSince(accountId, now - KICK_WINDOW_MS);
    const detail = `anti-cheat: ${burst.total} trips in ${minutes} min (${summaryOf(burst.counts)})`.slice(0, 200);
    const event: EnforcementEvent = { ts: now, accountId, name: name || account.username, action: 'kick', score, reason: detail };
    remember(event);
    logEvent({
      event: 'anticheat.kick',
      actorId: accountId,
      actorName: event.name,
      targetId: accountId,
      detail: { reason: detail, score, trips: burst.total, counts: burst.counts, kickWindowMs: KICK_WINDOW_MS },
      now,
    });
    return {
      action: 'kick',
      score,
      reason: detail,
      clientReason: 'Kicked by the anti-cheat: the server rejected a burst of invalid input.',
    };
  }

  return { action: 'none', score, reason: '', clientReason: '' };
}
