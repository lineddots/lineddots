// Transactional email: account verification and password reset.
//
// Three ways to send, in this order:
//   • RESEND_API_KEY  → POST to Resend's HTTPS API (no SDK, plain fetch). Use
//                       this where outbound SMTP ports are blocked, e.g.
//                       Railway Free/Hobby, which blocks 25/465/587.
//   • SMTP_HOST set  → hand the message to an SMTP server you run or rent
//                      (SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_SECURE)
//   • MAIL_DIRECT=1  → resolve the recipient's MX record and deliver straight to
//                      it on port 25 (the default when no SMTP_HOST is set)
// Either way MAIL_FROM must be a real address you are allowed to send from.
// With no MAIL_FROM the message is logged and dropped, so local dev works.
//
// Host note: Railway blocks outbound SMTP ports (25/465/587) below its Pro plan,
// and Google Cloud blocks port 25. Direct delivery therefore only works where
// those ports are open; an SMTP relay on 587 is the usual choice, or Resend
// over HTTPS, which no host blocks.
//
// Links point at the SPA with a token in the query string (/?verify=… ,
// /?reset=…). The page posts the token back, so a link scanner that fetches the
// URL cannot spend it and the token never leaks in a Referer header.

import { createHash, randomBytes } from 'node:crypto';
import { createEmailToken } from './db';
import { smtpSend, smtpSendDirect, type OutgoingMail } from './smtp';

const VERIFY_TTL_MS = 24 * 60 * 60_000;
const RESET_TTL_MS = 30 * 60_000;

// The address the mail claims to come from, e.g. `Lined <no-reply@example.com>`.
const mailFrom = (): string => (process.env.MAIL_FROM ?? '').trim();
// Nothing can be sent without a sender address: there is no shared fallback.
export const mailConfigured = (): boolean => mailFrom().length > 0;

// The public origin the links point at: APP_BASE_URL when set (any deploy),
// otherwise the production URL, otherwise the local dev server.
export function appBaseUrl(): string {
  const configured = (process.env.APP_BASE_URL ?? '').trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      /* fall through to the defaults */
    }
  }
  return process.env.NODE_ENV === 'production'
    ? 'https://lineddots.up.railway.app'
    : `http://localhost:${process.env.PORT || '8787'}`;
}

// Lowercased, trimmed address, or null when it does not look like one. One
// definition shared by registration, the account sheet and the reset form.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 200 || !EMAIL_RE.test(email)) return null;
  return email;
}

export type MailResult = { ok: boolean; error?: string };

