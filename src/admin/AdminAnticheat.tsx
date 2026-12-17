// Anti-cheat tab: the server's guard detections (server/anticheat.ts via
// GET /api/admin/metrics/anticheat). Mostly read-only — the guards already dropped
// the input; this is the record of what tripped, who, and in which game. The one
// control is the kill switch for automatic kicks/bans (POST
// /api/admin/anticheat/enforcement). The same
// response carries the automatic enforcement policy (server/anticheat-enforce.ts)
// and the kicks/bans it applied, so staff can see the consequences next to the
// evidence. Polls while open because the feed is live.
import { useEffect, useMemo, useRef, useState } from 'react';
import { getJSON, postJSON } from './api';
import { ago, fmt } from './format';
import { MODE_LABEL } from './palette';
import { Empty, ErrorState, Loading, Plate, StatTile } from './ui';

type DetectionKind =
  | 'fire-rate'
  | 'frag-rate'
  | 'shot-origin'
  | 'move-speed'
  | 'msg-flood'
  | 'chat-rate'
  | 'page-script'
  | 'page-connect'
  | 'session-bot';

const KIND_LABEL: Record<DetectionKind, string> = {
  'fire-rate': 'Fire rate',
  'frag-rate': 'Frag rate',
  'shot-origin': 'Shot origin',
  'move-speed': 'Move speed',
  'msg-flood': 'Message flood',
  'chat-rate': 'Chat rate',
  'page-script': 'Blocked script',
  'page-connect': 'Blocked connection',
  'session-bot': 'Automation session',
};
const KINDS = Object.keys(KIND_LABEL) as DetectionKind[];

type Detection = {
  id: number;
  ts: number;
  kind: DetectionKind;
  accountId: string | null;
  name: string;
  roomId: string | null;
  roomName: string | null;
  mapId: string | null;
  mode: string | null;
  detail: string;
};

type PlayerTally = {
  key: string;
  accountId: string | null;
  name: string;
  total: number;
  counts: Partial<Record<DetectionKind, number>>;
  firstTs: number;
  lastTs: number;
  lastKind: DetectionKind;
  roomName: string | null;
  mapId: string | null;
  mode: string | null;
};

type EnforcementEvent = {
  ts: number;
  accountId: string;
  name: string;
  action: 'kick' | 'ban';
  score: number;
  reason: string;
};

type Enforcement = {
  enabled: boolean;
  default?: boolean; // the deployment default (ANTICHEAT_ENFORCE)
  windowMs: number;
  banPoints: number;
  kickTrips: number;
  kickWindowMs: number;
  points: Record<DetectionKind, number>;
  recent: EnforcementEvent[];
};

type GuardMode = 'off' | 'monitor' | 'armed';

type GuardSession = {
  accountId: string | null;
  name: string;
  firstSeen: number;
  lastSeen: number;
  beacons: number;
  score: number;
  flagged: boolean;
  page: string;
  signals: Record<string, number>;
  passedUntil: number;
};

type SessionGuard = {
  now: number;
  mode: GuardMode;
  default: GuardMode;
  threshold: number;
  powBits: number;
  windowMs: number;
  total: number;
  flagged: number;
  sessions: GuardSession[];
};

const GUARD_MODES: readonly GuardMode[] = ['off', 'monitor', 'armed'];
const GUARD_MODE_LABEL: Record<GuardMode, string> = { off: 'Off', monitor: 'Monitor', armed: 'Armed' };
const GUARD_SIGNAL_LABEL: Record<string, string> = {
  webdriver: 'WebDriver',
  synthetic: 'Synthetic events',
  'robotic-pointer': 'Robotic pointer',
  'robotic-keyboard': 'Robotic keys',
  passive: 'Passive',
};
const GUARD_SIGNAL_KEYS = Object.keys(GUARD_SIGNAL_LABEL);

type Anticheat = {
  now: number;
  total: number;
  playersSeen: number;
  kindTotals: Record<DetectionKind, number>;
  detections: Detection[];
  players: PlayerTally[];
  capacity: number;
  quietMs: number;
  retainedForMs: number;
  persisted: boolean;
  keepMs: number;
  enforcement: Enforcement;
  sessionGuard: SessionGuard;
};

