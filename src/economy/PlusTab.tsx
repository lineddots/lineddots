import { useEffect, useState } from 'react';
import { apiFetch } from '../backend';

// Lined Plus: the membership tab in the Locker. Paid with the game's own credits
// — 1,000 for 30 days — and renewed from the same balance. The server owns the
// charge and the period (server/subscription.ts); this only reads the status and
// asks for the change.

type PlusStatus = {
  active: boolean;
  plan: string;
  status: string;
  currentPeriodEnd: number;
  daysLeft: number;
  autoRenew: boolean;
  cost: number;
  days: number;
  rolls: number;
  balance: number;
};

const MESSAGES: Record<string, string> = {
  login_required: 'Log in first.',
  insufficient: 'Not enough credits for another period.',
  not_member: 'You are not a member right now.',
  rate_limited: 'Too many attempts. Wait a minute.',
  network: 'Network error. Check your connection and try again.',
};

const creditText = (n: number): string => n.toLocaleString();

const dateLabel = (ts: number): string =>
  ts
    ? new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    : '';

async function act(path: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: '{}',
    });
    if (r.ok) return { ok: true };
    const d = (await r.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: d.error ?? `http_${r.status}` };
  } catch {
    return { ok: false, error: 'network' };
  }
}

export function PlusTab({ loggedIn }: { loggedIn: boolean }) {
  const [status, setStatus] = useState<PlusStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const r = await apiFetch('/api/subscription', { credentials: 'same-origin' });
      if (r.ok) setStatus((await r.json()) as PlusStatus);
    } catch {
      /* the tab shows its loading state */
    }
  };

  useEffect(() => {
    let live = true;
    void apiFetch('/api/subscription', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PlusStatus | null) => {
        if (live && d) setStatus(d);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const run = async (path: string) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    const r = await act(path);
    if (r.ok) await load();
    else setErr(MESSAGES[r.error ?? ''] ?? 'That did not work. Try again.');
    setBusy(false);
  };

  if (!status) {
    return (
      <div className='mx-auto flex w-full max-w-[720px] flex-col gap-4 p-6' aria-busy='true'>
        <div className='h-8 w-48 animate-pulse bg-white/10' />
        <div className='h-40 w-full animate-pulse bg-white/[0.06]' />
      </div>
    );
  }

  const short = Math.max(0, status.cost - status.balance);
  const button =
    'clip-deck-sm border px-3 py-2 font-display text-[12px] font-semibold uppercase tracking-[0.08em] transition disabled:opacity-45';
  const gold = 'border-amber-300/50 bg-amber-400/15 text-amber-100 hover:border-amber-200 hover:bg-amber-400/25';
  const plain =
    'border-white/15 bg-black/40 text-white/75 hover:border-cyan-300/60 hover:text-cyan-100';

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
          A membership bought with credits, not money. Cosmetics only — never aim, movement or damage.
        </p>
      </header>

      <div className='flex flex-col gap-4 border border-white/10 bg-black/30 p-5'>
        <div className='flex flex-wrap items-start justify-between gap-4'>
          <div className='flex flex-col gap-1'>
            <div className='deck-label'>What you get</div>
            <ul className='mt-1 flex flex-col gap-1.5 font-sans text-[13px] text-white/80'>
              <li>
                <span className='text-amber-200'>{status.rolls} free case rolls</span> every {status.days}
                -day period
              </li>
              <li>
                Free rolls and your daily free case open the{' '}
                <span className='text-amber-200'>Vault Case</span> too, not just the standard cases
              </li>
              <li>A gold Plus badge next to your name</li>
              <li>Renews by itself from your credits while this is on</li>
            </ul>
          </div>
          <div className='shrink-0 text-right'>
            <div className='font-display text-xl font-semibold text-white'>
              {creditText(status.cost)} credits
            </div>
            <div className='font-mono text-[10px] uppercase tracking-[0.14em] text-white/40'>
              per {status.days} days
            </div>
          </div>
        </div>

        {status.active ? (
          <div className='flex flex-col gap-3 border-t border-white/10 pt-4'>
            <p className='font-sans text-[13px] text-white/75'>
              {status.autoRenew
                ? `Renews on ${dateLabel(status.currentPeriodEnd)} for ${creditText(status.cost)} credits.`
                : `Ends on ${dateLabel(status.currentPeriodEnd)}. It will not renew.`}{' '}
              <span className='text-white/45'>
                {status.daysLeft} {status.daysLeft === 1 ? 'day' : 'days'} left.
              </span>
            </p>
            <div className='flex flex-wrap items-center gap-2'>
              <button
                type='button'
                disabled={busy || status.balance < status.cost}
                onClick={() => void run('/api/subscription/subscribe')}
                className={`${button} ${gold}`}
                title={short ? `You need ${creditText(short)} more credits` : undefined}
              >
                {busy ? 'Working…' : `Add ${status.days} days — ${creditText(status.cost)} credits`}
              </button>
              {status.autoRenew ? (
                <button
                  type='button'
                  disabled={busy}
                  onClick={() => void run('/api/subscription/cancel')}
                  className={`${button} ${plain}`}
                >
                  Cancel renewal
                </button>
              ) : (
                <button
                  type='button'
                  disabled={busy}
                  onClick={() => void run('/api/subscription/resume')}
                  className={`${button} ${plain}`}
                >
                  Resume renewal
                </button>
              )}
            </div>
            <p className='font-sans text-[11px] text-white/45'>
              You have {creditText(status.balance)} credits.
              {short > 0 && ` ${creditText(short)} short of another period.`}
            </p>
          </div>
        ) : !loggedIn ? (
          <p className='border-t border-white/10 pt-4 font-sans text-[13px] text-white/55'>
            Log in to join. The badge, the rolls and the renewal all live on that account.
          </p>
        ) : (
          <div className='flex flex-col gap-2 border-t border-white/10 pt-4'>
            <button
              type='button'
              disabled={busy || status.balance < status.cost}
              onClick={() => void run('/api/subscription/subscribe')}
              className={`${button} ${gold} w-full py-2.5 text-[13px]`}
            >
              {busy ? 'Working…' : `Join Lined Plus — ${creditText(status.cost)} credits`}
            </button>
            <p className='font-sans text-[11px] leading-relaxed text-white/45'>
              You have {creditText(status.balance)} credits.
              {short > 0
                ? ` You need ${creditText(short)} more. Play matches and finish the Career Road to earn them.`
                : ' The credits are taken from your balance once.'}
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

      <p className='font-sans text-[11px] leading-relaxed text-white/35'>
        If your balance cannot cover a renewal, the membership ends when the period ends — credits never go
        negative. Cancel any time; the days you paid for stay.
      </p>
    </div>
  );
}
