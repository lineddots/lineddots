// Admin → Servers (docs/MULTI-SERVER.md): the game machines in the shared node
// registry. Staff stop new matches on a machine (its running matches finish
// there first), cap how many players it takes, stop or allow the whole fleet at
// once, and forget a machine that stopped reporting. Routes: GET
// /api/admin/servers, POST /api/admin/servers/drain, POST
// /api/admin/servers/:id/draining, POST /api/admin/servers/:id/capacity,
// DELETE /api/admin/servers/:id.
import { useEffect, useState } from 'react';
import { delJSON, postJSON, useLoad, type GameServer } from './api';
import { ago, fmt } from './format';
import { Banner, Empty, ErrorState, Loading, Plate, type Msg } from './ui';

export function ServersTab() {
  const [tick, setTick] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState('');
  // Unsaved capacity text per machine (undefined = show the saved cap).
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const load = useLoad(`/api/admin/servers?n=${tick}`, (r) => (r as { servers: GameServer[] }).servers);

  // A light poll: every 10 s another counter bump refetches the list.
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 10_000);
    return () => clearInterval(t);
  }, []);

  // The cap placement uses: the console override, else what the machine reports.
  const capOf = (s: GameServer) => s.capacityOverride ?? s.capacity;
  const capText = (s: GameServer) =>
    drafts[s.nodeId] ?? (s.capacityOverride == null ? '' : String(s.capacityOverride));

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

  const toggleAll = async (draining: boolean) => {
    setBusy('all');
    const r = await postJSON<{ ok?: boolean; nodes?: number }>('/api/admin/servers/drain', { draining });
    setBusy('');
    load.retry();
    if (!r?.ok) {
      setMsg({ tone: 'err', text: 'Could not change the fleet. Only a signed-in admin session can.' });
      return;
    }
    setMsg({
      tone: 'ok',
      text: draining
        ? `No new matches on any server (${fmt(r.nodes ?? 0)} changed). Running matches finish there.`
        : `Every server takes new matches again (${fmt(r.nodes ?? 0)} changed).`,
    });
  };

  const saveCap = async (s: GameServer, clear: boolean) => {
    const text = capText(s).trim();
    const n = clear || text === '' ? null : Number(text);
    if (n !== null && (!Number.isFinite(n) || n < 1 || n > 100_000)) {
      setMsg({ tone: 'err', text: 'A capacity cap is a whole number from 1 to 100000, or empty for none.' });
      return;
    }
    setBusy(`cap:${s.nodeId}`);
    const r = await postJSON<{ ok?: boolean }>(
      `/api/admin/servers/${encodeURIComponent(s.nodeId)}/capacity`,
      { capacity: n === null ? null : Math.round(n) },
    );
    setBusy('');
    setDrafts((d) => ({ ...d, [s.nodeId]: '' }));
    load.retry();
    setMsg(
      r?.ok
        ? {
            tone: 'ok',
            text:
              n === null
                ? `${s.nodeId} uses its own capacity again (${fmt(s.capacity)}).`
                : `${s.nodeId} takes at most ${fmt(n)} players now.`,
          }
        : { tone: 'err', text: 'Could not save the capacity cap.' },
    );
  };

  const forget = async (s: GameServer) => {
    setBusy(`forget:${s.nodeId}`);
    const ok = await delJSON(`/api/admin/servers/${encodeURIComponent(s.nodeId)}`);
    setBusy('');
    load.retry();
    setMsg(
      ok
        ? { tone: 'ok', text: `${s.nodeId} is out of the server list. Its matches (if any) are over.` }
        : {
            tone: 'err',
            text: 'Could not forget it. A machine that is still reporting cannot be removed — stop it and wait 15 s.',
          },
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
          <span className='flex flex-wrap items-center gap-2'>
            <button
              type='button'
              className='adm-btn sm danger'
              disabled={busy !== '' || servers.length === 0}
              onClick={() => void toggleAll(true)}
            >
              Stop all
            </button>
            <button
              type='button'
              className='adm-btn sm'
              disabled={busy !== '' || servers.length === 0}
              onClick={() => void toggleAll(false)}
            >
              Allow all
            </button>
            <button type='button' className='adm-btn sm' onClick={load.retry} disabled={busy !== ''}>
              Refresh
            </button>
          </span>
        }
      >
        <Banner msg={msg} onClose={() => setMsg(null)} />
        <p className='text-[var(--adm-ink-3)]'>
          A stopped server finishes the matches it has and gets no new ones. A capacity cap keeps
          matches off it once it has that many players, without touching its config. The machine you
          are using is not in this list: it only takes matches when no game server can.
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
                {s.capacityOverride != null && <span className='adm-chip'>Capped</span>}
              </span>
            }
            sub={`${s.url} · ${fmt(s.players)}/${fmt(capOf(s))} players${s.capacityOverride != null ? ` (it reports ${fmt(s.capacity)})` : ''} · ${fmt(s.rooms)} matches · last beat ${ago(s.updatedAt)}`}
            right={
              <span className='flex flex-wrap items-center gap-2'>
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
                {!s.online && (
                  <button
                    type='button'
                    className='adm-btn sm ghost'
                    disabled={busy !== ''}
                    title='Remove a machine that stopped reporting from the list.'
                    onClick={() => void forget(s)}
                  >
                    {busy === `forget:${s.nodeId}` ? 'Removing…' : 'Forget'}
                  </button>
                )}
              </span>
            }
          >
            <p className='text-[var(--adm-ink-3)]'>
              {s.draining
                ? 'No new match is placed here. Live matches keep running.'
                : 'New matches can be placed on this machine.'}
            </p>
            <div className='flex flex-wrap items-end gap-2'>
              <label className='flex flex-col gap-1 text-[var(--adm-ink-3)]'>
                <span>Capacity cap</span>
                <input
                  className='adm-input mono w-28'
                  style={{ height: 30 }}
                  inputMode='numeric'
                  placeholder={String(s.capacity)}
                  value={capText(s)}
                  aria-label={`Capacity cap for ${s.nodeId}`}
                  data-field='server-capacity'
                  onChange={(e) => setDrafts((d) => ({ ...d, [s.nodeId]: e.target.value.replace(/[^0-9]/g, '') }))}
                />
              </label>
              <button
                type='button'
                className='adm-btn sm'
                disabled={busy !== ''}
                onClick={() => void saveCap(s, false)}
              >
                {busy === `cap:${s.nodeId}` ? 'Saving…' : 'Save cap'}
              </button>
              {s.capacityOverride != null && (
                <button
                  type='button'
                  className='adm-btn sm ghost'
                  disabled={busy !== ''}
                  onClick={() => void saveCap(s, true)}
                >
                  Use its own ({fmt(s.capacity)})
                </button>
              )}
            </div>
          </Plate>
        ))
      )}
    </div>
  );
}
