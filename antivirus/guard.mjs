#!/usr/bin/env node
// Lined Guard: the local console for our antivirus engine.
// Plain node, no dependencies. Binds to 127.0.0.1 by default.
//
//   node antivirus/guard.mjs            # http://127.0.0.1:7712
//
// Env:
//   GUARD_PORT            port to serve on (7712)
//   GUARD_HOST            interface to bind (127.0.0.1)
//   GUARD_DATA            data folder (antivirus/data)
//   GUARD_ENGINE_SOCKET   clamd/guardd unix socket
//   GUARD_ENGINE_HOST     clamd/guardd tcp host
//   GUARD_ENGINE_PORT     clamd/guardd tcp port (3310)
//   GUARD_BIN_DIR         folder holding guard-scan / guard-update
//   GUARD_DB_DIR          virus database folder

import http from 'node:http';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { readEngineConfig, engineStatus, scanFile, updateDefinitions } from './engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(HERE, 'ui');
const DEFAULT_DATA_DIR =
  process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'LinedGuard')
    : path.join(HERE, 'data');
const DATA_DIR = path.resolve(process.env.GUARD_DATA || DEFAULT_DATA_DIR);
const QUARANTINE_DIR = path.join(DATA_DIR, 'quarantine');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const FINDINGS_FILE = path.join(DATA_DIR, 'findings.json');

const PORT = Number(process.env.GUARD_PORT || 7712);
const HOST = process.env.GUARD_HOST || '127.0.0.1';
const cfg = readEngineConfig();
const MAX_BODY = 64 * 1024;

// -------------------------------------------------------------------- state

const state = {
  scan: null,
  threats: [],
  history: [],
  updates: new Set(),
  lastEmit: 0,
};

function emit(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of state.updates) res.write(payload);
}

function emitProgress(force = false) {
  const now = Date.now();
  if (!force && now - state.lastEmit < 120) return;
  state.lastEmit = now;
  emit('scan:progress', scanSnapshot());
}

function scanSnapshot() {
  if (!state.scan) return { running: false };
  const s = state.scan;
  const seconds = Math.max(0.001, (Date.now() - s.startedAt) / 1000);
  return {
    running: true,
    target: s.target,
    current: s.current,
    files: s.files,
    bytes: s.bytes,
    threats: s.threats,
    errors: s.errors,
    startedAt: s.startedAt,
    seconds: Math.round(seconds * 10) / 10,
    filesPerSecond: Math.round((s.files / seconds) * 10) / 10,
    cancelling: s.cancelled,
  };
}

async function loadHistory() {
  try {
    const raw = await fs.readFile(HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) state.history = parsed.slice(0, 40);
  } catch {
    state.history = [];
  }
  try {
    const raw = await fs.readFile(FINDINGS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) state.threats = parsed.slice(0, 500);
  } catch {
    state.threats = [];
  }
}

async function saveFindings() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(FINDINGS_FILE, JSON.stringify(state.threats.slice(0, 500), null, 2));
}

async function saveHistory(entry) {
  state.history.unshift(entry);
  state.history = state.history.slice(0, 40);
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(HISTORY_FILE, JSON.stringify(state.history, null, 2));
}

// ------------------------------------------------------------------ scanning

function expandTarget(raw) {
  const value = String(raw || '').trim();
  if (!value) throw new Error('Choose a folder or file to scan.');
  const expanded = value === '~' ? os.homedir() : value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value;
  return path.resolve(expanded);
}

