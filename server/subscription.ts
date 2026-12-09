// Lined Plus: a monthly paid membership on Stripe.
//
// No SDK. Checkout and the customer portal are created with a form-encoded POST
// to the Stripe API, and webhooks are verified with Stripe's documented scheme:
// HMAC-SHA256 over "<timestamp>.<raw body>", compared in constant time against
// the v1 signatures, with a five-minute tolerance. Stripe is the source of
// truth for status; lined_memberships is the copy the game reads.
//
// Benefits (server-side, docs/economy.md §12): 1,500 credits and one free case
// roll on every paid month, plus the Plus badge. Nothing here touches aim,
// movement or hit detection — the skill rule holds.

import { Router, type Request, type Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  claimBillingGrant,
  findUserById,
  getMembership,
  isPlus,
  logEvent,
  markBillingEvent,
  membershipByCustomer,
  membershipBySubscription,
  saveMembership,
  type Membership,
} from './db';
import { accountId } from './auth';
import { addCredits, addRolls } from './economy';
import { clientIp, RateLimiter } from './security';

export const PLUS_CREDITS_PER_MONTH = 1_500;
export const PLUS_ROLLS_PER_MONTH = 1;
const PLAN = 'plus';

const apiBase = (): string => process.env.STRIPE_API_BASE?.trim() || 'https://api.stripe.com';
const secretKey = (): string => process.env.STRIPE_SECRET_KEY?.trim() || '';
const priceId = (): string => process.env.STRIPE_PRICE_ID?.trim() || '';
const webhookSecret = (): string => process.env.STRIPE_WEBHOOK_SECRET?.trim() || '';

// Subscriptions are open only when the deployment is wired to Stripe. Without
// the keys the shop says so instead of failing at the redirect.
export const plusConfigured = (): boolean => !!secretKey() && !!priceId() && !!webhookSecret();

const starts = new RateLimiter(12, 60_000);

// The public origin this request arrived on (behind Railway/Cloudflare). Used
// for the checkout return URLs.
function publicOrigin(req: Request): string {
  const configured = process.env.APP_BASE_URL;
  if (configured) return new URL(configured).origin;
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    (typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : '') || req.protocol || 'https';
  const hostHeader = req.headers['x-forwarded-host'];
  const host =
    (typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : '') ||
    req.headers.host ||
    '';
  return `${proto}://${host}`;
}

type StripeObject = Record<string, unknown>;

async function stripePost(path: string, form: URLSearchParams): Promise<StripeObject> {
  const r = await fetch(apiBase() + path, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form,
  });
  const json = (await r.json().catch(() => ({}))) as { error?: { message?: string } } & StripeObject;
  if (!r.ok) throw new Error(`stripe ${path}: ${json.error?.message ?? r.status}`);
  return json;
}

async function stripeGet(path: string): Promise<StripeObject> {
  const r = await fetch(apiBase() + path, {
    headers: { Authorization: `Bearer ${secretKey()}` },
  });
  const json = (await r.json().catch(() => ({}))) as { error?: { message?: string } } & StripeObject;
  if (!r.ok) throw new Error(`stripe ${path}: ${json.error?.message ?? r.status}`);
  return json;
}

// Price → the label the shop shows. Cached: a price does not change often, and
// the shop reads it on every open.
type PriceInfo = { amount: number; currency: string; interval: string; intervalCount: number };
let priceCache: { at: number; value: PriceInfo | null } | null = null;

async function priceInfo(): Promise<PriceInfo | null> {
  if (!secretKey() || !priceId()) return null;
  if (priceCache && Date.now() - priceCache.at < 10 * 60_000) return priceCache.value;
  try {
    const p = await stripeGet(`/v1/prices/${encodeURIComponent(priceId())}`);
    const rec = (p.recurring ?? {}) as { interval?: string; interval_count?: number };
    const value: PriceInfo = {
      amount: Number(p.unit_amount ?? 0),
      currency: String(p.currency ?? 'usd'),
      interval: String(rec.interval ?? 'month'),
      intervalCount: Number(rec.interval_count ?? 1),
    };
    priceCache = { at: Date.now(), value };
    return value;
  } catch (err) {
    console.error('[stripe] price lookup failed', err);
    priceCache = { at: Date.now(), value: null };
    return null;
  }
}

