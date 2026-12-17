// Admin → Bots: create bot accounts and start, stop or remove them. The
// server-side runner (server/bot-runner.ts) opens a game socket for each bot,
// so a bot joins a public match even when no players are online. Routes:
// GET /api/admin/bots, POST /api/admin/bots { username, difficulty },
// POST .../:id/start, .../:id/stop, DELETE .../:id. Session-only.
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../backend';
import { getJSON } from './api';
import { fmt } from './format';
import { Banner, Empty, ErrorState, Field, Loading, Plate, inputCls, type Msg } from './ui';

type Difficulty = 'easy' | 'medium' | 'hard';
type BotStatus = 'stopped' | 'starting' | 'running' | 'reconnecting' | 'error';
type AdminBot = {
  userId: string;
  username: string;
  difficulty: Difficulty;
  enabled: boolean;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  status: BotStatus;
  roomId: string;
  mapId: string;
  mode: string;
  frags: number;
  deaths: number;
  error: string;
};
type BotsReply = { bots: AdminBot[]; ready: boolean; max: number };

const STATUS_LABEL: Record<BotStatus, string> = {
  stopped: 'Stopped',
  starting: 'Joining match',
  running: 'Playing',
  reconnecting: 'Reconnecting',
  error: 'Error',
};

async function send(
  url: string,
  method: 'POST' | 'DELETE',
  body?: object,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiFetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      credentials: 'same-origin',
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return { ok: true };
    const b = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: b?.error ?? '' };
  } catch {
    return { ok: false, error: '' };
  }
}

function errText(code?: string): string {
  switch (code) {
    case 'bad_username':
      return 'Use 3–20 letters, numbers or underscores for the bot name.';
    case 'reserved':
      return 'That username is reserved.';
    case 'profane':
      return 'Pick another username.';
    case 'taken':
      return 'That username is already taken.';
    case 'too_many_bots':
      return 'The bot limit is reached. Remove a bot first.';
    case 'bad_difficulty':
      return 'Pick a skill level.';
    case 'no_game':
      return 'This server is not running the game process, so bots cannot start here.';
    case 'not_found':
      return 'That bot no longer exists.';
    default:
      return 'That did not work. Only a signed-in admin session can manage bots.';
  }
}

