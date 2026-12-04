// Look for the 'citadel' arena: a dusk fortress built for bomb defusal.
//
// Identity: warm sandstone ashlar under a deep teal evening, brass inlays on
// the two spike sites and the mid monument, and long amber light bars along
// the ramparts and the rotate lane. Deliberately quiet mid-value stone so the
// two site pads and moving players read at a glance; the only saturated
// colour is the brass objective paint and the sunset band on the horizon.
import {
  band4, box, dashes, defaultSlot, hazardRing, norm, prop, sconce, wallLamp,
  type Inlay, type LightDef, type SkyProp, type WorldTheme,
} from '../theme-kit';
import { R, bake, panel, panelField, unusedCeiling, type SurfaceKind } from '../../textures';
import type { MapBox } from '../../maps/kit';

// ── surfaces ───────────────────────────────────────────────────────────────
const TEXTURES: WorldTheme['textures'] = {
  // Warm sandstone flagstones: broad 3 m tiles, soft joints, wind polish.
  floor: () => bake(
    panelField({ size: R, cols: 3, rows: 3, seamHalf: 1.2, bevel: 1.6, depth: 2.2, rivets: 'none', wobble: 0.9, seed: 611 }),
    {
      base: 0xb9a382, seamDark: 0.74, toneNoise: 0.05, grain: 0.02,
      rough: { base: 0.78, seam: 0.1, centre: 0.03, blotch: 0.06, grain: 0.025 },
      ao: 0.5, aoBlur: 5, seed: 612,
      stain: { color: 0x7d6a50, amount: 0.24, cell: 110, bias: 0.15, rough: -0.1, seed: 613 },
    },
    9,
  ),
  // Cut ashlar blocks: strong courses, dark mortar, soot streaks near the base.
  wall: () => bake(
    panelField({ size: R, cols: 2, rows: 3, seamHalf: 1.5, bevel: 2.2, depth: 2.8, inset: 10, rivets: 'none', wobble: 0.5, seed: 621 }),
    {
      base: 0xa8916f, seamDark: 0.68, toneNoise: 0.055, grain: 0.02,
      rough: { base: 0.76, seam: 0.12, centre: 0.03, blotch: 0.06, grain: 0.025 },
      ao: 0.6, aoBlur: 4, seed: 622,
      stain: { color: 0x5d5040, amount: 0.22, cell: 70, bias: 0.24, rough: 0.04, seed: 623 },
    },
    4,
  ),
  ceiling: unusedCeiling,
  // Brass-edged deck plates for the perches and jump-stairs.
  platform: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.1, bevel: 2, depth: 2.4, inset: 12, rivets: 'corners', rivetInset: 22, rivetR: 2, rivetH: 0.8, wobble: 0.4, seed: 631 }),
    {
      base: 0x9c8a6c, seamDark: 0.66, lineTint: 0.9, rivetLight: 0.14, toneNoise: 0.04, grain: 0.015,
      rough: { base: 0.5, seam: 0.18, centre: 0.04, rivet: 0.05, blotch: 0.05, grain: 0.02 },
      ao: 0.62, aoBlur: 4, seed: 632,
    },
    3,
  ),
  // Weathered limestone cover: pale, so brass and crates read against it.
  cover: () => panel(0xc0ad8e, 2, { cols: 1, rows: 2, bevel: 2, depth: 2.2, inset: 14, rough: 0.74, tone: 0.03, grain: 0.014, seed: 641 }),
  // Dark basalt for the monument and the heavy corner work.
  tower: () => bake(
    panelField({ size: R, cols: 2, rows: 3, seamHalf: 1.4, bevel: 2.4, depth: 3, inset: 8, rivets: 'corners', rivetInset: 24, rivetR: 2, rivetH: 1, wobble: 0.4, seed: 651 }),
    {
      base: 0x6a6357, seamDark: 0.62, lineTint: 0.86, rivetLight: 0.1, toneNoise: 0.035, grain: 0.014,
      rough: { base: 0.68, seam: 0.16, centre: 0.04, rivet: 0.05, blotch: 0.05, grain: 0.02 },
      ao: 0.66, aoBlur: 4, seed: 652,
      stain: { color: 0x4a4438, amount: 0.2, cell: 62, bias: 0.22, rough: 0.03, seed: 653 },
    },
    3,
  ),
};

