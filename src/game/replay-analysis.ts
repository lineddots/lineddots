// ── Replay analysis ──────────────────────────────────────────────────────────
//
// Turns a decoded match replay into readable numbers: accuracy, K/D, headshot
// share, lives, movement, multi-kills and where kills and deaths happened. It is
// PURE data (no engine, no DOM) so the replay viewer and the server can both
// import it.
//
// Everything here is derived from what the replay records: actor poses over
// time, kill events and shot traces. It is heuristic, not proof: accuracy is
// scored by closeness — a shot scores full credit when its ray enters an enemy
// body (or kills one right after the shot, for blast weapons) and part credit
// when it passes near one (see accuracy.ts).
//
// The rating is a simple 0-100 mix of K/D, accuracy, headshot share and result.
// It ranks a match; it is not an official score.

import type { ReplayActorKind, ReplayData, ReplayKill, ReplayPose, ReplayShot } from './replay-codec';
import { shotCloseness } from './accuracy';

const MULTIKILL_GAP_SEC = 3.5;
const BODY_RADIUS_M = 0.7;
const BODY_BELOW_M = 0.3;
const BODY_HEIGHT_M = 2.0;
const BLAST_RADIUS_M = 4.5;
const BLAST_WINDOW_SEC = 0.6;
const MOVE_MIN_SPEED = 0.6; // m/s below this counts as standing still
const TELEPORT_SPEED = 25; // m/s above this a frame step is a respawn jump

export type RatingInput = {
  kills: number;
  deaths: number;
  headshots: number;
  accuracyPct: number; // 0..100
  won: boolean;
};

// Shared by the replay viewer and the server's per-match analysis.
export function matchRating(m: RatingInput): number {
  const kd = m.kills / Math.max(1, m.deaths);
  const kdScore = Math.min(1, kd / 3); // 3.0 K/D = full marks
  const accScore = Math.min(1, Math.max(0, m.accuracyPct) / 70); // 70% = full marks
  const hsShare = m.kills > 0 ? m.headshots / m.kills : 0;
  const hsScore = Math.min(1, hsShare / 0.5); // half of kills as headshots = full marks
  const winScore = m.won ? 1 : 0;
  const score = 100 * (0.4 * kdScore + 0.25 * accScore + 0.15 * hsScore + 0.2 * winScore);
  return Math.max(0, Math.min(100, Math.round(score)));
}

export type ReplayAnalysisLife = {
  index: number;
  startSec: number;
  endSec: number;
  kills: number;
  headshots: number;
  shots: number;
  hits: number;
  accuracyPct: number;
};

export type ReplayAnalysisActor = {
  id: string;
  name: string;
  kind: ReplayActorKind;
  team: number | null;
  kills: number;
  deaths: number;
  headshots: number;
  headshotPct: number;
  shots: number;
  hits: number;
  accuracyPct: number;
  kd: number;
  bestStreak: number;
  openingKill: boolean;
  multikills: number;
  aliveSec: number;
  avgLifeSec: number;
  distanceM: number;
  movingPct: number;
  avgSpeedMps: number;
  rating: number;
};

export type ReplayAnalysisEvent = {
  t: number;
  kind: 'kill' | 'death';
  otherName: string;
  headshot: boolean;
};

export type ReplayAnalysisPoint = { x: number; z: number; t: number; headshot?: boolean };

export type ReplayAnalysis = {
  mapId: string;
  durationSec: number;
  localId: string;
  won: boolean;
  local: ReplayAnalysisActor;
  actors: ReplayAnalysisActor[];
  lives: ReplayAnalysisLife[];
  events: ReplayAnalysisEvent[];
  killPoints: ReplayAnalysisPoint[];
  deathPoints: ReplayAnalysisPoint[];
};

type Motion = { aliveSec: number; distanceM: number; movingSec: number; observedSec: number };

type PoseAt = (t: number) => Record<string, ReplayPose>;

const sq = (n: number) => n * n;

