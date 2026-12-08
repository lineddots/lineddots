// Admin → Edge: the origin-side traffic switch and the cache policy it serves.
// Under-attack mode lives in server/attack-mode.ts (every page load must solve a
// proof-of-work); the policy table is read straight from server/cdn.ts so this
// screen cannot drift from what the origin actually sends.
import { useEffect, useState } from 'react';
import { getJSON, postJSON } from './api';
import { Banner, Field, Plate, Seg, type Msg } from './ui';
import { ago, fmtDur } from './format';

type AttackState = {
  enabled: boolean;
  since: number;
  until: number;
  reason: string;
  remainingMs: number;
  powBits: number;
  auto: boolean;
  autoEnabled: boolean;
  autoTotalRpm: number;
  autoPerIpRpm: number;
  autoCalmSeconds: number;
  pageRpm: number;
  busiestIpRpm: number;
};

type CacheRow = { name: string; label: string; browser: string; edge: string };

type Duration = '0' | '15' | '60' | '240';
const DURATION_LABEL: Record<Duration, string> = {
  '0': 'until you turn it off',
  '15': '15 minutes',
  '60': '1 hour',
  '240': '4 hours',
};

export function EdgeTab() {
  const [state, setState] = useState<AttackState | null>(null);
  const [cache, setCache] = useState<CacheRow[]>([]);
  const [loadErr, setLoadErr] = useState('');
  const [reload, setReload] = useState(0);
  const [minutes, setMinutes] = useState<Duration>('0');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    void getJSON<{ attackMode: AttackState }>('/api/admin/edge/attack-mode').then((r) => {
      if (!live) return;
      if (r.ok) {
        setState(r.data.attackMode);
        setLoadErr('');
      } else setLoadErr(r.message);
    });
    void getJSON<{ cache: CacheRow[] }>('/api/admin/edge/cache').then((r) => {
      if (live && r.ok) setCache(r.data.cache);
    });
    return () => {
      live = false;
    };
  }, [reload]);

  const on = !!state?.enabled;
  const until = state?.until ?? 0;
  useEffect(() => {
    if (!on || !until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on, until]);

  const apply = async (enabled: boolean) => {
    setBusy(true);
    setMsg(null);
    const r = await postJSON<{ ok: boolean; attackMode: AttackState }>('/api/admin/edge/attack-mode', {
      enabled,
      minutes: enabled ? Number(minutes) : 0,
      reason: reason.trim(),
    });
    setBusy(false);
    setConfirming(false);
    if (!r) {
      setMsg({ tone: 'err', text: 'The server did not accept that change. Sign in again and retry.' });
      return;
    }
    setState(r.attackMode);
    setNow(Date.now());
    setMsg(
      enabled
        ? { tone: 'warn', text: 'Under-attack mode is on — new page loads now get the challenge.' }
        : { tone: 'ok', text: 'Under-attack mode is off — pages serve normally again.' },
    );
    setReload((n) => n + 1);
  };

  const remaining = until ? Math.max(0, until - now) : 0;

  return (
    <div className='flex flex-col gap-5'>
      {loadErr && <Banner msg={{ tone: 'err', text: loadErr }} />}
      <Banner msg={msg} onClose={() => setMsg(null)} />

      <Plate
        title='Under-attack mode'
        sub='Challenges every page load at the origin. The API and the game socket are never gated.'
        right={
          <span className='flex items-center gap-2 text-[12px] uppercase tracking-[0.08em]'>
            <span className='adm-pulse' data-off={on ? undefined : ''} aria-hidden />
            <span style={{ color: on ? 'var(--adm-warn)' : 'var(--adm-ink-3)' }}>
              {on ? (state?.auto ? 'On · auto' : 'On') : 'Off'}
            </span>
          </span>
        }
      >
        {!state ? (
          <div className='text-[13px] text-[var(--adm-ink-3)]'>Loading…</div>
        ) : (
          <div className='flex flex-col gap-5'>
            <div className='grid gap-4 sm:grid-cols-3'>
              <div className='flex flex-col gap-1'>
                <span className='adm-section-label'>Since</span>
                <span className='text-[14px] text-[var(--adm-ink)]'>{on && state.since ? ago(state.since) : '—'}</span>
              </div>
              <div className='flex flex-col gap-1'>
                <span className='adm-section-label'>Auto-off</span>
                <span className='text-[14px] text-[var(--adm-ink)]'>
                  {on ? (until ? `${fmtDur(remaining)} left` : 'until turned off') : '—'}
                </span>
              </div>
              <div className='flex flex-col gap-1'>
                <span className='adm-section-label'>Challenge</span>
                <span className='text-[14px] text-[var(--adm-ink)]'>{state.powBits} zero bits · 30 min pass</span>
              </div>
            </div>
            <p className='text-[13px] text-[var(--adm-ink-2)]'>
              Detection:{' '}
              {state.autoEnabled ? (
                <>
                  <span className='text-[var(--adm-ink)]'>automatic</span> — {state.pageRpm} page requests/min now, busiest
                  address {state.busiestIpRpm}/min; arms at {state.autoTotalRpm}/min overall or {state.autoPerIpRpm}/min from
                  one address, and lifts itself after {Math.round(state.autoCalmSeconds / 60)} min of calm.
                </>
              ) : (
                <span className='text-[var(--adm-ink)]'>off — automatic detection is disabled by ATTACK_AUTO=0.</span>
              )}
            </p>
            {state.reason && (
              <p className='text-[13px] text-[var(--adm-ink-2)]'>
                Reason: <span className='text-[var(--adm-ink)]'>{state.reason}</span>
              </p>
            )}

            {on ? (
              <div className='flex flex-wrap items-center gap-3 border-t border-[var(--adm-line)] pt-4'>
                <button type='button' className='adm-btn warn' disabled={busy} onClick={() => void apply(false)} data-action='attack-off'>
                  {busy ? 'Turning off…' : 'Turn off now'}
                </button>
                <span className='text-[12px] text-[var(--adm-ink-3)]'>
                  Visitors who already passed keep their 30-minute pass; everyone else is served normally at once. Turning
                  it off by hand also stands the automatic detector down for ten minutes.
                </span>
              </div>
            ) : confirming ? (
              <div
                className='flex flex-col gap-3 border border-[rgba(245,181,69,0.5)] bg-[rgba(245,181,69,0.07)] p-4'
                role='alertdialog'
                aria-label='Confirm under-attack mode'
                data-confirm-attack
              >
                <div className='font-display text-[16px] font-semibold uppercase tracking-[0.08em] text-[var(--adm-warn)]'>
                  Challenge every page load?
                </div>
                <ul className='list-disc pl-5 text-[13px] leading-relaxed text-[var(--adm-ink-2)]'>
                  <li>
                    For {DURATION_LABEL[minutes]}, a page request gets a 503 “checking your browser” page until it solves a
                    short proof-of-work.
                  </li>
                  <li>Visitors who pass get a signed, IP-bound 30-minute pass. The API and /ws/lined are not gated.</li>
                  <li>Players already in a match keep playing; a reload or a reconnect passes the check once.</li>
                  <li>The toggle is audit-logged and auto-off bounds a forgotten switch.</li>
                </ul>
                <div className='flex flex-wrap gap-2'>
                  <button type='button' className='adm-btn warn' disabled={busy} onClick={() => void apply(true)} data-action='attack-confirm'>
                    {busy ? 'Turning on…' : 'Yes, turn it on'}
                  </button>
                  <button type='button' className='adm-btn' onClick={() => setConfirming(false)} disabled={busy}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className='flex flex-col gap-4 border-t border-[var(--adm-line)] pt-4'>
                <div className='sm:max-w-lg'>
                  <Field label='Auto-off' hint='a forgotten switch turns itself off'>
                    <Seg<Duration>
                      label='Auto-off'
                      value={minutes}
                      onChange={setMinutes}
                      options={[
                        { id: '0', label: 'Until I turn it off' },
                        { id: '15', label: '15 min' },
                        { id: '60', label: '1 hour' },
                        { id: '240', label: '4 hours' },
                      ]}
                    />
                  </Field>
                </div>
                <Field label='Reason' hint='optional · goes in the audit log'>
                  <input
                    className='adm-input text-[14px]'
                    maxLength={200}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder='Bot flood on the leaderboard pages'
                    data-field='attack-reason'
                  />
                </Field>
                <div className='flex flex-wrap items-center gap-3'>
                  <button type='button' className='adm-btn warn' disabled={busy} onClick={() => setConfirming(true)} data-action='attack-on'>
                    Turn on under-attack mode…
                  </button>
                  <span className='text-[12px] text-[var(--adm-ink-3)]'>
                    Cloudflare’s own “I’m Under Attack” is the first line; this keeps the origin’s pages costly too.
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </Plate>

      <Plate
        title='CDN cache policy'
        sub='What the origin tells the edge. Pages are deliberately browser-only, so a cached copy can never skip the gate.'
        flush
      >
        {cache.length === 0 ? (
          <div className='px-5 py-4 text-[13px] text-[var(--adm-ink-3)]'>Loading…</div>
        ) : (
          <table className='adm-table'>
            <thead>
              <tr>
                <th>Response</th>
                <th>Browser (Cache-Control)</th>
                <th>CDN edge (CDN-Cache-Control)</th>
              </tr>
            </thead>
            <tbody>
              {cache.map((row) => (
                <tr key={row.name}>
                  <td className='strong'>{row.label}</td>
                  <td>
                    <code className='text-[12px] text-[var(--adm-ink-2)]'>{row.browser}</code>
                  </td>
                  <td>
                    <code className='text-[12px] text-[var(--adm-ink-2)]'>{row.edge}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Plate>
    </div>
  );
}
