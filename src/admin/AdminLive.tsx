// Admin → Live: the matches running on this game process right now. Staff can
// drop one player, end a whole match, or update it (map, capacity, visibility).
// Kick and end run through the normal leave path, so the player is recorded with
// a partial loss — a staff teardown never grants a win. A new map restarts the
// match on it with fresh scores, the same reset a map vote does. Routes:
// GET /api/admin/matches/live, POST .../:id/kick (body: clientId), .../:id/end
// and .../:id/update (body: mapId?, capacity?, isPublic?).
import { useEffect, useState } from 'react';
import { modeCapacity, type GameMode } from '../game/constants';
import { mapPoolForMode } from '../game/arena-data';
import { postJSON, useLoad, type LiveMatch } from './api';
import { ago, fmt } from './format';
import { MODE_LABEL } from './palette';
import { Avatar, Banner, Empty, ErrorState, Loading, Plate, inputCls, type Msg } from './ui';

// Small label table so the console does not pull in the full map geometry.
const MAP_LABEL: Record<string, string> = {
  causeway: 'Causeway',
  reactor: 'Reactor',
  lounge: 'Lounge',
  nuketown: 'Nuketown',
  foundry: 'Foundry',
  harbor: 'Harbor',
  containeryard: 'Container Yard',
  derrick: 'Derrick',
  bastion: 'Bastion',
  kiln: 'Kiln',
  citadel: 'Citadel',
  zenith: 'Zenith',
};
type Draft = { mapId: string; capacity: number; isPublic: boolean };

export function LiveMatchesTab() {
  const [tick, setTick] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState('');
  const [confirmEnd, setConfirmEnd] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const load = useLoad(`/api/admin/matches/live?n=${tick}`, (r) => (r as { matches: LiveMatch[] }).matches);

  // A light poll: every 10 s another counter bump refetches the list.
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 10_000);
    return () => clearInterval(t);
  }, []);

  const act = async (key: string, url: string, body: object, okText: string): Promise<boolean> => {
    setBusy(key);
    const r = await postJSON<{ ok?: boolean; error?: string }>(url, body);
    setBusy('');
    setConfirmEnd(null);
    load.retry();
    if (!r?.ok) {
      setMsg({
        tone: 'err',
        text:
          r?.error === 'not_found'
            ? 'That match or player is already gone.'
            : r?.error === 'bad_map'
              ? 'That map does not fit this mode.'
              : r?.error === 'bad_capacity'
                ? 'The capacity cannot be lower than the players in the match.'
                : 'Could not do that. Only a signed-in admin session can.',
      });
      return false;
    }
    setMsg({ tone: 'ok', text: okText });
    return true;
  };

  const openEdit = (m: LiveMatch) => {
    setEditing(m.id);
    setDraft({ mapId: m.mapId, capacity: m.capacity, isPublic: m.isPublic });
  };

  const maxCapOf = (m: LiveMatch) =>
    m.mode === 'duel' || m.isRanked ? 2 : modeCapacity(m.mode as GameMode);

  const saveEdit = async (m: LiveMatch) => {
    if (!draft) return;
    const ok = await act(
      `edit:${m.id}`,
      `/api/admin/matches/${encodeURIComponent(m.id)}/update`,
      { mapId: draft.mapId, capacity: draft.capacity, isPublic: draft.isPublic },
      `Updated “${m.name}”.`,
    );
    if (ok) {
      setEditing(null);
      setDraft(null);
    }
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
              <>
                {editing === m.id ? (
                  <>
                    <button
                      type='button'
                      className='adm-btn sm'
                      disabled={busy !== ''}
                      onClick={() => {
                        setEditing(null);
                        setDraft(null);
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type='button'
                      className='adm-btn sm primary'
                      disabled={busy !== ''}
                      onClick={() => void saveEdit(m)}
                    >
                      {busy === `edit:${m.id}` ? 'Saving…' : 'Save changes'}
                    </button>
                  </>
                ) : confirmEnd === m.id ? (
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
                  <>
                    <button
                      type='button'
                      className='adm-btn sm'
                      disabled={busy !== ''}
                      onClick={() => openEdit(m)}
                    >
                      Edit
                    </button>
                    <button
                      type='button'
                      className='adm-btn sm'
                      disabled={busy !== ''}
                      onClick={() => setConfirmEnd(m.id)}
                    >
                      End match
                    </button>
                  </>
                )}
              </>
            }
          >
            {editing === m.id && draft && (
              <div className='flex flex-wrap items-end gap-3 pb-4'>
                <label className='flex flex-col gap-1'>
                  <span className='text-[var(--adm-ink-3)]'>Map</span>
                  <select
                    className={inputCls}
                    value={draft.mapId}
                    onChange={(e) => setDraft({ ...draft, mapId: e.target.value })}
                  >
                    {mapPoolForMode(m.mode).map((id) => (
                      <option key={id} value={id}>
                        {MAP_LABEL[id] ?? id}
                      </option>
                    ))}
                  </select>
                </label>
                <label className='flex flex-col gap-1'>
                  <span className='text-[var(--adm-ink-3)]'>Capacity</span>
                  <input
                    type='number'
                    className={`${inputCls} w-24`}
                    min={Math.max(2, m.players.length)}
                    max={maxCapOf(m)}
                    disabled={maxCapOf(m) === 2}
                    value={draft.capacity}
                    onChange={(e) =>
                      setDraft({ ...draft, capacity: Number(e.target.value) || 2 })
                    }
                  />
                </label>
                <label className='flex items-center gap-2 pb-2'>
                  <input
                    type='checkbox'
                    checked={draft.isPublic}
                    onChange={(e) => setDraft({ ...draft, isPublic: e.target.checked })}
                  />
                  Listed in the server browser
                </label>
                <p className='basis-full text-[var(--adm-ink-3)]'>
                  A new map restarts this match with fresh scores and respawns everyone.
                </p>
              </div>
            )}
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