// Closeness credit for one recorded shot, in [0, 1]: 1 when the ray enters an
// enemy body, less for a near miss, 0 beyond the near-miss radius. Blast
// weapons (rocket, launcher) end near the victim, not inside them: a kill by
// the same shooter right after the shot at the same place still scores 1.
function shotCredit(
  shot: ReplayShot,
  poseAt: PoseAt,
  killsByKiller: Map<string, ReplayKill[]>,
): number {
  const dx = shot.end.x - shot.origin.x;
  const dy = shot.end.y - shot.origin.y;
  const dz = shot.end.z - shot.origin.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return 0;
  const dir = { x: dx / len, y: dy / len, z: dz / len };
  const poses = poseAt(shot.t);
  let credit = 0;
  for (const id in poses) {
    if (id === shot.killerId) continue;
    const pose = poses[id];
    if (!pose.visible) continue;
    const c = shotCloseness(shot.origin, dir, len, {
      min: { x: pose.x - BODY_RADIUS_M, y: pose.y - BODY_BELOW_M, z: pose.z - BODY_RADIUS_M },
      max: { x: pose.x + BODY_RADIUS_M, y: pose.y + BODY_HEIGHT_M, z: pose.z + BODY_RADIUS_M },
    });
    if (c > credit) credit = c;
  }
  if (credit >= 1) return 1;
  for (const k of killsByKiller.get(shot.killerId) ?? []) {
    if (k.t < shot.t - 0.02) continue;
    if (k.t > shot.t + BLAST_WINDOW_SEC) break;
    const p = poseAt(k.t)[k.victimId];
    if (!p) continue;
    const cy = p.y + 0.9;
    const d2 = sq(shot.end.x - p.x) + sq(shot.end.y - cy) + sq(shot.end.z - p.z);
    if (d2 <= BLAST_RADIUS_M * BLAST_RADIUS_M) return 1;
  }
  return credit;
}

function streaksAndMultikills(
  ownKills: ReplayKill[],
  deaths: ReplayKill[],
): { bestStreak: number; multikills: number } {
  type Ev = { t: number; kill: boolean };
  const ev: Ev[] = [
    ...deaths.map((d) => ({ t: d.t, kill: false })),
    ...ownKills.map((k) => ({ t: k.t, kill: true })),
  ].sort((a, b) => a.t - b.t || Number(a.kill) - Number(b.kill)); // a death lands before a kill at the same time
  let cur = 0;
  let best = 0;
  for (const e of ev) {
    if (e.kill) {
      cur += 1;
      if (cur > best) best = cur;
    } else {
      cur = 0;
    }
  }
  let multikills = 0;
  let chain = 0;
  let lastT = -Infinity;
  for (const k of ownKills) {
    if (k.t - lastT <= MULTIKILL_GAP_SEC) chain += 1;
    else {
      if (chain >= 2) multikills += 1;
      chain = 1;
    }
    lastT = k.t;
  }
  if (chain >= 2) multikills += 1;
  return { bestStreak: best, multikills };
}

function pushTo(map: Map<string, ReplayKill[]>, key: string, k: ReplayKill): void {
  const list = map.get(key);
  if (list) list.push(k);
  else map.set(key, [k]);
}

