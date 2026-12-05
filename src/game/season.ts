// Free seasonal track — engine-free, shared client + server.
//
// Every ranked season (the same 8-week, Monday-00:00-UTC cadence as
// src/game/constants.ts rankedSeason*) also runs a FREE reward track: online
// match XP fills the bar, each tier pays once, and a new season key starts
// everyone back at tier 0. No purchase, no premium lane, no gameplay power —
// only credits, hat-case keys and a small cosmetic set that belongs to that
// season (see the `source: { type: 'season' }` entries in cosmetics.ts, which
// are minted as bound item instances by the server when a tier is reached).
//
// A fresh cosmetic set each season: add the season's three item defs to the
// catalog, add a SEASON_SETS entry here, and ship. A season with no set still
// runs and pays credits/keys at the cosmetic tiers. A rollover needs no
// migration: `lined_season_progress` is keyed by the season key, so the new key
// is a clean slate and last season's rows stay readable as history.

import { rankedSeasonBounds, rankedSeasonIndex, rankedSeasonKey } from './constants';

export const SEASON_TIER_XP = 500; // season XP per tier
export const SEASON_TIER_COUNT = 12;

export type SeasonReward =
  | { type: 'credits'; amount: number }
  | { type: 'case'; count: number }
  | { type: 'cosmetic'; id: string };

export type SeasonTierDef = {
  tier: number; // 1-based
  xp: number; // cumulative season XP needed to reach it
  reward: SeasonReward;
};

export type SeasonSet = {
  index: number;
  name: string; // "Glass Horizon"
  title: string; // "Season 6 — Glass Horizon"
  cosmetics: readonly string[]; // three item-def ids, in tier 4 / 8 / 12 order
};

// The cosmetics each season pays. Three per set: beam (tier 4), name colour
// (tier 8), finish (tier 12). Data-only — every one renders through the normal
// beam / name-color / finish path, so a new set needs no new renderer work.
export const SEASON_SETS: readonly SeasonSet[] = [
  { index: 6, name: 'Glass Horizon', title: 'Season 6 — Glass Horizon', cosmetics: ['rail.solstice', 'name.solstice', 'gun.solstice'] },
  { index: 7, name: 'Iron Meridian', title: 'Season 7 — Iron Meridian', cosmetics: ['rail.meridian', 'name.meridian', 'gun.meridian'] },
  { index: 8, name: 'Wild Signal', title: 'Season 8 — Wild Signal', cosmetics: ['rail.verdigris', 'name.verdigris', 'gun.verdigris'] },
];

export function seasonSetFor(index: number): SeasonSet | null {
  return SEASON_SETS.find((s) => s.index === index) ?? null;
}

const CREDIT_TIERS: Record<number, number> = {
  1: 150,
  2: 0, // case key
  3: 250,
  5: 300,
  6: 0, // case key
  7: 400,
  9: 500,
  10: 0, // case key
  11: 700,
};

function cosmeticOrCredits(id: string | undefined, fallback: number): SeasonReward {
  return id ? { type: 'cosmetic', id } : { type: 'credits', amount: fallback };
}

// The 12-tier track for one season. Cosmetic tiers fall back to credits when the
// season has no authored set (so the track always pays something).
export function seasonTiers(index: number): SeasonTierDef[] {
  const set = seasonSetFor(index);
  const out: SeasonTierDef[] = [];
  for (let tier = 1; tier <= SEASON_TIER_COUNT; tier++) {
    let reward: SeasonReward;
    if (tier === 4) reward = cosmeticOrCredits(set?.cosmetics[0], 500);
    else if (tier === 8) reward = cosmeticOrCredits(set?.cosmetics[1], 800);
    else if (tier === 12) reward = cosmeticOrCredits(set?.cosmetics[2], 1200);
    else if (tier === 2 || tier === 6 || tier === 10) reward = { type: 'case', count: 1 };
    else reward = { type: 'credits', amount: CREDIT_TIERS[tier] ?? 300 };
    out.push({ tier, xp: tier * SEASON_TIER_XP, reward });
  }
  return out;
}

export type SeasonTrack = {
  index: number;
  key: string; // `s6` — the DB key; a new key IS the reset
  name: string;
  title: string;
  startsAt: number;
  endsAt: number;
  tiers: SeasonTierDef[];
};

export function seasonTrack(now: number = Date.now()): SeasonTrack {
  const bounds = rankedSeasonBounds(now);
  const index = rankedSeasonIndex(now);
  const set = seasonSetFor(index);
  return {
    index,
    key: rankedSeasonKey(index),
    name: set?.name ?? `Season ${index}`,
    title: set?.title ?? `Season ${index}`,
    startsAt: bounds.startsAt,
    endsAt: bounds.endsAt,
    tiers: seasonTiers(index),
  };
}

// Completed tiers for a given season XP total (0 … SEASON_TIER_COUNT).
export function seasonTierForXp(xp: number): number {
  if (!Number.isFinite(xp) || xp <= 0) return 0;
  return Math.min(SEASON_TIER_COUNT, Math.floor(xp / SEASON_TIER_XP));
}

// What the next tier costs, or null at the cap.
export function nextSeasonTierXp(xp: number): number | null {
  const done = seasonTierForXp(xp);
  return done >= SEASON_TIER_COUNT ? null : (done + 1) * SEASON_TIER_XP;
}

// Progress payload (server → client). `claimed` is the list of tier numbers
// already paid for this season.
export type SeasonProgress = {
  index: number;
  key: string;
  name: string;
  title: string;
  startsAt: number;
  endsAt: number;
  xp: number;
  tier: number; // completed tiers
  tierXp: number; // XP needed for the next tier (== total at the cap)
  xpInto: number; // XP inside the current tier
  claimed: number[];
  tiers: Array<SeasonTierDef & { claimed: boolean }>;
};

export function describeSeasonReward(r: SeasonReward, nameOf: (id: string) => string): string {
  switch (r.type) {
    case 'credits':
      return `${r.amount.toLocaleString('en-US')} credits`;
    case 'case':
      return `${r.count} hat-case ${r.count === 1 ? 'key' : 'keys'}`;
    case 'cosmetic':
      return nameOf(r.id);
  }
}
