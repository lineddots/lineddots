// Look for the 'foundry' arena: a steel mill running the night shift.
//
// Identity: rust-red furnace blocks glowing at every seam, warm sodium high-bays
// under a cold blue night, galvanised catwalks and a black crane bridge cutting
// the sky. The palette is oxide red / steel grey / hot orange, with the only
// saturated colour on the furnace mouths, the crucible and the safety paint —
// players read against quiet mid-value steel.
import {
  band4, box, defaultSlot, downLight, hazardRing, norm, prop, wallLamp,
  type Inlay, type LightDef, type SkyProp, type WorldTheme,
} from '../theme-kit';
import { R, bake, corrugationField, gratingField, panel, panelField, unusedCeiling, type SurfaceKind } from '../../textures';
import type { MapBox } from '../../maps/kit';

// ── surfaces ───────────────────────────────────────────────────────────────
const TEXTURES: WorldTheme['textures'] = {
  // Oiled concrete apron: 6 m pours, iron dust in the joints.
  floor: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.2, bevel: 1.6, depth: 2.4, rivets: 'none', wobble: 0.8, seed: 311 }),
    {
      base: 0x6f6a63, seamDark: 0.72, toneNoise: 0.045, grain: 0.018,
      rough: { base: 0.8, seam: 0.1, centre: 0.03, blotch: 0.06, grain: 0.025 },
      ao: 0.55, aoBlur: 5, seed: 312,
      stain: { color: 0x4c4741, amount: 0.28, cell: 120, bias: 0.16, rough: -0.12, seed: 313 },
    },
    10,
  ),
  // Corrugated mill cladding, neutral so tags tint it (furnace red, control teal).
  wall: () => bake(
    corrugationField({ size: R, ribs: 9, depth: 4, frame: 9, frameDepth: 4, wobble: 0.5, seed: 321 }),
    {
      base: 0x9c968c, seamDark: 0.8, toneNoise: 0.04, grain: 0.015,
      rough: { base: 0.6, seam: 0.12, centre: 0, blotch: 0.05, grain: 0.02 },
      ao: 0.45, aoBlur: 4, seed: 322,
      stain: { color: 0x6d5d50, amount: 0.18, cell: 64, bias: 0.2, rough: 0.04, seed: 323 },
    },
    4,
  ),
  ceiling: unusedCeiling,
  // Galvanised bar grating for every catwalk, mezzanine and the crane bridge.
  platform: () => bake(
    gratingField({ size: R, pitch: 22, bar: 3.2, cross: 64, rod: 2.2, depth: 4, frame: 5, seed: 331 }),
    {
      base: 0xa8a49b, seamDark: 0.55, toneNoise: 0.04, grain: 0.015,
      rough: { base: 0.55, seam: 0.2, centre: 0, blotch: 0.05, grain: 0.03 },
      ao: 0.55, aoBlur: 3, seed: 332,
    },
    2,
  ),
  // Painted plate (roll stands, quench tanks, scrap, stairs).
  cover: () => panel(0xb0a89c, 2, { cols: 2, rows: 1, bevel: 3, depth: 3, inset: 18, rough: 0.5, tone: 0.03, grain: 0.012, seed: 341 }),
  // Riveted boiler plate for the furnaces and the crane.
  tower: () => bake(
    panelField({ size: R, cols: 2, rows: 3, seamHalf: 1.4, bevel: 2, depth: 3, inset: 8, rivets: 'corners', rivetInset: 20, rivetR: 2, rivetH: 0.9, wobble: 0.4, seed: 351 }),
    {
      base: 0x7a6a5c, seamDark: 0.7, lineTint: 0.9, rivetLight: 0.16, toneNoise: 0.04, grain: 0.015,
      rough: { base: 0.52, seam: 0.18, centre: 0.04, rivet: 0.05, blotch: 0.05, grain: 0.02 },
      ao: 0.65, aoBlur: 4, seed: 352,
      stain: { color: 0x53463c, amount: 0.22, cell: 70, bias: 0.2, rough: 0.03, seed: 353 },
    },
    3,
  ),
};

// ── tags → slots and tints ─────────────────────────────────────────────────
const PLATFORM = new Set(['catwalk', 'gantry', 'crane', 'mezz', 'mill', 'conveyor', 'stair', 'deck']);
const TOWER = new Set(['furnace', 'crane', 'column']);
const COVER = new Set(['rollstand', 'control', 'scrap', 'hut', 'quench', 'ore', 'crate', 'sill', 'crucible', 'lip', 'vent']);

const TINT: Record<string, number> = {
  furnace: 0xb4543a, sill: 0xd8a24c, crucible: 0xc0703a, lip: 0xe0a24a,
  rollstand: 0x7f8a90, control: 0x6f8f8c, scrap: 0x8f7a62, hut: 0x9a8468,
  quench: 0x6c8e9a, ore: 0x6f6252, crate: 0xb08a50, gantry: 0x8a8f96,
  crane: 0xbf7a3a, catwalk: 0xc4c0b4, mezz: 0xbdb7a8, mill: 0xa8b0b2,
  conveyor: 0x9a9488, stair: 0xb2a890, column: 0x8a7a68,
};