// ── tags → slots and tints ─────────────────────────────────────────────────
const PLATFORM = new Set(['perch', 'stair']);
const TOWER = new Set(['mid', 'tower', 'perch']);
const COVER = new Set(['crate', 'cover', 'arch', 'wall', 'parapet', 'column']);

const TINT: Record<string, number> = {
  mid: 0xc2a06c, perch: 0xb59a70, stair: 0xbda078, crate: 0xb08048,
  cover: 0xc9b795, wall: 0xbda887, arch: 0xd8a860, perimeter: 0xa8957a,
  column: 0x9e8d72,
};

const slotFor = (i: number, b: MapBox, k: SurfaceKind): SurfaceKind => {
  const t = b.tag ?? '';
  if (t === 'perch') return 'platform';
  if (TOWER.has(t)) return 'tower';
  if (PLATFORM.has(t)) return 'platform';
  if (COVER.has(t)) return 'cover';
  return defaultSlot(i, b, k);
};

// ── light rig ──────────────────────────────────────────────────────────────
const BRASS = 0xe0a24a;
const AMBER = 0xffc074;
const TEAL = 0x7fc4d8;
const MONUMENT = box(-7, 0, 0, 7, 3.5, 8);
const PERCH_W = box(-51, 0, -9, -47, 5, -5);

// An open-sky key light: no fixture geometry, just a downward pool (the map is
// openTop, so a hanging lamp mesh at 10–14 m would read as floating).
const skyKey = (at: LightDef['at'], color: number, intensity: number, range: number, size: [number, number]): LightDef => ({
  at, face: '-y', size, color, intensity, range, out: 0.1, radius: 0.3,
  spot: { dir: [0, -1, 0], angle: 1.1, penumbra: 0.6 }, fixture: false,
});

