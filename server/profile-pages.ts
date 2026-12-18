// Server-rendered public player profiles: /u/:name. Reachable without JS (the
// game itself is a JS-only SPA), indexable, and free of private data — only
// what other players already see in-match plus career totals, the ranked
// standing, equipped cosmetics and recent recorded matches.
//
// Mounted before the SPA/static fallback (see server/index.ts) so a real request
// to /u/<name> gets this page instead of the shell.

import type { Express, Response } from 'express';
import { CDN, setCdnCache } from './cdn';
import { getPublicProfile, type PublicProfile } from './db';
import { render, type Page } from './seo-pages';
import { itemDef } from '../src/game/items/catalog';
import { cosmeticById } from '../src/game/cosmetics';
import { rankedTier } from '../src/game/constants';
import { TIER_META } from '../src/game/items/types';
import { levelProgress } from '../src/game/progression';

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { at: number; html: string }>();

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const n = (v: number): string => Math.round(v).toLocaleString('en-US');
const pct = (v: number): string => `${Math.round(v)}%`;
const day = (ts: number): string =>
  ts > 0 ? new Date(ts).toISOString().slice(0, 10) : '—';
// "3 Dec 2026" reads better than an ISO date in the profile header. UTC so the
// page doesn't shift with the server's timezone.
const joined = (ts: number): string =>
  ts > 0
    ? new Date(ts).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '—';
const kd = (kills: number, deaths: number): string =>
  (deaths > 0 ? kills / deaths : kills).toFixed(2);
const SLOT_LABEL: Record<string, string> = {
  hat: 'Hat',
  face: 'Face',
  back: 'Back',
  dye: 'Dye',
  finish: 'Railgun finish',
  beam: 'Rail beam',
  finisher: 'Kill effect',
  spawn: 'Spawn effect',
  emote: 'Emote',
  card: 'Card',
  nameColor: 'Name colour',
  title: 'Title',
};
const MODE_LABEL: Record<string, string> = {
  ffa: 'Free-for-all',
  tdm: 'Team deathmatch',
  duel: 'Duel',
  ranked: 'Ranked duel',
  bomb: 'Bomb defusal',
  'gun-game': 'Gun game',
  zombies: 'Zombies',
};
// Matches recorded before the mode was stamped have no mode at all; call them
// a plain match rather than showing a dash.
const modeLabel = (mode: string | null): string => (mode ? MODE_LABEL[mode] ?? 'Match' : 'Match');

const PROFILE_CSS = `
.pf-card{display:flex;flex-wrap:wrap;align-items:center;gap:16px;margin:14px 0 6px;padding:16px 18px;border:1px solid rgba(255,255,255,.09);border-left:3px solid var(--tier,#5ce1ff);background:linear-gradient(120deg,rgba(92,225,255,.06),rgba(255,255,255,.015) 60%,transparent)}
.pf-lvl{position:relative;width:64px;height:64px;flex:0 0 auto;display:grid;place-items:center;border:1px solid var(--tier,#5ce1ff);background:rgba(92,225,255,.08);font:700 26px 'Chakra Petch',sans-serif;color:#fff;clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px)}
.pf-lvl small{position:absolute;bottom:5px;font:600 8px Geist,system-ui,sans-serif;letter-spacing:.16em;color:rgba(255,255,255,.5)}
.pf-meta{flex:1;min-width:210px}
.pf-line{font-size:15px;color:rgba(255,255,255,.78)}
.pf-line b{color:#fff;font-weight:600}
.pf-badge{display:inline-block;margin-left:8px;padding:1px 7px;border:1px solid currentColor;font:600 10px Geist,system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;vertical-align:1px}
.pf-xp{height:6px;margin:10px 0 6px;background:rgba(255,255,255,.09);overflow:hidden}
.pf-xp i{display:block;height:100%;background:linear-gradient(90deg,#00d595,#5ce1ff)}
.pf-xp-label{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:rgba(255,255,255,.45)}
.pf-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:14px 0}
.pf-tile{padding:12px 14px;border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.02)}
.pf-tile b{display:block;font:700 26px 'Chakra Petch',sans-serif;color:#fff;line-height:1.1}
.pf-tile span{display:block;margin-top:3px;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:.08em;color:rgba(255,255,255,.45)}
.pf-rank{padding:16px 18px;margin:12px 0;border:1px solid rgba(255,255,255,.09);border-left:3px solid var(--tier,#5ce1ff);background:rgba(255,255,255,.02)}
.pf-rank-top{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}
.pf-rank-tier{font:700 20px 'Chakra Petch',sans-serif;color:var(--tier,#fff)}
.pf-rank-pos{font-size:13px;color:rgba(255,255,255,.55)}
.pf-rank-line{margin-top:4px;font-size:15px;color:rgba(255,255,255,.72)}
.pf-rank-sub{margin-top:8px;font-size:13px;color:rgba(255,255,255,.45)}
.pf-gear{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin:12px 0}
.pf-gear div{padding:8px 10px;border:1px solid rgba(255,255,255,.08);border-top:2px solid var(--tier,#5ce1ff);background:rgba(255,255,255,.02)}
.pf-gear b{display:block;font-size:14px;font-weight:600;color:#fff}
.pf-gear span{display:block;margin-top:1px;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.42)}
.pf-table td,.pf-table th{padding-left:8px;padding-right:8px;white-space:nowrap}
@media(max-width:600px){.pf-table th:nth-child(5),.pf-table td:nth-child(5),.pf-table th:nth-child(6),.pf-table td:nth-child(6){display:none}}
.pf-form{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:12px 0 8px}
.pf-form-label{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.45)}
.pf-pill{display:inline-grid;place-items:center;width:24px;height:24px;font:700 12px 'Chakra Petch',sans-serif}
.pf-pill.w{background:#00d595;color:#04110c}
.pf-pill.l{background:rgba(255,255,255,.16);color:#fff}
`;

