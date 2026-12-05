import { apiFetch } from './backend';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { DeckButton, DeckTab, ModalShell, TextButton } from './deck';
import { Field } from './panels/parts';
import { RobotCheck } from './robot-check';

// Client auth: guest by default, optional account. The session lives in an
// httpOnly cookie set by the server, so the client only holds the username (or
// null = guest). Progression is bound to the account server-side.

export type Account = { username: string; isAdmin: boolean; isVerified: boolean } | null;

export type AuthApi = {
  account: Account;
  ready: boolean; // false until the initial /me check resolves
  // Both take the robot-check ticket: the server refuses them without one.
  login: (username: string, password: string, robot: string) => Promise<string | null>; // returns error code or null
  register: (username: string, password: string, email: string, robot: string) => Promise<string | null>;
  logout: () => Promise<void>;
  // Account recovery: redeem a code on a new browser, or mint one for this account.
  redeemRecovery: (code: string) => Promise<string | null>;
  createRecoveryCode: () => Promise<{ code?: string; error?: string }>;
};

type AuthResponse = { user?: { username: string; isAdmin?: boolean; isVerified?: boolean } };

type PostResult<T> = { ok: boolean; error?: string; data?: T };

async function post<T = AuthResponse>(path: string, body: object): Promise<PostResult<T>> {
  try {
    const r = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, data: d as T };
    return { ok: false, error: (d as { error?: string }).error ?? `http_${r.status}` };
  } catch {
    return { ok: false, error: 'network' };
  }
}

const accountFrom = (u: AuthResponse['user'], fallback: string): Account => ({
  username: u?.username ?? fallback,
  isAdmin: !!u?.isAdmin,
  isVerified: !!u?.isVerified,
});

export function useAuth(): AuthApi {
  const [account, setAccount] = useState<Account>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : { user: null }))
      .then((d: { user: Account }) => {
        if (active) setAccount(d.user ?? null);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (username: string, password: string, robot: string) => {
    const r = await post('/api/auth/login', { username, password, robot });
    if (r.ok) {
      setAccount(accountFrom(r.data?.user, username));
      return null;
    }
    return r.error ?? 'invalid';
  }, []);

  const register = useCallback(async (username: string, password: string, email: string, robot: string) => {
    const r = await post('/api/auth/register', { username, password, email: email || undefined, robot });
    if (r.ok) {
      setAccount(accountFrom(r.data?.user, username));
      return null;
    }
    return r.error ?? 'failed';
  }, []);

  const logout = useCallback(async () => {
    await post('/api/auth/logout', {});
    setAccount(null);
  }, []);

  const redeemRecovery = useCallback(async (code: string) => {
    const r = await post('/api/auth/recovery/redeem', { code });
    if (r.ok) {
      setAccount(accountFrom(r.data?.user, 'Player'));
      return null;
    }
    return r.error ?? 'invalid';
  }, []);

  const createRecoveryCode = useCallback(async () => {
    const r = await post<{ code?: string }>('/api/auth/recovery/code', {});
    if (r.ok && r.data?.code) return { code: r.data.code };
    return { error: r.error ?? 'failed' };
  }, []);

  return { account, ready, login, register, logout, redeemRecovery, createRecoveryCode };
}

// Server error code → which field it belongs to + the message. Anything not
// field-specific (wrong password, rate limit, network) shows as a form alert.
const ERRORS: Record<string, { field?: 'username' | 'password' | 'code'; text: string }> = {
  bad_username: { field: 'username', text: 'Use 3–20 letters, numbers, or underscores.' },
  bad_password: { field: 'password', text: 'Use at least 6 characters.' },
  taken: { field: 'username', text: 'That username is taken.' },
  reserved: { field: 'username', text: 'That username is reserved. Pick another.' },
  profane: { field: 'username', text: 'That username isn’t allowed. Pick another.' },
  bad_code: { field: 'code', text: 'A recovery code is 16 letters and numbers (groups of 4).' },
  banned: { text: 'This account has been banned. Contact staff if you think this is a mistake.' },
  invalid: { text: 'Wrong username or password.' },
  rate_limited: { text: 'Too many attempts. Wait a minute and try again.' },
  robot_required: { text: 'Verify that you’re not a robot first.' },
  robot_expired: { text: 'That check timed out. Verify again.' },
  robot_failed: { text: 'The robot check didn’t pass. Try again.' },
  network: { text: 'Network error. Check your connection and try again.' },
};

// Mirrors server/auth.ts (the server stays authoritative).
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
type FieldErrors = { username?: string; password?: string; email?: string; code?: string };
type LoginMode = 'login' | 'register' | 'recover';

const codeChars = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

function validate(
  mode: LoginMode,
  username: string,
  password: string,
  email: string,
  code: string,
): FieldErrors {
  const e: FieldErrors = {};
  if (mode === 'recover') {
    if (codeChars(code).length !== 16) e.code = 'Enter the 16-character recovery code.';
    return e;
  }
  const u = username.trim();
  if (!u) e.username = 'Enter a username.';
  else if (mode === 'register' && !USERNAME_RE.test(u)) e.username = 'Use 3–20 letters, numbers, or underscores.';
  if (!password) e.password = 'Enter a password.';
  else if (mode === 'register' && password.length < 6) e.password = 'Use at least 6 characters.';
  if (mode === 'register' && email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) e.email = 'That doesn’t look like an email address.';
  return e;
}

