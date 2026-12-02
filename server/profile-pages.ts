// Server-rendered public player profiles: /u/:name. Reachable without JS (the
// game itself is a JS-only SPA), indexable, and free of private data — only
// what other players already see in-match plus career totals, the ranked
// standing, equipped cosmetics and recent recorded matches.
//
// Mounted before the SPA/static fallback (see server/index.ts) so a real request
// to /u/<name> gets this page instead of the shell.

import type { Express, Response } from 'express';
import { getPublicProfile, type PublicProfile } from './db';
import { render, type Page } from './seo-pages';
import { itemDef } from '../src/game/items/catalog';
import { cosmeticById } from '../src/game/cosmetics';
import { rankedTier } from '../src/game/constants';
import { TIER_META } from '../src/game/items/types';

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { at: number; html: string }>();

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const n = (v: number): string => Math.round(v).toLocaleString('en-US');
const pct = (v: number): string => `${Math.round(v)}%`;
const day = (ts: number): string =>
  ts > 0 ? new Date(ts).toISOString().slice(0, 10) : '—';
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
};

function equippedChips(p: PublicProfile): string {
  if (p.equipped.length === 0) return '<p class="lede">Default loadout.</p>';
  return `<div style="display:flex;flex-wrap:wrap;gap:8px;margin:12px 0">${p.equipped
    .map(({ slot, defId }) => {
      const def = itemDef(defId);
      const cos = cosmeticById(defId);
      const name = def?.name ?? cos?.name ?? defId;
      const tier = def?.tier ?? 'common';
      const color = TIER_META[tier]?.color ?? '#b0b7c3';
      return `<span style="display:inline-flex;align-items:baseline;gap:6px;border:1px solid ${color}55;background:${color}14;padding:4px 10px;font-size:13px"><b style="font-weight:600;color:${color}">${esc(name)}</b><span style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:rgba(255,255,255,.45)">${esc(SLOT_LABEL[slot] ?? slot)}</span></span>`;
    })
    .join('')}</div>`;
}

function rankedBlock(p: PublicProfile): string {
  if (!p.ranked || p.ranked.games === 0) {
    return '<p>No ranked games yet. <a href="/play">Queue a Ranked Duel</a> to start a ladder run.</p>';
  }
  const r = p.ranked;
  const careerTier = rankedTier(r.rating);
  const season = r.season;
  const last = r.lastSeason;
  const row = (label: string, value: string) =>
    `<tr><td>${esc(label)}</td><td class="n">${value}</td></tr>`;
  return `<table><tbody>${[
    row(
      `Season ${r.seasonInfo.index}`,
      season && season.games > 0
        ? `<b style="color:${rankedTier(season.rating).color}">${n(season.rating)} ${esc(rankedTier(season.rating).name)}</b> · #${n(season.rank)} · ${season.wins}W-${season.losses}L`
        : 'Unranked this season',
    ),
    row(
      'All-time',
      `<b style="color:${careerTier.color}">${n(r.rating)} ${esc(careerTier.name)}</b> · #${n(r.rank)} · ${r.wins}W-${r.losses}L`,
    ),
    last ? row(`Season ${last.index} final`, `#${n(last.rank)} · ${n(last.rating)}`) : '',
  ].join('')}</tbody></table>`;
}

function recentBlock(p: PublicProfile): string {
  if (p.recent.length === 0) return '<p>No recorded online matches yet.</p>';
  const rows = p.recent
    .map(
      (m) =>
        `<tr><td>${esc(day(m.ts))}</td><td>${esc(MODE_LABEL[m.mode ?? ''] ?? m.mode ?? '—')}</td><td>${
          m.won ? '<b style="color:#6ee7b7">Win</b>' : '<span style="color:#fda4af">Loss</span>'
        }</td><td class="n">${m.kills} / ${m.deaths}</td><td class="n">${kd(m.kills, m.deaths)}</td><td class="n">${
          m.accuracy > 0 ? pct(m.accuracy) : '—'
        }</td></tr>`,
    )
    .join('');
  return `<table><thead><tr><th>Date</th><th>Mode</th><th>Result</th><th class="n">K / D</th><th class="n">K/D</th><th class="n">Accuracy</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function profilePage(p: PublicProfile): Page {
  const s = p.stats;
  const winRate = s.totalGames > 0 ? (s.totalWins / s.totalGames) * 100 : 0;
  const badges = [
    p.admin ? '<span class="meta" style="color:#fbbf24">Staff</span>' : '',
    p.verified ? '<span class="meta" style="color:#5ce1ff">Verified</span>' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    path: `/u/${encodeURIComponent(p.userName)}`,
    title: `${p.userName} — Lined profile`,
    description: `Level ${p.level + 1}, ${n(s.totalKills)} career frags, ${pct(winRate)} win rate and the ranked standing of ${p.userName} in Lined.`,
    heading: p.userName,
    body: `
<p class="lede">Level ${p.level + 1} · ${n(p.totalXp)} XP · joined ${esc(day(p.createdAt))}${badges ? ` · ${badges}` : ''}</p>
<h2>Career</h2>
<table><tbody>
<tr><td>Frags</td><td class="n">${n(s.totalKills)}</td><td>Deaths</td><td class="n">${n(s.totalDeaths)}</td></tr>
<tr><td>K/D</td><td class="n">${kd(s.totalKills, s.totalDeaths)}</td><td>Wins</td><td class="n">${n(s.totalWins)}</td></tr>
<tr><td>Matches</td><td class="n">${n(s.totalGames)}</td><td>Win rate</td><td class="n">${pct(winRate)}</td></tr>
<tr><td>Headshots</td><td class="n">${n(s.headshots)}</td><td>Best accuracy</td><td class="n">${s.bestAccuracy > 0 ? pct(s.bestAccuracy) : '—'}</td></tr>
<tr><td>Best streak</td><td class="n">${n(s.bestKillStreak)}</td><td></td><td></td></tr>
</tbody></table>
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
      res.setHeader('Cache-Control', 'public, max-age=60');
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
    res.setHeader('Cache-Control', 'public, max-age=60');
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
  res.status(404).setHeader('Cache-Control', 'no-store').type('html').send(html);
}
