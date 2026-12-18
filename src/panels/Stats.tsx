import { apiFetch } from '../backend';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { ModalShell, Skeleton } from '../deck';
import { rankedTier } from '../game/constants';
import type { AccountMatchAnalysis, LinedProfile } from '../app-types';
import { PanelCard, PanelState, Ring } from './parts';

// Career dashboard: level + XP up top, then a grid of KPI cards (accuracy ring,
// K/D, wins with win-rate, headshot share, best streak, ranked standing).
// Everything is derived from the same /api/profile payload as before.

function Kpi({
  label,
  value,
  sub,
  pct,
  accent,
  className = '',
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  pct?: number; // optional share bar under the number
  accent?: string;
  className?: string;
}) {
  return (
    <div
      className={`pn-card clip-deck-sm flex flex-col px-4 py-3.5 ${className}`}
      style={accent ? ({ ['--pn-accent' as string]: accent } as CSSProperties) : undefined}
    >
      <div className='deck-label'>{label}</div>
      <div className='pn-kpi-value mt-2'>{value}</div>
      {sub && <div className='font-sans mt-1.5 text-[11px] tabular-nums text-white/65'>{sub}</div>}
      {pct != null && (
        <div className='pn-kpi-bar' aria-hidden='true'>
          <span style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
        </div>
      )}
    </div>
  );
}

