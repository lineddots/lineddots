// Per-match analysis for an account: derived numbers from each recorded match
// and short-term trends shown in the Career stats panel.
//
// Online matches are the real record: recordMatchTx calls recordMatchAnalysis
// for every match it records. Older matches existed only in lined_audit, so the
// first read backfills them once (the audit_id unique index keeps that
// idempotent). Reads only the server-side match numbers (kills, deaths,
// headshots, shots, result) — the same data progression already uses.
//
// All online matches count; offline practice matches are stored too but left
// out of the trends (they are client-reported and XP-only).

import { sqlite } from './sqlite';
import { matchRating } from '../src/game/replay-analysis';

sqlite.exec(`
CREATE TABLE IF NOT EXISTS lined_match_analysis (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id   TEXT NOT NULL,
  ts          INTEGER NOT NULL,
  source      TEXT NOT NULL DEFAULT 'live',  -- 'live' (recordMatch) or 'audit' (backfill)
  audit_id    INTEGER,                        -- lined_audit.id for backfilled rows
  mode        TEXT NOT NULL DEFAULT '',
  kills       INTEGER NOT NULL DEFAULT 0,
  deaths      INTEGER NOT NULL DEFAULT 0,
  headshots   INTEGER NOT NULL DEFAULT 0,
  shots_fired INTEGER NOT NULL DEFAULT 0,
  shots_hit   INTEGER NOT NULL DEFAULT 0,
  accuracy    REAL NOT NULL DEFAULT 0,        -- percent, 0..100
  won         INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  offline     INTEGER NOT NULL DEFAULT 0,
  rating      INTEGER NOT NULL DEFAULT 0      -- 0..100 (see matchRating)
);
CREATE INDEX IF NOT EXISTS idx_match_analysis_player ON lined_match_analysis(player_id, ts DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_match_analysis_audit ON lined_match_analysis(audit_id);
`);

// Prepared on first use, not at import: db.ts imports this module before its
// own schema exec runs, so lined_audit may not exist yet at import time.
function statements() {
  const insert = sqlite.prepare(`
    INSERT OR IGNORE INTO lined_match_analysis
      (player_id, ts, source, audit_id, mode, kills, deaths, headshots,
       shots_fired, shots_hit, accuracy, won, best_streak, offline, rating)
    VALUES
      (@playerId, @ts, @source, @auditId, @mode, @kills, @deaths, @headshots,
       @shotsFired, @shotsHit, @accuracy, @won, @bestStreak, @offline, @rating)`);
  const list = sqlite.prepare(`
    SELECT id, ts, mode, kills, deaths, headshots, accuracy, won, best_streak, rating
      FROM lined_match_analysis
     WHERE player_id = ? AND offline = 0
     ORDER BY ts DESC, id DESC
     LIMIT ?`);
  // Audit matches that have no analysis row yet (the backfill's work queue).
  const pendingAudit = sqlite.prepare(`
    SELECT a.id, a.ts, a.actor_id, a.detail
      FROM lined_audit a
     WHERE a.event = 'match' AND a.actor_id <> ''
       AND NOT EXISTS (SELECT 1 FROM lined_match_analysis m WHERE m.audit_id = a.id)
     ORDER BY a.ts ASC, a.id ASC
     LIMIT ?`);
  return { insert, list, pendingAudit };
}
let prepared: ReturnType<typeof statements> | null = null;
function stmts(): ReturnType<typeof statements> {
  if (!prepared) prepared = statements();
  return prepared;
}

export type MatchAnalysisInput = {
  playerId: string;
  ts: number;
  mode?: string;
  kills: number;
  deaths: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  accuracyPct: number;
  won: boolean;
  bestStreak: number;
  offline: boolean;
};

export type MatchAnalysisEntry = {
  id: number;
  ts: number;
  mode: string;
  kills: number;
  deaths: number;
  headshots: number;
  headshotPct: number;
  accuracyPct: number;
  kd: number;
  rating: number;
  won: boolean;
  bestStreak: number;
};

export type MatchAnalysisSummary = {
  games: number;
  avgRating: number;
  bestRating: number;
  formRating: number; // average rating of the newest FORM_N matches
  avgKd: number;
  avgAccuracyPct: number;
  avgHeadshotPct: number;
  avgKills: number;
  winRatePct: number;
  ratingTrend: number[]; // oldest → newest, up to TREND_N values
  accuracyTrend: number[];
};

export type AccountMatchAnalysis = {
  summary: MatchAnalysisSummary;
  matches: MatchAnalysisEntry[]; // newest first
  generatedAt: number;
};

const RECENT_MATCHES = 20;
const TREND_N = 10;
const FORM_N = 10;
const BACKFILL_BATCH = 500;
const BACKFILL_MAX_BATCHES = 20;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const clampPct = (v: number): number => Math.max(0, Math.min(100, v));
const round1 = (v: number): number => Math.round(v * 10) / 10;

