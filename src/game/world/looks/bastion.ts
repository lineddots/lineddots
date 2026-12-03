// Look for the 'bastion' arena: a snowbound concrete bunker at first light.
//
// Identity: board-formed concrete, snow on every flat top, cold blue shadow and
// a thin rose horizon. The bunker and the watchtower carry faded hazard paint;
// the only warm light is the dawn sun and a few interior lamps. Cool, quiet,
// high-contrast architecture so a moving player is the brightest thing on
// screen.
import {
  band4, box, defaultSlot, downLight, hazardRing, norm, prop, sconce, wallLamp,
  type Inlay, type LightDef, type SkyProp, type WorldTheme,
} from '../theme-kit';
import { R, bake, panel, panelField, unusedCeiling, type SurfaceKind } from '../../textures';
import type { MapBox } from '../../maps/kit';

// ── surfaces ───────────────────────────────────────────────────────────────
const TEXTURES: WorldTheme['textures'] = {
  // Snow-dusted concrete: pale, soft joints, wind-drift streaks.
  floor: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.0, bevel: 1.4, depth: 1.8, rivets: 'none', wobble: 0.9, seed: 411 }),
    {
      base: 0xb9c2c8, seamDark: 0.82, toneNoise: 0.03, grain: 0.012,
      rough: { base: 0.75, seam: 0.12, centre: 0.02, blotch: 0.05, grain: 0.02 },
      ao: 0.45, aoBlur: 5, seed: 412,
      stain: { color: 0xdfe9ef, amount: 0.35, cell: 90, bias: 0.05, rough: -0.2, seed: 413 },
    },
    8,
  ),
  // Board-formed concrete: horizontal shutter lines, tie holes.
  wall: () => bake(
    panelField({ size: R, cols: 1, rows: 3, seamHalf: 1.3, bevel: 1.8, depth: 2.4, inset: 14, rivets: 'corners', rivetInset: 28, rivetR: 2, rivetH: 0.7, wobble: 0.5, seed: 421 }),
    {
      base: 0x9aa0a4, seamDark: 0.78, rivetLight: 0.08, toneNoise: 0.035, grain: 0.014,
      rough: { base: 0.72, seam: 0.14, centre: 0.03, rivet: 0.03, blotch: 0.05, grain: 0.02 },
      ao: 0.55, aoBlur: 4, seed: 422,
      stain: { color: 0x76808a, amount: 0.2, cell: 72, bias: 0.2, rough: 0.04, seed: 423 },
    },
    5,
  ),
  ceiling: unusedCeiling,
  // Pale steel deck plates (annex roofs, the deck, catwalks).
  platform: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.2, bevel: 2, depth: 2.6, rivets: 'corners', rivetInset: 20, rivetR: 2, rivetH: 0.8, wobble: 0.4, seed: 431 }),
    {
      base: 0xb4bcc2, seamDark: 0.7, rivetLight: 0.1, toneNoise: 0.03, grain: 0.012,
      rough: { base: 0.55, seam: 0.2, centre: 0.04, rivet: 0.05, blotch: 0.05, grain: 0.02 },
      ao: 0.6, aoBlur: 4, seed: 432,
    },
    4,
  ),
  // Snow-capped cover: plain concrete, near-white so tints read.
  cover: () => panel(0xaab2b8, 3, { cols: 1, rows: 2, bevel: 2, depth: 2, inset: 16, rough: 0.72, tone: 0.03, grain: 0.012, seed: 441 }),
  // Dark weathered steel for the tower and the redoubt.
  tower: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.6, bevel: 2.6, depth: 3, rivets: 'corners', rivetInset: 24, rivetR: 2, rivetH: 1, wobble: 0.4, seed: 451 }),
    {
      base: 0x666c72, seamDark: 0.7, rivetLight: 0.12, toneNoise: 0.03, grain: 0.012,
      rough: { base: 0.5, seam: 0.18, centre: 0.04, rivet: 0.05, blotch: 0.05, grain: 0.02 },
      ao: 0.65, aoBlur: 4, seed: 452,
      stain: { color: 0x4a5056, amount: 0.2, cell: 60, bias: 0.22, rough: 0.03, seed: 453 },
    },
    3,
  ),
};

// ── tags → slots and tints ─────────────────────────────────────────────────
const PLATFORM = new Set(['deck', 'ring', 'ledge', 'crown', 'stair']);
const TOWER = new Set(['tower', 'redoubt', 'bunker']);
const COVER = new Set(['annex', 'hut', 'wall', 'berm', 'crate', 'block', 'parapet', 'vent', 'column']);

