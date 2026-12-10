// A small SMTP client written on node:net / node:tls / node:dns. No library.
//
// Two uses:
//   relay  — hand the message to an SMTP server we run or rent (host/port/user)
//   direct — look up the recipient domain's MX record and deliver to it on
//            port 25, with no provider in the middle
//
// The session is the normal one: greeting, EHLO, STARTTLS when offered, AUTH
// when credentials are set, MAIL FROM, RCPT TO, DATA, QUIT. Every wait has a
// timeout, and a failed step closes the socket. Bodies are base64, so 8-bit
// text and long lines cannot break the SMTP framing.

import dns from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';

const CRLF = '\r\n';

export type OutgoingMail = { from: string; to: string; subject: string; text: string; html: string };

export type SmtpTarget = {
  host: string;
  port: number;
  // true = implicit TLS (usually port 465). false = plain, upgraded with
  // STARTTLS when the server offers it.
  secure: boolean;
  user?: string;
  pass?: string;
};

type Reply = { code: number; text: string };

class Connection {
  private socket: net.Socket;
  private buffer = '';
  private lines: string[] = [];
  private wake: (() => void) | null = null;
  private failure: Error | null = null;

  constructor(socket: net.Socket, private timeoutMs: number) {
    this.socket = socket;
    this.attach(socket);
  }

  private onData = (chunk: string) => {
    this.buffer += chunk;
    let i: number;
    while ((i = this.buffer.indexOf(CRLF)) >= 0) {
      this.lines.push(this.buffer.slice(0, i));
      this.buffer = this.buffer.slice(i + 2);
    }
    this.wake?.();
    this.wake = null;
  };
  private onClose = () => this.fail(new Error('smtp: connection closed'));
  private onError = (err: Error) => this.fail(err);
  private onTimeout = () => this.fail(new Error('smtp: timed out'));

  private fail(err: Error) {
    if (!this.failure) this.failure = err;
    this.wake?.();
    this.wake = null;
    this.socket.destroy();
  }

  private attach(socket: net.Socket) {
    socket.setEncoding('utf8');
    socket.on('data', this.onData);
    socket.on('close', this.onClose);
    socket.on('error', this.onError);
    socket.setTimeout(this.timeoutMs, this.onTimeout);
  }

  private detach() {
    this.socket.setTimeout(0);
    this.socket.off('data', this.onData);
    this.socket.off('close', this.onClose);
    this.socket.off('error', this.onError);
    this.socket.off('timeout', this.onTimeout);
  }

  private async nextLine(): Promise<string> {
    for (;;) {
      if (this.failure) throw this.failure;
      const line = this.lines.shift();
      if (line !== undefined) return line;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }

  // One SMTP reply. A "250-" line continues; "250 " ends it.
  async reply(): Promise<Reply> {
    const parts: string[] = [];
    for (;;) {
      const line = await this.nextLine();
      parts.push(line);
      if (line[3] === ' ') break;
      if (line.length === 3) break;
    }
    return { code: Number(parts[0].slice(0, 3)), text: parts.join('\n') };
  }

  async command(line: string): Promise<Reply> {
    this.socket.write(line + CRLF);
    return this.reply();
  }

  async data(payload: string): Promise<Reply> {
    this.socket.write(payload + CRLF + '.' + CRLF);
    return this.reply();
  }

  async startTls(host: string): Promise<void> {
    const raw = this.socket;
    this.detach();
    const secure = tls.connect({ socket: raw, servername: host });
    await once(secure, 'secureConnect');
    this.socket = secure;
    this.buffer = '';
    this.lines = [];
    this.attach(secure);
  }

  close() {
    this.detach();
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 1000).unref();
  }
}

// `Lined <no-reply@example.com>` → `no-reply@example.com`
export function envelopeAddress(from: string): string {
  const match = /<\s*([^<>]+)\s*>/.exec(from);
  return (match ? match[1] : from).trim();
}

function expect(reply: Reply, codes: number[], step: string): void {
  if (!codes.includes(reply.code)) {
    throw new Error(`smtp: ${step} failed (${reply.code}) ${reply.text.slice(0, 160)}`);
  }
}

// A server that lists AUTH in its EHLO reply supports the LOGIN fallback.
const hasAuth = (reply: Reply): boolean => /AUTH/i.test(reply.text);

const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');