const MODE_LABEL: Record<LoginMode, string> = {
  register: 'Create account',
  login: 'Log in',
  recover: 'Recover',
};

// Login / Register / Recover sheet. `mode` is the initial tab. Deck ModalShell
// (fixed: it opens over the lobby root and over onboarding) with the modes as a
// tab row under the title; Escape / backdrop / "Stay a guest" all dismiss.
// Recovery needs no email or password — it swaps a secret code for a session on
// this browser.
export function LoginModal({
  auth,
  onClose,
  initialMode = 'register',
}: {
  auth: AuthApi;
  onClose: () => void;
  initialMode?: LoginMode;
}) {
  const [mode, setMode] = useState<LoginMode>(initialMode);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<keyof FieldErrors, boolean>>>({});
  const [serverErr, setServerErr] = useState<{ field?: 'username' | 'password' | 'code'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Robot-check ticket (register spends it, login keeps it for the session's
  // attempts) and a key that forces the widget to run a fresh challenge.
  const [ticket, setTicket] = useState<string | null>(null);
  const [robotKey, setRobotKey] = useState(0);
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);

  const errors = validate(mode, username, password, email, code);
  const shown = (k: keyof FieldErrors): string | null =>
    (touched[k] ? errors[k] : undefined) ??
    (serverErr?.field === k ? serverErr.text : undefined) ??
    null;
  const touch = (k: keyof FieldErrors) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));

  const submit = async (close: () => void) => {
    if (busy) return;
    setTouched({ username: true, password: true, email: true, code: true });
    const bad = (['username', 'password', 'email', 'code'] as const).find((k) => errors[k]);
    if (bad) {
      formRef.current?.querySelector<HTMLInputElement>(`[name="${bad}"]`)?.focus();
      return;
    }
    if (mode !== 'recover' && !ticket) {
      setServerErr({ text: 'Verify that you’re not a robot first.' });
      return;
    }
    setBusy(true);
    setServerErr(null);
    const failure =
      mode === 'recover'
        ? await auth.redeemRecovery(code)
        : mode === 'login'
          ? await auth.login(username.trim(), password, ticket ?? '')
          : await auth.register(username.trim(), password, email.trim(), ticket ?? '');
    setBusy(false);
    if (failure) {
      // An expired or spent check can't be reused: run a fresh one.
      if (failure.startsWith('robot_')) {
        setTicket(null);
        setRobotKey((k) => k + 1);
      }
      const e = ERRORS[failure] ?? { text: 'Something went wrong. Try again.' };
      setServerErr(e);
      if (e.field) formRef.current?.querySelector<HTMLInputElement>(`[name="${e.field}"]`)?.focus();
    } else close();
  };

  const formLevelErr = serverErr && !serverErr.field ? serverErr.text : null;
  const register = mode === 'register';

  return (
    <ModalShell
      title='Account'
      onClose={onClose}
      fixed
      z='z-[70]'
      size='sm'
      header={
        <div role='tablist' aria-label='Account mode' className='-mx-2 -mt-1 -mb-3 flex'>
          {(['register', 'login', 'recover'] as const).map((m) => (
            <DeckTab
              key={m}
              active={mode === m}
              onClick={() => {
                setMode(m);
                setServerErr(null);
                setTouched({});
                setTicket(null);
                setRobotKey((k) => k + 1);
              }}
            >
              {MODE_LABEL[m]}
            </DeckTab>
          ))}
        </div>
      }
      footer={({ close }) => (
        <>
          <TextButton onClick={close} sound='uiBack'>
            Stay a guest
          </TextButton>
          <DeckButton
            type='submit'
            form={formId}
            onClick={() => void submit(close)}
            disabled={busy}
            solid
            accent='emerald'
            center
          >
            {busy ? 'Working…' : mode === 'recover' ? 'Recover progress' : register ? 'Create account' : 'Log in'}
          </DeckButton>
        </>
      )}
    >
      {({ close }) => (
        <form
          id={formId}
          ref={formRef}
          noValidate
          className='flex flex-col gap-4'
          onSubmit={(e) => {
            e.preventDefault();
          }}
          onKeyDown={(e) => {
            // Enter in a field submits (the footer button owns click).
            if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
              e.preventDefault();
              void submit(close);
            }
          }}
        >
          {mode === 'recover' ? (
            <p className='font-sans border-b border-white/[0.07] pb-4 text-[12px] leading-relaxed text-white/65'>
              Enter a recovery code to sign this browser back into your account — your XP, levels, credits,
              cosmetics and ranked standing come back with it. No email or password needed.
            </p>
          ) : register ? (
            <ul className='flex flex-col gap-1.5 border-b border-white/[0.07] pb-4'>
              <li className='pn-perk'>Keep your XP, levels, credits and cosmetics on any device</li>
              <li className='pn-perk'>Appear on the leaderboards and play Ranked Duel</li>
            </ul>
          ) : (
            <p className='font-sans border-b border-white/[0.07] pb-4 text-[12px] leading-relaxed text-white/65'>
              Log in to pick up your progress on any device.
            </p>
          )}

          {mode !== 'recover' && (
            <>
              <Field label='Username' error={shown('username')} hint={register ? '3–20 letters, numbers or _' : undefined}>
                {(p) => (
                  <input
                    {...p}
                    name='username'
                    autoFocus
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      if (serverErr?.field === 'username') setServerErr(null);
                    }}
                    onBlur={() => username && touch('username')}
                    maxLength={20}
                    autoComplete='username'
                    autoCapitalize='off'
                    spellCheck={false}
                    className='deck-input'
                  />
                )}
              </Field>

              <Field label='Password' error={shown('password')} hint={register ? 'At least 6 characters' : undefined}>
                {(p) => (
                  <div className='relative'>
                    <input
                      {...p}
                      name='password'
                      type={showPw ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (serverErr?.field === 'password') setServerErr(null);
                      }}
                      onBlur={() => password && touch('password')}
                      maxLength={200}
                      autoComplete={register ? 'new-password' : 'current-password'}
                      className='deck-input pr-16'
                    />
                    <button
                      type='button'
                      onClick={() => setShowPw((v) => !v)}
                      aria-pressed={showPw}
                      className='absolute inset-y-0 right-0 px-3 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45 transition hover:text-white/85'
                    >
                      {showPw ? 'Hide' : 'Show'}
                    </button>
                  </div>
                )}
              </Field>
            </>
          )}

          {mode === 'recover' && (
            <Field label='Recovery code' error={shown('code')} hint='XXXX-XXXX-XXXX-XXXX'>
              {(p) => (
                <input
                  {...p}
                  name='code'
                  autoFocus
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.toUpperCase());
                    if (serverErr?.field === 'code') setServerErr(null);
                  }}
                  onBlur={() => code && touch('code')}
                  maxLength={24}
                  autoComplete='off'
                  autoCapitalize='characters'
                  spellCheck={false}
                  placeholder='ABCD-EFGH-JKLM-NPQR'
                  className='deck-input font-mono tracking-[0.12em]'
                />
              )}
            </Field>
          )}

          {register && (
            <Field label='Email' optional error={shown('email')} hint='Only used for password recovery'>
              {(p) => (
                <input
                  {...p}
                  name='email'
                  type='email'
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={() => email && touch('email')}
                  autoComplete='email'
                  className='deck-input'
                />
              )}
            </Field>
          )}

          {mode !== 'recover' && (
            <RobotCheck key={`${mode}-${robotKey}`} onVerify={setTicket} disabled={busy} />
          )}

          {formLevelErr && (
            <div
              role='alert'
              className='clip-deck-sm border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200'
            >
              {formLevelErr}
            </div>
          )}
        </form>
      )}
    </ModalShell>
  );
}

