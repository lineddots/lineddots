// Player analysis: one account's cheat-suspicion profile for staff review.
//
// This is the "is this person cheating?" desk. It gathers what the server
// already knows about an account — lifetime aim, recent recorded matches, ranked
// Elo, and the anti-cheat detections this server raised — and turns it into
// findings with weights and a 0-100 suspicion score.
//
// Honest about what it is: every signal is a heuristic. A genuinely good player
// clears the aim and K/D thresholds, and a modified client that never trips a
// server guard still scores low. The score ranks who is worth watching; it is
// never proof on its own, and the UI says so. The authoritative signals are the
// anti-cheat detections (the server dropped that input) — those weigh the most.
//
// All reads: SQLite prepared statements against lined_stats / lined_audit /
// ranked rows, cached by statement text. No writes, no new tables.

import type { Statement } from 'better-sqlite3';
import { playerCard, type AdminPlayerHit } from './admin-metrics';
import { getRankedRating } from './db';
import { sqlite } from './sqlite';
import { detectionsForPlayer, type Detection, type DetectionKind } from './anticheat';

const DAY_MS = 86_400_000;
const MATCH_SAMPLE = 40; // per-account recorded matches read for the analysis
const RECENT_N = 10; // "current form" window inside that sample
const MIN_SHOTS = 100; // lifetime shots before aim accuracy means anything