const LIGHTS: LightDef[] = [
  // ── the two site keys: warm pools from above the plant floors ───────────
  skyKey([-36, 14, -14], AMBER, 320, 34, [7, 7]),
  skyKey([36, 14, -14], AMBER, 320, 34, [7, 7]),

  // ── brass mid monument ─────────────────────────────────────────────────
  ...band4(MONUMENT, 3.25, 0.26, BRASS, 1.1),
  skyKey([0, 11, 4], BRASS, 240, 28, [5, 5]),

  // ── ramparts: lamps over each spawn door (fixtures on the wall faces) ──
  wallLamp([0, 4.6, 34], '+z', AMBER, 190, 26, { size: [2.6, 0.9], down: 0.8, angle: 1.05 }),
  wallLamp([-49, 4.6, 34], '+z', AMBER, 150, 24, { size: [2.2, 0.8], down: 0.8, angle: 1.05 }),
  wallLamp([49, 4.6, 34], '+z', AMBER, 150, 24, { size: [2.2, 0.8], down: 0.8, angle: 1.05 }),
  wallLamp([0, 4.6, -33], '-z', AMBER, 190, 26, { size: [2.6, 0.9], down: 0.8, angle: 1.05 }),
  wallLamp([-49, 4.6, -33], '-z', AMBER, 150, 24, { size: [2.2, 0.8], down: 0.8, angle: 1.05 }),
  wallLamp([49, 4.6, -33], '-z', AMBER, 150, 24, { size: [2.2, 0.8], down: 0.8, angle: 1.05 }),
  // Rampart crown strips (fixture only).
  { at: [0, 6.0, 34], face: '+z', size: [120, 0.1], color: BRASS, intensity: 0, range: 1, kind: 'strip', level: 0.7 },
  { at: [0, 6.0, -33], face: '-z', size: [120, 0.1], color: BRASS, intensity: 0, range: 1, kind: 'strip', level: 0.7 },

  // ── mid walls: teal sconces facing the courtyard ───────────────────────
  sconce([-14, 3.5, 26], '+x', TEAL, 90, 20, 0.9),
  sconce([14, 3.5, 26], '-x', TEAL, 90, 20, 0.9),
  sconce([-14, 3.5, -14], '+x', TEAL, 80, 18, 0.9),
  sconce([14, 3.5, -14], '-x', TEAL, 80, 18, 0.9),
  { at: [-14, 4.4, 8], face: '+x', size: [7, 0.14], color: TEAL, intensity: 0, range: 1, kind: 'strip', level: 0.8 },
  { at: [14, 4.4, 8], face: '-x', size: [7, 0.14], color: TEAL, intensity: 0, range: 1, kind: 'strip', level: 0.8 },

  // ── perches: brass edge light + a small key over each ─────────────────
  ...band4(PERCH_W, 4.8, 0.22, BRASS, 1.0),
  ...band4(box(47, 0, -9, 51, 5, -5), 4.8, 0.22, BRASS, 1.0),
  skyKey([-49, 9, -7], AMBER, 150, 20, [3, 3]),
  skyKey([49, 9, -7], AMBER, 150, 20, [3, 3]),

  // ── rotate lane: cool strips on the lane side of the south wall ───────
  ...[-56, -36, -20, 20, 36, 56].flatMap((x): LightDef[] => [
    { at: [x, 3.6, -26], face: '-z', size: [2.4, 0.18], color: TEAL, intensity: 45, range: 12, out: 0.5, kind: 'strip', level: 0.9 },
  ]),
  { at: [0, 4.0, -26], face: '-z', size: [12, 0.16], color: BRASS, intensity: 0, range: 1, kind: 'strip', level: 0.85 },

  // ── long lanes: staggered sodium lamps on the perimeter walls ─────────
  ...[-26, 0, 26].flatMap((z): LightDef[] => [
    sconce([-63, 4.2, z], '+x', AMBER, 85, 22, 0.85),
    sconce([63, 4.2, z], '-x', AMBER, 85, 22, 0.85),
  ]),
  ...[-34, 34].flatMap((x): LightDef[] => [
    sconce([x, 4.2, -47], '+z', TEAL, 70, 20, 0.8),
    sconce([x, 4.2, 47], '-z', TEAL, 70, 20, 0.8),
  ]),

  // ── under-cover accents: the arches glow brass ────────────────────────
  ...band4(box(-52, 6, 33, -46, 6.7, 34), 6.35, 0.08, BRASS, 1.0),
  ...band4(box(46, 6, 33, 52, 6.7, 34), 6.35, 0.08, BRASS, 1.0),
  ...band4(box(-52, 6, -34, -46, 6.7, -33), 6.35, 0.08, BRASS, 1.0),
  ...band4(box(46, 6, -34, 52, 6.7, -33), 6.35, 0.08, BRASS, 1.0),
];

// Plant floors (8 m radius around each site centre) — used for the painted
// hazard rings below.
const SITE_A = box(-44, 0, -22, -28, 1, -6);
const SITE_B = box(28, 0, -22, 44, 1, -6);

const INLAYS: Inlay[] = [
  // Objective paint: a brass ring + a solid pad on each plant floor.
  ...hazardRing(SITE_A, 0.5, 0.28, 0.012),
  ...hazardRing(SITE_B, 0.5, 0.28, 0.012),
  { min: [-40, 0.012, -18], max: [-32, 0.02, -10], color: BRASS, glow: 0.22 },
  { min: [32, 0.012, -18], max: [40, 0.02, -10], color: BRASS, glow: 0.22 },
  // Dashed approach lanes out of the attacker spawn.
  ...dashes(-54, -2, 31, 2.4, 2.0, 0.28, 0xd8b878),
  ...dashes(54, -2, 31, 2.4, 2.0, 0.28, 0xd8b878),
  ...dashes(0, 14, 31, 2.4, 2.0, 0.3, 0xd8b878),
  // Mid monument plinth.
  ...hazardRing(MONUMENT, 0.6, 0.3, 0.012),
  // A brass seam across the rotate lane and the defender thresholds.
  { min: [-63, 0.012, -30.2], max: [-30, 0.02, -29.8], color: 0x8a6a3a },
  { min: [30, 0.012, -30.2], max: [63, 0.02, -29.8], color: 0x8a6a3a },
];