// Account recovery code sheet. Generating a new code revokes the old one; the
// code is shown once (the server only stores its hash), so this is the moment to
// copy it. Anyone with it can sign in as you — treat it like a password.
export function RecoveryCodeModal({ auth, onClose }: { auth: AuthApi; onClose: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    const r = await auth.createRecoveryCode();
    setBusy(false);
    if (r.code) {
      setCode(r.code);
      setCopied(false);
    } else setErr(r.error === 'rate_limited' ? 'Too many requests — wait a minute.' : 'Could not create a code. Try again.');
  };

  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <ModalShell
      title='Recovery code'
      onClose={onClose}
      size='sm'
      footer={({ close }) => (
        <>
          <TextButton onClick={close} sound='uiBack'>
            Close
          </TextButton>
          <DeckButton onClick={() => void create()} solid accent='emerald' center disabled={busy}>
            {busy ? 'Working…' : code ? 'Replace code' : 'Generate code'}
          </DeckButton>
        </>
      )}
    >
      <p className='font-sans text-[12px] leading-relaxed text-white/65'>
        A recovery code signs you back into this account on any browser — no email or password. Keep it
        somewhere safe: anyone who has it can sign in as you.
      </p>
      {code ? (
        <div className='flex flex-col gap-2'>
          <div className='deck-label'>Your new code (shown once)</div>
          <div className='flex items-center gap-2'>
            <input
              readOnly
              value={code}
              aria-label='Recovery code'
              onFocus={(e) => e.currentTarget.select()}
              className='deck-input min-w-0 flex-1 font-mono tracking-[0.12em]'
            />
            <DeckButton onClick={() => void copy()} size='sm' center sound='uiConfirm'>
              {copied ? 'Copied' : 'Copy'}
            </DeckButton>
          </div>
          <p className='font-sans text-[11px] text-white/45'>
            Replacing it later cancels this one. Signing in with it does not change your password.
          </p>
        </div>
      ) : (
        <p className='font-sans text-[12px] text-white/45'>
          Generating a code replaces any earlier one. You can make a new one at any time.
        </p>
      )}
      {err && (
        <div role='alert' className='clip-deck-sm border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200'>
          {err}
        </div>
      )}
    </ModalShell>
  );
}