const slotFor = (i: number, b: MapBox, k: SurfaceKind): SurfaceKind => {
  const t = b.tag ?? '';
  if (t === 'furnace' || t === 'crane') return 'tower';
  if (PLATFORM.has(t)) return 'platform';
  if (COVER.has(t)) return 'cover';
  if (TOWER.has(t)) return 'tower';
  return defaultSlot(i, b, k);
};

// ── light rig ──────────────────────────────────────────────────────────────
const HOT = 0xff7a2a; // furnace mouths
const CRUCIBLE = 0xffb35a;
const SODIUM = 0xffc98a; // high-bay lamps
const COLD = 0x9fc6ff; // night fill / perimeter markers
const SAFETY = 0xffb020; // walkway edge strips

const FURNACES = [
  box(-17, 0, -5, -5, 8, 5),
  box(5, 0, -5, 17, 8, 5),
];

const LIGHTS: LightDef[] = [
  // ── furnace blocks: glowing door bands + the heat they throw ────────────
  ...FURNACES.flatMap((f) => {
    const cx = (f.min.x + f.max.x) / 2;
    return [
      ...band4(f, 2.1, 1.6, HOT, 1.15),
      ...band4(f, 6.8, 0.35, HOT, 0.9),
      ...band4(f, 5.4, 0.16, CRUCIBLE, 0.65),
      wallLamp([cx, 3.4, -5], '-z', HOT, 150, 22, { size: [3.4, 1.6], down: 0.4, angle: 1.15 }),
      wallLamp([cx, 3.4, 5], '+z', HOT, 150, 22, { size: [3.4, 1.6], down: 0.4, angle: 1.15 }),
    ];
  }),
  // The crucible itself.
  ...band4(box(-4, 0, -4, 4, 3.2, 4), 2.9, 0.5, CRUCIBLE, 1.2),
  downLight([0, 12.7, 0], CRUCIBLE, 260, 26, { size: [5, 5], out: 0.2, angle: 1.2 }),

  // ── high bays over the hall floor (hang from the bridge underside) ──────
  downLight([0, 12.7, -12], SODIUM, 220, 24, { size: [2.6, 1.2] }),
  downLight([0, 12.7, 12], SODIUM, 220, 24, { size: [2.6, 1.2] }),
  downLight([0, 16.7, 0], 0xffd9a8, 170, 26, { size: [3.2, 3.2] }),

  // ── catwalk ring: sodium pools under the deck, strips along the lips ────
  ...[-30, -18, 18, 30].flatMap((x): LightDef[] => [
    downLight([x, 4.5, -18.75], SODIUM, 120, 16, { size: [3, 0.8] }),
    downLight([x, 4.5, 18.75], SODIUM, 120, 16, { size: [3, 0.8] }),
  ]),
  ...[-38, 0, 38].flatMap((z): LightDef[] => [
    downLight([-21.25, 4.5, z], SODIUM, 90, 14, { size: [0.8, 3] }),
    downLight([21.25, 4.5, z], SODIUM, 90, 14, { size: [0.8, 3] }),
  ]),
  // Walkway edge strips (fixture only) on the bridge and ring.
  { at: [2, 13.0, 0], face: '+x', size: [46, 0.12], color: SAFETY, intensity: 0, range: 1, kind: 'strip', level: 0.9 },
  { at: [-2, 13.0, 0], face: '-x', size: [46, 0.12], color: SAFETY, intensity: 0, range: 1, kind: 'strip', level: 0.9 },

  // ── mezzanines ─────────────────────────────────────────────────────────
  downLight([-10, 5.9, -33.5], SODIUM, 150, 18, { size: [4, 1.2] }),
  downLight([10, 5.9, 33.5], SODIUM, 150, 18, { size: [4, 1.2] }),
  downLight([43, 6.4, -12], SODIUM, 150, 18, { size: [2, 4] }),
  downLight([43, 6.4, 12], SODIUM, 150, 18, { size: [2, 4] }),

  // ── rolling mill: cool machine-hall fluorescents on the wall ────────────
  ...[...Array(4)].flatMap((_, i): LightDef[] => {
    const z = -18 + i * 12;
    return [
      { at: [47, 5.2, z], face: '-x', size: [7, 0.5], color: COLD, intensity: 70, range: 15, out: 0.5, kind: 'strip', level: 1.0, spot: { dir: [-1, -0.35, 0], angle: 1.1, penumbra: 0.7 } },
    ];
  }),

  // ── perimeter markers on the mill walls (above the sky brush) ──────────
  ...[-32, -8, 16, 40].flatMap((x): LightDef[] => [
    { at: [x, 15.5, -35], face: '+z', size: [1.6, 0.3], color: COLD, intensity: 0, range: 1, kind: 'strip', level: 0.9 },
    { at: [x, 15.5, 35], face: '-z', size: [1.6, 0.3], color: COLD, intensity: 0, range: 1, kind: 'strip', level: 0.9 },
  ]),

  // ── furnace-top deck lights ────────────────────────────────────────────
  { at: [-11, 8.6, -5], face: '-z', size: [2, 0.4], color: HOT, intensity: 40, range: 10, out: 0.6, kind: 'strip', level: 0.9 },
  { at: [11, 8.6, 5], face: '+z', size: [2, 0.4], color: HOT, intensity: 40, range: 10, out: 0.6, kind: 'strip', level: 0.9 },
];

