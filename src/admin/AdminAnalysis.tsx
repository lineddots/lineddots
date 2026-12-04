// Player analysis: pick an account and see the server's cheat-suspicion profile
// for it (server/player-analysis.ts via GET /api/admin/metrics/player-analysis).
// Aim, K/D, headshot share, recent form, ranked Elo and the anti-cheat
// detections this server raised become weighted findings plus a 0-100 score.
// Every signal is a heuristic: the score ranks who is worth watching.
import { useEffect, useRef, useState } from 'react';
import { getJSON, searchPlayers, type AdminPlayer, type Load } from './api';
import { ago, fmt, shortDate } from './format';
import { MODE_LABEL } from './palette';
import { PlayerPicker } from './PlayerPicker';
import { Empty, ErrorState, Loading, Plate, StatTile } from './ui';

type Severity = 'info' | 'low' | 'medium' | 'high';

type Finding = { id: string; severity: Severity; label: string; detail: string; weight: number };
type AnalysisMatch = {
  id: number;
  ts: number;
  mode: string | null;
  kills: number;
  deaths: number;
  headshots: number;
  accuracy: number;
  won: boolean;
  offline: boolean;
  durationMs: number | null;
};
type Detection = {
  id: number;
  ts: number;
  kind: string;
  roomName: string | null;
  mapId: string | null;
  mode: string | null;
  detail: string;
};

type Analysis = {
  player: AdminPlayer;
  elo: number;
  career: {
    games: number;
    kills: number;
    deaths: number;
    wins: number;
    kd: number;
    headshots: number;
    headshotRate: number;
    shotsFired: number;
    shotsHit: number;
    accuracy: number;
    bestAccuracy: number;
    bestStreak: number;
    firstSeen: number;
    lastSeen: number;
  };
  sample: {
    matches: number;
    onlineMatches: number;
    kills: number;
    deaths: number;
    kd: number;
    accuracy: number;
    headshotRate: number;
    winRate: number;
    recentAccuracy: number;
  };
  population: { tracked: number; avgAccuracy: number; p95Accuracy: number; accuracyRank: number | null };
  detections: {
    total: number;
    counts: Record<string, number>;
    firstTs: number | null;
    lastTs: number | null;
    lines: Detection[];
  };
  matches: AnalysisMatch[];
  findings: Finding[];
  score: number;
  verdict: 'clean' | 'watch' | 'investigate' | 'act';
  generatedAt: number;
};

const VERDICT: Record<Analysis['verdict'], { label: string; color: string; note: string }> = {
  clean: { label: 'Clean', color: 'var(--adm-good)', note: 'Nothing stands out in the evidence here.' },
  watch: { label: 'Watch', color: 'var(--adm-warn)', note: 'Some signals are elevated — keep an eye on them.' },
  investigate: { label: 'Investigate', color: 'var(--adm-warn)', note: 'Several signals stack up. Review the matches and detections.' },
  act: { label: 'Act', color: 'var(--adm-bad)', note: 'Heavy evidence — review now; the server has dropped inputs on this account.' },
};

const SEV: Record<Severity, { label: string; color: string }> = {
  high: { label: 'High', color: 'var(--adm-bad)' },
  medium: { label: 'Medium', color: 'var(--adm-warn)' },
  low: { label: 'Low', color: 'var(--adm-ink-2)' },
  info: { label: 'Info', color: 'var(--adm-ink-3)' },
};

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