// Distant fortress silhouettes, masts and a broken aqueduct: render-only.
function skyline(): SkyProp[] {
  const out: SkyProp[] = [];
  out.push(prop(-170, -8, -90, -120, 34, -40, 0x3a3641)); // west keep
  out.push(prop(-170, -8, 20, -140, 22, 78, 0x3f3a44));
  out.push(prop(120, -8, -100, 172, 40, -48, 0x38333f)); // east keep
  out.push(prop(132, -8, 30, 176, 20, 96, 0x403b46));
  out.push(prop(-96, -6, 108, 96, 20, 140, 0x2f2b34)); // southern wall
  out.push(prop(-60, 0, 60, -56, 26, 64, 0x4a4450)); // ruined tower
  out.push(prop(-60, 0, 60, -52, 26, 72, 0x524b58));
  // A long aqueduct arcade on the sunset side.
  for (let i = 0; i < 6; i++) {
    const x = -150 + i * 22;
    out.push(prop(x, -8, -150, x + 16, 20, -138, 0x463f48));
  }
  out.push(prop(-156, 20, -150, -10, 24, -138, 0x463f48));
  // Beacon masts.
  out.push(prop(108, 0, -60, 110, 52, -58, 0x302c36, 0xffb050));
  out.push(prop(-112, 0, 70, -110, 46, 72, 0x302c36, 0xffb050));
  return out;
}

export const CITADEL_LOOK: WorldTheme = {
  id: 'citadel',
  textures: TEXTURES,
  openSky: true,
  perimeterTop: 12,
  slots: {
    floor: { metalness: 0.04, normalScale: 0.7, ao: 0.7 },
    ceiling: { metalness: 0.1, normalScale: 0.5, ao: 0.5 },
    wall: { metalness: 0.04, normalScale: 0.75, ao: 0.65 },
    cover: { metalness: 0.05, normalScale: 0.7, ao: 0.7 },
    platform: { metalness: 0.35, normalScale: 0.85, ao: 0.7 },
    tower: { metalness: 0.12, normalScale: 0.8, ao: 0.72 },
  },
  slotFor,
  tintFor: (_i, b) => (b.tag ? TINT[b.tag] ?? null : null),
  trim: { color: 0xe0a24a, intensity: 0.95 },
  dress: {
    slot: 'cover', tint: 0xd6c4a2, bright: 1.1,
    baseboard: { h: 0.5, d: 0.09 },
    crown: { h: 0.32, d: 0.1 },
    collars: { h: 0.45, d: 0.09 },
    edges: { h: 0.16, d: 0.04 },
  },
  inlays: INLAYS,
  skyline: skyline(),
  lights: LIGHTS,
  bake: {
    ambientUp: 0x6f7f92, ambientDown: 0x3b3c42, ambient: 0.34,
    sky: { color: 0x8a8fb0, intensity: 0.55 },
    ao: { radius: 2.8, strength: 0.72 },
    sunShadow: true, sunIgnorePerimeter: true, sunIgnoreCeiling: false,
    texel: 0.55,
    maxTexels: 140_000,
  },
  sun: { dir: norm([0.18, 0.5, 0.85]), color: 0xffb877, intensity: 2.0, mapScale: 0.7 },
  hemi: { sky: 0x8fa8b8, ground: 0x4a4038, intensity: 0.6, mapScale: 0.3 },
  fill: { dir: norm([-0.55, 0.35, -0.55]), color: 0x6fa6c8, intensity: 0.5, mapScale: 0.4 },
  env: { intensity: 0.4, mapScale: 0.55 },
  worldSaturation: 0.8,
  shadowBox: 96,
  exposure: 1.04,
  fog: { color: 0x3a3b46, near: 110, far: 380 },
  background: 0x2a2c38,
  sky: {
    mode: 'dusk', top: 0x16243c, horizon: 0xf4b070, mid: 0x6a4f64,
    ground: 0x2c2b33, sunColor: 0xffd2a0, sunSize: 0.032, sunGlow: 1.15,
    band: 0.3, glow: 0.55,
  },
};