// The period end moved onto subscription items in recent API versions; accept
// either shape so a version change cannot zero out everyone's access.
function periodEndMs(sub: StripeObject): number {
  const items = (sub.items ?? {}) as { data?: Array<{ current_period_end?: number }> };
  const raw = (sub.current_period_end as number | undefined) ?? items.data?.[0]?.current_period_end ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n * 1000 : 0;
}

function applySubscription(userId: string, sub: StripeObject, customerId?: string): void {
  if (!userId) return;
  const existing = getMembership(userId);
  const next: Membership = {
    userId,
    plan: PLAN,
    status: String(sub.status ?? 'inactive'),
    customerId: String(customerId ?? sub.customer ?? existing?.customerId ?? ''),
    subscriptionId: String(sub.id ?? existing?.subscriptionId ?? ''),
    currentPeriodEnd: periodEndMs(sub),
    cancelAtPeriodEnd: sub.cancel_at_period_end === true,
    updatedAt: Date.now(),
  };
  saveMembership(next);
}

// The account behind a subscription object: our metadata, else a row we already
// have, else a row we have by customer id.
function userForSubscription(sub: StripeObject): string {
  const meta = (sub.metadata ?? {}) as { user_id?: string };
  if (typeof meta.user_id === 'string' && meta.user_id) return meta.user_id;
  const id = String(sub.id ?? '');
  if (id) {
    const byId = membershipBySubscription(id);
    if (byId) return byId.userId;
  }
  const customer = String(sub.customer ?? '');
  if (customer) return membershipByCustomer(customer)?.userId ?? '';
  return '';
}

function userForInvoice(inv: StripeObject): string {
  const details = (inv.subscription_details ?? {}) as { metadata?: { user_id?: string } };
  const meta = (inv.metadata ?? {}) as { user_id?: string };
  if (typeof details.metadata?.user_id === 'string' && details.metadata.user_id) return details.metadata.user_id;
  if (typeof meta.user_id === 'string' && meta.user_id) return meta.user_id;
  const customer = String(inv.customer ?? '');
  return customer ? membershipByCustomer(customer)?.userId ?? '' : '';
}

// Pay out the month's credits and roll. Keyed by the invoice id, so a redelivery
// or a second event for the same invoice changes nothing.
function grantMonthly(userId: string, invoiceId: string): boolean {
  if (!userId || !invoiceId) return false;
  if (!claimBillingGrant(`invoice:${invoiceId}`, userId, PLUS_CREDITS_PER_MONTH, PLUS_ROLLS_PER_MONTH)) {
    return false;
  }
  addCredits(userId, PLUS_CREDITS_PER_MONTH);
  addRolls(userId, PLUS_ROLLS_PER_MONTH);
  const user = findUserById(userId);
  logEvent({
    event: 'plus.grant',
    actorId: userId,
    actorName: user?.username ?? '',
    detail: { invoice: invoiceId, credits: PLUS_CREDITS_PER_MONTH, rolls: PLUS_ROLLS_PER_MONTH },
  });
  return true;
}

// ── Webhook signature ───────────────────────────────────────────────────────

export function verifyStripeSignature(
  raw: Buffer,
  header: string | undefined,
  secret: string,
  now = Date.now(),
  toleranceMs = 5 * 60_000,
): boolean {
  if (!header || !secret) return false;
  let timestamp = -1;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't') timestamp = Number(v);
    else if (k === 'v1') signatures.push(v);
  }
  if (!Number.isFinite(timestamp) || timestamp <= 0 || signatures.length === 0) return false;
  if (Math.abs(now - timestamp * 1000) > toleranceMs) return false;
  const expected = Buffer.from(
    createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex'),
    'utf8',
  );
  for (const sig of signatures) {
    const given = Buffer.from(sig, 'utf8');
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}