// Best-effort: analysis must never block a match from being recorded.
export function recordMatchAnalysis(input: MatchAnalysisInput): void {
  if (!input.playerId) return;
  try {
    const accuracy = clampPct(num(input.accuracyPct));
    stmts().insert.run({
      playerId: input.playerId,
      ts: Math.floor(input.ts),
      source: 'live',
      auditId: null,
      mode: (input.mode ?? '').slice(0, 16),
      kills: num(input.kills),
      deaths: num(input.deaths),
      headshots: num(input.headshots),
      shotsFired: num(input.shotsFired),
      shotsHit: num(input.shotsHit),
      accuracy,
      won: input.won ? 1 : 0,
      bestStreak: num(input.bestStreak),
      offline: input.offline ? 1 : 0,
      rating: matchRating({
        kills: num(input.kills),
        deaths: num(input.deaths),
        headshots: num(input.headshots),
        accuracyPct: accuracy,
        won: input.won,
      }),
    });
  } catch (err) {
    console.warn('[analysis] could not store match analysis:', err instanceof Error ? err.message : String(err));
  }
}

let backfillDone = false;

// Older matches live only in the audit log. Copy their numbers in once, on the
// first read after startup. New matches are written live, so this is small.
function backfillFromAudit(): void {
  for (let batch = 0; batch < BACKFILL_MAX_BATCHES; batch++) {
    const rows = stmts().pendingAudit.all(BACKFILL_BATCH) as {
      id: number;
      ts: number;
      actor_id: string;
      detail: string;
    }[];
    if (rows.length === 0) return;
    for (const row of rows) {
      let d: Record<string, unknown> = {};
      try {
        d = JSON.parse(row.detail) as Record<string, unknown>;
      } catch {
        // malformed detail: skip the row, never fail the read
        continue;
      }
      const kills = num(d.kills);
      const deaths = num(d.deaths);
      const headshots = Math.min(num(d.headshots), kills);
      const accuracy = clampPct(num(d.accuracy));
      const won = d.won === true;
      stmts().insert.run({
        playerId: row.actor_id,
        ts: row.ts,
        source: 'audit',
        auditId: row.id,
        mode: (typeof d.mode === 'string' ? d.mode : '').slice(0, 16),
        kills,
        deaths,
        headshots,
        shotsFired: 0,
        shotsHit: 0,
        accuracy,
        won: won ? 1 : 0,
        bestStreak: 0,
        offline: d.offline === true ? 1 : 0,
        rating: matchRating({ kills, deaths, headshots, accuracyPct: accuracy, won }),
      });
    }
  }
}

function ensureBackfilled(): void {
  if (backfillDone) return;
  backfillDone = true;
  try {
    backfillFromAudit();
  } catch (err) {
    console.warn('[analysis] match backfill failed:', err instanceof Error ? err.message : String(err));
  }
}

function emptySummary(): MatchAnalysisSummary {
  return {
    games: 0,
    avgRating: 0,
    bestRating: 0,
    formRating: 0,
    avgKd: 0,
    avgAccuracyPct: 0,
    avgHeadshotPct: 0,
    avgKills: 0,
    winRatePct: 0,
    ratingTrend: [],
    accuracyTrend: [],
  };
}

export function getMatchAnalysis(playerId: string): AccountMatchAnalysis {
  if (!playerId) return { summary: emptySummary(), matches: [], generatedAt: Date.now() };
  ensureBackfilled();
  const rows = stmts().list.all(playerId, RECENT_MATCHES) as {
    id: number;
    ts: number;
    mode: string;
    kills: number;
    deaths: number;
    headshots: number;
    accuracy: number;
    won: number;
    best_streak: number;
    rating: number;
  }[];
  const matches: MatchAnalysisEntry[] = rows.map((r) => ({
    id: r.id,
    ts: r.ts,
    mode: r.mode || '',
    kills: r.kills,
    deaths: r.deaths,
    headshots: r.headshots,
    headshotPct: r.kills > 0 ? (r.headshots / r.kills) * 100 : 0,
    accuracyPct: r.accuracy,
    kd: r.kills / Math.max(1, r.deaths),
    rating: r.rating,
    won: !!r.won,
    bestStreak: r.best_streak,
  }));
  const summary = emptySummary();
  summary.games = matches.length;
  if (matches.length === 0) return { summary, matches, generatedAt: Date.now() };

  let totalKills = 0;
  let totalDeaths = 0;
  let totalHeadshots = 0;
  let totalAccuracy = 0;
  let totalWins = 0;
  let totalRating = 0;
  const newest = matches.slice(0, FORM_N);
  for (const m of matches) {
    totalKills += m.kills;
    totalDeaths += m.deaths;
    totalHeadshots += m.headshots;
    totalAccuracy += m.accuracyPct;
    totalWins += m.won ? 1 : 0;
    totalRating += m.rating;
  }
  summary.avgRating = round1(totalRating / matches.length);
  summary.bestRating = Math.max(...matches.map((m) => m.rating));
  summary.formRating = round1(newest.reduce((n, m) => n + m.rating, 0) / newest.length);
  summary.avgKd = round1(totalKills / Math.max(1, totalDeaths));
  summary.avgAccuracyPct = round1(totalAccuracy / matches.length);
  summary.avgHeadshotPct = round1(totalKills > 0 ? (totalHeadshots / totalKills) * 100 : 0);
  summary.avgKills = round1(totalKills / matches.length);
  summary.winRatePct = round1((totalWins / matches.length) * 100);
  const trend = matches.slice(0, TREND_N).reverse();
  summary.ratingTrend = trend.map((m) => m.rating);
  summary.accuracyTrend = trend.map((m) => round1(m.accuracyPct));
  return { summary, matches, generatedAt: Date.now() };
}