export function AnalysisTab({
  initialPlayer,
  onBan,
}: {
  initialPlayer?: string;
  onBan?: (name: string) => void;
}) {
  const [player, setPlayer] = useState<AdminPlayer | null>(null);
  // Keyed by account id so switching players shows Loading instead of the previous
  // profile, without a synchronous setState in the effect.
  const [res, setRes] = useState<{ id: string; load: Load<Analysis> } | null>(null);
  const seq = useRef(0);

  // Deep link (#analysis/<name>): resolve the hash to an account once.
  useEffect(() => {
    if (!initialPlayer) return;
    let alive = true;
    void searchPlayers(initialPlayer, 10).then((r) => {
      if (!alive || !r.ok) return;
      const want = initialPlayer.toLowerCase();
      const hit = r.players.find((p) => p.userName.toLowerCase() === want) ?? r.players[0];
      if (hit) setPlayer(hit);
    });
    return () => {
      alive = false;
    };
  }, [initialPlayer]);

  useEffect(() => {
    if (!player) return;
    const id = player.id;
    const n = ++seq.current;
    void getJSON<{ analysis: Analysis }>(
      `/api/admin/metrics/player-analysis?player=${encodeURIComponent(id)}`,
    ).then((r) => {
      if (n !== seq.current) return;
      setRes({
        id,
        load: r.ok ? { state: 'ok', data: r.data.analysis } : { state: 'error', message: r.message },
      });
    });
  }, [player]);

  const load: Load<Analysis> | null = !player
    ? null
    : res && res.id === player.id
      ? res.load
      : { state: 'loading' };
  const a = load?.state === 'ok' ? load.data : null;
  const verdict = a ? VERDICT[a.verdict] : null;

  return (
    <div className='grid gap-3'>
      <Plate
        title='Player analysis'
        sub='Pick an account to profile its aim, kill rate, recent form and every anti-cheat guard trip on this server.'
        right={
          a?.player.banned ? (
            <span className='adm-chip' aria-pressed>
              Banned
            </span>
          ) : undefined
        }
      >
        <div className='grid gap-3 sm:grid-cols-[minmax(0,360px)_1fr] sm:items-center'>
          <PlayerPicker value={player} onChange={setPlayer} label='Player to analyse' />
          <p className='text-[12px] leading-relaxed text-[var(--adm-ink-3)]'>
            The score is a triage heuristic, not proof: a strong player clears the accuracy and K/D thresholds, and a
            modified client that never trips a guard still scores low. The anti-cheat detections are the hard signals —
            those inputs were dropped by the server.
          </p>
        </div>
      </Plate>

      {!player ? (
        <Empty title='No player selected.'>Search for an account above to build its analysis.</Empty>
      ) : load?.state === 'error' ? (
        <ErrorState message={load.message} />
      ) : !a ? (
        <div className='px-4 pb-4'>
          <Loading rows={5} label='Building analysis' />
        </div>
      ) : (
        <>
          <section className='adm-plate' aria-label='Verdict'>
            <div className='adm-plate-body grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]'>
              <div className='flex flex-col gap-2'>
                <div className='flex items-baseline gap-2'>
                  <span className='text-[28px] font-semibold leading-none' style={{ color: verdict?.color }}>
                    {a.score}
                  </span>
                  <span className='text-[12px] text-[var(--adm-ink-3)]'>/ 100 suspicion</span>
                  <span
                    className='ml-auto rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide'
                    style={{ color: verdict?.color, borderColor: verdict?.color }}
                  >
                    {verdict?.label}
                  </span>
                </div>
                <div
                  className='h-1.5 w-full overflow-hidden rounded-full bg-[var(--adm-line)]'
                  role='img'
                  aria-label={`Suspicion score ${a.score} of 100`}
                >
                  <div className='h-full rounded-full' style={{ width: `${a.score}%`, background: verdict?.color }} />
                </div>
                <div className='text-[12px] text-[var(--adm-ink-2)]'>{verdict?.note}</div>
                <div className='mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--adm-ink-3)]'>
                  <span className='text-[var(--adm-ink)]'>
                    <strong>{a.player.userName}</strong>
                  </span>
                  {a.player.admin && <span>staff</span>}
                  {a.player.verified && <span>verified</span>}
                  <span>joined {shortDate(a.career.firstSeen)}</span>
                  <span>last seen {ago(a.career.lastSeen)}</span>
                  <span>Elo {fmt(Math.round(a.elo))}</span>
                  {onBan && !a.player.banned && (
                    <button type='button' className='adm-btn sm ml-auto' onClick={() => onBan(a.player.userName)}>
                      Open in Bans
                    </button>
                  )}
                </div>
              </div>
              <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
                <StatTile
                  label='Lifetime accuracy'
                  value={a.career.shotsFired > 0 ? pct(a.career.accuracy) : '—'}
                  sub={
                    a.population.accuracyRank !== null
                      ? `${a.population.accuracyRank}th pct · ${fmt(a.career.shotsFired)} shots`
                      : `${fmt(a.career.shotsFired)} shots`
                  }
                />
                <StatTile label='K/D' value={a.career.kd.toFixed(2)} sub={`${fmt(a.career.kills)} kills`} />
                <StatTile
                  label='Headshot share'
                  value={a.career.kills > 0 ? pct(a.career.headshotRate) : '—'}
                  sub={`${fmt(a.career.headshots)} headshots`}
                />
                <StatTile label='Recorded games' value={fmt(a.career.games)} sub={`${fmt(a.career.wins)} wins`} />
              </div>
            </div>
          </section>

          <Plate
            title='Findings'
            sub={`Weighted signals from ${a.sample.matches} recorded match(es), lifetime stats and guard trips · generated ${ago(a.generatedAt)}`}
            flush
          >
            <ul className='divide-y divide-[var(--adm-line)]'>
              {a.findings.map((f) => (
                <li key={f.id} className='flex items-start gap-3 px-4 py-2.5' data-finding={f.id}>
                  <span
                    className='mt-0.5 w-[62px] shrink-0 rounded-full border px-2 py-0.5 text-center text-[10px] font-semibold uppercase tracking-wide'
                    style={{ color: SEV[f.severity].color, borderColor: SEV[f.severity].color }}
                  >
                    {SEV[f.severity].label}
                  </span>
                  <div className='min-w-0'>
                    <div className='text-[13px] font-medium text-[var(--adm-ink)]'>{f.label}</div>
                    <div className='text-[12px] leading-relaxed text-[var(--adm-ink-2)]'>{f.detail}</div>
                  </div>
                  <span className='ml-auto shrink-0 text-[11px] text-[var(--adm-ink-3)]'>
                    {f.weight > 0 ? `+${f.weight}` : '—'}
                  </span>
                </li>
              ))}
            </ul>
          </Plate>

          <div className='grid gap-3 xl:grid-cols-2'>
            <Plate
              title='Anti-cheat detections'
              sub={
                a.detections.total
                  ? `${a.detections.total} dropped input(s) · ${a.detections.lines.length} listed (one per signal per 5s)`
                  : 'No guard trips this server session'
              }
              flush
            >
              {a.detections.lines.length === 0 ? (
                <Empty title='No detections.'>
                  Fire rate, frag recharge, shot origin, move speed and the message/chat guards have not tripped on this
                  account since the server started.
                </Empty>
              ) : (
                <div className='adm-scroll max-h-[320px]'>
                  <table className='adm-table'>
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Signal</th>
                        <th>Game</th>
                        <th>Detail</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.detections.lines.map((d) => (
                        <tr key={d.id}>
                          <td className='whitespace-nowrap' title={new Date(d.ts).toLocaleString()}>
                            {ago(d.ts)}
                          </td>
                          <td className='whitespace-nowrap font-medium'>{d.kind}</td>
                          <td className='whitespace-nowrap'>
                            {d.mode ? MODE_LABEL[d.mode] ?? d.mode : '—'}
                            {d.mapId && <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>{d.mapId}</span>}
                          </td>
                          <td className='text-[var(--adm-ink-2)]'>{d.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Plate>

            <Plate
              title='Recent form'
              sub={
                a.sample.matches
                  ? `Last ${a.sample.matches} recorded match(es)${a.sample.onlineMatches !== a.sample.matches ? ` · ${a.sample.matches - a.sample.onlineMatches} offline` : ''}`
                  : 'No recorded matches'
              }
              flush
            >
              <div className='grid grid-cols-2 gap-3 px-4 pb-3 sm:grid-cols-4'>
                <StatTile label='Sample K/D' value={a.sample.matches ? a.sample.kd.toFixed(2) : '—'} />
                <StatTile label='Sample accuracy' value={a.sample.matches ? pct(a.sample.accuracy) : '—'} />
                <StatTile label='Sample HS' value={a.sample.matches ? pct(a.sample.headshotRate) : '—'} />
                <StatTile label='Win rate' value={a.sample.matches ? pct(a.sample.winRate) : '—'} />
              </div>
              {a.matches.length === 0 ? (
                <Empty title='No recorded matches.'>This account has not finished a match the server recorded.</Empty>
              ) : (
                <div className='adm-scroll max-h-[320px]'>
                  <table className='adm-table'>
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Mode</th>
                        <th className='num'>K</th>
                        <th className='num'>D</th>
                        <th className='num'>HS</th>
                        <th className='num'>Acc</th>
                        <th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.matches.map((m) => (
                        <tr key={m.id}>
                          <td className='whitespace-nowrap' title={new Date(m.ts).toLocaleString()}>
                            {ago(m.ts)}
                          </td>
                          <td className='whitespace-nowrap'>
                            {m.offline ? 'Practice' : m.mode ? MODE_LABEL[m.mode] ?? m.mode : '—'}
                          </td>
                          <td className='num text-[var(--adm-ink)]'>{m.kills}</td>
                          <td className='num'>{m.deaths}</td>
                          <td className='num'>{m.headshots}</td>
                          <td className='num'>{m.accuracy}%</td>
                          <td>
                            {m.won ? (
                              <span className='font-semibold text-[var(--adm-good)]'>Win</span>
                            ) : (
                              <span className='text-[var(--adm-ink-3)]'>Loss</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Plate>
          </div>
        </>
      )}
    </div>
  );
}