const SIGNAL_CLS: Record<DetectionKind, string> = {
  'fire-rate': 'text-[var(--adm-warn,#d9a441)]',
  'frag-rate': 'text-[var(--adm-warn,#d9a441)]',
  'shot-origin': 'text-[var(--adm-warn,#d9a441)]',
  'move-speed': 'text-[var(--adm-bad,#e5645c)]',
  'msg-flood': 'text-[var(--adm-bad,#e5645c)]',
  'chat-rate': 'text-[var(--adm-ink-3)]',
  'page-script': 'text-[var(--adm-bad,#e5645c)]',
  'page-connect': 'text-[var(--adm-warn,#d9a441)]',
  'session-bot': 'text-[var(--adm-warn,#d9a441)]',
};

export function AnticheatTab({ onOpen }: { onOpen?: (player: string) => void }) {
  const [snap, setSnap] = useState<Anticheat | null>(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<'all' | DetectionKind>('all');
  const [switching, setSwitching] = useState(false);
  const [guardSaving, setGuardSaving] = useState(false);
  // The feed is live, so poll while the tab is open. The current tick lives in
  // a ref so the header's Refresh button shares one code path and one interval.
  const tickRef = useRef<() => void>(() => {});

  useEffect(() => {
    let alive = true;
    const tick = () => {
      void getJSON<{ anticheat: Anticheat }>('/api/admin/metrics/anticheat').then((r) => {
        if (!alive) return;
        if (!r.ok) return setError(r.message);
        setError('');
        setSnap(r.data.anticheat);
      });
    };
    tickRef.current = tick;
    tick();
    const id = setInterval(tick, 8000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const topKind = useMemo(() => {
    if (!snap) return null;
    const ranked = KINDS.map((k) => ({ kind: k, n: snap.kindTotals[k] ?? 0 })).sort((a, b) => b.n - a.n);
    return ranked[0] && ranked[0].n > 0 ? ranked[0] : null;
  }, [snap]);

  // The kill switch: automatic kicks/bans off (or back on) without a redeploy.
  // The guards keep dropping bad input either way; this only silences what they
  // would do to the account. A failed call keeps the old state on screen.
  const toggleEnforcement = async (next: boolean) => {
    if (switching) return;
    setSwitching(true);
    const r = await postJSON<{ ok: boolean; enabled: boolean }>('/api/admin/anticheat/enforcement', { enabled: next });
    setSwitching(false);
    if (!r) {
      setError('Could not change automatic enforcement. Try again.');
      return;
    }
    setError('');
    setSnap((s) => (s ? { ...s, enforcement: { ...s.enforcement, enabled: r.enabled } } : s));
    tickRef.current();
  };

  // Session verification mode: Off / Monitor / Armed (server/session-guard.ts).
  const setGuardMode = async (mode: GuardMode) => {
    if (guardSaving || snap?.sessionGuard.mode === mode) return;
    setGuardSaving(true);
    const r = await postJSON<{ ok: boolean; sessionGuard: SessionGuard }>(
      '/api/admin/anticheat/session-guard',
      { mode },
    );
    setGuardSaving(false);
    if (!r) {
      setError('Could not change session verification mode. Try again.');
      return;
    }
    setError('');
    setSnap((s) => (s ? { ...s, sessionGuard: r.sessionGuard } : s));
    tickRef.current();
  };

  const shown = useMemo(
    () => (snap ? snap.detections.filter((d) => kind === 'all' || d.kind === kind) : []),
    [snap, kind],
  );

  if (error && !snap) return <ErrorState message={error} onRetry={() => tickRef.current()} />;
  if (!snap) {
    return (
      <div className='px-4 pb-4'>
        <Loading rows={5} label='Loading detections' />
      </div>
    );
  }

  const last = snap.detections[0];
  const sg = snap.sessionGuard;
  return (
    <div className='grid gap-3'>
      <div className='grid grid-cols-2 gap-3 xl:grid-cols-4'>
        <StatTile
          label='Detections'
          value={fmt(snap.total)}
          sub={snap.persisted ? 'stored across restarts' : 'in memory only'}
          accent={snap.total > 0}
        />
        <StatTile label='Players flagged' value={fmt(snap.playersSeen)} sub={snap.players.length > 50 ? 'top 50 below' : 'across all rooms'} />
        <StatTile
          label='Top signal'
          value={topKind ? KIND_LABEL[topKind.kind] : '—'}
          sub={topKind ? `${fmt(topKind.n)} dropped · ${Math.round((topKind.n / Math.max(1, snap.total)) * 100)}%` : 'nothing caught yet'}
        />
        <StatTile label='Last detection' value={last ? ago(last.ts, snap.now) : '—'} sub={last ? `${last.name} · ${KIND_LABEL[last.kind]}` : 'quiet'} />
      </div>

      <Plate
        title='Automatic enforcement'
        sub={enforcementPolicy(snap.enforcement)}
        flush
        right={
          <>
            <span className='adm-chip' aria-pressed={snap.enforcement.enabled} data-field='enforce-status'>
              {snap.enforcement.enabled ? 'On' : 'Off'}
            </span>
            <button
              type='button'
              className='adm-btn sm'
              disabled={switching}
              title={
                snap.enforcement.enabled
                  ? 'Turn automatic kicks and bans off. The guards keep running.'
                  : 'Turn automatic kicks and bans back on.'
              }
              onClick={() => void toggleEnforcement(!snap.enforcement.enabled)}
            >
              {switching ? 'Saving…' : snap.enforcement.enabled ? 'Turn off' : 'Turn on'}
            </button>
          </>
        }
      >
        {snap.enforcement.recent.length === 0 ? (
          <Empty title='No automatic action yet'>
            A kick drops the account from its match; a ban revokes its sessions and closes its sockets, and lands in
            Bans with the anti-cheat reason.
          </Empty>
        ) : (
          <div className='adm-scroll max-h-[280px]'>
            <table className='adm-table'>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Account</th>
                  <th>Action</th>
                  <th className='num'>Score</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {snap.enforcement.recent.map((e, i) => (
                  <tr key={`${e.ts}-${e.accountId}-${i}`}>
                    <td className='whitespace-nowrap' title={new Date(e.ts).toLocaleString()}>
                      {ago(e.ts, snap.now)}
                    </td>
                    <td className='strong'>
                      {onOpen ? (
                        <button
                          type='button'
                          className='text-left underline decoration-[var(--adm-line)] decoration-dotted underline-offset-2 hover:text-[var(--adm-ink)]'
                          onClick={() => onOpen(e.name)}
                        >
                          {e.name}
                        </button>
                      ) : (
                        e.name
                      )}
                    </td>
                    <td>
                      <span className={`adm-chip ${e.action === 'ban' ? 'text-[var(--adm-bad,#e5645c)]' : 'text-[var(--adm-warn,#d9a441)]'}`}>
                        {e.action === 'ban' ? 'Banned' : 'Kicked'}
                      </span>
                    </td>
                    <td className='num text-[var(--adm-ink)]'>{fmt(e.score)}</td>
                    <td className='text-[var(--adm-ink-2)]'>{e.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Plate>

      <Plate
        title='Session verification'
        sub={`Continuous client-side behaviour check, in the style of Cloudflare Precursor. Off stops collection; Monitor only records and scores browser sessions; Armed also challenges a flagged session (score ${sg.threshold}+) with a proof-of-work interstitial on page loads.`}
        flush
        right={
          <div className='flex flex-wrap gap-1' role='group' aria-label='Session verification mode'>
            {GUARD_MODES.map((m) => (
              <button
                key={m}
                type='button'
                className='adm-chip'
                aria-pressed={sg.mode === m}
                disabled={guardSaving}
                data-field={`session-guard-${m}`}
                onClick={() => void setGuardMode(m)}
              >
                {GUARD_MODE_LABEL[m]}
              </button>
            ))}
          </div>
        }
      >
        <div className='flex flex-wrap items-center gap-2 border-b border-[var(--adm-line)] px-4 py-2.5 text-[12px] text-[var(--adm-ink-2)]'>
          <span className='adm-chip' data-field='session-guard-mode'>
            Mode <span className='n'>{GUARD_MODE_LABEL[sg.mode]}</span>
          </span>
          <span className='adm-chip'>
            Sessions <span className='n'>{fmt(sg.total)}</span>
          </span>
          <span className={`adm-chip ${sg.flagged > 0 ? 'text-[var(--adm-bad,#e5645c)]' : ''}`}>
            Flagged <span className='n'>{fmt(sg.flagged)}</span>
          </span>
          <span className='adm-chip'>
            Beacon <span className='n'>{Math.round(sg.windowMs / 1000)}s</span>
          </span>
          <span>
            Deployment default: <strong>{GUARD_MODE_LABEL[sg.default]}</strong> (<code>SESSION_GUARD</code>). Signals are
            aggregate counts and timing only — no keys, pointer coordinates or page content. Flags are review-only and add
            0 enforcement points.
          </span>
        </div>
        {threadNote(error)}
        {sg.sessions.length === 0 ? (
          <Empty title='No sessions reported yet'>
            {sg.mode === 'off'
              ? 'Session verification is off. Pick Monitor to score browser sessions, or Armed to also challenge flagged ones.'
              : 'The client script reports every few seconds from an open Lined page. Sessions show up here after the first beacon.'}
          </Empty>
        ) : (
          <div className='adm-scroll max-h-[320px]'>
            <table className='adm-table'>
              <thead>
                <tr>
                  <th>Last seen</th>
                  <th>Session</th>
                  <th className='num'>Score</th>
                  <th>Signals</th>
                  <th className='num'>Beacons</th>
                  <th>Page</th>
                </tr>
              </thead>
              <tbody>
                {sg.sessions.map((s, i) => (
                  <tr key={`${s.firstSeen}-${s.name}-${i}`}>
                    <td className='whitespace-nowrap' title={new Date(s.lastSeen).toLocaleString()}>
                      {ago(s.lastSeen, snap.now)}
                    </td>
                    <td className='strong'>
                      {s.accountId && onOpen ? (
                        <button
                          type='button'
                          className='text-left underline decoration-[var(--adm-line)] decoration-dotted underline-offset-2 hover:text-[var(--adm-ink)]'
                          onClick={() => onOpen(s.name)}
                        >
                          {s.name}
                        </button>
                      ) : (
                        s.name
                      )}
                      {!s.accountId && <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>guest</span>}
                    </td>
                    <td className='num'>
                      <span className={`adm-chip ${s.flagged ? 'text-[var(--adm-bad,#e5645c)]' : ''}`}>
                        {fmt(s.score)} <span className='n'>/100{s.flagged ? ' · flagged' : ''}</span>
                      </span>
                    </td>
                    <td>
                      <div className='flex flex-wrap gap-1'>
                        {GUARD_SIGNAL_KEYS.filter((k) => (s.signals[k] ?? 0) > 0).map((k) => (
                          <span key={k} className='adm-chip'>
                            {GUARD_SIGNAL_LABEL[k]} <span className='n'>{s.signals[k]}</span>
                          </span>
                        ))}
                        {GUARD_SIGNAL_KEYS.every((k) => !(s.signals[k] ?? 0)) && (
                          <span className='text-[var(--adm-ink-3)]'>—</span>
                        )}
                      </div>
                    </td>
                    <td className='num'>{fmt(s.beacons)}</td>
                    <td className='text-[var(--adm-ink-2)]'>{s.page || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Plate>

      <Plate
        title='Recent detections'
        sub={`Newest first · one line per player + signal per ${Math.round(snap.quietMs / 1000)}s · saved to the database for ${Math.round(snap.keepMs / 86_400_000)} days`}
        flush
        right={
          <>
            <div className='flex flex-wrap gap-1' role='group' aria-label='Filter by signal'>
              <button type='button' className='adm-chip' aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
                All <span className='n'>{fmt(snap.total)}</span>
              </button>
              {KINDS.filter((k) => (snap.kindTotals[k] ?? 0) > 0).map((k) => (
                <button key={k} type='button' className='adm-chip' aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {KIND_LABEL[k]} <span className='n'>{fmt(snap.kindTotals[k] ?? 0)}</span>
                </button>
              ))}
            </div>
            <button type='button' className='adm-btn sm' onClick={() => tickRef.current()}>
              Refresh
            </button>
          </>
        }
      >
        <div className='px-4 pb-3 text-[12px] text-[var(--adm-ink-2)]'>
          Client-side monitoring: browsers report scripts and connections blocked by the page's Content-Security-Policy
          (injected script tags, inline handlers, eval, unknown hosts), and Armed session verification logs a flagged
          browser session here as "Automation session". They are evidence for review only and add 0 points toward
          automatic kicks or bans.
        </div>
        {threadNote(error)}
        {shown.length === 0 ? (
          <Empty title={snap.total ? 'No detections of that signal yet.' : 'Nothing caught yet.'}>
            {snap.total ? null : 'The guards drop bad input without a word in the arena — anything they catch lands here.'}
          </Empty>
        ) : (
          <div className='adm-scroll max-h-[calc(100vh-420px)]'>
            <table className='adm-table'>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Player</th>
                  <th>Signal</th>
                  <th>Game</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.id}>
                    <td className='whitespace-nowrap' title={new Date(d.ts).toLocaleString()}>
                      {ago(d.ts, snap.now)}
                    </td>
                    <td className='strong'>
                      {d.accountId && onOpen ? (
                        <button
                          type='button'
                          className='text-left underline decoration-[var(--adm-line)] decoration-dotted underline-offset-2 hover:text-[var(--adm-ink)]'
                          onClick={() => onOpen(d.name)}
                        >
                          {d.name}
                        </button>
                      ) : (
                        d.name
                      )}
                      {!d.accountId && <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>guest</span>}
                    </td>
                    <td className={`whitespace-nowrap font-medium ${SIGNAL_CLS[d.kind]}`}>{KIND_LABEL[d.kind]}</td>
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

      {snap.players.length > 0 && (
        <Plate title='Flagged players' sub='Every guard trip, tallied — a repeat offender stays on top even after their lines age out' flush>
          <div className='adm-scroll max-h-[360px]'>
            <table className='adm-table'>
              <thead>
                <tr>
                  <th>Player</th>
                  <th>Signals</th>
                  <th className='num'>Total</th>
                  <th>Last</th>
                </tr>
              </thead>
              <tbody>
                {snap.players.map((p) => (
                  <tr key={p.key}>
                    <td className='strong'>
                      {p.accountId && onOpen ? (
                        <button
                          type='button'
                          className='text-left underline decoration-[var(--adm-line)] decoration-dotted underline-offset-2 hover:text-[var(--adm-ink)]'
                          onClick={() => onOpen(p.name)}
                        >
                          {p.name}
                        </button>
                      ) : (
                        p.name
                      )}
                      {!p.accountId && <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>guest</span>}
                    </td>
                    <td>
                      <div className='flex flex-wrap gap-1'>
                        {KINDS.filter((k) => (p.counts[k] ?? 0) > 0).map((k) => (
                          <span key={k} className={`adm-chip ${SIGNAL_CLS[k]}`}>
                            {KIND_LABEL[k]} <span className='n'>{p.counts[k]}</span>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className='num text-[var(--adm-ink)]'>{fmt(p.total)}</td>
                    <td className='whitespace-nowrap' title={new Date(p.lastTs).toLocaleString()}>
                      {ago(p.lastTs, snap.now)}
                      <span className='ml-1.5 text-[11px] text-[var(--adm-ink-3)]'>{KIND_LABEL[p.lastKind]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Plate>
      )}
    </div>
  );
}

// One sentence for the policy, so nobody has to read the constants to know what
// the server will do on its own.
function enforcementPolicy(e: Enforcement) {
  const minutes = Math.round(e.kickWindowMs / 60_000);
  const hours = Math.round(e.windowMs / 3_600_000);
  const p = e.points;
  return `${e.kickTrips} guard trips in ${minutes} min drop the account from its live match; ${e.banPoints} points in ${hours}h ban it (move speed ${p['move-speed']}, shot origin ${p['shot-origin']}, fire rate ${p['fire-rate']}, frag rate ${p['frag-rate']}, flood ${p['msg-flood']}, chat ${p['chat-rate']}; blocked script/connection and automation-session reports are review-only, 0 points). Guests only get the guard's own drop.`;
}

// A stale refresh shouldn't blank the table that's already on screen.
function threadNote(message: string) {
  if (!message) return null;
  return <div className='px-4 pb-3 text-[12px] text-[var(--adm-warn,#d9a441)]'>Last refresh failed: {message}</div>;
}
