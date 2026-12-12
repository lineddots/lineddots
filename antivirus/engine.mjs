// Engine adapter: talks to a ClamAV-compatible daemon (clamd / our rebranded
// guardd) over its native socket protocol, and falls back to the command line
// scanner when no daemon is running.
//
// Nothing here is ClamAV-specific in a hard way: the daemon protocol is the
// documented one (INSTREAM / VERSION / PING), so any build of the engine works.

import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The download that holds both parts keeps the engine programs in "engine",
// next to this file.
const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BIN_DIR = path.join(APP_DIR, 'engine');

const CHUNK_SIZE = 64 * 1024;
const CONNECT_TIMEOUT_MS = 2000;
const REPLY_TIMEOUT_MS = 20000;
const STREAM_TIMEOUT_MS = 120000;

// Our rebranded binaries come first, upstream names stay as a fallback so the
// app also drives a stock ClamAV install.
export const TOOL_NAMES = {
  scanner: ['guard-scan', 'clamdscan', 'clamscan'],
  updater: ['guard-update', 'freshclam'],
};

export function readEngineConfig(env = process.env) {
  return {
    socket: env.GUARD_ENGINE_SOCKET || '',
    host: env.GUARD_ENGINE_HOST || '',
    port: Number(env.GUARD_ENGINE_PORT || 0) || 3310,
    dbDir: env.GUARD_DB_DIR || '',
    binDir: env.GUARD_BIN_DIR || DEFAULT_BIN_DIR,
    updateArgs: (env.GUARD_UPDATE_ARGS || '').split(/\s+/).filter(Boolean),
  };
}

async function isExecutable(file) {
  if (!file) return false;
  try {
    await fs.access(file, (await import('node:fs')).constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Windows programs carry .exe; other systems do not.
const EXE_SUFFIXES = process.platform === 'win32' ? ['.exe', ''] : [''];

async function findTool(names, cfg) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const name of names) {
    for (const suffix of EXE_SUFFIXES) {
      if (cfg.binDir) {
        const local = path.join(cfg.binDir, name + suffix);
        if (await isExecutable(local)) return local;
      }
      for (const dir of dirs) {
        const candidate = path.join(dir, name + suffix);
        if (await isExecutable(candidate)) return candidate;
      }
    }
  }
  return '';
}

// ---------------------------------------------------------------- daemon I/O

function frame(chunk) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(chunk.length, 0);
  return Buffer.concat([head, chunk]);
}

// One request per connection: simplest correct way to speak the protocol.
function query(cfg, command, body, timeout) {
  return new Promise((resolve, reject) => {
    const sock = cfg.socket
      ? net.connect({ path: cfg.socket })
      : net.connect({ host: cfg.host || '127.0.0.1', port: cfg.port });

    let buf = Buffer.alloc(0);
    let settled = false;
    const timer = setTimeout(() => settle(new Error('the engine did not answer')), timeout);

    function settle(err, text) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err);
      else resolve(text);
    }

    sock.setNoDelay(true);
    sock.on('error', (err) => settle(new Error(describeNetError(err, cfg))));
    sock.on('connect', () => {
      sock.write(`${command}\0`);
      if (!body) return;
      Promise.resolve()
        .then(() => body(sock))
        .catch((err) => settle(err));
    });
    sock.on('data', (data) => {
      buf = Buffer.concat([buf, data]);
      const end = buf.indexOf(0);
      if (end >= 0) settle(null, buf.subarray(0, end).toString('utf8').trim());
    });
    sock.on('close', () => settle(new Error('the engine closed the connection')));
  });
}

function describeNetError(err, cfg) {
  const where = cfg.socket ? cfg.socket : `${cfg.host || '127.0.0.1'}:${cfg.port}`;
  if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') {
    return `no engine is listening on ${where}`;
  }
  return `${err.message} (${where})`;
}

/** Turn a daemon reply into a scan result. */
export function parseReply(reply) {
  const text = String(reply || '').replace(/^[a-z]+:\s*/i, '').trim();
  if (/^ok$/i.test(text)) return { status: 'clean' };
  const found = text.match(/^(.*?)\s+FOUND$/i);
  if (found) return { status: 'infected', signature: found[1].trim() };
  return { status: 'error', message: text || 'the engine gave no answer' };
}