const cache = new Map<string, Statement<unknown[]>>();
function st(sql: string): Statement<unknown[]> {
  let s = cache.get(sql);
  if (!s) {
    s = sqlite.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

export type Severity = 'info' | 'low' | 'medium' | 'high';

export type Finding = {
  id: string;
  severity: Severity;
  label: string;
  detail: string;
  weight: number; // contribution to the score (0 for context-only findings)
};

export type AnalysisMatch = {
  id: number;
  ts: number;
  mode: string | null;
  kills: number;
  deaths: number;
  headshots: number;
  accuracy: number;
  won: boolean;
  offline: boolean;
  durationMs: number | null;
};

export type AnalysisCareer = {
  games: number;
  kills: number;
  deaths: number;
  wins: number;
  kd: number;
  headshots: number;
  headshotRate: number; // headshots per kill
  shotsFired: number;
  shotsHit: number;
  accuracy: number; // shots_hit / shots_fired, 0 when nothing fired
  bestAccuracy: number;
  bestStreak: number;
  firstSeen: number;
  lastSeen: number;
};

export type AnalysisSample = {
  matches: number; // recorded matches considered
  onlineMatches: number;
  kills: number;
  deaths: number;
  kd: number;
  accuracy: number;
  headshotRate: number;
  winRate: number;
  recentAccuracy: number; // accuracy over the newest RECENT_N matches
};

export type PlayerAnalysis = {
  player: AdminPlayerHit;
  elo: number;
  career: AnalysisCareer;
  sample: AnalysisSample;
  population: {
    tracked: number; // accounts with enough shots to compare
    avgAccuracy: number;
    p95Accuracy: number;
    accuracyRank: number | null; // 0-100 percentile of this player's accuracy
  };
  detections: {
    total: number;
    counts: Partial<Record<DetectionKind, number>>;
    firstTs: number | null;
    lastTs: number | null;
    lines: Detection[];
  };
  matches: AnalysisMatch[];
  findings: Finding[];
  score: number;
  verdict: 'clean' | 'watch' | 'investigate' | 'act';
  generatedAt: number;
};

type StatsRow = {
  player_id: string;
  user_name: string;
  total_kills: number;
  total_deaths: number;
  total_games: number;
  total_wins: number;
  best_kill_streak: number;
  headshots: number;
  shots_fired: number;
  shots_hit: number;
  best_accuracy: number;
  created_at: number;
  updated_at: number;
};

type MatchAuditRow = { id: number; ts: number; detail: string };

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const ratio = (a: number, b: number): number => (b > 0 ? a / b : 0);
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

function readMatches(playerId: string): AnalysisMatch[] {
  const rows = st(
    `SELECT id, ts, detail FROM lined_audit
      WHERE event = 'match' AND actor_id = ?
      ORDER BY ts DESC, id DESC LIMIT ?`,
  ).all(playerId, MATCH_SAMPLE) as MatchAuditRow[];
  return rows.map((r) => {
    let d: Record<string, unknown> = {};
    try {
      d = JSON.parse(r.detail) as Record<string, unknown>;
    } catch {
      /* malformed detail → zeros */
    }
    const durationMs =
      typeof d.matchMs === 'number' ? d.matchMs : typeof d.durationMs === 'number' ? d.durationMs : null;
    return {
      id: r.id,
      ts: r.ts,
      mode: typeof d.mode === 'string' ? d.mode : null,
      kills: num(d.kills),
      deaths: num(d.deaths),
      headshots: num(d.headshots),
      accuracy: num(d.accuracy),
      won: d.won === true,
      offline: d.offline === true,
      durationMs,
    };
  });
}

function populationFor(accuracy: number): PlayerAnalysis['population'] {
  const row = st(
    `SELECT COUNT(*) AS n,
            AVG(CAST(shots_hit AS REAL) / shots_fired) AS avg_acc
       FROM lined_stats WHERE shots_fired >= ?`,
  ).get(MIN_SHOTS) as { n: number; avg_acc: number | null };
  const tracked = row?.n ?? 0;
  if (!tracked) return { tracked: 0, avgAccuracy: 0, p95Accuracy: 0, accuracyRank: null };
  // p95 of the same population: the ceil(95%)-th value walking up the sorted
  // accuracies (OFFSET from the low end, so a small population still lands on
  // its best account rather than its worst).
  const p95Offset = Math.max(0, Math.min(tracked - 1, Math.ceil(tracked * 0.95) - 1));
  const p95Row = st(
    `SELECT CAST(shots_hit AS REAL) / shots_fired AS acc FROM lined_stats
      WHERE shots_fired >= ? ORDER BY acc LIMIT 1 OFFSET ?`,
  ).get(MIN_SHOTS, p95Offset) as { acc: number } | undefined;
  const better = st(
    `SELECT COUNT(*) AS n FROM lined_stats WHERE shots_fired >= ? AND CAST(shots_hit AS REAL) / shots_fired > ?`,
  ).get(MIN_SHOTS, accuracy) as { n: number } | undefined;
  const rank = tracked > 0 ? Math.round(((tracked - (better?.n ?? 0)) / tracked) * 100) : null;
  return {
    tracked,
    avgAccuracy: row?.avg_acc ?? 0,
    p95Accuracy: p95Row?.acc ?? 0,
    accuracyRank: rank,
  };
}

function aggregate(matches: AnalysisMatch[]): AnalysisSample {
  const online = matches.filter((m) => !m.offline);
  const use = online.length >= 3 ? online : matches;
  const kills = use.reduce((s, m) => s + m.kills, 0);
  const deaths = use.reduce((s, m) => s + m.deaths, 0);
  // The match detail blob stores accuracy as a percent integer; the analysis
  // works in fractions so it can sit next to the lifetime shots_hit/shots_fired
  // ratio without a unit mismatch.
  const acc = (m: AnalysisMatch): number => m.accuracy / 100;
  const shotsAcc = use.length ? use.reduce((s, m) => s + acc(m), 0) / use.length : 0;
  const recent = use.slice(0, RECENT_N);
  return {
    matches: use.length,
    onlineMatches: online.length,
    kills,
    deaths,
    kd: ratio(kills, deaths),
    accuracy: shotsAcc, // per-match accuracy average (the detail blob stores a percent)
    headshotRate: ratio(
      use.reduce((s, m) => s + m.headshots, 0),
      kills,
    ),
    winRate: ratio(use.filter((m) => m.won).length, use.length),
    recentAccuracy: recent.length ? recent.reduce((s, m) => s + acc(m), 0) / recent.length : 0,
  };
}

const DETECTION_SEVERITY: Record<DetectionKind, Severity> = {
  'move-speed': 'high',
  'shot-origin': 'high',
  'fire-rate': 'medium',
  'frag-rate': 'medium',
  'msg-flood': 'low',
  'chat-rate': 'low',
  'page-script': 'low',
  'page-connect': 'low',
  'session-bot': 'low',
};

function detectionWeight(kind: DetectionKind): number {
  if (kind === 'move-speed' || kind === 'shot-origin') return 12;
  if (kind === 'page-script' || kind === 'page-connect' || kind === 'session-bot') return 3;
  return 6;
}

export function analysePlayer(keyRaw: string): PlayerAnalysis | null {
  const key = keyRaw.trim();
  if (!key) return null;
  const player = playerCard(key);
  if (!player) return null;

  const stats = st(`SELECT * FROM lined_stats WHERE player_id = ?`).get(player.id) as StatsRow | undefined;
  const matches = readMatches(player.id);
  const sample = aggregate(matches);
  const elo = getRankedRating(player.id);

  const career: AnalysisCareer = {
    games: stats?.total_games ?? player.games,
    kills: stats?.total_kills ?? player.kills,
    deaths: stats?.total_deaths ?? player.deaths,
    wins: stats?.total_wins ?? player.wins,
    kd: ratio(stats?.total_kills ?? player.kills, stats?.total_deaths ?? player.deaths),
    headshots: stats?.headshots ?? 0,
    headshotRate: ratio(stats?.headshots ?? 0, stats?.total_kills ?? player.kills),
    shotsFired: stats?.shots_fired ?? 0,
    shotsHit: stats?.shots_hit ?? 0,
    accuracy: ratio(stats?.shots_hit ?? 0, stats?.shots_fired ?? 0),
    bestAccuracy: stats?.best_accuracy ?? 0,
    bestStreak: stats?.best_kill_streak ?? 0,
    firstSeen: stats?.created_at ?? player.createdAt,
    lastSeen: Math.max(stats?.updated_at ?? 0, player.lastSeen),
  };
  const population = populationFor(career.accuracy);
  const detections = detectionsForPlayer(player.id);
  const findings: Finding[] = [];
  const push = (f: Finding): void => {
    findings.push(f);
  };

  // ── 1. Server-caught cheating (the only hard evidence here) ────────────────
  if (detections.total > 0) {
    const worst = (Object.keys(detections.counts) as DetectionKind[]).sort(
      (a, b) => detectionWeight(b) - detectionWeight(a) || (detections.counts[b] ?? 0) - (detections.counts[a] ?? 0),
    )[0];
    const list = (Object.keys(detections.counts) as DetectionKind[])
      .map((k) => `${k} ×${detections.counts[k]}`)
      .join(', ');
    push({
      id: 'detections',
      severity: detectionSeverityOf(detections.counts),
      label: 'Anti-cheat detections',
      detail: `The anti-cheat recorded ${detections.total} signal(s): ${list}. Worst signal: ${worst}.`,
      weight: Math.min(40, 14 + detectionWeight(worst) * 1.5),
    });
  } else {
    push({
      id: 'detections',
      severity: 'info',
      label: 'Anti-cheat detections',
      detail: 'No guard trips on record for this account.',
      weight: 0,
    });
  }

  // ── 2. Aim accuracy ───────────────────────────────────────────────────────
  if (career.shotsFired >= MIN_SHOTS) {
    const rank = population.accuracyRank;
    const ranked = rank !== null ? ` — ${rank}th percentile of ${population.tracked} tracked accounts` : '';
    if (career.accuracy >= 0.75 && career.shotsFired >= 500) {
      push({
        id: 'accuracy',
        severity: 'high',
        label: 'Lifetime accuracy',
        detail: `${pct(career.accuracy)} over ${career.shotsFired} shots${ranked}. Population average ${pct(population.avgAccuracy)}, p95 ${pct(population.p95Accuracy)}.`,
        weight: 30,
      });
    } else if (career.accuracy >= 0.6 && career.shotsFired >= 500) {
      push({
        id: 'accuracy',
        severity: 'medium',
        label: 'Lifetime accuracy',
        detail: `${pct(career.accuracy)} over ${career.shotsFired} shots${ranked}. Population average ${pct(population.avgAccuracy)}.`,
        weight: 18,
      });
    } else if (career.accuracy >= 0.5 && career.shotsFired >= 1000) {
      push({
        id: 'accuracy',
        severity: 'low',
        label: 'Lifetime accuracy',
        detail: `${pct(career.accuracy)} over ${career.shotsFired} shots${ranked} — above the population average ${pct(population.avgAccuracy)}.`,
        weight: 8,
      });
    } else {
      push({
        id: 'accuracy',
        severity: 'info',
        label: 'Lifetime accuracy',
        detail: `${pct(career.accuracy)} over ${career.shotsFired} shots${ranked}. Within normal range.`,
        weight: 0,
      });
    }
  } else {
    push({
      id: 'accuracy',
      severity: 'info',
      label: 'Lifetime accuracy',
      detail: `Only ${career.shotsFired} shots on record — too few to compare (needs ${MIN_SHOTS}).`,
      weight: 0,
    });
  }

  // ── 3. Headshot share ─────────────────────────────────────────────────────
  if (career.kills >= 150) {
    if (career.headshotRate >= 0.6) {
      push({
        id: 'headshots',
        severity: 'medium',
        label: 'Headshot share',
        detail: `${pct(career.headshotRate)} of ${career.kills} kills are headshots.`,
        weight: 15,
      });
    } else {
      push({
        id: 'headshots',
        severity: 'info',
        label: 'Headshot share',
        detail: `${pct(career.headshotRate)} of ${career.kills} kills are headshots.`,
        weight: 0,
      });
    }
  }

  // ── 4. Kill/death ratio ───────────────────────────────────────────────────
  if (career.games >= 30) {
    if (career.kd >= 10) {
      push({
        id: 'kd',
        severity: 'high',
        label: 'Kill/death ratio',
        detail: `${career.kd.toFixed(2)} over ${career.games} recorded games.`,
        weight: 20,
      });
    } else if (career.kd >= 6) {
      push({
        id: 'kd',
        severity: 'medium',
        label: 'Kill/death ratio',
        detail: `${career.kd.toFixed(2)} over ${career.games} recorded games.`,
        weight: 13,
      });
    } else {
      push({
        id: 'kd',
        severity: 'info',
        label: 'Kill/death ratio',
        detail: `${career.kd.toFixed(2)} over ${career.games} recorded games.`,
        weight: 0,
      });
    }
  }

  // ── 5. Sudden improvement (current form vs career) ────────────────────────
  if (sample.matches >= RECENT_N && career.games >= 25) {
    const jump = sample.recentAccuracy - sample.accuracy;
    if (jump >= 0.18) {
      push({
        id: 'form-jump',
        severity: 'medium',
        label: 'Recent form jump',
        detail: `Newest ${RECENT_N} recorded matches average ${pct(sample.recentAccuracy)} accuracy, ${pct(jump)} above this sample's ${pct(sample.accuracy)}.`,
        weight: 12,
      });
    }
  }

  // ── 6. Fresh account performing at the top ───────────────────────────────
  const ageDays = career.firstSeen ? (Date.now() - career.firstSeen) / DAY_MS : 0;
  if (career.firstSeen && ageDays <= 3 && career.games >= 20 && career.kd >= 4) {
    push({
      id: 'new-account',
      severity: 'low',
      label: 'New account, high output',
      detail: `${Math.max(1, Math.round(ageDays * 24))}h old with ${career.games} games at ${career.kd.toFixed(2)} K/D.`,
      weight: 8,
    });
  }

  // ── 7. Win rate ───────────────────────────────────────────────────────────
  if (sample.matches >= 15 && sample.winRate >= 0.9) {
    push({
      id: 'win-rate',
      severity: 'low',
      label: 'Win rate',
      detail: `${pct(sample.winRate)} of the last ${sample.matches} recorded matches won — check who they were matched against.`,
      weight: 6,
    });
  }

  // ── 8. Coverage (never scored; keeps a thin sample honest) ───────────────
  if (sample.matches < 5) {
    push({
      id: 'coverage',
      severity: 'info',
      label: 'Thin evidence',
      detail: `Only ${sample.matches} recorded match(es) parsed for this account — the match signals can't be trusted yet.`,
      weight: 0,
    });
  }

  findings.sort((a, b) => b.weight - a.weight || severityRank(b.severity) - severityRank(a.severity));
  const score = Math.max(0, Math.min(100, Math.round(findings.reduce((s, f) => s + f.weight, 0))));
  const verdict: PlayerAnalysis['verdict'] =
    score >= 60 ? 'act' : score >= 35 ? 'investigate' : score >= 18 ? 'watch' : 'clean';

  return {
    player,
    elo,
    career,
    sample,
    population,
    detections,
    matches,
    findings,
    score,
    verdict,
    generatedAt: Date.now(),
  };
}

function severityRank(s: Severity): number {
  return s === 'high' ? 3 : s === 'medium' ? 2 : s === 'low' ? 1 : 0;
}

function detectionSeverityOf(counts: Partial<Record<DetectionKind, number>>): Severity {
  let worst: Severity = 'low';
  for (const k of Object.keys(counts) as DetectionKind[]) {
    const s = DETECTION_SEVERITY[k];
    if (severityRank(s) > severityRank(worst)) worst = s;
  }
  return worst;
}