export async function sendMail(mail: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<MailResult> {
  const from = mailFrom();
  if (!from) {
    console.warn(`[mail] MAIL_FROM is not set — not sent: "${mail.subject}" -> ${mail.to}`);
    return { ok: false, error: 'not_configured' };
  }
  const message: OutgoingMail = { from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html };
  // EHLO takes a hostname. The public origin is the closest honest answer.
  const helo = new URL(appBaseUrl()).hostname;
  const resendKey = (process.env.RESEND_API_KEY ?? '').trim();
  const host = (process.env.SMTP_HOST ?? '').trim();
  try {
    if (resendKey) {
      await resendSend(resendKey, message);
    } else if (host) {
      const port = Number(process.env.SMTP_PORT ?? '587') || 587;
      const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === '1' : port === 465;
      await smtpSend(
        {
          host,
          port,
          secure,
          user: (process.env.SMTP_USER ?? '').trim() || undefined,
          pass: process.env.SMTP_PASS ?? undefined,
        },
        message,
        helo,
      );
    } else if (process.env.MAIL_DIRECT !== '0') {
      await smtpSendDirect(message, helo);
    } else {
      console.warn('[mail] no SMTP_HOST and MAIL_DIRECT=0 — not sent');
      return { ok: false, error: 'not_configured' };
    }
    return { ok: true };
  } catch (err) {
    console.error(`[mail] delivery failed for "${mail.subject}" -> ${mail.to}`, err instanceof Error ? err.message : err);
    return { ok: false, error: 'send_failed' };
  }
}

// Resend's HTTPS API: works on any host, including ones that block every SMTP
// port. `MAIL_FROM` must use a domain verified in the Resend dashboard.
async function resendSend(apiKey: string, message: OutgoingMail): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: message.from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      html: message.html,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`resend API ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// One dark card, inline styles only (mail clients strip <style> blocks).
function layout(heading: string, body: string): string {
  return `<div style="margin:0;padding:32px 16px;background:#0b0d12;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <div style="max-width:520px;margin:0 auto;padding:28px;background:#12151d;border:1px solid #232838;border-radius:12px;color:#e6e9f2">
    <p style="margin:0 0 22px;font-size:12px;font-weight:700;letter-spacing:.3em;text-transform:uppercase;color:#5eead4">Lined</p>
    <h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;color:#f5f7fb">${heading}</h1>
    ${body}
    <p style="margin:26px 0 0;padding-top:18px;border-top:1px solid #232838;font-size:12px;line-height:1.6;color:#8b93a7">
      You can ignore this message if it was not meant for you. Nobody from Lined will ever ask for your password.
    </p>
  </div>
</div>`;
}

const button = (url: string, label: string): string =>
  `<p style="margin:0 0 22px"><a href="${esc(url)}" style="display:inline-block;padding:12px 22px;border-radius:6px;background:#2dd4bf;color:#05221f;font-size:14px;font-weight:700;text-decoration:none">${label}</a></p>
  <p style="margin:0 0 8px;font-size:12px;line-height:1.6;color:#8b93a7">If the button does not work, paste this link into your browser:</p>
  <p style="margin:0;font-size:12px;line-height:1.6;color:#e6e9f2;word-break:break-all">${esc(url)}</p>`;

// How an emailed token is stored (and looked up). Only the hash is kept.
export const hashEmailToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

function tokenPair(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashEmailToken(token) };
}

// Send (or resend) the verification link for an address. Returns true when the
// provider accepted the message; the token is stored either way so a retry with
// the same link still works if delivery is fixed later.
export async function sendVerifyEmail(
  userId: string,
  username: string,
  email: string,
): Promise<boolean> {
  const { token, hash } = tokenPair();
  try {
    createEmailToken({ tokenHash: hash, userId, email, kind: 'verify', ttlMs: VERIFY_TTL_MS });
  } catch (err) {
    console.error('[mail] could not store the verification token', err);
    return false;
  }
  const url = `${appBaseUrl()}/?verify=${encodeURIComponent(token)}`;
  const safe = esc(username);
  const r = await sendMail({
    to: email,
    subject: 'Verify your email for Lined',
    text: `Hi ${username},\n\nConfirm this address to secure your Lined account:\n${url}\n\nThis link works once and expires in 24 hours.`,
    html: layout(
      'Verify your email',
      `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#c3c9d9">Hi ${safe} — confirm this address to secure your Lined account. The link works once and expires in 24 hours.</p>
      ${button(url, 'Verify email')}`,
    ),
  });
  return r.ok;
}

export async function sendResetEmail(
  userId: string,
  username: string,
  email: string,
): Promise<boolean> {
  const { token, hash } = tokenPair();
  try {
    createEmailToken({ tokenHash: hash, userId, email, kind: 'reset', ttlMs: RESET_TTL_MS });
  } catch (err) {
    console.error('[mail] could not store the reset token', err);
    return false;
  }
  const url = `${appBaseUrl()}/?reset=${encodeURIComponent(token)}`;
  const safe = esc(username);
  const r = await sendMail({
    to: email,
    subject: 'Reset your Lined password',
    text: `Hi ${username},\n\nUse this link to choose a new password:\n${url}\n\nThe link works once and expires in 30 minutes.`,
    html: layout(
      'Reset your password',
      `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#c3c9d9">Hi ${safe} — choose a new password with the button below. The link works once and expires in 30 minutes.</p>
      ${button(url, 'Choose a new password')}`,
    ),
  });
  return r.ok;
}