function equippedChips(p: PublicProfile): string {
  if (p.equipped.length === 0) return '<p class="lede">Default loadout.</p>';
  return `<div class="pf-gear">${p.equipped
    .map(({ slot, defId }) => {
      const def = itemDef(defId);
      const cos = cosmeticById(defId);
      const name = def?.name ?? cos?.name ?? defId;
      const tier = def?.tier ?? 'common';
      const color = TIER_META[tier]?.color ?? '#b0b7c3';
      return `<div style="--tier:${color}"><b>${esc(name)}</b><span>${esc(SLOT_LABEL[slot] ?? slot)}</span></div>`;
    })
    .join('')}</div>`;
}

function rankedBlock(p: PublicProfile): string {
  if (!p.ranked || p.ranked.games === 0) {
    return '<p class="pf-rank">No ranked games yet. <a href="/play">Queue a Ranked Duel</a> to start a ladder run.</p>';
  }
  const r = p.ranked;
  const careerTier = rankedTier(r.rating);
  const seasonTier = r.season && r.season.games > 0 ? rankedTier(r.season.rating) : null;
  const seasonLine =
    r.season && seasonTier
      ? `<b style="color:${seasonTier.color}">${n(r.season.rating)} ${esc(seasonTier.name)}</b> · #${n(r.season.rank)} · ${r.season.wins}W-${r.season.losses}L`
      : 'Unranked this season';
  const last = r.lastSeason
    ? `<div class="pf-rank-sub">Season ${r.lastSeason.index} final: #${n(r.lastSeason.rank)} · ${n(r.lastSeason.rating)} SR</div>`
    : '';
  return `<section class="pf-rank" style="--tier:${careerTier.color}">
<div class="pf-rank-top"><span class="pf-rank-tier">${n(r.rating)} ${esc(careerTier.name)}</span><span class="pf-rank-pos">#${n(r.rank)} all-time · ${r.wins}W-${r.losses}L</span></div>
<div class="pf-rank-line">Season ${r.seasonInfo.index}: ${seasonLine}</div>
${last}
</section>`;
}

