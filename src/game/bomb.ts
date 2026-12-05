// Bomb Defusal ("spike") — the map-side data and tuning for the bomb mode.
//
// engine-free and server-safe by construction: this is plain data + small
// geometry helpers, so the local match, the bot director and any future
// authoritative host read the same numbers.
//
// The mode is a 5v5, round-based objective: attackers carry one spike to a
// site and plant it; defenders stop them, or defuse the planted spike. Teams
// are fixed by index — team 0 always attacks, team 1 always defends — so a
// player on either side of the lobby sees the same world rules.

import type { Vec3 } from './types';

// ── rules ───────────────────────────────────────────────────────────────────
export const BOMB_TEAM_ATTACK = 0;
export const BOMB_TEAM_DEFEND = 1;
export const BOMB_TEAM_NAMES = ['Attackers', 'Defenders'] as const;
export const BOMB_TEAM_SIZE = 5;
// First side to this many round wins takes the match.
export const BOMB_ROUNDS_TO_WIN = 4;
// Live round clock before the defenders win on time (no plant).
export const BOMB_ROUND_TIME = 95;
// Fuse once the spike is planted.
export const BOMB_SPIKE_TIME = 40;
// Hold-to-complete times (seconds). Interrupted by movement or a fight.
export const BOMB_PLANT_TIME = 3;
export const BOMB_DEFUSE_TIME = 4.5;
// Plant anywhere inside the site radius; the AI prefers the authored spot.
export const BOMB_PLANT_RADIUS = 8;
export const BOMB_DEFUSE_RADIUS = 2.4;
export const BOMB_PICKUP_RADIUS = 1.8;
// Freeze at the start of a round, and the beat between rounds.
export const BOMB_FREEZE_TIME = 2.2;
export const BOMB_ROUND_END_TIME = 4.5;
// A player counts as "settled" (able to plant/defuse) below this speed.
export const BOMB_STILL_SPEED = 1.4;

// ── per-map objective data ──────────────────────────────────────────────────
export type BombSite = {
  id: string; // 'A' | 'B'
  name: string;
  center: Vec3; // centre of the plant zone (feet height)
  radius: number; // plant zone radius (horizontal)
  plantAt: Vec3; // where the AI plants
};

export type BombMapData = {
  sites: BombSite[];
  attackSpawns: Vec3[];
  defendSpawns: Vec3[];
  // Fallback generic spawns (out-of-bounds recovery and bot nav seeding).
  spawns: Vec3[];
  // AI staging points: where attackers hold after the plant, and where
  // defenders set up before it, per site (index-matched to `sites`).
  attackPostPlant: Vec3[][];
  defendHold: Vec3[][];
  // Mid staging for attackers who are not the carrier.
  attackStage: Vec3[];
};

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

// Citadel — the bomb-only fortress (128 × 96 m). Sites sit deep in the west
// and east wings; attackers come from the south through A-long, mid and
// B-long, with a rotate tunnel behind each site for defenders.
export const CITADEL_BOMB: BombMapData = {
  sites: [
    {
      id: 'A',
      name: 'Site A',
      center: v(-36, 0, -14),
      radius: BOMB_PLANT_RADIUS,
      plantAt: v(-36, 0.05, -14),
    },
    {
      id: 'B',
      name: 'Site B',
      center: v(36, 0, -14),
      radius: BOMB_PLANT_RADIUS,
      plantAt: v(36, 0.05, -14),
    },
  ],
  // Spawns sit in the mouth of each rampart door (mid, A-long, B-long), so a
  // player looking straight down the map sees a route, not a wall face.
  attackSpawns: [v(0, 0.05, 41), v(-49, 0.05, 41), v(49, 0.05, 41), v(-2, 0.05, 44), v(2, 0.05, 44)],
  defendSpawns: [v(0, 0.05, -41), v(-49, 0.05, -41), v(49, 0.05, -41), v(-2, 0.05, -44), v(2, 0.05, -44)],
  spawns: [
    v(0, 0.05, 41), v(-49, 0.05, 41), v(49, 0.05, 41),
    v(0, 0.05, -41), v(-49, 0.05, -41), v(49, 0.05, -41),
    v(-36, 0.05, -14), v(36, 0.05, -14),
    v(0, 0.05, 10), v(0, 0.05, -10),
    v(-46, 0.05, 20), v(46, 0.05, 20),
    v(-46, 0.05, -2), v(46, 0.05, -2),
  ],
  attackPostPlant: [
    // Site A: hold the two entrances + the rotate lane.
    [v(-27, 0.05, -7), v(-45, 0.05, -9), v(-38, 0.05, -25), v(-28, 0.05, -16)],
    // Site B (mirrored).
    [v(27, 0.05, -7), v(45, 0.05, -9), v(38, 0.05, -25), v(28, 0.05, -16)],
  ],
  defendHold: [
    [v(-42, 0.05, -18), v(-31, 0.05, -21), v(-40, 0.05, -7), v(-28, 0.05, -9)],
    [v(42, 0.05, -18), v(31, 0.05, -21), v(40, 0.05, -7), v(28, 0.05, -9)],
  ],
  attackStage: [v(-44, 0.05, 14), v(0, 0.05, 8), v(44, 0.05, 14)],
};

const BOMB_MAPS: Record<string, BombMapData> = {
  citadel: CITADEL_BOMB,
};

export function bombMapFor(mapId: string): BombMapData | null {
  return BOMB_MAPS[mapId] ?? null;
}

export function isBombMap(mapId: string): boolean {
  return !!BOMB_MAPS[mapId];
}

// True when `pos` stands inside a site's plant zone (horizontal radius, and
// close enough vertically to be on the site floor).
export function insideSite(site: BombSite, pos: Vec3, pad = 0): boolean {
  const dx = pos.x - site.center.x;
  const dz = pos.z - site.center.z;
  return dx * dx + dz * dz <= (site.radius + pad) * (site.radius + pad) && pos.y > site.center.y - 2 && pos.y < site.center.y + 4;
}

export function siteAt(data: BombMapData, pos: Vec3, pad = 0): BombSite | null {
  for (const s of data.sites) if (insideSite(s, pos, pad)) return s;
  return null;
}

export function nearestSite(data: BombMapData, pos: Vec3): BombSite {
  let best = data.sites[0];
  let bestD = Infinity;
  for (const s of data.sites) {
    const d = (s.center.x - pos.x) ** 2 + (s.center.z - pos.z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

export function siteIndex(data: BombMapData, site: BombSite | null): number {
  if (!site) return -1;
  return data.sites.findIndex((s) => s.id === site.id);
}