const TINT: Record<string, number> = {
  bunker: 0x8f979e, annex: 0xaab6bc, redoubt: 0x79838c, hut: 0x9aa6ac,
  tower: 0x6f7880, crown: 0xb8c4ca, ring: 0xb0bcc2, ledge: 0xc0ccd2,
  deck: 0xb4bec4, stair: 0x9ea8ae, wall: 0x9aa2a8, berm: 0xe4eef3,
  crate: 0xc8b38a, block: 0x93a0a8, parapet: 0x868f96, vent: 0x7c848a,
  column: 0x8a9298,
};

const slotFor = (i: number, b: MapBox, k: SurfaceKind): SurfaceKind => {
  const t = b.tag ?? '';
  if (TOWER.has(t)) return 'tower';
  if (PLATFORM.has(t)) return 'platform';
  if (COVER.has(t)) return 'cover';
  return defaultSlot(i, b, k);
};

// ── light rig ──────────────────────────────────────────────────────────────
const DAWN = 0xffd9c2;
const ICE = 0x9ecdff;
const LAMP = 0xffe0b0;
const HAZARD = 0xf0a83c;

const BUNKER = box(-6, 0, -6, 6, 6, 6);
const ANNEX = box(6, 0, -8, 12, 4.2, 8);
const REDOUBT = box(20, 0, -20, 28, 9, -12);
const TOWER_BOX = box(-2, 6, -2, 2, 13.5, 2);

const LIGHTS: LightDef[] = [
  // Bunker: door bands, a lamp over the north door, interior downlights.
  ...band4(BUNKER, 4.4, 0.5, HAZARD, 0.75),
  ...band4(BUNKER, 5.9, 0.2, ICE, 0.6),
  wallLamp([0, 4.8, -6], '-z', LAMP, 130, 20, { size: [2.4, 0.8], down: 0.7, angle: 1.1 }),
  wallLamp([0, 4.8, 6], '+z', LAMP, 130, 20, { size: [2.4, 0.8], down: 0.7, angle: 1.1 }),

  // Tower: bands at the ring, the high ledge and the crown.
  ...band4(TOWER_BOX, 8.9, 0.28, ICE, 0.9),
  ...band4(TOWER_BOX, 11.8, 0.22, HAZARD, 0.85),
  ...band4(box(-3.5, 13.2, -3.5, 3.5, 14, 3.5), 13.7, 0.22, ICE, 1.1),
  downLight([0, 13.2, 0], 0xfff0dc, 90, 14, { size: [4, 4] }),

  // Annex: wall lamps + roof edge strip.
  ...band4(ANNEX, 3.6, 0.22, ICE, 0.7),
  wallLamp([12, 2.8, 0], '+x', LAMP, 100, 16, { size: [1.6, 0.6], down: 0.6 }),
  { at: [9, 4.4, 8], face: '+z', size: [5.6, 0.18], color: ICE, intensity: 0, range: 1, kind: 'strip', level: 0.8 },

  // NE redoubt: hazard band + flood on its south face.
  ...band4(REDOUBT, 8.2, 0.3, HAZARD, 0.8),
  wallLamp([24, 7.2, -12], '+z', LAMP, 170, 24, { size: [3.2, 1.0], down: 0.8, angle: 1.1 }),
  { at: [20, 9.2, -16], face: '-x', size: [0.16, 6], color: ICE, intensity: 0, range: 1, kind: 'strip', level: 0.9 },

  // Deck underside + hut lamp.
  downLight([17, 4.5, -14], LAMP, 70, 12, { size: [2.4, 1] }),
  wallLamp([18, 2.4, -22], '+z', LAMP, 80, 14, { size: [2, 0.6], down: 0.6 }),

  // Perimeter wall sconces: cold, low pools along both long walls.
  ...[-20, 0, 20].flatMap((z): LightDef[] => [
    sconce([-31, 3.8, z], '+x', ICE, 60, 16, 0.8),
    sconce([31, 3.8, z], '-x', ICE, 60, 16, 0.8),
  ]),
  ...[-16, 16].flatMap((x): LightDef[] => [
    sconce([x, 3.8, -27], '+z', ICE, 60, 16, 0.8),
    sconce([x, 3.8, 27], '-z', ICE, 60, 16, 0.8),
  ]),
];