async function* walk(target) {
  const stat = await fs.lstat(target);
  if (stat.isSymbolicLink()) return;
  if (stat.isFile()) {
    yield { file: target, size: stat.size };
    return;
  }
  if (!stat.isDirectory()) return;

  let entries;
  try {
    entries = await fs.readdir(target, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(target, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (entry.isFile()) {
      let size = 0;
      try {
        size = (await fs.lstat(full)).size;
      } catch {
        continue;
      }
      yield { file: full, size };
    }
  }
}

function addThreat(file, signature, size) {
  const record = {
    id: crypto.randomUUID(),
    file,
    signature,
    size,
    at: Date.now(),
    state: 'found',
  };
  state.threats.unshift(record);
  if (state.scan) state.scan.threats += 1;
  emit('threat', record);
  return record;
}

async function startScan(rawTarget) {
  if (state.scan) throw new Error('A scan is already running.');

  const status = await engineStatus(cfg);
  if (status.mode === 'missing') {
    throw new Error('No engine found. Start guardd, or install it and set GUARD_BIN_DIR.');
  }

  const target = expandTarget(rawTarget);
  const stat = await fs.stat(target).catch(() => null);
  if (!stat) throw new Error(`Nothing at ${target}.`);

  state.scan = {
    target,
    startedAt: Date.now(),
    files: 0,
    bytes: 0,
    threats: 0,
    errors: 0,
    current: '',
    cancelled: false,
  };
  state.threats = [];
  emit('scan:start', { ...scanSnapshot(), engineMode: status.mode });
  emitProgress(true);

  (async () => {
    let firstError = '';
    try {
      for await (const item of walk(target)) {
        if (state.scan.cancelled) break;
        state.scan.current = item.file;
        const result = await scanFile(cfg, item.file, status);
        state.scan.files += 1;
        state.scan.bytes += item.size;
        if (result.status === 'infected') addThreat(item.file, result.signature, item.size);
        if (result.status === 'error') {
          state.scan.errors += 1;
          if (!firstError) firstError = `${result.message}`;
        }
        emitProgress();
      }
    } catch (err) {
      firstError = err.message;
      state.scan.errors += 1;
    }

    const finished = {
      id: crypto.randomUUID(),
      target,
      startedAt: state.scan.startedAt,
      finishedAt: Date.now(),
      files: state.scan.files,
      bytes: state.scan.bytes,
      threats: state.scan.threats,
      errors: state.scan.errors,
      cancelled: state.scan.cancelled,
      engineMode: status.mode,
    };
    emit('scan:done', { ...finished, error: firstError });
    state.scan = null;
    await saveHistory(finished).catch(() => {});
    await saveFindings().catch(() => {});
  })();
}

// ---------------------------------------------------------------- quarantine

async function readQuarantine() {
  await fs.mkdir(QUARANTINE_DIR, { recursive: true });
  const names = await fs.readdir(QUARANTINE_DIR);
  const entries = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = await fs.readFile(path.join(QUARANTINE_DIR, name), 'utf8');
      entries.push(JSON.parse(raw));
    } catch {
      // ignore a broken record
    }
  }
  return entries.sort((a, b) => b.at - a.at);
}

async function moveFile(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  // Windows can hold a file for a moment (a scanner, an indexer, a virus
  // checker), so a failed rename is worth a second try before you give up.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(from, to);
      return;
    } catch (err) {
      if (err.code === 'EXDEV') {
        await fs.copyFile(from, to);
        await fs.unlink(from);
        return;
      }
      if ((err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < 4) {
        await new Promise((done) => setTimeout(done, 200));
        continue;
      }
      throw err;
    }
  }
}

async function quarantineFile(id) {
  const threat = state.threats.find((t) => t.id === id);
  if (!threat) throw new Error('That finding is no longer listed.');
  if (threat.state === 'quarantined') throw new Error('That file is already in quarantine.');

  await fs.mkdir(QUARANTINE_DIR, { recursive: true });
  const blob = path.join(QUARANTINE_DIR, `${id}.bin`);
  await moveFile(threat.file, blob);
  const record = { ...threat, state: 'quarantined', quarantinedAt: Date.now(), blob };
  await fs.writeFile(path.join(QUARANTINE_DIR, `${id}.json`), JSON.stringify(record, null, 2));
  threat.state = 'quarantined';
  await saveFindings().catch(() => {});
  emit('threat:update', threat);
  return record;
}

