// Admin → Staff: promote or demote an account. The server route is
// POST /api/admin/grant { username, admin } (session-only — the API token is
// refused, so staff access can never be escalated with a bearer token). The
// change applies the next time the target account's profile is fetched, e.g.
// on their next reload.
import { useEffect, useState } from 'react';
import { useAuth } from '../auth';
import { apiFetch } from '../backend';
import { playerCard, type AdminPlayer } from './api';
import { PlayerPicker, PlayerSummary } from './PlayerPicker';
import { Banner, Field, Plate, type Msg } from './ui';

type GrantReply = { ok: true; username: string; admin: boolean };

export function AdminStaffTab({ initialPlayer }: { initialPlayer?: string }) {
  const auth = useAuth();
  const [player, setPlayer] = useState<AdminPlayer | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);

  // Deep link from Players ("Staff").
  useEffect(() => {
    if (!initialPlayer) return;
    let live = true;
    void playerCard(initialPlayer).then((p) => {
      if (live && p) setPlayer(p);
    });
    return () => {
      live = false;
    };
  }, [initialPlayer]);

  useEffect(() => setMsg(null), [player?.id]);

  const self = !!player && player.userName.toLowerCase() === (auth.account?.username ?? '').toLowerCase();
  const makeAdmin = !player?.admin;

  const apply = async () => {
    if (!player || self) return;
    setBusy(true);
    let r: GrantReply | null = null;
    let error = '';
    try {
      const res = await apiFetch('/api/admin/grant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: player.userName, admin: makeAdmin }),
      });
      if (res.ok) r = (await res.json()) as GrantReply;
      else {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        error = body?.error ?? '';
      }
    } catch {
      /* network — handled below */
    }
    setBusy(false);
    if (!r?.ok) {
      setMsg({
        tone: 'err',
        text:
          error === 'last_admin'
            ? 'At least one admin has to remain — promote someone else first.'
            : error === 'self'
              ? 'You can’t remove your own staff access.'
              : error === 'not_found'
                ? 'That account no longer exists.'
                : 'Could not change staff access. Only a signed-in admin session can do this.',
      });
      return;
    }
    setPlayer({ ...player, admin: r.admin });
    setMsg({
      tone: 'ok',
      text: r.admin
        ? `${r.username} is now an admin. They can open Lined Ops after reloading.`
        : `${r.username} is no longer an admin. Their open session loses access on the next reload.`,
    });
  };

  return (
    <div className='flex flex-col gap-5'>
      <Plate
        title='Staff access'
        sub='Admins can open this console and use every Operate tab. Pick an account to promote or demote it.'
      >
        <div className='flex flex-col gap-3'>
          <PlayerPicker value={player} onChange={setPlayer} field='staff-player' label='Account' />
          {player ? (
            <>
              <PlayerSummary
                p={player}
                actions={
                  <span className='adm-chip' aria-pressed={player.admin} data-field='staff-status'>
                    {player.admin ? 'Admin' : 'Not staff'}
                  </span>
                }
              />
              <div className='flex flex-wrap items-end gap-3 border-t border-[var(--adm-line)] pt-3'>
                <Field label={makeAdmin ? 'Promote' : 'Demote'} hint={self ? 'you cannot change your own access' : undefined}>
                  <button
                    type='button'
                    className='adm-btn'
                    style={{ height: 34 }}
                    disabled={busy || self}
                    onClick={() => void apply()}
                    data-action={makeAdmin ? 'staff-promote' : 'staff-demote'}
                  >
                    {busy ? 'Saving…' : makeAdmin ? `Make ${player.userName} admin` : `Remove ${player.userName}’s admin`}
                  </button>
                </Field>
                <span className='pb-2 text-[12px] text-[var(--adm-ink-3)]'>
                  {self ? 'Ask another admin to change your access.' : 'Audit-logged. Applies on their next reload.'}
                </span>
              </div>
            </>
          ) : (
            <p className='text-[13px] text-[var(--adm-ink-3)]'>Pick an account to see whether it is staff.</p>
          )}
          <Banner msg={msg} onClose={() => setMsg(null)} />
        </div>
      </Plate>
      <p className='text-[12px] text-[var(--adm-ink-3)]'>
        Staff changes require a signed-in admin session; the admin API token cannot grant them.
      </p>
    </div>
  );
}
