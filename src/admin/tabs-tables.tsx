// Table tabs of the admin console: recent Matches, the Players directory and
// Feedback moderation.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LevelBadge } from '../ui/item-tile';
import { getJSON, postJSON, useLoad, type MatchDetail, type MatchRow, type PlayerRow } from './api';
import { Select } from './combobox';
import { ago, fmt, fmtDur, shortDate } from './format';
import { MODE_LABEL } from './palette';
import { Avatar, Banner, Cr, Empty, ErrorState, Loading, Plate, PlayerFlags } from './ui';

// ── Matches ─────────────────────────────────────────────────────────────────
export function MatchesTab() {
  const [matches, setMatches] = useState<MatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState('all');
  const [result, setResult] = useState<'all' | 'win' | 'loss'>('all');
  // matchId of the match being opened (its full scoreboard), null → the list.
  const [openMatch, setOpenMatch] = useState<string | null>(null);
  const load = useCallback(async (before?: MatchRow) => {
    setLoading(true);
    const r = await getJSON<{ matches: MatchRow[] }>(`/api/admin/metrics/matches-by-time?limit=100${before ? `&before=${before.ts}:${before.id}` : ''}`);
    setLoading(false);
    if (!r.ok) return setError(r.message);
    setError('');
    setMatches((prev) => (before ? [...prev, ...r.data.matches] : r.data.matches));
    setDone(r.data.matches.length < 100);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const keyOf = (m: MatchRow) => (m.offline ? 'practice' : m.mode ?? 'unknown');
  const modes = useMemo(() => [...new Set(matches.map(keyOf))], [matches]);
  // Newest first by match time (server keyset on (ts, id)).
  const shown = matches.filter((m) => (mode === 'all' || keyOf(m) === mode) && (result === 'all' || (result === 'win') === m.won));
  if (openMatch) return <MatchDetailView matchId={openMatch} onBack={() => setOpenMatch(null)} />;
  return (
    <Plate
      title='Recent matches'
      sub={`${fmt(matches.length)} loaded · one row per player per match`}
      flush
      right={
        <>
          <div className='flex flex-wrap gap-1' role='group' aria-label='Filter by mode'>
            {['all', ...modes].map((m) => (
              <button key={m} type='button' className='adm-chip' aria-pressed={mode === m} onClick={() => setMode(m)}>
                {m === 'all' ? 'All modes' : MODE_LABEL[m] ?? m}
              </button>
            ))}
          </div>
          <Select
            label='Result'
            value={result}
            onChange={setResult}
            className='w-32'
            options={[
              { value: 'all', label: 'Any result' },
              { value: 'win', label: 'Wins' },
              { value: 'loss', label: 'Losses' },
            ]}
          />
        </>
      }
    >
      {error && matches.length === 0 ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : matches.length === 0 && loading ? (
        <div className='px-4 pb-4'>
          <Loading rows={6} />
        </div>
      ) : shown.length === 0 ? (
        <Empty title={matches.length ? 'No matches match these filters.' : 'No recorded matches yet.'} />
      ) : (
        <div className='adm-scroll max-h-[calc(100vh-260px)]'>
          <table className='adm-table'>
            <thead>
              <tr>
                <th>When</th>
                <th>Player</th>
                <th>Mode</th>
                <th>Result</th>
                <th className='num'>Kills</th>
                <th className='num'>Deaths</th>
                <th className='num'>HS</th>
                <th className='num'>Acc</th>
                <th className='num'>Length</th>
                <th className='num'>XP</th>
                <th className='num'>Credits</th>
                <th className='num'>
                  <span className='sr-only'>Match</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((m) => (
                <tr key={m.id}>
                  <td className='whitespace-nowrap' title={new Date(m.ts).toLocaleString()}>
                    {ago(m.ts)}
                  </td>
                  <td className='strong'>
                    {m.playerName}
                    {!m.playerId && <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>guest</span>}
                  </td>
                  <td>{MODE_LABEL[keyOf(m)] ?? keyOf(m)}</td>
                  <td>
                    {m.won ? <span className='font-semibold text-[var(--adm-good)]'>Win</span> : <span className='text-[var(--adm-ink-3)]'>Loss</span>}
                    {m.partial && <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>left early</span>}
                  </td>
                  <td className='num text-[var(--adm-ink)]'>{m.kills}</td>
                  <td className='num'>{m.deaths}</td>
                  <td className='num'>{m.headshots}</td>
                  <td className='num'>{m.accuracy}%</td>
                  <td className='num'>{m.durationMs != null ? fmtDur(m.durationMs) : <span className='text-[var(--adm-ink-3)]'>—</span>}</td>
                  <td className='num'>+{fmt(m.xp)}</td>
                  <td className='num'>{m.credits != null ? <Cr n={fmt(m.credits)} /> : <span className='text-[var(--adm-ink-3)]'>—</span>}</td>
                  <td className='num'>
                    {m.matchId ? (
                      <button
                        type='button'
                        className='adm-btn sm'
                        onClick={() => setOpenMatch(m.matchId ?? null)}
                        aria-label={`Open the match with ${m.playerName}`}
                      >
                        Open
                      </button>
                    ) : (
                      <span className='text-[var(--adm-ink-3)]' title='Recorded before matches were grouped'>
                        —
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!done && matches.length > 0 && (
        <div className='flex justify-center border-t border-[var(--adm-line)] py-3'>
          <button type='button' className='adm-btn' onClick={() => void load(matches[matches.length - 1])} disabled={loading}>
            {loading ? 'Loading…' : 'Load 100 more'}
          </button>
        </div>
      )}
    </Plate>
  );
}

// One match's full scoreboard — every player who was settled into it.
function MatchDetailView({ matchId, onBack }: { matchId: string; onBack: () => void }) {
  const match = useLoad(`/api/admin/metrics/match?id=${encodeURIComponent(matchId)}`, (r) => (r as { match: MatchDetail }).match);
  const players = match.state === 'ok' ? match.data.players : [];
  const teamMode = players.some((p) => p.team != null);
  const sub =
    match.state === 'ok'
      ? [
          (match.data.mode && MODE_LABEL[match.data.mode]) || match.data.mode || 'Unknown mode',
          `${fmt(players.length)} ${players.length === 1 ? 'player' : 'players'}`,
          match.data.matchMs != null ? fmtDur(match.data.matchMs) : null,
          ago(match.data.ts),
        ]
          .filter(Boolean)
          .join(' · ')
      : 'Full scoreboard';
  return (
    <Plate
      title='Match'
      sub={sub}
      flush
      right={
        <button type='button' className='adm-btn sm' onClick={onBack}>
          ← All matches
        </button>
      }
    >
      {match.state === 'loading' ? (
        <div className='px-4 pb-4'>
          <Loading rows={5} />
        </div>
      ) : match.state === 'error' ? (
        <ErrorState message={match.message} onRetry={match.retry} />
      ) : players.length === 0 ? (
        <Empty title='This match has no recorded players.' />
      ) : (
        <div className='adm-scroll max-h-[calc(100vh-260px)]'>
          <table className='adm-table'>
            <thead>
              <tr>
                <th>Player</th>
                {teamMode && <th>Team</th>}
                <th>Result</th>
                <th className='num'>Kills</th>
                <th className='num'>Deaths</th>
                <th className='num'>HS</th>
                <th className='num'>Acc</th>
                <th className='num'>Time</th>
                <th className='num'>XP</th>
                <th className='num'>Credits</th>
              </tr>
            </thead>
            <tbody>
              {players.map((p, i) => (
                <tr key={`${p.playerId || p.playerName}:${i}`}>
                  <td className='strong'>
                    {p.playerName}
                    {!p.playerId && <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>guest</span>}
                  </td>
                  {teamMode && <td>{p.team != null ? `Team ${p.team + 1}` : <span className='text-[var(--adm-ink-3)]'>—</span>}</td>}
                  <td>
                    {p.won ? <span className='font-semibold text-[var(--adm-good)]'>Win</span> : <span className='text-[var(--adm-ink-3)]'>Loss</span>}
                    {p.partial && <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>left early</span>}
                  </td>
                  <td className='num text-[var(--adm-ink)]'>{p.kills}</td>
                  <td className='num'>{p.deaths}</td>
                  <td className='num'>{p.headshots}</td>
                  <td className='num'>{p.accuracy}%</td>
                  <td className='num'>{p.durationMs != null ? fmtDur(p.durationMs) : <span className='text-[var(--adm-ink-3)]'>—</span>}</td>
                  <td className='num'>+{fmt(p.xp)}</td>
                  <td className='num'>{p.credits != null ? <Cr n={fmt(p.credits)} /> : <span className='text-[var(--adm-ink-3)]'>—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Plate>
  );
}

// ── Players ─────────────────────────────────────────────────────────────────
type Sort = 'recent' | 'kills' | 'games' | 'level' | 'accuracy' | 'xp';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'recent', label: 'Last seen' },
  { value: 'level', label: 'Level' },
  { value: 'games', label: 'Games played' },
  { value: 'kills', label: 'Kills' },
  { value: 'accuracy', label: 'Best accuracy' },
  { value: 'xp', label: 'Total XP' },
];

export function PlayersTab({
  onOpen,
}: {
  onOpen: (tab: 'items' | 'grant' | 'gifts' | 'staff' | 'bans', player: string) => void;
}) {
  const [sort, setSort] = useState<Sort>('recent');
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDq(q), 220);
    return () => clearTimeout(t);
  }, [q]);
  const players = useLoad(`/api/admin/metrics/players?sort=${sort}&limit=300&q=${encodeURIComponent(dq)}`, (r) => (r as { players: PlayerRow[] }).players);
  return (
    <Plate
      title='Players'
      sub={players.state === 'ok' ? `${fmt(players.data.length)} shown · players with at least one game` : undefined}
      flush
      right={
        <>
          <input className='adm-input w-56' style={{ height: 30 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder='Search by name…' aria-label='Search players' />
          <Select label='Sort by' value={sort} onChange={setSort} options={SORTS} className='w-40' />
        </>
      }
    >
      {players.state === 'loading' ? (
        <div className='px-4 pb-4'>
          <Loading rows={6} />
        </div>
      ) : players.state === 'error' ? (
        <ErrorState message={players.message} onRetry={players.retry} />
      ) : players.data.length === 0 ? (
        <Empty title={dq ? `No player matches “${dq}”.` : 'No players yet.'} />
      ) : (
        <div className='adm-scroll max-h-[calc(100vh-240px)]'>
          <table className='adm-table'>
            <thead>
              <tr>
                <th>Player</th>
                <th>Level</th>
                <th className='num'>Games</th>
                <th className='num'>Kills</th>
                <th className='num'>K/D</th>
                <th className='num'>Best acc</th>
                <th className='num'>Credits</th>
                <th>Joined</th>
                <th>Last seen</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {players.data.map((p) => (
                <tr key={p.id}>
                  <td>
                    <span className='flex items-center gap-2.5'>
                      <Avatar name={p.userName} />
                      <span className='strong'>{p.userName}</span>
                      <PlayerFlags admin={p.admin} verified={p.verified} banned={p.banned} />
                    </span>
                  </td>
                  <td>
                    <LevelBadge level={p.level} />
                  </td>
                  <td className='num'>{fmt(p.totalGames)}</td>
                  <td className='num'>{fmt(p.totalKills)}</td>
                  <td className='num'>{p.kd.toFixed(2)}</td>
                  <td className='num'>{Math.round(p.bestAccuracy)}%</td>
                  <td className='num text-[var(--adm-credit)]'>⛁ {fmt(p.credits)}</td>
                  <td className='whitespace-nowrap'>{shortDate(p.createdAt)}</td>
                  <td className='whitespace-nowrap'>{ago(p.lastSeen)}</td>
                  <td className='text-right'>
                    <span className='flex justify-end gap-1.5'>
                      <button type='button' className='adm-btn sm' onClick={() => onOpen('items', p.id)} data-action='player-items'>
                        Items
                      </button>
                      <button type='button' className='adm-btn sm' onClick={() => onOpen('grant', p.id)} data-action='player-grant'>
                        Grant
                      </button>
                      <button type='button' className='adm-btn sm' onClick={() => onOpen('gifts', p.id)} data-action='player-gift'>
                        Gift
                      </button>
                      <button type='button' className='adm-btn sm' onClick={() => onOpen('staff', p.id)} data-action='player-staff'>
                        Staff
                      </button>
                      <button type='button' className='adm-btn sm' onClick={() => onOpen('bans', p.id)} data-action='player-ban'>
                        Ban
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Plate>
  );
}

// ── Feedback ────────────────────────────────────────────────────────────────
type FeedbackRow = {
  id: number;
  ts: number;
  playerId: string;
  playerName: string;
  type: 'bug' | 'feature' | 'general';
  title: string;
  body: string;
  status: 'open' | 'ack' | 'resolved' | 'spam';
  ip: string;
  userAgent: string;
  updatedAt: number;
};
const FB_STATUSES = ['open', 'ack', 'resolved', 'spam'] as const;
const FB_STATUS_LABEL: Record<string, string> = { open: 'Open', ack: 'Acknowledged', resolved: 'Resolved', spam: 'Spam' };
const FB_STATUS_COLOR: Record<string, string> = { open: 'var(--adm-warn)', ack: 'var(--adm-rail)', resolved: 'var(--adm-good)', spam: 'var(--adm-ink-3)' };
const FB_TYPES = ['bug', 'feature', 'general'] as const;
const FB_TYPE_LABEL: Record<string, string> = { bug: 'Bug', feature: 'Feature', general: 'General' };
const FB_TYPE_COLOR: Record<string, string> = { bug: 'var(--adm-bad)', feature: 'var(--adm-rail)', general: 'var(--adm-ink-2)' };

function FeedbackCard({ f, onStatus }: { f: FeedbackRow; onStatus: (id: number, status: FeedbackRow['status']) => void }) {
  return (
    <article className='flex flex-col gap-2 border border-[var(--adm-line)] bg-[var(--adm-plate)] p-4' style={{ borderLeft: `2px solid ${FB_STATUS_COLOR[f.status]}` }} data-feedback={f.id}>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='flex min-w-0 flex-col gap-1'>
          <div className='flex items-center gap-2'>
            <span className='text-[11px] font-semibold uppercase tracking-[0.12em]' style={{ color: FB_TYPE_COLOR[f.type] }}>
              {FB_TYPE_LABEL[f.type] ?? f.type}
            </span>
            <span className='text-[11px] text-[var(--adm-ink-3)]'>#{f.id}</span>
          </div>
          <h3 className='text-[15px] font-semibold text-[var(--adm-ink)]'>{f.title}</h3>
        </div>
        <Select
          label={`Status of #${f.id}`}
          value={f.status}
          onChange={(v) => onStatus(f.id, v)}
          className='w-44'
          options={FB_STATUSES.map((s) => ({ value: s, label: FB_STATUS_LABEL[s], swatch: FB_STATUS_COLOR[s] }))}
        />
      </div>
      <p className='whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--adm-ink-2)]'>{f.body}</p>
      <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--adm-ink-3)]'>
        <span className='text-[var(--adm-ink-2)]'>
          {f.playerName}
          {f.playerId ? '' : ' · guest'}
        </span>
        <span title={new Date(f.ts).toLocaleString()}>{ago(f.ts)}</span>
        {f.ip && <span className='font-mono'>{f.ip}</span>}
        {f.userAgent && (
          <span className='max-w-[320px] truncate' title={f.userAgent}>
            {f.userAgent}
          </span>
        )}
      </div>
    </article>
  );
}

export function FeedbackTab({ onCounts }: { onCounts?: (open: number) => void }) {
  const [rows, setRows] = useState<FeedbackRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [typeCounts, setTypeCounts] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState<string>('open');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (status: string, type: string, before?: number) => {
      setLoading(true);
      const qs = `limit=50${status !== 'all' ? `&status=${status}` : ''}${type !== 'all' ? `&type=${type}` : ''}${before ? `&before=${before}` : ''}`;
      const r = await getJSON<{ feedback: FeedbackRow[]; counts: Record<string, number>; typeCounts: Record<string, number> }>(`/api/admin/metrics/feedback?${qs}`);
      setLoading(false);
      if (!r.ok) return setError(r.message);
      const list = r.data.feedback;
      setRows((prev) => (before ? [...prev, ...list] : list));
      setCounts(r.data.counts);
      setTypeCounts(r.data.typeCounts);
      onCounts?.(r.data.counts.open ?? 0);
      setDone(list.length < 50);
    },
    [onCounts],
  );

  useEffect(() => {
    void load(filter, typeFilter);
  }, [filter, typeFilter, load]);

  const updateStatus = useCallback(
    async (id: number, status: FeedbackRow['status']) => {
      const ok = await postJSON<{ ok: boolean }>(`/api/admin/feedback/${id}/status`, { status });
      if (!ok) {
        setError('Status update failed — moderation needs a signed-in admin session.');
        return;
      }
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)).filter((r) => filter === 'all' || r.status === filter));
      const d = await getJSON<{ counts: Record<string, number> }>(`/api/admin/metrics/feedback?limit=1`);
      if (d.ok) {
        setCounts(d.data.counts);
        onCounts?.(d.data.counts.open ?? 0);
      }
    },
    [filter, onCounts],
  );

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <div className='grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]'>
      <aside className='flex flex-col gap-4 lg:sticky lg:top-[120px] lg:self-start'>
        <div className='flex flex-col gap-1.5'>
          <span className='adm-section-label'>Status</span>
          {(['all', ...FB_STATUSES] as const).map((s) => (
            <button key={s} type='button' className='adm-chip justify-between' style={{ height: 32 }} aria-pressed={filter === s} onClick={() => setFilter(s)}>
              <span className='flex items-center gap-2'>
                {s !== 'all' && <span className='inline-block h-2 w-2' style={{ background: FB_STATUS_COLOR[s] }} />}
                {s === 'all' ? 'All' : FB_STATUS_LABEL[s]}
              </span>
              <span className='n'>{s === 'all' ? total : counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className='flex flex-col gap-1.5'>
          <span className='adm-section-label'>Type</span>
          {(['all', ...FB_TYPES] as const).map((t) => (
            <button key={t} type='button' className='adm-chip justify-between' style={{ height: 32 }} aria-pressed={typeFilter === t} onClick={() => setTypeFilter(t)}>
              {t === 'all' ? 'All types' : FB_TYPE_LABEL[t]}
              <span className='n'>{t === 'all' ? total : typeCounts[t] ?? 0}</span>
            </button>
          ))}
        </div>
      </aside>
      <div className='flex min-w-0 flex-col gap-3'>
        {error && <Banner msg={{ tone: 'err', text: error }} onClose={() => setError(null)} />}
        {rows.length === 0 && loading ? (
          <Loading rows={4} />
        ) : rows.length === 0 ? (
          <Plate>
            <Empty title={filter === 'open' ? 'Inbox zero.' : 'Nothing here.'}>{filter === 'open' ? 'No open reports — nice.' : 'No feedback with these filters.'}</Empty>
          </Plate>
        ) : (
          rows.map((f) => <FeedbackCard key={f.id} f={f} onStatus={updateStatus} />)
        )}
        {!done && rows.length > 0 && (
          <div className='flex justify-center'>
            <button type='button' className='adm-btn' onClick={() => void load(filter, typeFilter, rows[rows.length - 1]?.id)} disabled={loading}>
              {loading ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Support tickets ─────────────────────────────────────────────────────────
type TicketRow = {
  id: number;
  ref: string;
  accountId: string;
  playerName: string;
  category: string;
  subject: string;
  body: string;
  status: 'open' | 'answered' | 'resolved' | 'spam';
  reply: string;
  replyBy: string;
  repliedAt: number;
  ip: string;
  userAgent: string;
  createdAt: number;
  updatedAt: number;
};
const TK_STATUSES = ['open', 'answered', 'resolved', 'spam'] as const;
const TK_STATUS_LABEL: Record<string, string> = { open: 'Open', answered: 'Answered', resolved: 'Resolved', spam: 'Spam' };
const TK_STATUS_COLOR: Record<string, string> = { open: 'var(--adm-warn)', answered: 'var(--adm-good)', resolved: 'var(--adm-rail)', spam: 'var(--adm-ink-3)' };
const TK_CATEGORY_LABEL: Record<string, string> = {
  account: 'Account',
  bug: 'Bug',
  player: 'Player report',
  ban: 'Ban appeal',
  economy: 'Economy',
  other: 'Other',
};

function TicketCard({
  t,
  onStatus,
  onReply,
}: {
  t: TicketRow;
  onStatus: (id: number, status: TicketRow['status']) => void;
  onReply: (id: number, text: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    const ok = await onReply(t.id, text);
    setBusy(false);
    if (ok) setDraft('');
  };
  return (
    <article className='flex flex-col gap-3 border border-[var(--adm-line)] bg-[var(--adm-plate)] p-4' style={{ borderLeft: `2px solid ${TK_STATUS_COLOR[t.status]}` }} data-ticket={t.id}>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='flex min-w-0 flex-col gap-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <span className='text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--adm-ink-2)]'>{TK_CATEGORY_LABEL[t.category] ?? t.category}</span>
            <span className='text-[11px] text-[var(--adm-ink-3)]'>
              #{t.id} · {t.ref}
            </span>
          </div>
          <h3 className='text-[15px] font-semibold text-[var(--adm-ink)]'>{t.subject}</h3>
        </div>
        <Select
          label={`Status of ${t.ref}`}
          value={t.status}
          onChange={(v) => onStatus(t.id, v as TicketRow['status'])}
          className='w-44'
          options={TK_STATUSES.map((s) => ({ value: s, label: TK_STATUS_LABEL[s], swatch: TK_STATUS_COLOR[s] }))}
        />
      </div>
      <p className='whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--adm-ink-2)]'>{t.body}</p>
      <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--adm-ink-3)]'>
        <span className='text-[var(--adm-ink-2)]'>
          {t.playerName}
          {t.accountId ? '' : ' · guest'}
        </span>
        <span title={new Date(t.createdAt).toLocaleString()}>{ago(t.createdAt)}</span>
        {t.ip && <span className='font-mono'>{t.ip}</span>}
        {t.userAgent && (
          <span className='max-w-[320px] truncate' title={t.userAgent}>
            {t.userAgent}
          </span>
        )}
      </div>
      {t.reply && (
        <div className='border-l-2 border-[var(--adm-good)] bg-black/20 px-3 py-2'>
          <div className='text-[11px] text-[var(--adm-ink-3)]'>
            Reply{t.replyBy ? ` · ${t.replyBy}` : ''} · {ago(t.repliedAt)}
            {t.accountId ? ' · delivered to inbox' : ' · ticket page only (guest)'}
          </div>
          <p className='mt-1 whitespace-pre-wrap break-words text-[13px] text-[var(--adm-ink-2)]'>{t.reply}</p>
        </div>
      )}
      <div className='flex flex-col gap-2'>
        <textarea
          className='adm-input min-h-[76px] resize-y'
          value={draft}
          maxLength={4000}
          rows={3}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t.reply ? 'Replace the reply…' : `Reply to ${t.playerName}…`}
          aria-label={`Reply to ticket ${t.ref}`}
        />
        <div className='flex justify-end'>
          <button type='button' className='adm-btn sm' onClick={() => void send()} disabled={busy || draft.trim().length < 2}>
            {busy ? 'Sending…' : t.reply ? 'Replace reply' : 'Send reply'}
          </button>
        </div>
      </div>
    </article>
  );
}

export function TicketsTab({ onCounts }: { onCounts?: (open: number) => void }) {
  const [rows, setRows] = useState<TicketRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState<string>('open');
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (status: string, before?: number) => {
      setLoading(true);
      const qs = `limit=50${status !== 'all' ? `&status=${status}` : ''}${before ? `&before=${before}` : ''}`;
      const r = await getJSON<{ tickets: TicketRow[]; counts: Record<string, number> }>(`/api/admin/metrics/tickets?${qs}`);
      setLoading(false);
      if (!r.ok) return setError(r.message);
      const list = r.data.tickets;
      setError(null);
      setRows((prev) => (before ? [...prev, ...list] : list));
      setCounts(r.data.counts);
      onCounts?.(r.data.counts.open ?? 0);
      setDone(list.length < 50);
    },
    [onCounts],
  );

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  const updateStatus = useCallback(
    async (id: number, status: TicketRow['status']) => {
      const r = await postJSON<{ ok: boolean; ticket: TicketRow }>(`/api/admin/tickets/${id}/status`, { status });
      if (!r) {
        setError('Status update failed — moderation needs a signed-in admin session.');
        return;
      }
      setError(null);
      setRows((prev) => prev.map((x) => (x.id === id ? r.ticket : x)).filter((x) => filter === 'all' || x.status === filter));
      const c = await getJSON<{ counts: Record<string, number> }>(`/api/admin/metrics/tickets?limit=1`);
      if (c.ok) {
        setCounts(c.data.counts);
        onCounts?.(c.data.counts.open ?? 0);
      }
    },
    [filter, onCounts],
  );

  const sendReply = useCallback(async (id: number, text: string): Promise<boolean> => {
    const r = await postJSON<{ ok: boolean; ticket: TicketRow }>(`/api/admin/tickets/${id}/reply`, { body: text });
    if (!r) {
      setError('Reply failed — replies need a signed-in admin session.');
      return false;
    }
    setError(null);
    setRows((prev) => prev.map((x) => (x.id === id ? r.ticket : x)));
    return true;
  }, []);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <div className='grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]'>
      <aside className='flex flex-col gap-4 lg:sticky lg:top-[120px] lg:self-start'>
        <div className='flex flex-col gap-1.5'>
          <span className='adm-section-label'>Status</span>
          {(['all', ...TK_STATUSES] as const).map((s) => (
            <button key={s} type='button' className='adm-chip justify-between' style={{ height: 32 }} aria-pressed={filter === s} onClick={() => setFilter(s)}>
              <span className='flex items-center gap-2'>
                {s !== 'all' && <span className='inline-block h-2 w-2' style={{ background: TK_STATUS_COLOR[s] }} />}
                {s === 'all' ? 'All' : TK_STATUS_LABEL[s]}
              </span>
              <span className='n'>{s === 'all' ? total : counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <p className='text-[12px] leading-relaxed text-[var(--adm-ink-3)]'>
          Tickets come from the public support page. A reply goes on the ticket page (the player's reference code opens it) and into a signed-in player's inbox.
        </p>
      </aside>
      <div className='flex min-w-0 flex-col gap-3'>
        {error && <Banner msg={{ tone: 'err', text: error }} onClose={() => setError(null)} />}
        {rows.length === 0 && loading ? (
          <Loading rows={4} />
        ) : rows.length === 0 ? (
          <Plate>
            <Empty title={filter === 'open' ? 'No open tickets.' : 'Nothing here.'}>{filter === 'open' ? 'Nobody needs help right now.' : 'No tickets with these filters.'}</Empty>
          </Plate>
        ) : (
          rows.map((t) => <TicketCard key={t.id} t={t} onStatus={updateStatus} onReply={sendReply} />)
        )}
        {!done && rows.length > 0 && (
          <div className='flex justify-center'>
            <button type='button' className='adm-btn' onClick={() => void load(filter, rows[rows.length - 1]?.id)} disabled={loading}>
              {loading ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
