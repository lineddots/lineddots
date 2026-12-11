// Admin → Servers (docs/MULTI-SERVER.md): the game machines in the shared node
// registry. Staff can stop new matches on a machine (its running matches finish
// there first) and allow them again. Routes: GET /api/admin/servers,
// POST /api/admin/servers/:id/draining (body: { draining }).
import { useEffect, useState } from 'react';
import { postJSON, useLoad, type GameServer } from './api';
import { ago, fmt } from './format';
import { Banner, Empty, ErrorState, Loading, Plate, type Msg } from './ui';

export function ServersTab() {
  const [tick, setTick] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState('');
  const load = useLoad(`/api/admin/servers?n=${tick}`, (r) => (r as { servers: GameServer[] }).servers);

  // A light poll: every 10 s another counter bump refetches the list.
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 10_000);
    return () => clearInterval(t);
  }, []);

  const toggle = async (s: GameServer) => {
    const draining = !s.draining;
    setBusy(s.nodeId);
    const r = await postJSON<{ ok?: boolean }>(
      `/api/admin/servers/${encodeURIComponent(s.nodeId)}/draining`,
      { draining },
    );
    setBusy('');
    load.retry();
    setMsg(
      r?.ok
        ? {
            tone: 'ok',
            text: draining
              ? `No new matches on ${s.nodeId}. Its running matches finish there.`
              : `${s.nodeId} takes new matches again.`,
          }
        : { tone: 'err', text: 'Could not change that server. Only a signed-in admin session can.' },
    );
  };

  if (load.state !== 'ok') {
    return load.state === 'error' ? (
      <ErrorState message={load.message} onRetry={load.retry} />
    ) : (
      <Loading rows={2} />
    );
  }

  const servers = load.data;
  return (
    <div className='flex flex-col gap-4'>
      <Plate
        title='Game servers'
        sub={`${fmt(servers.length)} in the node list · refreshes every 10 s`}
        right={
          <button type='button' className='adm-btn sm' onClick={load.retry} disabled={busy !== ''}>
            Refresh
          </button>
        }
      >
        <Banner msg={msg} onClose={() => setMsg(null)} />
        <p className='text-[var(--adm-ink-3)]'>
          A stopped server finishes the matches it has and gets no new ones. The machine you are using
          is not in this list: it only takes matches when no game server can.
        </p>
      </Plate>

      {servers.length === 0 ? (
        <Plate title='No game servers' sub='Nothing has reported to the node list yet'>
          <Empty title='Nothing here.'>
            Start a machine with <code>LINED_ROLE=game</code> and <code>LINED_PUBLIC_URL</code>. It shows
            up here within five seconds.
          </Empty>
        </Plate>
      ) : (
        servers.map((s) => (
          <Plate
            key={s.nodeId}
            title={
              <span className='flex flex-wrap items-center gap-2'>
                {s.nodeId}
                {s.draining && <span className='adm-chip'>Draining</span>}
                {!s.online && <span className='adm-chip'>Offline</span>}
              </span>
            }
            sub={`${s.url} · ${fmt(s.players)}/${fmt(s.capacity)} players · ${fmt(s.rooms)} matches · last beat ${ago(s.updatedAt)}`}
            right={
              <button
                type='button'
                className='adm-btn sm'
                disabled={busy !== '' || !s.online}
                title={!s.online ? 'This machine is not reporting.' : undefined}
                onClick={() => void toggle(s)}
              >
                {busy === s.nodeId
                  ? 'Saving…'
                  : s.draining
                    ? 'Allow matches'
                    : 'Stop new matches'}
              </button>
            }
          >
            <p className='text-[var(--adm-ink-3)]'>
              {s.draining
                ? 'No new match is placed here. Live matches keep running.'
                : 'New matches can be placed on this machine.'}
            </p>
          </Plate>
        ))
      )}
    </div>
  );
}