async function handleEvent(event: { id?: string; type?: string; data?: { object?: StripeObject } }): Promise<void> {
  const type = String(event.type ?? '');
  const object = (event.data?.object ?? {}) as StripeObject;
  if (!type) return;

  if (type === 'checkout.session.completed') {
    const session = object;
    if (session.mode !== 'subscription') return;
    const userId =
      (typeof session.client_reference_id === 'string' ? session.client_reference_id : '') ||
      `${(session.metadata as { user_id?: string } | undefined)?.user_id ?? ''}`;
    const subId = typeof session.subscription === 'string' ? session.subscription : '';
    if (!userId || !subId) return;
    // The session does not carry the period end; read the subscription itself.
    const sub = await stripeGet(`/v1/subscriptions/${encodeURIComponent(subId)}`);
    applySubscription(userId, sub, typeof session.customer === 'string' ? session.customer : undefined);
    logEvent({ event: 'plus.start', actorId: userId, detail: { subscription: subId } });
    return;
  }

  if (
    type === 'customer.subscription.created' ||
    type === 'customer.subscription.updated' ||
    type === 'customer.subscription.deleted'
  ) {
    applySubscription(userForSubscription(object), object);
    return;
  }

  if (type === 'invoice.paid') {
    const userId = userForInvoice(object);
    const reason = String(object.billing_reason ?? '');
    const paid = object.paid !== false && Number(object.amount_paid ?? 0) > 0;
    // Only a real subscription charge pays out: not prorations, not a $0 promo.
    if (paid && (reason === 'subscription_create' || reason === 'subscription_cycle')) {
      grantMonthly(userId, String(object.id ?? ''));
    }
    return;
  }

  if (type === 'invoice.payment_failed') {
    const userId = userForInvoice(object);
    const m = userId ? getMembership(userId) : undefined;
    if (userId && m) saveMembership({ ...m, status: 'past_due', updatedAt: Date.now() });
  }
}

// ── Routes ──────────────────────────────────────────────────────────────────

export const subscriptionRouter = Router();

const statusJson = (userId: string, price: PriceInfo | null) => {
  const m = getMembership(userId);
  return {
    configured: plusConfigured(),
    active: isPlus(userId),
    plan: PLAN,
    status: m?.status ?? 'inactive',
    currentPeriodEnd: m?.currentPeriodEnd ?? 0,
    cancelAtPeriodEnd: m?.cancelAtPeriodEnd ?? false,
    canManage: !!m?.customerId,
    benefits: { credits: PLUS_CREDITS_PER_MONTH, rolls: PLUS_ROLLS_PER_MONTH },
    price,
  };
};

// What this account has, and what the plan costs. Guests get the price only.
subscriptionRouter.get('/subscription', async (req, res) => {
  const id = accountId(req);
  const price = await priceInfo();
  if (!id) {
    res.json({
      configured: plusConfigured(),
      active: false,
      plan: PLAN,
      status: 'guest',
      currentPeriodEnd: 0,
      cancelAtPeriodEnd: false,
      canManage: false,
      benefits: { credits: PLUS_CREDITS_PER_MONTH, rolls: PLUS_ROLLS_PER_MONTH },
      price,
    });
    return;
  }
  res.json(statusJson(id, price));
});