const INLAYS: Inlay[] = [
  ...hazardRing(box(-4, 0, -4, 4, 0.02, 4), 0.9, 0.35, 0.015),
  // Painted walk lanes from the bay doors to the hall.
  { min: [-0.16, 0, -32], max: [0.16, 0.01, -22], color: SAFETY, glow: 0.25 },
  { min: [-0.16, 0, 22], max: [0.16, 0.01, 32], color: SAFETY, glow: 0.25 },
  { min: [22, 0, -0.14], max: [32, 0.01, 0.14], color: SAFETY, glow: 0.2 },
  { min: [-32, 0, -0.14], max: [-22, 0.01, 0.14], color: SAFETY, glow: 0.2 },
];

// Chimneys, a distant gantry and a gas holder: render-only silhouettes.
function skyline(): SkyProp[] {
  const out: SkyProp[] = [];
  const stacks: Array<[number, number, number, number, number]> = [
    // x, z, radius, baseY, topY
    [-70, -52, 6, -2, 62],
    [-46, -78, 5, -2, 48],
    [64, -64, 7, -2, 70],
    [88, 22, 5, -2, 44],
    [-84, 40, 6, -2, 54],
    [40, 86, 6, -2, 40],
  ];
  for (const [x, z, r, y0, y1] of stacks) {
    out.push(prop(x - r, y0, z - r, x + r, y1, z + r, 0x2b2622));
    out.push(prop(x - r - 0.4, y1 - 1.2, z - r - 0.4, x + r + 0.4, y1, z + r + 0.4, 0x3a332c, 0xff5a2a));
  }
  // Long low mill sheds at the horizon.
  out.push(prop(-120, -4, 40, -58, 18, 66, 0x24211f));
  out.push(prop(58, -4, -70, 124, 22, -30, 0x262320));
  out.push(prop(-40, -6, 92, 46, 14, 120, 0x211f1d));
  // A distant crane.
  out.push(prop(72, 20, 40, 74, 46, 42, 0x2c2824));
  out.push(prop(30, 44, 40.6, 74, 46, 41.6, 0x2c2824, 0xffb020));
  return out;
}

export const FOUNDRY_LOOK: WorldTheme = {
  id: 'foundry',
  textures: TEXTURES,
  openSky: true,
  perimeterTop: 16,
  slots: {
    floor: { metalness: 0.08, normalScale: 0.7, ao: 0.7 },
    ceiling: { metalness: 0.1, normalScale: 0.5, ao: 0.5 },
    wall: { metalness: 0.2, normalScale: 0.8, ao: 0.65 },
    cover: { metalness: 0.25, normalScale: 0.8, ao: 0.7 },
    platform: { metalness: 0.35, normalScale: 0.9, ao: 0.7 },
    tower: { metalness: 0.3, normalScale: 0.85, ao: 0.7 },
  },
  slotFor,
  tintFor: (_i, b) => (b.tag ? TINT[b.tag] ?? null : null),
  trim: { color: 0xff8a3c, intensity: 0.9 },
  dress: {
    slot: 'platform', tint: 0xd8d2c4, bright: 1.1,
    baseboard: { h: 0.5, d: 0.08 },
    crown: { h: 0.3, d: 0.1 },
    collars: { h: 0.4, d: 0.08 },
    edges: { h: 0.16, d: 0.04, hazard: true },
  },
  inlays: INLAYS,
  skyline: skyline(),
  lights: LIGHTS,
  bake: {
    ambientUp: 0x8d8f9c, ambientDown: 0x5c5249, ambient: 0.28,
    sky: { color: 0x7d88b0, intensity: 0.45 },
    ao: { radius: 2.8, strength: 0.8 },
    sunShadow: true, sunIgnorePerimeter: true, sunIgnoreCeiling: false,
    texel: 0.5,
    maxTexels: 130_000,
  },
  sun: { dir: norm([-0.45, 0.72, 0.5]), color: 0xaec4ff, intensity: 1.1, mapScale: 0.5 },
  hemi: { sky: 0x5d6b90, ground: 0x2e2a26, intensity: 0.5, mapScale: 0.25 },
  fill: { dir: norm([0.5, 0.25, -0.7]), color: 0xffa76a, intensity: 0.55, mapScale: 0.4 },
  env: { intensity: 0.35, mapScale: 0.5 },
  worldSaturation: 0.88,
  shadowBox: 80,
  exposure: 1.05,
  fog: { color: 0x1c1a20, near: 80, far: 320 },
  background: 0x0d0d14,
  sky: {
    mode: 'night', top: 0x0a0d1e, horizon: 0x3a2a35, glow: 0x7a3a22, stars: 0.7,
  },
};