export function analyzeReplay(data: ReplayData): ReplayAnalysis {
  const frames = data.frames;
  const frameTimes = frames.map((f) => f.t);
  const durationSec = Math.max(data.durationMs / 1000, frames.length ? frameTimes[frameTimes.length - 1] : 0);

  const poseAt: PoseAt = (t) => {
    if (frames.length === 0) return {};
    if (t <= frameTimes[0]) return frames[0].poses;
    const last = frameTimes.length - 1;
    if (t >= frameTimes[last]) return frames[last].poses;
    let lo = 0;
    let hi = last;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (frameTimes[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return frames[lo].poses;
  };

  const kills = [...data.kills].sort((a, b) => a.t - b.t);
  const shots = [...data.shots].sort((a, b) => a.t - b.t);
  const killsByKiller = new Map<string, ReplayKill[]>();
  const killsByVictim = new Map<string, ReplayKill[]>();
  for (const k of kills) {
    pushTo(killsByKiller, k.killerId, k);
    pushTo(killsByVictim, k.victimId, k);
  }

  // Shots, closeness credit and per-shot flags for the local player (for the
  // lives table).
  const shotsByKiller = new Map<string, number>();
  const hitsByKiller = new Map<string, number>();
  const creditByKiller = new Map<string, number>();
  const localShotHits: { t: number; hit: boolean; credit: number }[] = [];
  for (const s of shots) {
    shotsByKiller.set(s.killerId, (shotsByKiller.get(s.killerId) ?? 0) + 1);
    const credit = shotCredit(s, poseAt, killsByKiller);
    const hit = credit >= 1;
    if (hit) hitsByKiller.set(s.killerId, (hitsByKiller.get(s.killerId) ?? 0) + 1);
    creditByKiller.set(s.killerId, (creditByKiller.get(s.killerId) ?? 0) + credit);
    if (s.killerId === data.localId) localShotHits.push({ t: s.t, hit, credit });
  }

  // Movement: distance on the ground, moving time and alive time from the pose
  // stream. Respawn/teleport jumps are skipped so they do not inflate distance.
  const motion = new Map<string, Motion>();
  for (const p of data.profiles) {
    motion.set(p.id, { aliveSec: 0, distanceM: 0, movingSec: 0, observedSec: 0 });
  }
  for (let fi = 0; fi < frames.length; fi++) {
    const f = frames[fi];
    const prevPoses = fi > 0 ? frames[fi - 1].poses : null;
    const dt = fi > 0 ? Math.max(0, Math.min(0.5, f.t - frameTimes[fi - 1])) : 0;
    for (const id in f.poses) {
      const m = motion.get(id);
      if (!m) continue;
      const pose = f.poses[id];
      if (pose.visible) m.aliveSec += dt;
      const prev = prevPoses ? prevPoses[id] : undefined;
      if (!prev || !pose.visible || !prev.visible || dt <= 0) continue;
      const step = Math.hypot(pose.x - prev.x, pose.z - prev.z);
      if (step / dt > TELEPORT_SPEED) continue;
      m.distanceM += step;
      m.observedSec += dt;
      if (step / dt >= MOVE_MIN_SPEED) m.movingSec += dt;
    }
  }

  const aliveAtEnd = (id: string): boolean => {
    for (let fi = frames.length - 1; fi >= 0; fi--) {
      const p = frames[fi].poses[id];
      if (p) return p.visible;
    }
    return false;
  };

  const firstKill = kills[0];
  const localProfile = data.profiles.find((p) => p.id === data.localId);

  const actors: ReplayAnalysisActor[] = data.profiles.map((p) => {
    const own = killsByKiller.get(p.id) ?? [];
    const died = killsByVictim.get(p.id) ?? [];
    const ownShots = shotsByKiller.get(p.id) ?? 0;
    const ownHits = hitsByKiller.get(p.id) ?? 0;
    const ownCredit = creditByKiller.get(p.id) ?? 0;
    const accuracyPct = ownShots > 0 ? (ownCredit / ownShots) * 100 : 0;
    const m = motion.get(p.id) ?? { aliveSec: 0, distanceM: 0, movingSec: 0, observedSec: 0 };
    const lives = Math.max(1, died.length + (aliveAtEnd(p.id) ? 1 : 0));
    const headshots = own.filter((k) => k.headshot).length;
    const { bestStreak, multikills } = streaksAndMultikills(own, died);
    const sameTeam = localProfile?.team != null && p.team === localProfile.team;
    return {
      id: p.id,
      name: p.name,
      kind: p.kind,
      team: p.team,
      kills: own.length,
      deaths: died.length,
      headshots,
      headshotPct: own.length > 0 ? (headshots / own.length) * 100 : 0,
      shots: ownShots,
      hits: ownHits,
      accuracyPct,
      kd: own.length / Math.max(1, died.length),
      bestStreak,
      openingKill: !!firstKill && firstKill.killerId === p.id,
      multikills,
      aliveSec: m.aliveSec,
      avgLifeSec: m.aliveSec / lives,
      distanceM: m.distanceM,
      movingPct: m.observedSec > 0 ? (m.movingSec / m.observedSec) * 100 : 0,
      avgSpeedMps: m.observedSec > 0 ? m.distanceM / m.observedSec : 0,
      rating: matchRating({
        kills: own.length,
        deaths: died.length,
        headshots,
        accuracyPct,
        won: data.won && (p.id === data.localId || sameTeam),
      }),
    };
  });

  const local = actors.find((a) => a.id === data.localId) ?? actors[0];
  const sortedActors = [...actors].sort(
    (a, b) => b.kills - a.kills || a.deaths - b.deaths || b.accuracyPct - a.accuracyPct,
  );

  // The local player's life-by-life story and the event list behind it.
  const localKills = kills.filter((k) => k.killerId === data.localId);
  const localDeaths = kills.filter((k) => k.victimId === data.localId);
  const events: ReplayAnalysisEvent[] = [];
  for (const k of kills) {
    if (k.killerId === data.localId) {
      events.push({ t: k.t, kind: 'kill', otherName: k.victimName, headshot: k.headshot });
    }
    if (k.victimId === data.localId) {
      events.push({ t: k.t, kind: 'death', otherName: k.killerName, headshot: k.headshot });
    }
  }
  events.sort((a, b) => a.t - b.t || (a.kind === b.kind ? 0 : a.kind === 'death' ? -1 : 1));

  const deathTimes = localDeaths.map((k) => k.t);
  const starts: number[] = [0];
  const ends: number[] = [];
  for (const t of deathTimes) {
    ends.push(t);
    starts.push(t);
  }
  ends.push(durationSec);
  // Died at the final buzzer: do not add an empty life after it.
  if (starts.length > 1 && durationSec - starts[starts.length - 1] <= 0.05) {
    starts.pop();
    ends.pop();
  }
  const lives: ReplayAnalysisLife[] = starts.map((s, i) => ({
    index: i + 1,
    startSec: s,
    endSec: ends[i],
    kills: 0,
    headshots: 0,
    shots: 0,
    hits: 0,
    accuracyPct: 0,
  }));
  const lifeAt = (t: number): number => {
    for (let i = 0; i < deathTimes.length && i < lives.length; i++) {
      if (t < deathTimes[i]) return i;
    }
    return Math.max(0, lives.length - 1);
  };
  const lifeCredits = lives.map(() => 0);
  for (const s of localShotHits) {
    const li = lifeAt(s.t);
    const life = lives[li];
    life.shots += 1;
    if (s.hit) life.hits += 1;
    lifeCredits[li] += s.credit;
  }
  for (const k of localKills) {
    const life = lives[lifeAt(k.t)];
    life.kills += 1;
    if (k.headshot) life.headshots += 1;
  }
  for (let i = 0; i < lives.length; i++) {
    lives[i].accuracyPct = lives[i].shots > 0 ? (lifeCredits[i] / lives[i].shots) * 100 : 0;
  }

  // Where the local player's kills and deaths happened (for the map plot).
  const killPoints: ReplayAnalysisPoint[] = [];
  for (const k of localKills) {
    const poses = poseAt(k.t);
    const victim = poses[k.victimId] ?? poses[k.killerId];
    if (victim) killPoints.push({ x: victim.x, z: victim.z, t: k.t, headshot: k.headshot });
  }
  const deathPoints: ReplayAnalysisPoint[] = [];
  for (const k of localDeaths) {
    const poses = poseAt(k.t);
    const self = poses[data.localId] ?? poses[k.killerId];
    if (self) deathPoints.push({ x: self.x, z: self.z, t: k.t });
  }

  return {
    mapId: data.mapId,
    durationSec,
    localId: data.localId,
    won: data.won,
    local,
    actors: sortedActors,
    lives,
    events,
    killPoints,
    deathPoints,
  };
}
