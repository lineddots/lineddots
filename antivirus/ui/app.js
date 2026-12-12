// Lined Guard console client. Plain ES modules, no build step.

const $ = (id) => document.getElementById(id);

const VIEWS = {
  overview: { title: 'Overview', sub: 'Check this machine for malware.' },
  findings: { title: 'Findings', sub: 'Everything the last scan flagged.' },
  quarantine: { title: 'Quarantine', sub: 'Threats kept away from the rest of your files.' },
  history: { title: 'History', sub: 'What each scan found.' },
  settings: { title: 'Settings', sub: 'Where the console looks for the engine.' },
};

const state = {
  engine: { mode: 'missing', product: '', version: '', signatures: '', databaseDate: '', endpoint: '' },
  scan: { running: false },
  threats: [],
  quarantine: [],
  history: [],
  targets: [],
  home: '',
};

// ---------------------------------------------------------------- helpers

function bytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function duration(seconds) {
  if (!seconds || seconds < 1) return '0s';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m ${rest}s`;
}

function when(timestamp) {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  const now = Date.now();
  const diff = Math.max(0, now - timestamp) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function count(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function splitPath(file) {
  const cut = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
  if (cut < 0) return { name: file, where: '' };
  return { name: file.slice(cut + 1), where: file.slice(0, cut) };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toast(message, tone = 'ok') {
  const node = el('div', 'toast', message);
  node.dataset.tone = tone;
  $('toasts').append(node);
  setTimeout(() => node.remove(), 6000);
}

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ------------------------------------------------------------------ render

function renderEngine() {
  const engine = state.engine;
  const chip = $('engine-chip');
  const mode = engine.mode;

  chip.dataset.state = mode;
  if (mode === 'daemon') {
    chip.textContent = `Lined Guard engine ${engine.version} · live`;
    chip.title = `Runs ${engine.product || 'guardd'} ${engine.version}`;
    $('rail-engine').textContent = `Lined Guard ${engine.version}`;
    $('rail-db').textContent = engine.signatures ? `${engine.signatures} signatures` : 'no signature count';
  } else if (mode === 'cli') {
    chip.textContent = 'Lined Guard engine · command line';
    $('rail-engine').textContent = 'Command line';
    $('rail-db').textContent = 'slower per file';
  } else {
    chip.textContent = 'Engine: not running';
    $('rail-engine').textContent = 'Not running';
    $('rail-db').textContent = engine.error || 'no endpoint';
  }

  $('fact-engine').textContent = mode === 'daemon' ? 'Daemon' : mode === 'cli' ? 'Command line' : 'Not found';
  $('fact-version').textContent = engine.version || (mode === 'missing' ? '—' : 'unknown');
  $('fact-signatures').textContent = engine.signatures || '—';
  $('fact-dbdate').textContent = engine.databaseDate || '—';
  $('fact-endpoint').textContent = engine.endpoint || '—';
  $('update-btn').disabled = !engine.signatures && mode === 'missing';
}

function renderScan() {
  const scan = state.scan || {};
  const last = state.history[0];
  // Between scans, the last finished scan is the best thing to show.
  const files = scan.files || (last ? last.files : 0);
  const seconds = scan.seconds || (last ? Math.max(0, (last.finishedAt - last.startedAt) / 1000) : 0);

  $('stat-files').textContent = String(files);
  $('stat-threats').textContent = String(scan.running ? scan.threats || 0 : state.threats.length);
  $('stat-rate').textContent = scan.running ? String(scan.filesPerSecond ?? 0) : '0';
  $('stat-time').textContent = duration(seconds);

  $('progress').dataset.running = scan.running ? 'true' : 'false';
  $('scan-btn').disabled = Boolean(scan.running);
  $('scan-btn').textContent = scan.running ? 'Scanning…' : 'Scan now';
  $('stop-btn').hidden = !scan.running;
  $('target').disabled = Boolean(scan.running);

  if (scan.running) {
    $('current-path').textContent = scan.current ? `Checking ${scan.current}` : `Starting in ${scan.target}`;
    $('current-path').title = scan.current || scan.target || '';
  } else if ($('current-path').dataset.done === '1') {
    // keep the final line from the finished scan
  } else {
    $('current-path').textContent = state.targets.length ? 'Ready to scan.' : 'Ready to scan.';
    $('current-path').title = '';
  }
}

function renderThreats() {
  const threats = state.threats;
  $('nav-findings').textContent = String(threats.length);

  const list = $('overview-findings');
  list.replaceChildren();
  if (!threats.length) {
    list.append(el('p', 'empty', 'No findings yet. A clean scan puts nothing here.'));
  } else {
    for (const threat of threats.slice(0, 6)) {
      const row = el('div', 'finding');
      const path = splitPath(threat.file);
      const left = el('span', 'finding-path', path.name || threat.file);
      left.title = threat.file;
      row.append(left, el('span', 'finding-sig', threat.signature));
      list.append(row);
    }
  }

  const table = $('findings-table');
  table.replaceChildren();
  if (!threats.length) {
    table.append(el('p', 'empty', 'Nothing flagged since the console started. Run a scan to fill this list.'));
  } else {
    const node = el('table', 'table');
    node.innerHTML = '<thead><tr><th>File</th><th>Signature</th><th>Size</th><th>State</th><th></th></tr></thead>';
    const body = el('tbody');
    for (const threat of threats) {
      const path = splitPath(threat.file);
      const tr = el('tr');
      const fileCell = el('td');
      fileCell.append(el('span', 'name', path.name), el('span', 'where', path.where));
      const sigCell = el('td', 'mono');
      sigCell.textContent = threat.signature;
      const sizeCell = el('td', 'num', bytes(threat.size));
      const stateCell = el('td');
      stateCell.append(el('span', `tag tag-${threat.state}`, threat.state));
      const actionCell = el('td');
      const actions = el('div', 'actions');
      if (threat.state === 'found') {
        const button = el('button', 'btn btn-quiet btn-small', 'Quarantine');
        button.type = 'button';
        button.dataset.action = 'quarantine';
        button.dataset.id = threat.id;
        actions.append(button);
      }
      actionCell.append(actions);
      tr.append(fileCell, sigCell, sizeCell, stateCell, actionCell);
      body.append(tr);
    }
    node.append(body);
    table.append(node);
  }
}

function renderQuarantine() {
  $('nav-quarantine').textContent = String(state.quarantine.length);
  $('quarantine-note').textContent = state.quarantine.length ? `${state.quarantine.length} held` : '';

  const box = $('quarantine-table');
  box.replaceChildren();
  if (!state.quarantine.length) {
    box.append(el('p', 'empty', 'Quarantine is empty. Move a finding here to take the file out of your folders.'));
    return;
  }

  const node = el('table', 'table');
  node.innerHTML = '<thead><tr><th>File</th><th>Signature</th><th>Held</th><th></th></tr></thead>';
  const body = el('tbody');
  for (const entry of state.quarantine) {
    const path = splitPath(entry.file);
    const tr = el('tr');
    const fileCell = el('td');
    fileCell.append(el('span', 'name', path.name), el('span', 'where', path.where));
    const sigCell = el('td', 'mono');
    sigCell.textContent = entry.signature;
    const heldCell = el('td', 'num', when(entry.quarantinedAt));
    const actionCell = el('td');
    const actions = el('div', 'actions');
    const restore = el('button', 'btn btn-quiet btn-small', 'Restore');
    restore.type = 'button';
    restore.dataset.action = 'restore';
    restore.dataset.id = entry.id;
    const remove = el('button', 'btn btn-danger btn-small', 'Delete');
    remove.type = 'button';
    remove.dataset.action = 'delete';
    remove.dataset.id = entry.id;
    actions.append(restore, remove);
    actionCell.append(actions);
    tr.append(fileCell, sigCell, heldCell, actionCell);
    body.append(tr);
  }
  node.append(body);
  box.append(node);
}

function renderHistory() {
  const box = $('history-table');
  box.replaceChildren();
  if (!state.history.length) {
    box.append(el('p', 'empty', 'No finished scans yet.'));
    return;
  }
  const node = el('table', 'table');
  node.innerHTML = '<thead><tr><th>Folder</th><th>Files</th><th>Threats</th><th>Took</th><th>When</th></tr></thead>';
  const body = el('tbody');
  for (const entry of state.history) {
    const path = splitPath(entry.target);
    const tr = el('tr');
    const targetCell = el('td');
    targetCell.append(el('span', 'name', path.name || entry.target));
    targetCell.firstChild.title = entry.target;
    const filesCell = el('td', 'num', String(entry.files));
    const threatCell = el('td', 'num', entry.cancelled ? `${entry.threats} (stopped)` : String(entry.threats));
    const tookCell = el('td', 'num', duration((entry.finishedAt - entry.startedAt) / 1000));
    const whenCell = el('td', 'num', when(entry.finishedAt));
    tr.append(targetCell, filesCell, threatCell, tookCell, whenCell);
    body.append(tr);
  }
  node.append(body);
  box.append(node);
}

function renderTargets() {
  const list = $('quick-targets');
  list.replaceChildren();
  for (const target of state.targets) {
    const item = el('li');
    const button = el('button', '', target.label);
    button.type = 'button';
    button.title = target.path;
    button.addEventListener('click', () => {
      $('target').value = target.path;
      $('target').focus();
    });
    item.append(button);
    list.append(item);
  }
}

function renderAll() {
  renderEngine();
  renderScan();
  renderThreats();
  renderQuarantine();
  renderHistory();
  $('settings-paths').textContent = `Endpoint in use: ${state.engine.endpoint || 'none'}`;
}

// -------------------------------------------------------------------- views

function showView(name) {
  const view = VIEWS[name] ? name : 'overview';
  for (const link of document.querySelectorAll('.rail-list a')) {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const key of Object.keys(VIEWS)) {
    $(`view-${key}`).hidden = key !== view;
  }
  $('view-title').textContent = VIEWS[view].title;
  $('view-sub').textContent = VIEWS[view].sub;
  document.title = `${VIEWS[view].title} · Lined Guard`;
}

// ------------------------------------------------------------------ actions

async function startScan(target) {
  try {
    await api('/api/scan', { target });
    $('current-path').dataset.done = '';
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function stopScan() {
  try {
    await api('/api/scan/stop', {});
    toast('Stopping after the current file.');
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function quarantineThreat(id) {
  try {
    await api('/api/threats/quarantine', { id });
    toast('File moved to quarantine.');
    await refreshLists();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function updateDefinitions() {
  const button = $('update-btn');
  button.disabled = true;
  button.textContent = 'Updating…';
  $('update-hint').textContent = '';
  try {
    const result = await api('/api/update', {});
    const lastLine = result.output.split('\n').filter(Boolean).slice(-2).join('\n');
    $('update-hint').textContent = lastLine;
    toast(result.ok ? 'Signatures updated.' : 'The updater reported an error.', result.ok ? 'ok' : 'bad');
    await refreshEngine();
  } catch (err) {
    $('update-hint').textContent = err.message;
    toast(err.message, 'bad');
  } finally {
    button.disabled = false;
    button.textContent = 'Update definitions';
  }
}

async function refreshEngine() {
  const data = await api('/api/status');
  state.engine = data.engine;
  state.home = data.home;
  state.targets = data.targets || [];
  renderEngine();
  renderTargets();
}

async function refreshLists() {
  const [findings, quarantine, history] = await Promise.all([
    api('/api/threats'),
    api('/api/quarantine'),
    api('/api/history'),
  ]);
  state.threats = findings.threats || [];
  state.quarantine = quarantine.entries || [];
  state.history = history.history || [];
  renderThreats();
  renderQuarantine();
  renderHistory();
}

// -------------------------------------------------------------------- wire

function bindEvents() {
  $('scan-form').addEventListener('submit', (event) => {
    event.preventDefault();
    startScan($('target').value);
  });
  $('stop-btn').addEventListener('click', stopScan);
  $('update-btn').addEventListener('click', updateDefinitions);

  $('quarantine-all').addEventListener('click', async () => {
    const pending = state.threats.filter((threat) => threat.state === 'found');
    if (!pending.length) {
      toast('There is nothing to quarantine.');
      return;
    }
    for (const threat of pending) {
      try {
        await api('/api/threats/quarantine', { id: threat.id });
      } catch (err) {
        toast(err.message, 'bad');
        break;
      }
    }
    toast(`${pending.length} file${pending.length === 1 ? '' : 's'} moved to quarantine.`);
    await refreshLists();
  });

  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;
    try {
      if (action === 'quarantine') {
        await api('/api/threats/quarantine', { id });
        toast('File moved to quarantine.');
      } else if (action === 'restore') {
        await api('/api/quarantine/restore', { id });
        toast('File put back where it was.');
      } else if (action === 'delete') {
        await api('/api/quarantine/delete', { id });
        toast('File deleted from quarantine.');
      }
      await refreshLists();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  window.addEventListener('hashchange', () => showView(location.hash.replace('#', '')));
}

function listenForScanEvents() {
  const source = new EventSource('/api/events');

  source.addEventListener('scan:progress', (event) => {
    state.scan = JSON.parse(event.data);
    renderScan();
  });

  source.addEventListener('scan:start', (event) => {
    const data = JSON.parse(event.data);
    state.scan = data;
    state.threats = [];
    $('current-path').dataset.done = '';
    renderScan();
    renderThreats();
    toast(`Scanning ${data.target}`);
  });

  source.addEventListener('threat', (event) => {
    state.threats.unshift(JSON.parse(event.data));
    renderThreats();
  });

  source.addEventListener('scan:done', (event) => {
    const data = JSON.parse(event.data);
    state.scan = { running: false, files: data.files, seconds: (data.finishedAt - data.startedAt) / 1000 };
    $('current-path').dataset.done = '1';
    $('current-path').textContent = data.cancelled
      ? `Stopped after ${count(data.files, 'file')}. ${count(data.threats, 'threat')} found.`
      : `Finished ${data.target} — ${count(data.files, 'file')}, ${count(data.threats, 'threat')}.`;
    renderScan();
    refreshLists().catch(() => {});
    if (data.threats > 0) toast(`${data.threats} threat${data.threats === 1 ? '' : 's'} found.`, 'bad');
    else if (data.error) toast(data.error, 'bad');
    else toast('Scan finished. Nothing found.');
  });
}

async function boot() {
  bindEvents();
  showView(location.hash.replace('#', '') || 'overview');
  try {
    const data = await api('/api/status');
    state.engine = data.engine;
    state.scan = data.scan;
    state.threats = data.threats || [];
    state.history = data.history || [];
    state.targets = data.targets || [];
    state.home = data.home || '';
    $('target').value = data.home || '';
    renderAll();
    const quarantine = await api('/api/quarantine');
    state.quarantine = quarantine.entries || [];
    renderQuarantine();
    listenForScanEvents();

    if (state.engine.mode === 'missing') {
      toast('No engine found. Open Settings to connect one.', 'bad');
    }
  } catch (err) {
    toast(`Could not reach the console service: ${err.message}`, 'bad');
  }
}

boot();