export function AdminBotsTab() {
  const [data, setData] = useState<BotsReply | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [username, setUsername] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [busy, setBusy] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);

  // Poll in place: keep the last list on screen while the next fetch runs, so
  // the tab (and the create form) never flashes back to a loading state.
  const refresh = useCallback(async () => {
    const r = await getJSON<BotsReply>(`/api/admin/bots?t=${Date.now()}`);
    if (r.ok) {
      setData(r.data);
      setLoadErr('');
    } else {
      setLoadErr(r.message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [refresh]);

  if (!data) {
    return loadErr ? (
      <ErrorState message={loadErr} onRetry={() => void refresh()} />
    ) : (
      <Loading rows={3} />
    );
  }

  const { bots, ready, max } = data;
  const bot = (b: AdminBot) => `/api/admin/bots/${encodeURIComponent(b.userId)}`;

  const create = async () => {
    const name = username.trim();
    if (!name) {
      setMsg({ tone: 'err', text: 'Enter a username for the bot account.' });
      return;
    }
    setBusy('create');
    const r = await send('/api/admin/bots', 'POST', { username: name, difficulty });
    setBusy('');
    void refresh();
    if (!r.ok) {
      setMsg({ tone: 'err', text: errText(r.error) });
      return;
    }
    setUsername('');
    setMsg({
      tone: 'ok',
      text: `Created ${name}. The bot joined a match and is playing.`,
    });
  };

  const act = async (
    key: string,
    url: string,
    method: 'POST' | 'DELETE',
    okText: string,
  ) => {
    setBusy(key);
    const r = await send(url, method, method === 'POST' ? {} : undefined);
    setBusy('');
    setConfirmDelete(null);
    void refresh();
    if (!r.ok) {
      setMsg({ tone: 'err', text: errText(r.error) });
      return;
    }
    setMsg({ tone: 'ok', text: okText });
  };

  return (
    <div className='flex flex-col gap-4'>
      <Plate
        title='Bots'
        sub={`${fmt(bots.length)}/${fmt(max)} bot accounts · the server plays each bot on its own account · refreshes every 4 s`}
        right={
          <button
            type='button'
            className='adm-btn sm'
            onClick={() => void refresh()}
            disabled={busy !== ''}
          >
            Refresh
          </button>
        }
      >
        <div className='flex flex-col gap-4'>
          {!ready && (
            <p className='text-[13px] text-[var(--adm-warn)]'>
              The bot runner is not available on this process. Bot creation and start are disabled.
            </p>
          )}
          <div className='flex flex-wrap items-end gap-3'>
            <Field label='Bot account' hint='3–20 letters, numbers, underscores'>
              <input
                className={inputCls}
                value={username}
                maxLength={20}
                placeholder='e.g. Rusty'
                autoComplete='off'
                spellCheck={false}
                onChange={(e) => setUsername(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && busy === '') void create();
                }}
              />
            </Field>
            <Field label='Skill'>
              <select
                className={inputCls}
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as Difficulty)}
              >
                <option value='easy'>Easy</option>
                <option value='medium'>Medium</option>
                <option value='hard'>Hard</option>
              </select>
            </Field>
            <button
              type='button'
              className='adm-btn primary'
              style={{ height: 34 }}
              disabled={busy !== '' || !ready || bots.length >= max}
              onClick={() => void create()}
            >
              {busy === 'create' ? 'Creating…' : 'Create bot & play'}
            </button>
          </div>
          <p className='text-[12px] text-[var(--adm-ink-3)]'>
            With no players online, a bot opens a public match of its own. Two bots join the same
            open match and fight each other. Bots keep playing across server restarts until stopped.
          </p>
          <Banner msg={msg} onClose={() => setMsg(null)} />
          {bots.length === 0 ? (
            <Empty title='No bots yet.'>
              Create a bot account above. It joins a public match and plays right away.
            </Empty>
          ) : (
            <ul className='flex flex-col gap-2'>
              {bots.map((b) => {
                const startKey = `start:${b.userId}`;
                const stopKey = `stop:${b.userId}`;
                const delKey = `del:${b.userId}`;
                const live = b.status === 'running' || b.status === 'starting' || b.status === 'reconnecting';
                return (
                  <li
                    key={b.userId}
                    className='flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[6px] border border-[var(--adm-line)] px-3 py-2'
                  >
                    <span className='min-w-[140px] font-medium text-[var(--adm-ink)]'>
                      {b.username}
                    </span>
                    <span className='w-16 text-[var(--adm-ink-3)] capitalize'>{b.difficulty}</span>
                    <span className='min-w-[180px] text-[var(--adm-ink-2)]'>
                      <span className='adm-chip mr-2'>{STATUS_LABEL[b.status]}</span>
                      {b.status === 'running' && b.mapId && (
                        <span>
                          {b.mapId}
                          {b.mode ? ` · ${b.mode}` : ''}
                        </span>
                      )}
                      {b.status === 'error' && b.error && (
                        <span className='text-[var(--adm-bad)]'>{b.error}</span>
                      )}
                    </span>
                    <span className='text-[var(--adm-ink-2)]'>
                      {fmt(b.frags)} kills · {fmt(b.deaths)} deaths
                    </span>
                    <span className='ml-auto flex items-center gap-2'>
                      {live ? (
                        <button
                          type='button'
                          className='adm-btn sm'
                          disabled={busy !== ''}
                          onClick={() =>
                            void act(
                              stopKey,
                              `${bot(b)}/stop`,
                              'POST',
                              `Stopped ${b.username}. Its match slot is freed.`,
                            )
                          }
                        >
                          {busy === stopKey ? 'Stopping…' : 'Stop'}
                        </button>
                      ) : (
                        <button
                          type='button'
                          className='adm-btn sm primary'
                          disabled={busy !== '' || !ready}
                          onClick={() =>
                            void act(
                              startKey,
                              `${bot(b)}/start`,
                              'POST',
                              `Started ${b.username}. It is joining a match.`,
                            )
                          }
                        >
                          {busy === startKey ? 'Starting…' : 'Start'}
                        </button>
                      )}
                      {confirmDelete === b.userId ? (
                        <>
                          <button
                            type='button'
                            className='adm-btn sm danger'
                            disabled={busy !== ''}
                            onClick={() =>
                              void act(
                                delKey,
                                bot(b),
                                'DELETE',
                                `Removed ${b.username} and its account.`,
                              )
                            }
                          >
                            {busy === delKey ? 'Removing…' : 'Yes, remove'}
                          </button>
                          <button
                            type='button'
                            className='adm-btn sm'
                            onClick={() => setConfirmDelete(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type='button'
                          className='adm-btn sm'
                          disabled={busy !== ''}
                          onClick={() => setConfirmDelete(b.userId)}
                        >
                          Remove
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Plate>
      <p className='text-[12px] text-[var(--adm-ink-3)]'>
        Bot management needs a signed-in admin session; the read-only admin API token cannot create
        or start bots.
      </p>
    </div>
  );
}