export function StatsModal({ onClose }: { onClose: () => void }) {
  const [profile, setProfile] = useState<LinedProfile | null>(null);
  const [analysis, setAnalysis] = useState<AccountMatchAnalysis | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setState('loading');
    // Game analysis is extra: a failure here never hides the career stats.
    apiFetch('/api/analysis')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('analysis unavailable'))))
      .then((d: { analysis?: AccountMatchAnalysis }) => {
        if (active) setAnalysis(d.analysis ?? null);
      })
      .catch(() => {
        if (active) setAnalysis(null);
      });
    apiFetch('/api/profile')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('profile unavailable'))))
      .then((d: { profile?: LinedProfile }) => {
        if (!active) return;
        setProfile(d.profile ?? null);
        setState('ready');
      })
      .catch(() => {
        if (active) setState('error');
      });
    return () => {
      active = false;
    };
  }, [nonce]);

  const stats = profile?.stats ?? null;
  const kd =
    stats && stats.totalDeaths > 0
      ? (stats.totalKills / stats.totalDeaths).toFixed(2)
      : String(stats?.totalKills ?? 0);
  const xpPct =
    profile && profile.xpForNext > 0
      ? Math.min(100, Math.round((profile.xpIntoLevel / profile.xpForNext) * 100))
      : 100;
  const winRate = stats && stats.totalGames > 0 ? Math.round((stats.totalWins / stats.totalGames) * 100) : 0;
  const hsRate = stats && stats.totalKills > 0 ? Math.round((stats.headshots / stats.totalKills) * 100) : 0;
  const acc = stats?.bestAccuracy ?? 0;
  const tier = profile?.ranked ? rankedTier(profile.ranked.rating) : null;

  return (
    <ModalShell title='Career stats' size='lg' onClose={onClose} bodyClassName='gap-3'>
      {state === 'loading' && (
        <div className='flex flex-col gap-3' aria-busy='true' aria-label='Loading profile'>
          <div className='pn-card clip-deck-sm flex items-center gap-4 p-4'>
            <Skeleton className='h-16 w-16 shrink-0' />
            <div className='min-w-0 flex-1'>
              <Skeleton className='h-3 w-24' />
              <Skeleton className='mt-3 h-2.5 w-full' />
              <Skeleton className='mt-2.5 h-2.5 w-2/5' />
            </div>
          </div>
          <div className='grid grid-cols-2 gap-3 sm:grid-cols-3'>
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className='pn-card clip-deck-sm px-4 py-3.5'>
                <Skeleton className='h-2.5 w-16' />
                <Skeleton className='mt-3 h-7 w-14' />
                <Skeleton className='mt-3 h-2 w-20' />
              </div>
            ))}
          </div>
        </div>
      )}
      {state === 'error' && (
        <PanelState
          tone='error'
          title='Couldn’t load your profile'
          hint='Stats sync from the server. Check your connection and try again.'
          action={{ label: 'Retry', onClick: () => setNonce((n) => n + 1) }}
        />
      )}
      {state === 'ready' && !profile && (
        <PanelState title='No career yet' hint='Finish a match to start tracking your stats.' />
      )}
      {state === 'ready' && profile && stats && (
        <>
          {/* Level + XP + credits — the one accented block. */}
          <div className='clip-deck-sm flex items-center gap-4 border border-cyan-400/25 bg-cyan-300/[0.05] p-4'>
            <div className='clip-deck-sm flex h-16 w-16 shrink-0 flex-col items-center justify-center border-2 border-cyan-400/60 bg-cyan-300/10'>
              <div className='font-mono text-[8px] uppercase tracking-[0.18em] text-cyan-200/70'>Level</div>
              <div className='font-display text-2xl font-bold leading-none text-cyan-100'>{profile.level}</div>
            </div>
            <div className='min-w-0 flex-1'>
              <div className='flex items-baseline justify-between gap-3 text-[11px]'>
                <span className='font-display text-[12px] font-semibold uppercase tracking-[0.12em] text-white/70'>
                  {profile.xpForNext > 0 ? `${xpPct}% to level ${profile.level + 1}` : 'Max level'}
                </span>
                <span className='shrink-0 font-semibold tabular-nums text-amber-300'>{profile.credits} ⛁</span>
              </div>
              <div className='deck-bar mt-2 h-2.5'>
                <div className='bg-gradient-to-r from-cyan-400 to-sky-300' style={{ width: `${xpPct}%` }} />
              </div>
              <div className='font-sans mt-1.5 text-[11px] tabular-nums text-white/65'>
                {profile.xpForNext > 0
                  ? `${profile.xpIntoLevel} / ${profile.xpForNext} XP · ${profile.totalXp} total`
                  : `${profile.totalXp} XP total`}
              </div>
            </div>
          </div>

          <div className='grid grid-cols-2 gap-3 sm:grid-cols-3'>
            {/* Accuracy ring spans two rows on wide layouts. */}
            <div className='pn-card clip-deck-sm flex flex-col items-center justify-center gap-2 px-4 py-4 max-sm:col-span-2 sm:row-span-2'>
              <div className='deck-label self-start'>Best accuracy</div>
              <Ring pct={acc} size={104} stroke={8}>
                <span className='pn-kpi-value text-[26px]'>{acc.toFixed(1)}</span>
                <span className='font-mono text-[10px] text-white/40'>%</span>
              </Ring>
              <div className='font-sans text-[11px] text-white/65'>best single match</div>
            </div>
            <Kpi label='Kills' value={stats.totalKills} sub={`${stats.totalDeaths} deaths`} />
            <Kpi label='K / D' value={kd} sub='lifetime ratio' accent='var(--ui-accent-soft)' />
            <Kpi
              label='Wins'
              value={stats.totalWins}
              sub={`${winRate}% of ${stats.totalGames} game${stats.totalGames === 1 ? '' : 's'}`}
              pct={winRate}
              accent='#34d399'
            />
            <Kpi
              label='Headshots'
              value={stats.headshots}
              sub={`${hsRate}% of kills`}
              pct={hsRate}
              accent='#fbbf24'
            />
            <div className='pn-card pn-streak clip-deck-sm col-span-2 flex items-center gap-4 px-4 py-3.5 sm:col-span-3'>
              <svg viewBox='0 0 24 24' width='30' height='30' aria-hidden='true' className='shrink-0 text-orange-300'>
                <path
                  d='M12 2c1 4-3 5-3 9a3 3 0 0 0 6 0c0-1-.4-2-1-3 3 1.5 5 4 5 7a7 7 0 0 1-14 0c0-6 5-7 7-13z'
                  fill='currentColor'
                  opacity='0.9'
                />
              </svg>
              <div className='min-w-0 flex-1'>
                <div className='deck-label !text-orange-200/60'>Best kill streak</div>
                <div className='pn-kpi-value mt-1.5 !text-orange-100'>{stats.bestKillStreak}</div>
              </div>
              <div className='font-sans text-right text-[11px] text-white/65'>kills without dying</div>
            </div>
          </div>

          {profile.ranked && tier && (
            <PanelCard
              title='Ranked duel'
              aside={profile.ranked.rank > 0 ? `Ladder #${profile.ranked.rank}` : 'Unranked'}
              bodyClassName='flex items-center justify-between gap-4 px-4 py-3'
            >
              <div className='flex items-baseline gap-2.5'>
                <span className='font-display text-2xl font-bold tabular-nums' style={{ color: tier.color }}>
                  {profile.ranked.rating}
                </span>
                <span className='font-display text-[12px] font-semibold uppercase tracking-[0.12em]' style={{ color: tier.color }}>
                  {tier.name}
                </span>
              </div>
              {profile.ranked.provisional && <span className='deck-chip border-amber-400/40 text-amber-300'>Provisional</span>}
            </PanelCard>
          )}

          {analysis && <MatchAnalysisCard analysis={analysis} />}
        </>
      )}
    </ModalShell>
  );
}

const MODE_LABEL: Record<string, string> = { ffa: 'FFA', tdm: 'TDM', duel: 'Duel', zombies: 'Zombies', ranked: 'Ranked' };
const RECENT_SHOWN = 8;

// Small line of the last few values (oldest left → newest right), 0..max.
function TrendLine({ values, max, color }: { values: number[]; max: number; color: string }) {
  if (values.length < 2) {
    return <div className='font-sans py-3 text-[10px] text-white/40'>Play a few more online matches to see a trend.</div>;
  }
  const w = 200;
  const h = 48;
  const pt = (v: number, i: number): [number, number] => [
    (i / (values.length - 1)) * w,
    h - Math.max(0, Math.min(1, v / max)) * (h - 4) - 2,
  ];
  const pts = values.map((v, i) => pt(v, i));
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className='mt-1 h-12 w-full' role='img' aria-label={`Trend: ${values.join(', ')}`}>
      <polyline
        points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}
        fill='none'
        stroke={color}
        strokeWidth='2'
        strokeLinejoin='round'
        strokeLinecap='round'
      />
      {pts.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r='2.4' fill={color} />
      ))}
    </svg>
  );
}

