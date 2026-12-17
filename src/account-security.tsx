import { useEffect, useState } from 'react';
import { DeckButton, ModalShell, TextButton } from './deck';
import { Field } from './panels/parts';
import type { AuthApi, SecurityStatus } from './auth';

// Security sheet: an authenticator app (TOTP) as a second step after the
// password, and passkeys as a passwordless way in. Both are optional and both
// leave the recovery code working, so losing a phone is never a lockout.

const MESSAGES: Record<string, string> = {
  invalid: 'Wrong password.',
  bad_totp: 'That code did not work. Check your app and try again.',
  no_setup: 'Start the setup again.',
  rate_limited: 'Too many attempts. Wait a minute.',
  cancelled: 'Passkey cancelled.',
  unsupported: 'This browser cannot use passkeys.',
  exists: 'That passkey is already added.',
  challenge_expired: 'That took too long. Try again.',
  failed: 'That did not work. Try again.',
  network: 'Network error. Try again.',
};

const say = (code: string | null | undefined): string =>
  (code && MESSAGES[code]) || 'That did not work. Try again.';

const groupSecret = (secret: string): string => secret.replace(/(.{4})(?=.)/g, '$1 ');

const addedOn = (ts: number): string =>
  ts ? new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';

export function AccountSecurityModal({ auth, onClose }: { auth: AuthApi; onClose: () => void }) {
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Authenticator app enrolment (the secret is only shown while setting up).
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [password, setPassword] = useState('');
  // Passkeys.
  const [keyName, setKeyName] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  // API keys: the fresh secret is kept in memory only until the sheet closes.
  const [botLabel, setBotLabel] = useState('');
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [keyCopied, setKeyCopied] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);

  // The auth object is rebuilt on every parent render; hold the first one so the
  // initial load runs once (its callbacks are stable).
  const [api] = useState(auth);

  const refresh = async () => {
    const s = await api.security();
    if (s) setStatus(s);
    else setErr('Could not load your security settings. Try again.');
    return s;
  };

  useEffect(() => {
    let live = true;
    void api.security().then((s) => {
      if (!live) return;
      if (s) setStatus(s);
      else setErr('Could not load your security settings. Try again.');
    });
    return () => {
      live = false;
    };
  }, [api]);

  const startSetup = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    const r = await auth.startTotp();
    setBusy(false);
    if (r.secret) {
      setSetup({ secret: r.secret, uri: r.uri ?? '' });
      setCode('');
      setCopied(false);
    } else setErr(say(r.error));
  };

  const enable = async () => {
    if (busy) return;
    if (!/^\d{6}$/.test(code.replace(/\D/g, ''))) {
      setErr('Enter the 6-digit code from your app.');
      return;
    }
    setBusy(true);
    setErr(null);
    const failure = await auth.enableTotp(code);
    setBusy(false);
    if (failure) {
      setErr(say(failure));
      return;
    }
    setSetup(null);
    setCode('');
    await refresh();
  };

  const disable = async () => {
    if (busy) return;
    if (!password) {
      setErr('Enter your password.');
      return;
    }
    setBusy(true);
    setErr(null);
    const failure = await auth.disableTotp(password);
    setBusy(false);
    if (failure) {
      setErr(say(failure));
      return;
    }
    setConfirmOff(false);
    setPassword('');
    await refresh();
  };

  const addKey = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    const failure = await auth.addPasskey(keyName.trim() || 'This device');
    setBusy(false);
    if (failure) {
      setErr(say(failure));
      return;
    }
    setKeyName('');
    await refresh();
  };

  const removeKey = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    const failure = await auth.removePasskey(id);
    setBusy(false);
    setConfirmRemove(null);
    if (failure) {
      setErr(say(failure));
      return;
    }
    await refresh();
  };

  const copySecret = async () => {
    if (!setup) return;
    try {
      await navigator.clipboard.writeText(setup.secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const createKey = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    const r = await auth.createApiKey(botLabel.trim() || 'Bot');
    setBusy(false);
    if (r.key) {
      setFreshKey(r.key);
      setKeyCopied(false);
      setBotLabel('');
      await refresh();
    } else setErr(r.error === 'too_many_keys' ? 'You already have the most keys allowed. Remove one first.' : say(r.error));
  };

  const revokeKey = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    const failure = await auth.revokeApiKey(id);
    setBusy(false);
    setConfirmRevoke(null);
    if (failure) {
      setErr(say(failure));
      return;
    }
    await refresh();
  };

  const copyKey = async () => {
    if (!freshKey) return;
    try {
      await navigator.clipboard.writeText(freshKey);
      setKeyCopied(true);
    } catch {
      setKeyCopied(false);
    }
  };

  const card = 'flex flex-col gap-3 border border-white/10 bg-black/30 p-4';
  const note = 'font-sans text-[12px] leading-relaxed text-white/60';
  const badge = (on: boolean) =>
    `shrink-0 border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] ${
      on ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200' : 'border-white/15 text-white/45'
    }`;

  return (
    <ModalShell
      title='Security'
      onClose={onClose}
      size='sm'
      footer={({ close }) => (
        <TextButton onClick={close} sound='uiBack'>
          Close
        </TextButton>
      )}
    >
      <p className={note}>
        Add a second step to your password, or sign in without one. Your recovery code still works if you
        lose a device.
      </p>

      <div className={card}>
        <div className='flex items-start justify-between gap-3'>
          <div className='flex flex-col gap-1'>
            <div className='deck-label'>Authenticator app</div>
            <p className={note}>
              {status?.totp
                ? 'On. After your password, a 6-digit code from your app is required.'
                : 'Off. Your password alone signs you in.'}
            </p>
          </div>
          <span className={badge(!!status?.totp)}>{status?.totp ? 'On' : 'Off'}</span>
        </div>

        {status?.totp ? (
          confirmOff ? (
            <div className='flex flex-col gap-3 border-t border-white/10 pt-3'>
              <Field label='Password' hint='Turning off the second step needs your password.'>
                {(p) => (
                  <input
                    {...p}
                    name='totp-off-password'
                    type='password'
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete='current-password'
                    className='deck-input'
                  />
                )}
              </Field>
              <div className='flex items-center gap-2'>
                <DeckButton onClick={() => void disable()} solid accent='emerald' size='sm' disabled={busy}>
                  Turn off
                </DeckButton>
                <TextButton
                  onClick={() => {
                    setConfirmOff(false);
                    setPassword('');
                    setErr(null);
                  }}
                >
                  Cancel
                </TextButton>
              </div>
            </div>
          ) : (
            <div className='border-t border-white/10 pt-3'>
              <TextButton onClick={() => setConfirmOff(true)}>Turn off</TextButton>
            </div>
          )
        ) : setup ? (
          <div className='flex flex-col gap-3 border-t border-white/10 pt-3'>
            <p className={note}>
              1. Add this key to your app (Google Authenticator, 1Password, Authy and others all work).
            </p>
            <div className='flex items-center gap-2'>
              <input
                readOnly
                value={groupSecret(setup.secret)}
                aria-label='Authenticator key'
                onFocus={(e) => e.currentTarget.select()}
                className='deck-input min-w-0 flex-1 font-mono tracking-[0.1em]'
              />
              <DeckButton onClick={() => void copySecret()} size='sm' center sound='uiConfirm'>
                {copied ? 'Copied' : 'Copy'}
              </DeckButton>
            </div>
            {setup.uri && (
              <a href={setup.uri} className='font-sans text-[12px] text-cyan-300/80 underline hover:text-cyan-200'>
                Open in your authenticator app
              </a>
            )}
            <p className={note}>2. Enter the 6-digit code it shows.</p>
            <Field label='Code' hint='6 digits, refreshed every 30 seconds'>
              {(p) => (
                <input
                  {...p}
                  name='totp-code'
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode='numeric'
                  autoComplete='one-time-code'
                  maxLength={6}
                  placeholder='123456'
                  className='deck-input font-mono tracking-[0.3em]'
                />
              )}
            </Field>
            <div className='flex items-center gap-2'>
              <DeckButton onClick={() => void enable()} solid accent='emerald' size='sm' disabled={busy}>
                Turn on
              </DeckButton>
              <TextButton
                onClick={() => {
                  setSetup(null);
                  setCode('');
                  setErr(null);
                }}
              >
                Cancel
              </TextButton>
            </div>
          </div>
        ) : (
          <div className='border-t border-white/10 pt-3'>
            <DeckButton onClick={() => void startSetup()} solid accent='emerald' size='sm' disabled={busy}>
              Set up
            </DeckButton>
          </div>
        )}
      </div>

      <div className={card}>
        <div className='flex items-start justify-between gap-3'>
          <div className='flex flex-col gap-1'>
            <div className='deck-label'>Passkeys</div>
            <p className={note}>
              Sign in with Face ID, Touch ID, Windows Hello or a security key — no password to type.
            </p>
          </div>
          <span className={badge(!!status?.passkeys.length)}>{status?.passkeys.length ?? 0}</span>
        </div>

        {status?.passkeys.length ? (
          <ul className='flex flex-col gap-2 border-t border-white/10 pt-3'>
            {status.passkeys.map((k) => (
              <li key={k.id} className='flex items-center justify-between gap-3'>
                <div className='min-w-0'>
                  <div className='truncate font-sans text-[13px] text-white/85'>{k.name}</div>
                  <div className='font-mono text-[10px] uppercase tracking-[0.12em] text-white/40'>
                    Added {addedOn(k.createdAt)}
                    {k.lastUsedAt ? ` · last used ${addedOn(k.lastUsedAt)}` : ''}
                  </div>
                </div>
                {confirmRemove === k.id ? (
                  <div className='flex shrink-0 items-center gap-2'>
                    <DeckButton onClick={() => void removeKey(k.id)} size='sm' disabled={busy}>
                      Remove
                    </DeckButton>
                    <TextButton onClick={() => setConfirmRemove(null)}>Keep</TextButton>
                  </div>
                ) : (
                  <TextButton onClick={() => setConfirmRemove(k.id)}>Remove</TextButton>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className='border-t border-white/10 pt-3 font-sans text-[12px] text-white/45'>
            No passkeys yet.
          </p>
        )}

        {auth.passkeysSupported ? (
          <div className='flex items-center gap-2 border-t border-white/10 pt-3'>
            <input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value.slice(0, 40))}
              placeholder='Name (e.g. This laptop)'
              aria-label='Passkey name'
              className='deck-input min-w-0 flex-1'
            />
            <DeckButton onClick={() => void addKey()} solid accent='emerald' size='sm' disabled={busy}>
              Add passkey
            </DeckButton>
          </div>
        ) : (
          <p className='border-t border-white/10 pt-3 font-sans text-[12px] text-white/45'>
            This browser cannot use passkeys. Try a current Chrome, Safari, Edge or Firefox.
          </p>
        )}
      </div>

      <div className={card}>
        <div className='flex items-start justify-between gap-3'>
          <div className='flex flex-col gap-1'>
            <div className='deck-label'>API keys</div>
            <p className={note}>
              Let a bot or script play as your account. Send the key on the game socket or the HTTP API as{' '}
              <span className='font-mono text-white/70'>Authorization: Bearer lined_…</span>. Keep it secret
              like a password.
            </p>
          </div>
          <span className={badge(!!status?.apiKeys.length)}>{status?.apiKeys.length ?? 0}</span>
        </div>

        {freshKey && (
          <div className='flex flex-col gap-2 border-t border-white/10 pt-3'>
            <p className={note}>
              Copy this key now. It is shown once and cannot be recovered. A bot connects with it instead of
              signing in.
            </p>
            <div className='flex items-center gap-2'>
              <input
                readOnly
                value={freshKey}
                aria-label='New API key'
                onFocus={(e) => e.currentTarget.select()}
                className='deck-input min-w-0 flex-1 font-mono text-[11px]'
              />
              <DeckButton onClick={() => void copyKey()} size='sm' center sound='uiConfirm'>
                {keyCopied ? 'Copied' : 'Copy'}
              </DeckButton>
            </div>
            <div>
              <TextButton onClick={() => setFreshKey(null)}>Hide key</TextButton>
            </div>
          </div>
        )}

        {status?.apiKeys.length ? (
          <ul className='flex flex-col gap-2 border-t border-white/10 pt-3'>
            {status.apiKeys.map((k) => (
              <li key={k.id} className='flex items-center justify-between gap-3'>
                <div className='min-w-0'>
                  <div className='truncate font-sans text-[13px] text-white/85'>{k.label}</div>
                  <div className='truncate font-mono text-[10px] uppercase tracking-[0.12em] text-white/40'>
                    {k.prefix}… · added {addedOn(k.createdAt)}
                    {k.lastUsedAt ? ` · last used ${addedOn(k.lastUsedAt)}` : ' · not used yet'}
                  </div>
                </div>
                {confirmRevoke === k.id ? (
                  <div className='flex shrink-0 items-center gap-2'>
                    <DeckButton onClick={() => void revokeKey(k.id)} size='sm' disabled={busy}>
                      Revoke
                    </DeckButton>
                    <TextButton onClick={() => setConfirmRevoke(null)}>Keep</TextButton>
                  </div>
                ) : (
                  <TextButton onClick={() => setConfirmRevoke(k.id)}>Revoke</TextButton>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className='border-t border-white/10 pt-3 font-sans text-[12px] text-white/45'>
            No API keys yet.
          </p>
        )}

        <div className='flex items-center gap-2 border-t border-white/10 pt-3'>
          <input
            value={botLabel}
            onChange={(e) => setBotLabel(e.target.value.slice(0, 40))}
            placeholder='Name (e.g. Farm bot)'
            aria-label='API key name'
            className='deck-input min-w-0 flex-1'
          />
          <DeckButton onClick={() => void createKey()} solid accent='emerald' size='sm' disabled={busy}>
            Create key
          </DeckButton>
        </div>
      </div>

      {err && (
        <div
          role='alert'
          className='clip-deck-sm border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200'
        >
          {err}
        </div>
      )}
    </ModalShell>
  );
}
