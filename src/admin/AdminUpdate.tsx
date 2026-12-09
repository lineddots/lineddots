// Admin → Update: which build the container serves now, which build the release
// feed carries, and a button that asks the supervisor to look right away instead
// of at its next five-minute tick. The supervisor warms the new build behind the
// same proxy before it takes traffic, so an open match finishes on the build it
// started on. Reads and the nudge both go through server/admin.ts, which owns
// the release-feed cache and the supervisor token.
import { useEffect, useState } from 'react';
import { apiFetch } from '../backend';
import { getJSON } from './api';
import { Banner, Plate, type Msg } from './ui';
import { ago } from './format';

type UpdateInfo = {
  running: string; // commit the supervisor serves, or '' when it cannot say
  latest: string; // newest published build, or ''
  updating: boolean; // a swap is warming up right now
  checkedAt: number;
};

const sha = (value: string): string => (/^[0-9a-f]{7,40}$/i.test(value) ? value.slice(0, 12) : '');

// Read the reason too: a 503 carries why the supervisor refused (`self_update_off`
// when the container runs without SELF_UPDATE).
async function postUpdate(): Promise<{ ok: boolean; updating: boolean; error?: string } | null> {
  try {
    const r = await apiFetch('/api/admin/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: '{}',
    });
    const body = (await r.json().catch(() => ({}))) as { ok?: unknown; updating?: unknown; error?: unknown };
    return {
      ok: r.ok && body.ok !== false,
      updating: body.updating === true,
      error: typeof body.error === 'string' ? body.error : undefined,
    };
  } catch {
    return null;
  }
}

export function AdminUpdateTab() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [nudge, setNudge] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const pull = () => {
      void getJSON<UpdateInfo>('/api/admin/update').then((r) => {
        if (!live) return;
        if (r.ok) {
          setInfo(r.data);
          setLoadErr('');
        } else {
          setLoadErr(r.message);
        }
      });
    };
    pull();
    // The supervisor polls on its own, so the panel follows it while it is open.
    timer = setInterval(pull, 10_000);
    return () => {
      live = false;
      if (timer) clearInterval(timer);
    };
  }, [nudge]);

  const running = sha(info?.running ?? '');
  const latest = sha(info?.latest ?? '');
  const known = !!running && !!latest;
  const behind = known && !running.startsWith(latest) && !latest.startsWith(running);
  const updating = info?.updating ?? false;

  const updateNow = async () => {
    setBusy(true);
    setMsg(null);
    const r = await postUpdate();
    setBusy(false);
    if (!r || !r.ok) {
      setMsg({
        tone: 'err',
        text:
          r?.error === 'self_update_off'
            ? 'This container runs with self-update off, so it only changes on a Railway deploy.'
            : 'The supervisor did not take the request. Check that the container runs the self-updating image.',
      });
      return;
    }
    setMsg({
      tone: 'ok',
      text: 'Asked the supervisor to check now. The new build warms up next to this one; players in a match stay on the build they started with.',
    });
    setNudge((n) => n + 1);
  };

  return (
    <div className='flex flex-col gap-5'>
      {loadErr && <Banner msg={{ tone: 'err', text: loadErr }} />}
      <Banner msg={msg} onClose={() => setMsg(null)} />

      <Plate
        title='App build'
        sub='The running container checks the release feed every five minutes and swaps the app process behind its proxy. This asks for that check now.'
        right={
          <span className='flex items-center gap-2 text-[12px] uppercase tracking-[0.08em]'>
            <span className='adm-pulse' data-off={updating ? undefined : ''} aria-hidden />
            <span style={{ color: updating ? 'var(--adm-warn)' : 'var(--adm-ink-3)' }}>
              {updating ? 'Updating' : 'Serving'}
            </span>
          </span>
        }
      >
        <div className='flex flex-col gap-5'>
          <div className='grid gap-4 sm:grid-cols-3'>
            <div className='flex flex-col gap-1'>
              <span className='adm-section-label'>Running build</span>
              <span className='text-[14px] text-[var(--adm-ink)]' title={info?.running || undefined}>
                {running ? <span className='font-mono tabular-nums'>{running}</span> : '—'}
              </span>
            </div>
            <div className='flex flex-col gap-1'>
              <span className='adm-section-label'>Newest build</span>
              <span className='text-[14px] text-[var(--adm-ink)]' title={info?.latest || undefined}>
                {latest ? <span className='font-mono tabular-nums'>{latest}</span> : '—'}
              </span>
            </div>
            <div className='flex flex-col gap-1'>
              <span className='adm-section-label'>Checked</span>
              <span className='text-[14px] text-[var(--adm-ink)]'>{info ? ago(info.checkedAt) : '—'}</span>
            </div>
          </div>

          <div className='flex flex-wrap items-center gap-3 border-t border-[var(--adm-line)] pt-4'>
            <span
              className='text-[13px]'
              style={{ color: behind ? 'var(--adm-warn)' : 'var(--adm-ink-2)' }}
              data-update-state={behind ? 'behind' : known ? 'current' : 'unknown'}
            >
              {behind
                ? 'A newer build is published. Update now, or wait for the next five-minute check.'
                : known
                  ? 'Up to date.'
                  : 'The running build or the published release could not be read.'}
            </span>
            <span className='ml-auto flex flex-wrap items-center gap-2'>
              <button type='button' className='adm-btn' onClick={() => setNudge((n) => n + 1)} data-action='update-check'>
                Check for update
              </button>
              <button
                type='button'
                className='adm-btn primary'
                disabled={busy || updating}
                onClick={() => void updateNow()}
                data-action='update-now'
              >
                {updating ? 'Updating…' : busy ? 'Asking…' : 'Update now'}
              </button>
            </span>
          </div>

          <p className='text-[13px] text-[var(--adm-ink-2)]'>
            The supervisor starts the new build on its own port and waits for its health check before it takes traffic. A
            match that is already running finishes on the build it started on; the next match runs the new one.
          </p>
        </div>
      </Plate>
    </div>
  );
}