const INLAYS: Inlay[] = [
  ...hazardRing(box(-6, 0, -6, 6, 0.02, 6), 0.8, 0.28, 0.012),
  // Snow drift bands along the trench line and the east lane.
  { min: [13, 0, -10], max: [17, 0.012, 12], color: 0xdfeaf0 },
  { min: [18, 0, 12], max: [30, 0.012, 16], color: 0xd6e2e9 },
  { min: [-30, 0, -16], max: [-18, 0.012, -12], color: 0xd6e2e9 },
  // A dashed lane out of each spawn side.
  { min: [0.35, 0, -24], max: [0.9, 0.012, -14], color: 0xc9d6dd },
  { min: [-0.9, 0, 14], max: [-0.35, 0.012, 24], color: 0xc9d6dd },
];

// Distant snow ridges, a broken wall and a watch mast: render-only.
function skyline(): SkyProp[] {
  const out: SkyProp[] = [];
  out.push(prop(-150, -8, -80, -60, 10, 30, 0x8f9aa6));
  out.push(prop(-170, -8, 20, -80, 18, 90, 0x9aa6b0));
  out.push(prop(60, -10, -110, 140, 14, -44, 0x8a95a2));
  out.push(prop(70, -8, 40, 150, 8, 96, 0x929daa));
  out.push(prop(-70, 0, -40, -50, 26, -26, 0x6d747c)); // ruined wall
  out.push(prop(-70, 0, -40, -68, 26, -26, 0x7c848c));
  out.push(prop(44, 0, -26, 46, 34, -24, 0x5f666e, 0xff5a4a)); // mast
  out.push(prop(20, 30, -25.2, 70, 31.6, -24.8, 0x5f666e));
  return out;
}

export const BASTION_LOOK: WorldTheme = {
  id: 'bastion',
  textures: TEXTURES,
  openSky: true,
  perimeterTop: 3.2,
  slots: {
    floor: { metalness: 0.05, normalScale: 0.7, ao: 0.65 },
    ceiling: { metalness: 0.1, normalScale: 0.5, ao: 0.5 },
    wall: { metalness: 0.05, normalScale: 0.7, ao: 0.6 },
    cover: { metalness: 0.05, normalScale: 0.65, ao: 0.7 },
    platform: { metalness: 0.3, normalScale: 0.8, ao: 0.7 },
    tower: { metalness: 0.2, normalScale: 0.75, ao: 0.7 },
  },
  slotFor,
  tintFor: (_i, b) => (b.tag ? TINT[b.tag] ?? null : null),
  trim: { color: 0x8fd0ff, intensity: 0.85 },
  dress: {
    slot: 'cover', tint: 0xdbe5eb, bright: 1.1,
    baseboard: { h: 0.45, d: 0.09 },
    crown: { h: 0.28, d: 0.1 },
    collars: { h: 0.45, d: 0.09 },
    edges: { h: 0.14, d: 0.035 },
  },
  inlays: INLAYS,
  skyline: skyline(),
  lights: LIGHTS,
  bake: {
    ambientUp: 0xc4d4e4, ambientDown: 0x6d7276, ambient: 0.45,
    sky: { color: 0xaac6e8, intensity: 0.6 },
    ao: { radius: 2.6, strength: 0.7 },
    sunShadow: true, sunIgnorePerimeter: true, sunIgnoreCeiling: false,
    texel: 0.5,
    maxTexels: 110_000,
  },
  sun: { dir: norm([0.55, 0.42, 0.7]), color: DAWN, intensity: 2.1, mapScale: 0.75 },
  hemi: { sky: 0xcfe2f5, ground: 0x8a8f92, intensity: 0.6, mapScale: 0.3 },
  fill: { dir: norm([-0.6, 0.3, -0.6]), color: 0x9fc0ef, intensity: 0.5, mapScale: 0.35 },
  env: { intensity: 0.4, mapScale: 0.55 },
  worldSaturation: 0.72,
  shadowBox: 70,
  exposure: 1.02,
  fog: { color: 0xc3d0dc, near: 90, far: 330 },
  background: 0xb6c6d6,
  sky: {
    mode: 'dusk', top: 0x4a6a96, horizon: 0xe6c3bd, mid: 0x9a86a8,
    ground: 0x8a959e, sunColor: 0xffd9b8, sunSize: 0.03, sunGlow: 1.1,
    band: 0.22, glow: 0.5,
  },
};
