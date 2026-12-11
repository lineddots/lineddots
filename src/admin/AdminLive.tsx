// Admin → Live: the matches running on this game process right now. Staff can
// drop one player or end a whole match. The server runs both through the normal
// leave path, so the player is recorded with a partial loss — a staff teardown
// never grants a win. Routes: GET /api/admin/matches/live,
// POST /api/admin/matches/:id/kick (body: clientId) and .../:id/end.
import { useEffect, useState } from 'react';
import { postJSON, useLoad, type LiveMatch } from './api';
import { ago, fmt } from './format';
import { MODE_LABEL } from './palette';
import { Avatar, Banner, Empty, ErrorState, Loading, Plate, type Msg } from './ui';

export function LiveMatchesTab() {
  const [tick, setTick] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState('');
  const [confirmEnd, setConfirmEnd] = useState<string | null>(null);
  const load = useLoad(`/api/admin/matches/live?n=${tick}`, (r) => (r as { matches: LiveMatch[] }).matches);

  // A light poll: every 10 s another counter bump refetches the list.
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 10_000);
    return () => clearInterval(t);
  }, []);

  const act = async (key: string, url: string, body: object, okText: string) => {
    setBusy(key);
    const r = await postJSON<{ ok?: boolean; error?: string }>(url, body);
    setBusy('');
    setConfirmEnd(null);
    if (!r?.ok) {
      setMsg({
        tone: 'err',
        text:
          r?.error === 'not_found'
            ? 'That match or player is already gone.'
            : 'Could not do that. Only a signed-in admin session can.',
      });
      load.retry();
      return;
    }
    setMsg({ tone: 'ok', text: okText });
    load.retry();
  };

  if (load.state !== 'ok') {
    return load.state === 'error' ? (
      <ErrorState message={load.message} onRetry={load.retry} />
    ) : (
      <Loading rows={3} />
    );
  }

  const matches = load.data;
  return (
    <div className='flex flex-col gap-4'>
      <Plate
        title='Live matches'
        sub={`${fmt(matches.length)} running · one row per room on this game process · refreshes every 10 s`}
        right={
          <button type='button' className='adm-btn sm' onClick={load.retry} disabled={busy !== ''}>
            Refresh
          </button>
        }
      >
        <Banner msg={msg} onClose={() => setMsg(null)} />
        {matches.length === 0 ? (
          <Empty title='No live matches.'>A match shows here once players are in a room.</Empty>
        ) : (
          <p className='text-[var(--adm-ink-3)]'>
            Ending a match or removing a player records what they played so far as a partial loss, so
            staff teardown cannot hand out a win.
          </p>
        )}
      </Plate>
      {matches.map((m) => {
        const key = `end:${m.id}`;
        return (
          <Plate
            key={m.id}
            title={
              <span className='flex flex-wrap items-center gap-2'>
                {m.name}
                {m.isRanked && <span className='adm-chip'>Ranked</span>}
                {!m.isPublic && <span className='adm-chip'>Private</span>}
              </span>
            }
            sub={`${MODE_LABEL[m.mode] ?? m.mode} · ${m.mapId} · ${
              m.state === 'voting' ? 'Map vote' : 'Live'
            } · started ${ago(m.matchStartAt)} · ${fmt(m.spectators)} watching · ${fmt(
              m.players.length,
            )}/${fmt(m.capacity)} players`}
            right={
              confirmEnd === m.id ? (
                <>
                  <button
                    type='button'
                    className='adm-btn sm danger'
                    disabled={busy !== ''}
                    onClick={() =>
                      void act(
                        key,
                        `/api/admin/matches/${encodeURIComponent(m.id)}/end`,
                        {},
                        `Ended “${m.name}”. The players are back in the lobby.`,
                      )
                    }
                  >
                    {busy === key ? 'Ending…' : 'Yes, end match'}
                  </button>
                  <button type='button' className='adm-btn sm' onClick={() => setConfirmEnd(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type='button'
                  className='adm-btn sm'
                  disabled={busy !== ''}
                  onClick={() => setConfirmEnd(m.id)}
                >
                  End match
                </button>
              )
            }
          >
            <ul className='flex flex-col gap-2'>
              {m.players.map((p) => {
                const kickKey = `kick:${m.id}:${p.clientId}`;
                return (
                  <li key={p.clientId} className='flex flex-wrap items-center gap-3'>
                    <Avatar name={p.name} />
                    <span className='min-w-0 truncate text-[var(--adm-ink)]'>{p.name}</span>
                    {p.team !== null && (
                      <span className='text-[var(--adm-ink-3)]'>Team {p.team + 1}</span>
                    )}
                    {!p.connected && <span className='text-[var(--adm-warn)]'>reconnecting</span>}
                    <span className='text-[var(--adm-ink-2)]'>
                      {fmt(p.kills)} kills · {fmt(p.deaths)} deaths
                    </span>
                    <button
                      type='button'
                      className='adm-btn sm'
                      disabled={busy !== ''}
                      onClick={() =>
                        void act(
                          kickKey,
                          `/api/admin/matches/${encodeURIComponent(m.id)}/kick`,
                          { clientId: p.clientId },
                          `Removed ${p.name} from “${m.name}”.`,
                        )
                      }
                    >
                      {busy === kickKey ? 'Removing…' : 'Kick'}
                    </button>
                  </li>
                );
              })}
            </ul>
          </Plate>
        );
      })}
    </div>
  );
}