async function restoreFile(id) {
  const entries = await readQuarantine();
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error('That file is not in quarantine.');
  await moveFile(entry.blob, entry.file);
  await fs.rm(path.join(QUARANTINE_DIR, `${id}.json`), { force: true });
  const threat = state.threats.find((t) => t.id === id);
  if (threat) {
    threat.state = 'found';
    await saveFindings().catch(() => {});
    emit('threat:update', threat);
  }
  return { restored: entry.file };
}

async function deleteQuarantined(id) {
  const entries = await readQuarantine();
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error('That file is not in quarantine.');
  await fs.rm(entry.blob, { force: true });
  await fs.rm(path.join(QUARANTINE_DIR, `${id}.json`), { force: true });
  const threat = state.threats.find((t) => t.id === id);
  if (threat) {
    threat.state = 'deleted';
    await saveFindings().catch(() => {});
    emit('threat:update', threat);
  }
  return { deleted: true };
}

// -------------------------------------------------------------------- server

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('request too large'));
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(parts).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const full = path.resolve(UI_DIR, rel);
  if (!full.startsWith(UI_DIR)) return json(res, 403, { error: 'forbidden' });
  try {
    const stat = await fs.stat(full);
    if (!stat.isFile()) return json(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(full)] || 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': 'no-cache',
    });
    createReadStream(full).pipe(res);
  } catch {
    json(res, 404, { error: 'not found' });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /api/events') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    state.updates.add(res);
    req.on('close', () => state.updates.delete(res));
    return;
  }

  try {
    if (route === 'GET /api/status') {
      const [engine, quarantine] = await Promise.all([engineStatus(cfg), readQuarantine()]);
      return json(res, 200, {
        engine,
        scan: scanSnapshot(),
        threats: state.threats,
        quarantine: quarantine.length,
        history: state.history,
        home: os.homedir(),
        targets: [
          { label: 'Home folder', path: os.homedir() },
          { label: 'Downloads', path: path.join(os.homedir(), 'Downloads') },
          { label: 'Temporary files', path: os.tmpdir() },
        ],
      });
    }

    if (route === 'POST /api/scan') {
      const body = await readBody(req);
      await startScan(body.target);
      return json(res, 202, { started: true, scan: scanSnapshot() });
    }

    if (route === 'POST /api/scan/stop') {
      if (!state.scan) return json(res, 409, { error: 'No scan is running.' });
      state.scan.cancelled = true;
      emitProgress(true);
      return json(res, 200, { stopping: true });
    }

    if (route === 'GET /api/threats') {
      return json(res, 200, { threats: state.threats });
    }

    if (route === 'POST /api/threats/quarantine') {
      const body = await readBody(req);
      return json(res, 200, await quarantineFile(body.id));
    }

    if (route === 'POST /api/update') {
      const result = await updateDefinitions(cfg);
      return json(res, result.ok ? 200 : 502, result);
    }

    if (route === 'GET /api/quarantine') {
      return json(res, 200, { entries: await readQuarantine() });
    }

    if (route === 'POST /api/quarantine/restore') {
      const body = await readBody(req);
      return json(res, 200, await restoreFile(body.id));
    }

    if (route === 'POST /api/quarantine/delete') {
      const body = await readBody(req);
      return json(res, 200, await deleteQuarantined(body.id));
    }

    if (route === 'GET /api/history') {
      return json(res, 200, { history: state.history });
    }

    if (url.pathname.startsWith('/api/')) {
      return json(res, 404, { error: 'unknown endpoint' });
    }

    return serveStatic(res, url.pathname);
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
});

await fs.mkdir(DATA_DIR, { recursive: true });
await loadHistory();

server.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
  console.log(`Lined Guard console: http://${shown}:${PORT}`);
  console.log(`Data folder: ${DATA_DIR}`);
  console.log(`Engine: ${cfg.socket || `${cfg.host || '127.0.0.1'}:${cfg.port}`}`);
});
