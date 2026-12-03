// Admin → Bans: pick an account and ban it with a reason, or lift an existing
// ban. Bans are account-wide: every session is revoked and any live game socket
// is closed immediately. The server route is POST /api/admin/ban (session-only,
// audit-logged); GET /api/admin/bans backs the current-ban list.
import { useEffect, useState } from 'react';
import { apiFetch } from '../backend';
import { playerCard, useLoad, type AdminPlayer } from './api';
import { ago } from './format';
import { PlayerPicker, PlayerSummary } from './PlayerPicker';
import { Banner, Empty, ErrorState, Field, Loading, Plate, type Msg } from './ui';

type BanRow = { id: string; username: string; reason: string; bannedAt: number };
type BanReply = { ok?: boolean; error?: string; username?: string; banned?: boolean };

export function AdminBansTab({ initialPlayer }: { initialPlayer?: string }) {
  const [player, setPlayer] = useState<AdminPlayer | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const bansLoad = useLoad('/api/admin/bans', (r) => (r as { bans: BanRow[] }).bans);

  // Deep link from Players ("Ban").
  useEffect(() => {
    if (!initialPlayer) return;
    let live = true;
    void playerCard(initialPlayer).then((p) => {
      if (!live || !p) return;
      setPlayer(p);
      setReason(p.banned ? p.banReason : '');
    });
    return () => {
      live = false;
    };
  }, [initialPlayer]);

  const choosePlayer = (p: AdminPlayer | null) => {
    setPlayer(p);
    setMsg(null);
    setReason(p?.banned ? p.banReason : '');
  };

  const apply = async (target: AdminPlayer, banned: boolean, why: string) => {
    setBusy(true);
    let reply: BanReply | null = null;
    try {
      const res = await apiFetch('/api/admin/ban', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: target.userName, banned, reason: why }),
      });
      reply = (await res.json().catch(() => null)) as BanReply | null;
      if (!res.ok) {
        const error = reply?.error ?? '';
        setMsg({
          tone: 'err',
          text:
            error === 'reason_required'
              ? 'Add a reason before banning someone.'
              : error === 'target_admin'
                ? 'Demote this account first — staff accounts cannot be banned.'
                : error === 'self'
                  ? 'You can’t ban your own account.'
                  : error === 'not_found'
                    ? 'That account no longer exists.'
                    : 'Could not update the ban. Only a signed-in admin session can do this.',
        });
        setBusy(false);
        return;
      }
    } catch {
      setMsg({ tone: 'err', text: 'Network error. Try again.' });
      setBusy(false);
      return;
    }
    setBusy(false);
    // Re-read the card and list so flags, reason and dates are authoritative.
    const fresh = await playerCard(target.id);
    if (fresh) {
      setPlayer(fresh);
      setReason(fresh.banned ? fresh.banReason : '');
    }
    bansLoad.retry();
    setMsg({
      tone: 'ok',
      text: banned
        ? `${target.userName} is banned. Their sessions were revoked and live game sockets closed.`
        : `${target.userName} is unbanned and can log in again.`,
    });
  };

  const unbanFromList = async (row: BanRow) => {
    setBusy(true);
    try {
      const res = await apiFetch('/api/admin/ban', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: row.username, banned: false }),
      });
      if (!res.ok) {
        setMsg({ tone: 'err', text: 'Could not lift that ban. Try again.' });
        return;
      }
      setMsg({ tone: 'ok', text: `${row.username} is unbanned.` });
      if (player?.id === row.id) {
        const fresh = await playerCard(row.id);
        if (fresh) {
          setPlayer(fresh);
          setReason(fresh.banned ? fresh.banReason : '');
        }
      }
      bansLoad.retry();
    } catch {
      setMsg({ tone: 'err', text: 'Network error. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className='flex flex-col gap-5'>
      <Plate
        title='Ban an account'
        sub='Bans are account-wide and immediate: the player is signed out everywhere and removed from any live match. Staff accounts must be demoted first.'
      >
        <div className='flex flex-col gap-3'>
          <PlayerPicker value={player} onChange={choosePlayer} field='ban-player' label='Account' />
          {player ? (
            <>
              <PlayerSummary
                p={player}
                actions={
                  <span className='adm-chip' aria-pressed={player.banned} data-field='ban-status'>
                    {player.banned ? 'Banned' : 'Not banned'}
                  </span>
                }
              />
              {player.banned ? (
                <div className='flex flex-wrap items-end gap-3 border-t border-[var(--adm-line)] pt-3'>
                  <div className='min-w-0 flex-1'>
                    <div className='adm-label'>Current ban</div>
                    <p className='mt-1 text-[13px] text-[var(--adm-ink-2)]'>
                      {player.banReason || 'No reason recorded.'}
                    </p>
                    <p className='mt-0.5 text-[12px] text-[var(--adm-ink-3)]'>
                      Banned {player.bannedAt ? ago(player.bannedAt) : '—'}
                    </p>
                  </div>
                  <button
                    type='button'
                    className='adm-btn'
                    style={{ height: 34 }}
                    disabled={busy}
                    onClick={() => void apply(player, false, '')}
                    data-action='ban-lift'
                  >
                    {busy ? 'Saving…' : `Unban ${player.userName}`}
                  </button>
                </div>
              ) : (
                <div className='flex flex-col gap-3 border-t border-[var(--adm-line)] pt-3 sm:flex-row sm:items-end'>
                  <Field label='Reason' hint='shown to staff in the audit log' className='min-w-0 flex-1'>
                    <input
                      className='adm-input'
                      style={{ height: 34 }}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={200}
                      placeholder='e.g. cheating, hate speech, ban evasion'
                      data-field='ban-reason'
                    />
                  </Field>
                  <button
                    type='button'
                    className='adm-btn danger'
                    style={{ height: 34 }}
                    disabled={busy || !reason.trim()}
                    onClick={() => void apply(player, true, reason)}
                    data-action='ban-account'
                  >
                    {busy ? 'Saving…' : `Ban ${player.userName}`}
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className='text-[13px] text-[var(--adm-ink-3)]'>Pick an account to ban or unban it.</p>
          )}
          <Banner msg={msg} onClose={() => setMsg(null)} />
        </div>
      </Plate>

      <Plate
        title='Currently banned'
        sub={
          bansLoad.state === 'ok'
            ? `${bansLoad.data.length} account${bansLoad.data.length === 1 ? '' : 's'} banned`
            : 'Loading…'
        }
        flush
        right={
          <button type='button' className='adm-btn sm' onClick={bansLoad.retry} disabled={busy}>
            Refresh
          </button>
        }
      >
        {bansLoad.state === 'loading' ? (
          <div className='px-4 pb-4'>
            <Loading rows={4} />
          </div>
        ) : bansLoad.state === 'error' ? (
          <ErrorState message={bansLoad.message} onRetry={bansLoad.retry} />
        ) : bansLoad.data.length === 0 ? (
          <Empty title='No banned accounts'>Bans you apply will appear here.</Empty>
        ) : (
          <div className='adm-scroll max-h-[46vh]'>
            <table className='adm-table'>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Reason</th>
                  <th>Banned</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {bansLoad.data.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <span className='flex items-center gap-2'>
                        <span className='strong'>{row.username}</span>
                        <span className='adm-flag banned'>Banned</span>
                      </span>
                    </td>
                    <td className='max-w-[36ch] truncate' title={row.reason}>
                      {row.reason || '—'}
                    </td>
                    <td className='whitespace-nowrap'>{row.bannedAt ? ago(row.bannedAt) : '—'}</td>
                    <td className='text-right'>
                      <button
                        type='button'
                        className='adm-btn sm'
                        disabled={busy}
                        onClick={() => void unbanFromList(row)}
                        data-action='ban-list-lift'
                        data-player={row.username}
                      >
                        Unban
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Plate>
      <p className='text-[12px] text-[var(--adm-ink-3)]'>
        Bans require a signed-in admin session; the read-only admin API token cannot apply them.
      </p>
    </div>
  );
}