// Base64 in 76-character lines, so the body is 7-bit clean and needs no
// dot-stuffing or line-length care.
function base64Body(s: string): string {
  return (Buffer.from(s, 'utf8').toString('base64').match(/.{1,76}/g) ?? []).join(CRLF);
}

function buildMessage(mail: OutgoingMail): string {
  const boundary = `lined-${randomBytes(10).toString('hex')}`;
  const domain = envelopeAddress(mail.from).split('@')[1] || 'lined.invalid';
  const headers = [
    `From: ${mail.from}`,
    `To: ${mail.to}`,
    `Subject: ${mail.subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomBytes(12).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string) =>
    `--${boundary}${CRLF}Content-Type: ${type}; charset="utf-8"${CRLF}Content-Transfer-Encoding: base64${CRLF}${CRLF}${base64Body(body)}`;
  return [
    headers.join(CRLF),
    '',
    part('text/plain', mail.text),
    part('text/html', mail.html),
    `--${boundary}--`,
    '',
  ].join(CRLF);
}

// One SMTP session. Throws on any refusal; the caller may try another host.
export async function smtpSend(
  target: SmtpTarget,
  mail: OutgoingMail,
  helo: string,
  timeoutMs = 20_000,
): Promise<void> {
  const socket = target.secure
    ? tls.connect({ host: target.host, port: target.port, servername: target.host })
    : net.connect({ host: target.host, port: target.port });
  await once(socket, target.secure ? 'secureConnect' : 'connect');
  const conn = new Connection(socket, timeoutMs);
  try {
    expect(await conn.reply(), [220], 'greeting');
    let caps = await conn.command(`EHLO ${helo}`);
    expect(caps, [250], 'EHLO');
    if (!target.secure && /^250[ -]STARTTLS/m.test(caps.text)) {
      expect(await conn.command('STARTTLS'), [220], 'STARTTLS');
      await conn.startTls(target.host);
      caps = await conn.command(`EHLO ${helo}`);
      expect(caps, [250], 'EHLO after STARTTLS');
    } else if (!target.secure && target.user) {
      // Never send a password over a plain connection.
      throw new Error('smtp: server does not offer STARTTLS, refusing to send credentials');
    }
    if (target.user) {
      const plain = await conn.command(`AUTH PLAIN ${b64(`\u0000${target.user}\u0000${target.pass ?? ''}`)}`);
      if (plain.code !== 235 && hasAuth(caps)) {
        const login = await conn.command('AUTH LOGIN');
        expect(login, [334], 'AUTH LOGIN');
        expect(await conn.command(b64(target.user)), [334], 'AUTH username');
        expect(await conn.command(b64(target.pass ?? '')), [235], 'AUTH password');
      } else {
        expect(plain, [235], 'AUTH');
      }
    }
    expect(await conn.command(`MAIL FROM:<${envelopeAddress(mail.from)}>`), [250], 'MAIL FROM');
    expect(await conn.command(`RCPT TO:<${mail.to}>`), [250, 251], 'RCPT TO');
    expect(await conn.command('DATA'), [354], 'DATA');
    expect(await conn.data(buildMessage(mail)), [250], 'message body');
    try {
      await conn.command('QUIT');
    } catch {
      /* the server may close straight after 250; the message is already accepted */
    }
  } finally {
    conn.close();
  }
}

// Recipient domain → its mail exchangers, best priority first. Falls back to the
// domain itself (an A record) when no MX record is published.
async function mxHosts(domain: string): Promise<string[]> {
  try {
    const rows = await dns.resolveMx(domain);
    if (rows.length) return rows.sort((a, b) => a.priority - b.priority).map((r) => r.exchange);
  } catch {
    /* no MX: try the domain's address record */
  }
  return [domain];
}

// Direct delivery with no provider: connect to the recipient's own mail server.
// Port 25 must be open outbound, and the sending host needs a good reputation.
export async function smtpSendDirect(mail: OutgoingMail, helo: string): Promise<void> {
  const domain = mail.to.split('@')[1];
  if (!domain) throw new Error('smtp: recipient has no domain');
  const hosts = await mxHosts(domain);
  let last: unknown = null;
  for (const host of hosts.slice(0, 3)) {
    try {
      await smtpSend({ host, port: 25, secure: false }, mail, helo);
      return;
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error('smtp: no reachable mail host');
}