// Account game analysis: short trends and the newest online matches with their
// 0-100 rating (see server/match-analysis.ts).
function MatchAnalysisCard({ analysis }: { analysis: AccountMatchAnalysis }) {
  const s = analysis.summary;
  const recent = analysis.matches.slice(0, RECENT_SHOWN);
  if (s.games === 0) {
    return (
      <PanelCard title='Game analysis' aside='online matches' bodyClassName='px-4 py-3'>
        <div className='font-sans text-[11px] text-white/60'>
          Play online matches while signed in to build your analysis. Offline practice matches do not count.
        </div>
      </PanelCard>
    );
  }
  return (
    <PanelCard
      title='Game analysis'
      aside={`${s.games} recent online match${s.games === 1 ? '' : 'es'}`}
      bodyClassName='flex flex-col gap-3 px-4 py-3.5'
    >
      <div className='grid grid-cols-2 gap-3 sm:grid-cols-3'>
        <Kpi label='Form' value={s.formRating.toFixed(0)} sub='rating · last 10 avg' pct={s.formRating} accent='var(--ui-accent-soft)' />
        <Kpi label='Best rating' value={s.bestRating} sub={`average ${s.avgRating.toFixed(0)}`} accent='#fbbf24' />
        <Kpi label='K / D' value={s.avgKd.toFixed(2)} sub={`${s.avgKills.toFixed(1)} kills per match`} />
        <Kpi label='Accuracy' value={`${s.avgAccuracyPct.toFixed(0)}%`} sub='per-match average' pct={s.avgAccuracyPct} accent='#34d399' />
        <Kpi label='Headshots' value={`${s.avgHeadshotPct.toFixed(0)}%`} sub='share of kills' pct={s.avgHeadshotPct} accent='#fb923c' />
        <Kpi label='Win rate' value={`${s.winRatePct.toFixed(0)}%`} sub={`${s.games} match${s.games === 1 ? '' : 'es'}`} pct={s.winRatePct} accent='#34d399' />
      </div>

      <div className='grid gap-3 sm:grid-cols-2'>
        <div>
          <div className='deck-label'>Rating trend</div>
          <TrendLine values={s.ratingTrend} max={100} color='#5ce1ff' />
        </div>
        <div>
          <div className='deck-label'>Accuracy trend</div>
          <TrendLine values={s.accuracyTrend} max={100} color='#fbbf24' />
        </div>
      </div>

      <div className='overflow-x-auto'>
        <table className='w-full border-collapse font-mono text-[11px] tabular-nums'>
          <thead>
            <tr className='text-[9px] uppercase tracking-[0.12em] text-white/40'>
              <th className='px-1.5 py-1 text-left font-normal'>Date</th>
              <th className='px-1.5 py-1 text-left font-normal'>Mode</th>
              <th className='px-1.5 py-1 text-left font-normal'>Result</th>
              <th className='px-1.5 py-1 text-right font-normal'>K / D</th>
              <th className='px-1.5 py-1 text-right font-normal'>Acc</th>
              <th className='px-1.5 py-1 text-right font-normal'>HS</th>
              <th className='px-1.5 py-1 text-right font-normal'>Streak</th>
              <th className='px-1.5 py-1 text-right font-normal'>Rating</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((m) => (
              <tr key={m.id} className='border-t border-white/[0.06] text-white/75'>
                <td className='whitespace-nowrap px-1.5 py-1.5'>
                  {new Date(m.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                </td>
                <td className='px-1.5 py-1.5 text-white/55'>{MODE_LABEL[m.mode] ?? (m.mode ? m.mode.toUpperCase() : '—')}</td>
                <td className={`px-1.5 py-1.5 ${m.won ? 'text-emerald-300' : 'text-rose-300'}`}>{m.won ? 'Win' : 'Loss'}</td>
                <td className='px-1.5 py-1.5 text-right'>
                  {m.kills}/{m.deaths}
                </td>
                <td className='px-1.5 py-1.5 text-right'>{m.accuracyPct.toFixed(0)}%</td>
                <td className='px-1.5 py-1.5 text-right'>{m.kills > 0 ? `${m.headshotPct.toFixed(0)}%` : '—'}</td>
                <td className='px-1.5 py-1.5 text-right'>{m.bestStreak}</td>
                <td className='px-1.5 py-1.5 text-right font-semibold text-cyan-100'>{m.rating}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className='font-sans text-[10px] leading-relaxed text-white/45'>
        Rating (0–100) mixes K/D, accuracy, headshot share and result. It comes from server-recorded online matches only.
      </div>
    </PanelCard>
  );
}