function parseVersion(reply) {
  // e.g. "ClamAV 1.5.5/27555/Fri Dec 12 09:00:00 2026"
  const match = String(reply || '').match(/^(\S+)\s+(\d[\w.]*)\/(\d+)\/(.+)$/);
  if (!match) return { product: String(reply || '').split(' ')[0], version: String(reply || '').trim() };
  return { product: match[1], version: match[2], signatures: match[3], databaseDate: match[4].trim() };
}

/** Probe the engine: daemon first, then the command line tools. */
export async function engineStatus(cfg = readEngineConfig()) {
  const info = {
    mode: 'missing',
    product: '',
    version: '',
    signatures: '',
    databaseDate: '',
    scanner: '',
    updater: '',
    endpoint: cfg.socket || `${cfg.host || '127.0.0.1'}:${cfg.port}`,
    error: '',
  };

  try {
    Object.assign(info, parseVersion(await query(cfg, 'VERSION', null, CONNECT_TIMEOUT_MS + 500)));
    info.mode = 'daemon';
    info.error = '';
  } catch (err) {
    info.error = err.message;
    info.scanner = await findTool(TOOL_NAMES.scanner, cfg);
    info.updater = await findTool(TOOL_NAMES.updater, cfg);
    if (info.scanner) {
      info.mode = 'cli';
      info.error = '';
    }
  }

  if (!info.updater) info.updater = await findTool(TOOL_NAMES.updater, cfg);
  return info;
}

// ------------------------------------------------------------------- scanning

function run(bin, args, timeout = STREAM_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

async function streamScan(cfg, file) {
  const handle = await fs.open(file, 'r');
  try {
    const reply = await query(
      cfg,
      'zINSTREAM',
      async (sock) => {
        const chunk = Buffer.alloc(CHUNK_SIZE);
        for (;;) {
          const { bytesRead } = await handle.read(chunk, 0, CHUNK_SIZE, null);
          if (!bytesRead) break;
          sock.write(frame(chunk.subarray(0, bytesRead)));
        }
        sock.write(Buffer.alloc(4)); // end of stream marker
      },
      STREAM_TIMEOUT_MS,
    );
    return parseReply(reply);
  } catch (err) {
    return { status: 'error', message: err.message };
  } finally {
    await handle.close().catch(() => {});
  }
}

async function cliScan(cfg, bin, file) {
  const args = [];
  if (cfg.dbDir) args.push('--database', cfg.dbDir);
  args.push('--no-summary', '--', file);
  const { code, stdout, stderr } = await run(bin, args);
  if (code === 1) {
    const line = stdout.match(/^(.*?):\s*(.+?)\s+FOUND$/m);
    return { status: 'infected', signature: line ? line[2].trim() : 'infected' };
  }
  if (code === 0) return { status: 'clean' };
  return { status: 'error', message: (stderr || stdout || 'the scanner failed').trim().split('\n')[0] };
}

/** Scan one file with the engine described by `status`. */
export async function scanFile(cfg, file, status) {
  if (status.mode === 'daemon') return streamScan(cfg, file);
  if (status.mode === 'cli' && status.scanner) return cliScan(cfg, status.scanner, file);
  return { status: 'error', message: 'no engine available' };
}

// -------------------------------------------------------------------- update

/** Fetch new virus definitions. Returns { ok, output }. */
export async function updateDefinitions(cfg = readEngineConfig()) {
  const bin = await findTool(TOOL_NAMES.updater, cfg);
  if (!bin) return { ok: false, output: 'No signature updater found. Install the engine or set GUARD_BIN_DIR.' };

  const args = [...cfg.updateArgs];
  if (!args.length) args.push('--foreground');
  if (cfg.dbDir && !args.includes('--datadir')) args.push('--datadir', cfg.dbDir);

  const { code, stdout, stderr } = await run(bin, args, 180000);
  const output = `${stdout}\n${stderr}`.trim();
  return { ok: code === 0, output: output || `updater exited with code ${code}` };
}