// Start a subscription: hand back the Stripe Checkout URL to redirect to.
subscriptionRouter.post('/subscription/checkout', async (req, res) => {
  try {
    const id = accountId(req);
    if (!id) {
      res.status(401).json({ error: 'login_required' });
      return;
    }
    if (!starts.allow(clientIp(req), Date.now())) {
      res.status(429).json({ error: 'rate_limited' });
      return;
    }
    if (!plusConfigured()) {
      res.status(503).json({ error: 'not_configured' });
      return;
    }
    if (isPlus(id)) {
      res.status(409).json({ error: 'already_subscribed' });
      return;
    }
    const user = findUserById(id);
    if (!user) {
      res.status(401).json({ error: 'login_required' });
      return;
    }
    const origin = publicOrigin(req);
    const form = new URLSearchParams();
    form.set('mode', 'subscription');
    form.set('line_items[0][price]', priceId());
    form.set('line_items[0][quantity]', '1');
    form.set('client_reference_id', id);
    form.set('metadata[user_id]', id);
    form.set('subscription_data[metadata][user_id]', id);
    form.set('allow_promotion_codes', 'true');
    form.set('success_url', `${origin}/play?plus=success`);
    form.set('cancel_url', `${origin}/play?plus=cancel`);
    // Reuse the Stripe customer so the portal and invoices stay on one record.
    const existing = getMembership(id);
    if (existing?.customerId) form.set('customer', existing.customerId);
    const session = await stripePost('/v1/checkout/sessions', form);
    const url = typeof session.url === 'string' ? session.url : '';
    if (!url) throw new Error('stripe checkout: no url');
    logEvent({ event: 'plus.checkout', actorId: id, actorName: user.username, ip: clientIp(req) });
    res.json({ url });
  } catch (err) {
    console.error('[stripe] checkout failed', err);
    res.status(502).json({ error: 'billing_unavailable' });
  }
});

// The hosted customer portal: change the card, cancel, see invoices.
subscriptionRouter.post('/subscription/portal', async (req, res) => {
  try {
    const id = accountId(req);
    if (!id) {
      res.status(401).json({ error: 'login_required' });
      return;
    }
    if (!starts.allow(clientIp(req), Date.now())) {
      res.status(429).json({ error: 'rate_limited' });
      return;
    }
    const m = getMembership(id);
    if (!plusConfigured() || !m?.customerId) {
      res.status(503).json({ error: 'not_configured' });
      return;
    }
    const form = new URLSearchParams();
    form.set('customer', m.customerId);
    form.set('return_url', `${publicOrigin(req)}/play?plus=portal`);
    const session = await stripePost('/v1/billing_portal/sessions', form);
    const url = typeof session.url === 'string' ? session.url : '';
    if (!url) throw new Error('stripe portal: no url');
    res.json({ url });
  } catch (err) {
    console.error('[stripe] portal failed', err);
    res.status(502).json({ error: 'billing_unavailable' });
  }
});

// Stripe calls this. The signature is checked against the raw body (captured by
// the JSON parser's `verify` hook in server/index.ts) before anything is read.
subscriptionRouter.post('/subscription/webhook', async (req, res) => {
  const secret = webhookSecret();
  if (!secret) {
    res.status(503).json({ error: 'not_configured' });
    return;
  }
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  const signature = req.get('stripe-signature');
  if (!raw || !verifyStripeSignature(raw, signature, secret)) {
    res.status(400).json({ error: 'bad_signature' });
    return;
  }
  let event: { id?: string; type?: string; data?: { object?: StripeObject } };
  try {
    event = JSON.parse(raw.toString('utf8')) as typeof event;
  } catch {
    res.status(400).json({ error: 'bad_request' });
    return;
  }
  // A redelivered event is acknowledged, not repeated.
  if (event.id && !markBillingEvent(event.id, String(event.type ?? ''))) {
    res.json({ received: true, duplicate: true });
    return;
  }
  try {
    await handleEvent(event);
  } catch (err) {
    // 500 asks Stripe to retry; the event row is already claimed, so a retry of
    // a half-done handler is safe (grants are keyed by invoice id).
    console.error('[stripe] webhook failed', event.type, err);
    res.status(500).json({ error: 'handler_failed' });
    return;
  }
  res.json({ received: true });
});

export type { PriceInfo, Response };