function recentBlock(p: PublicProfile): string {
  if (p.recent.length === 0) {
    return '<p class="lede">No recorded online matches yet. <a href="/play">Play one</a> to start your record.</p>';
  }
  const wins = p.recent.filter((m) => m.won).length;
  const form = p.recent
    .map(
      (m) =>
        `<span class="pf-pill ${m.won ? 'w' : 'l'}" title="${esc(day(m.ts))} · ${m.kills}/${m.deaths}" aria-label="${m.won ? 'Win' : 'Loss'} on ${esc(day(m.ts))}">${m.won ? 'W' : 'L'}</span>`,
    )
    .join('');
  const rows = p.recent
    .map(
      (m) =>
        `<tr><td>${esc(day(m.ts))}</td><td>${esc(modeLabel(m.mode))}</td><td>${
          m.won ? '<b style="color:#6ee7b7">Win</b>' : '<span style="color:#fda4af">Loss</span>'
        }</td><td class="n">${m.kills} / ${m.deaths}</td><td class="n">${kd(m.kills, m.deaths)}</td><td class="n">${
          m.accuracy > 0 ? pct(m.accuracy) : '—'
        }</td></tr>`,
    )
    .join('');
  return `<div class="pf-form"><span class="pf-form-label">Form</span>${form}<span class="pf-form-label">${wins}W–${p.recent.length - wins}L</span></div>
<table class="pf-table"><thead><tr><th>Date</th><th>Mode</th><th>Result</th><th class="n">K / D</th><th class="n">K/D</th><th class="n">Accuracy</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function profilePage(p: PublicProfile): Page {
  const s = p.stats;
  const winRate = s.totalGames > 0 ? (s.totalWins / s.totalGames) * 100 : 0;
  const prog = levelProgress(p.totalXp);
  const level = prog.level;
  const xpPct =
    prog.xpForNext > 0
      ? Math.min(100, Math.max(0, Math.round((prog.xpIntoLevel / prog.xpForNext) * 100)))
      : 100;
  const xpLeft = Math.max(0, prog.xpForNext - prog.xpIntoLevel);
  const rankedActive = !!p.ranked && p.ranked.games > 0;
  const tier = rankedActive ? rankedTier(p.ranked!.rating) : null;
  const accent = tier?.color ?? '#5ce1ff';
  const badges = [
    p.admin ? '<span class="pf-badge" style="color:#fbbf24">Staff</span>' : '',
    p.verified ? '<span class="pf-badge" style="color:#5ce1ff">Verified</span>' : '',
  ].join('');
  const tile = (value: string, label: string) =>
    `<div class="pf-tile"><b>${value}</b><span>${label}</span></div>`;
  return {
    path: `/u/${encodeURIComponent(p.userName)}`,
    title: `${p.userName} — Lined profile`,
    description: `Level ${level}, ${n(s.totalKills)} career frags, ${pct(winRate)} win rate and the ranked standing of ${p.userName} in Lined.`,
    heading: p.userName,
    styles: PROFILE_CSS,
    body: `
<section class="pf-card" style="--tier:${accent}">
<div class="pf-lvl"><span>${level}</span><small>LEVEL</small></div>
<div class="pf-meta">
<div class="pf-line"><b>${n(p.totalXp)} XP</b>${prog.xpForNext > 0 ? ` · ${n(xpLeft)} to level ${level + 1}` : ' · max level'}${badges}</div>
<div class="pf-xp" role="img" aria-label="${xpPct}% of the way to level ${level + 1}"><i style="width:${xpPct}%"></i></div>
<div class="pf-xp-label">Joined ${esc(joined(p.createdAt))}${tier ? ` · #${n(p.ranked!.rank)} ${esc(tier.name)}` : ''}</div>
</div>
</section>
<h2>Career</h2>
<div class="pf-grid">${[
      tile(n(s.totalKills), 'Frags'),
      tile(kd(s.totalKills, s.totalDeaths), 'K/D'),
      tile(n(s.totalWins), 'Wins'),
      tile(pct(winRate), 'Win rate'),
      tile(n(s.totalGames), 'Matches'),
      tile(n(s.bestKillStreak), 'Best streak'),
      tile(n(s.headshots), 'Headshots'),
      tile(s.bestAccuracy > 0 ? pct(s.bestAccuracy) : '—', 'Best accuracy'),
    ].join('')}</div>
<h2>Ranked</h2>
${rankedBlock(p)}
<h2>Equipped</h2>
${equippedChips(p)}
<h2>Recent matches</h2>
${recentBlock(p)}
<p class="meta">Only online matches count — practice and bot matches never appear here.</p>`,
  };
}

export function mountProfilePages(app: Express): void {
  app.get('/u/:name', (req, res: Response) => {
    const raw = typeof req.params.name === 'string' ? req.params.name : '';
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(raw)) {
      sendNotFound(res);
      return;
    }
    const key = raw.toLowerCase();
    const hit = cache.get(key);
    const now = Date.now();
    if (hit && now - hit.at < CACHE_TTL_MS) {
      setCdnCache(res, CDN.page);
      res.type('html').send(hit.html);
      return;
    }
    const profile = getPublicProfile(key);
    if (!profile) {
      sendNotFound(res);
      return;
    }
    const html = render(profilePage(profile));
    if (cache.size > 500) cache.clear(); // bounded: profiles are cheap to rebuild
    cache.set(key, { at: now, html });
    setCdnCache(res, CDN.page);
    res.type('html').send(html);
  });
}

function sendNotFound(res: Response): void {
  const html = render({
    path: '/404',
    title: 'Player not found — Lined',
    description: 'No player with that name.',
    heading: 'Player not found',
    body: '<p class="lede">No account with that name. Names are 3–20 letters, numbers or underscores.</p>',
  }).replace('<meta name="color-scheme" content="dark">', '<meta name="color-scheme" content="dark">\n<meta name="robots" content="noindex">');
  setCdnCache(res, CDN.private);
  res.status(404).type('html').send(html);
}
