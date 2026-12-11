// Lined Plus: a membership paid with the game's own credits. No money, no
// payment provider — the server charges the account and writes the period.
//
// 1,000 credits buy 30 days. While a member is active, that period renews by
// itself from the same balance at the same price. If the balance cannot cover a
// renewal, the membership lapses when the period ends instead of going negative.
//
// Benefits (all cosmetic / economy, docs/economy.md §12): a gold Plus badge, 8
// free case rolls on every period, and the Vault Case becomes openable with a
// free roll or the daily free case instead of credits. Nothing here touches
// aim, movement, damage or visibility — the skill rule holds.

import { Router } from 'express';
import {
  dueMemberships,
  findUserById,
  getMembership,
  isPlus,
  logEvent,
  saveMembership,
  type Membership,
} from './db';
import { accountId } from './auth';
import { addCredits, addRolls, econState } from './economy';
import { clientIp, RateLimiter } from './security';

export const PLUS_COST_CREDITS = 1_000;
export const PLUS_PERIOD_DAYS = 30;
export const PLUS_ROLLS_PER_PERIOD = 8;
const PLAN = 'plus';
const DAY_MS = 86_400_000;

const writes = new RateLimiter(20, 60_000);

type BuyResult =
  | { ok: true; credits: number; freeRolls: number; currentPeriodEnd: number }
  | { ok: false; error: 'guest' | 'insufficient' | 'rate_limited' };

// Buy (or extend) one period. The charge and the new period land together, so a
// failure cannot take credits without giving the days.
export function buyPlus(userId: string, now = Date.now()): BuyResult {
  if (!userId) return { ok: false, error: 'guest' };
  const existing = getMembership(userId);
  const from = Math.max(now, existing && isPlus(userId, now) ? existing.currentPeriodEnd : 0);
  return applyPaidPeriod(userId, from, now);
}

function applyPaidPeriod(
  userId: string,
  from: number,
  now: number,
): BuyResult {
  if (!addCredits(userId, -PLUS_COST_CREDITS)) return { ok: false, error: 'insufficient' };
  const currentPeriodEnd = from + PLUS_PERIOD_DAYS * DAY_MS;
  saveMembership({
    userId,
    plan: PLAN,
    status: 'active',
    currentPeriodEnd,
    autoRenew: true,
    updatedAt: now,
  });
  addRolls(userId, PLUS_ROLLS_PER_PERIOD);
  const st = econState(userId);
  const user = findUserById(userId);
  logEvent({
    event: 'plus.buy',
    actorId: userId,
    actorName: user?.username ?? '',
    detail: { cost: PLUS_COST_CREDITS, days: PLUS_PERIOD_DAYS, rolls: PLUS_ROLLS_PER_PERIOD },
  });
  return { ok: true, credits: st.credits, freeRolls: st.freeRolls, currentPeriodEnd };
}

// Charge every period that has run out. A member with enough credits renews; one
// without lapses. Idempotent: the period end moves forward only on a charge.
export function renewDuePlus(now = Date.now()): number {
  let renewed = 0;
  for (const m of dueMemberships(now)) {
    if (m.autoRenew && addCredits(m.userId, -PLUS_COST_CREDITS)) {
      const currentPeriodEnd = m.currentPeriodEnd + PLUS_PERIOD_DAYS * DAY_MS;
      // A member away for months should not be charged for each missed period.
      const end = currentPeriodEnd > now ? currentPeriodEnd : now + PLUS_PERIOD_DAYS * DAY_MS;
      saveMembership({ ...m, status: 'active', currentPeriodEnd: end, updatedAt: now });
      addRolls(m.userId, PLUS_ROLLS_PER_PERIOD);
      const user = findUserById(m.userId);
      logEvent({
        event: 'plus.renew',
        actorId: m.userId,
        actorName: user?.username ?? '',
        detail: { cost: PLUS_COST_CREDITS, rolls: PLUS_ROLLS_PER_PERIOD },
      });
      renewed++;
      continue;
    }
    saveMembership({ ...m, status: 'expired', autoRenew: false, updatedAt: now });
    const user = findUserById(m.userId);
    logEvent({ event: 'plus.expire', actorId: m.userId, actorName: user?.username ?? '' });
  }
  return renewed;
}

// Hourly sweep; the status read also sweeps, so a lapsed period is never shown
// as active just because nobody looked.
const sweep = setInterval(() => {
  try {
    renewDuePlus();
  } catch (err) {
    console.error('[plus] renewal sweep failed', err);
  }
}, 30 * 60_000);
sweep.unref?.();

export const subscriptionRouter = Router();

function statusJson(userId: string) {
  const m = userId ? getMembership(userId) : undefined;
  const now = Date.now();
  const active = isPlus(userId, now);
  return {
    active,
    plan: PLAN,
    status: m?.status ?? (userId ? 'inactive' : 'guest'),
    currentPeriodEnd: m?.currentPeriodEnd ?? 0,
    daysLeft: active ? Math.max(1, Math.ceil((m!.currentPeriodEnd - now) / DAY_MS)) : 0,
    autoRenew: !!m?.autoRenew && active,
    cost: PLUS_COST_CREDITS,
    days: PLUS_PERIOD_DAYS,
    rolls: PLUS_ROLLS_PER_PERIOD,
    balance: userId ? econState(userId).credits : 0,
  };
}

subscriptionRouter.get('/subscription', (req, res) => {
  const id = accountId(req);
  if (id) renewDuePlus();
  res.json(statusJson(id));
});

subscriptionRouter.post('/subscription/subscribe', (req, res) => {
  const id = accountId(req);
  if (!id) {
    res.status(401).json({ error: 'login_required' });
    return;
  }
  if (!writes.allow(clientIp(req), Date.now())) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }
  const r = buyPlus(id);
  if (!r.ok) {
    res.status(r.error === 'guest' ? 401 : 400).json({ error: r.error });
    return;
  }
  res.json({ ok: true, ...statusJson(id), credits: r.credits, freeRolls: r.freeRolls });
});

// Stop the automatic renewal. The paid period keeps running.
subscriptionRouter.post('/subscription/cancel', (req, res) => {
  const id = accountId(req);
  if (!id) {
    res.status(401).json({ error: 'login_required' });
    return;
  }
  if (!writes.allow(clientIp(req), Date.now())) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }
  const m = getMembership(id);
  if (!m || !isPlus(id)) {
    res.status(400).json({ error: 'not_member' });
    return;
  }
  saveMembership({ ...m, autoRenew: false, updatedAt: Date.now() });
  const user = findUserById(id);
  logEvent({ event: 'plus.cancel', actorId: id, actorName: user?.username ?? '' });
  res.json({ ok: true, ...statusJson(id) });
});

// Turn the automatic renewal back on while the period still runs.
subscriptionRouter.post('/subscription/resume', (req, res) => {
  const id = accountId(req);
  if (!id) {
    res.status(401).json({ error: 'login_required' });
    return;
  }
  if (!writes.allow(clientIp(req), Date.now())) {
    res.status(429).json({ error: 'rate_limited' });
    return;
  }
  const m = getMembership(id);
  if (!m || !isPlus(id)) {
    res.status(400).json({ error: 'not_member' });
    return;
  }
  saveMembership({ ...m, autoRenew: true, updatedAt: Date.now() });
  const user = findUserById(id);
  logEvent({ event: 'plus.resume', actorId: id, actorName: user?.username ?? '' });
  res.json({ ok: true, ...statusJson(id) });
});

export type { Membership };
