import { useEffect, useState } from 'react';
import { apiFetch } from '../backend';

// Lined Plus: the paid membership tab in the Locker. Stripe hosts the payment
// page, so this only shows the plan, the status and two buttons — subscribe, or
// open the Stripe portal to change the card or cancel. The benefits themselves
// are granted server-side (1,500 credits + one free case roll each paid month).

export type SubscriptionPrice = {
  amount: number;
  currency: string;
  interval: string;
  intervalCount: number;
};

export type SubscriptionStatus = {
  configured: boolean;
  active: boolean;
  plan: string;
  status: string;
  currentPeriodEnd: number;
  cancelAtPeriodEnd: boolean;
  canManage: boolean;
  benefits: { credits: number; rolls: number };
  price: SubscriptionPrice | null;
};

const money = (amount: number, currency: string): string => {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: amount % 100 === 0 ? 0 : 2,
    }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
};

const perLabel = (p: SubscriptionPrice): string => {
  const unit =
    p.interval === 'year' ? 'year' : p.interval === 'week' ? 'week' : p.interval === 'day' ? 'day' : 'month';
  return p.intervalCount > 1 ? `every ${p.intervalCount} ${unit}s` : `per ${unit}`;
};

const dateLabel = (ts: number): string =>
  ts
    ? new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    : '';

const MESSAGES: Record<string, string> = {
  login_required: 'Log in first.',
  not_configured: 'Subscriptions are not open yet.',
  already_subscribed: 'You are already a member.',
  rate_limited: 'Too many attempts. Wait a minute.',
  billing_unavailable: 'The payment page is not reachable right now. Try again.',
  network: 'Network error. Check your connection and try again.',
};

async function post(path: string): Promise<{ url?: string; error?: string }> {
  try {
    const r = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: '{}',
    });
    const d = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
    if (r.ok) return { url: d.url };
    return { error: d.error ?? `http_${r.status}` };
  } catch {
    return { error: 'network' };
  }
}

export function PlusTab({ loggedIn }: { loggedIn: boolean }) {
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<'checkout' | 'portal' | null>(null);

  useEffect(() => {
    let live = true;
    void apiFetch('/api/subscription', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: SubscriptionStatus | null) => {
        if (live && d) setStatus(d);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const go = async (which: 'checkout' | 'portal') => {
    if (busy) return;
    setBusy(which);
    setErr(null);
    const r = await post(`/api/subscription/${which}`);
    if (r.url) {
      window.location.assign(r.url);
      return;
    }
    setBusy(null);
    setErr(MESSAGES[r.error ?? ''] ?? 'That did not work. Try again.');
  };

  const benefits = status?.benefits ?? { credits: 1500, rolls: 1 };
  const price = status?.price ?? null;
  const priceText = price ? `${money(price.amount, price.currency)} ${perLabel(price)}` : 'Monthly';

  if (!status) {
    return (
      <div className='mx-auto flex w-full max-w-[720px] flex-col gap-4 p-6' aria-busy='true'>
        <div className='h-8 w-48 animate-pulse bg-white/10' />
        <div className='h-40 w-full animate-pulse bg-white/[0.06]' />
      </div>
    );
  }

  return (
    <div className='mx-auto flex w-full max-w-[720px] flex-col gap-5 p-4 sm:p-6'>
      <header className='flex flex-col gap-2'>
        <div className='flex items-center gap-3'>
          <h2 className='font-display text-2xl font-semibold uppercase tracking-[0.08em] text-white'>
            Lined <span className='text-amber-300'>Plus</span>
          </h2>
          {status.active && (
            <span className='border border-amber-300/40 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-amber-200'>
              Member
            </span>
          )}
        </div>
        <p className='font-sans text-[13px] leading-relaxed text-white/60'>
          A monthly membership. Cosmetics and credits only — never aim, movement or damage.
        </p>
      </header>

      <div className='flex flex-col gap-4 border border-white/10 bg-black/30 p-5'>
        <div className='flex items-start justify-between gap-4'>
          <div className='flex flex-col gap-1'>
            <div className='deck-label'>What you get</div>
            <ul className='mt-1 flex flex-col gap-1.5 font-sans text-[13px] text-white/80'>
              <li>
                <span className='text-amber-200'>{benefits.credits.toLocaleString()} credits</span> every paid
                month
              </li>
              <li>
                <span className='text-amber-200'>{benefits.rolls}</span> extra case roll every paid month
              </li>
              <li>A gold Plus badge next to your name</li>
              <li>Keeps the server free to run — no pay-to-win</li>
            </ul>
          </div>
          <div className='shrink-0 text-right'>
            <div className='font-display text-xl font-semibold text-white'>{priceText}</div>
            <div className='font-mono text-[10px] uppercase tracking-[0.14em] text-white/40'>Cancel anytime</div>
          </div>
        </div>

        {status.active ? (
          <div className='flex flex-col gap-3 border-t border-white/10 pt-4'>
            <p className='font-sans text-[13px] text-white/70'>
              {status.cancelAtPeriodEnd
                ? `Your membership ends on ${dateLabel(status.currentPeriodEnd)}.`
                : `Renews on ${dateLabel(status.currentPeriodEnd)}.`}
            </p>
            {status.canManage && (
              <div>
                <button
                  type='button'
                  disabled={!!busy}
                  onClick={() => void go('portal')}
                  className='clip-deck-sm border border-white/15 bg-black/40 px-3 py-2 font-display text-[12px] font-semibold uppercase tracking-[0.08em] text-white/75 transition hover:border-cyan-300/60 hover:text-cyan-100 disabled:opacity-50'
                >
                  {busy === 'portal' ? 'Opening…' : 'Manage or cancel'}
                </button>
              </div>
            )}
          </div>
        ) : !status.configured ? (
          <p className='border-t border-white/10 pt-4 font-sans text-[13px] text-white/55'>
            Subscriptions are not open yet. Check back soon.
          </p>
        ) : !loggedIn ? (
          <p className='border-t border-white/10 pt-4 font-sans text-[13px] text-white/55'>
            Log in to join Lined Plus. The badge and the monthly credits go on that account.
          </p>
        ) : (
          <div className='border-t border-white/10 pt-4'>
            <button
              type='button'
              disabled={!!busy}
              onClick={() => void go('checkout')}
              className='clip-deck-sm w-full border border-amber-300/50 bg-amber-400/15 px-4 py-2.5 font-display text-[13px] font-semibold uppercase tracking-[0.08em] text-amber-100 transition hover:border-amber-200 hover:bg-amber-400/25 disabled:opacity-50'
            >
              {busy === 'checkout' ? 'Opening the payment page…' : `Join Lined Plus — ${priceText}`}
            </button>
            <p className='mt-2 font-sans text-[11px] leading-relaxed text-white/40'>
              You pay on Stripe’s secure page. Cards, Apple Pay and Google Pay. No card details reach this
              server.
            </p>
          </div>
        )}

        {err && (
          <div
            role='alert'
            className='clip-deck-sm border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200'
          >
            {err}
          </div>
        )}
      </div>
    </div>
  );
}
