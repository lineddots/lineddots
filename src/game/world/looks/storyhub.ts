// Look for the 'storyhub' map: the Story Mode relay station at night.
//
// Identity: a dark, quiet signal station — blue-grey deck plating, slate wall
// panels, one bright cyan relay mast in the middle and cool pools of light on
// the five mission portals around the room. Closed interior, low fog, cold
// palette so the coloured portals and holograms are the brightest things in
// view.
import {
  METAL, band4, defaultSlot, downLight, norm, outline, wallLamp,
  type Inlay, type LightDef, type WorldTheme,
} from '../theme-kit';
import { R, bake, panel, panelField, type SurfaceKind } from '../../textures';
import { STORY_HUB_MAP } from '../../maps/storyhub';
import type { MapBox } from '../../maps/kit';

// ── surfaces ───────────────────────────────────────────────────────────────
const TEXTURES: WorldTheme['textures'] = {
  // Deck plating: large blue-grey panels with faint seams and grime.
  floor: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 0.9, bevel: 1.2, depth: 1.6, rivets: 'corners', rivetInset: 22, rivetR: 1.8, rivetH: 0.8, wobble: 0.35, seed: 511 }),
    {
      base: 0x3d4c5c, seamDark: 0.72, rivetLight: 0.1, toneNoise: 0.03, grain: 0.012,
      rough: { base: 0.52, seam: 0.2, centre: 0.05, rivet: 0.05, blotch: 0.06, grain: 0.02 },
      ao: 0.55, aoBlur: 4, seed: 512,
      stain: { color: 0x2c3744, amount: 0.25, cell: 64, bias: 0.18, rough: 0.04, seed: 513 },
    },
    8,
  ),
  // Slate cladding: tall panels, riveted edges.
  wall: () => panel(0x4c5a6a, 4, {
    cols: 2, rows: 1, midSeam: 0.35, seamHalf: 1, bevel: 2, depth: 2, rivets: 'bands',
    rivetInset: 10, rivetR: 1.8, rivetH: 0.9, rough: 0.58, tone: 0.025, grain: 0.012, seed: 524,
  }),
  // Roof deck: dark structural panels with faint seams.
  ceiling: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.2, bevel: 1.5, depth: 2, rivets: 'none', wobble: 0.3, seed: 541 }),
    {
      base: 0x3a4856, seamDark: 0.72, toneNoise: 0.025, grain: 0.01,
      rough: { base: 0.62, seam: 0.22, centre: 0.03, blotch: 0.04, grain: 0.02 },
      ao: 0.5, aoBlur: 3, seed: 542,
    },
    6,
  ),
  // Raised dais / platform plates: darker steel with bright studs.
  platform: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.2, bevel: 2, depth: 2.4, rivets: 'corners', rivetInset: 20, rivetR: 2, rivetH: 1, wobble: 0.4, seed: 531 }),
    {
      base: 0x53667c, seamDark: 0.68, rivetLight: 0.14, toneNoise: 0.03, grain: 0.014,
      rough: { base: 0.48, seam: 0.2, centre: 0.04, rivet: 0.06, blotch: 0.05, grain: 0.02 },
      ao: 0.6, aoBlur: 4, seed: 532,
    },
    4,
  ),
  // Crates and benches: simple painted plate; the tint is the paint.
  cover: () => panel(0x9aa8b8, 2, {
    cols: 1, rows: 1, bevel: 3, depth: 2.5, inset: 14, rough: 0.55, seamDark: 0.62, tone: 0.02, grain: 0.012, seed: 543,
  }),
  // Mast / structural towers: riveted steel bands.
  tower: () => panel(0x8c9eb2, 4, {
    cols: 1, rows: 2, seamHalf: 1, bevel: 1.5, depth: 1.6, rivets: 'bands', rivetInset: 8, rivetR: 1.8, rivetH: 0.9, rough: 0.46, seamDark: 0.72, tone: 0.02, seed: 558,
  }),
};

const CYAN = 0x4fe8ff;
const WARM = 0xffe0b4;
const COOL = 0xd4ecff;

const SLOT: Record<string, SurfaceKind> = {
  dais: 'platform',
  mast: 'tower',
  crate: 'cover',
  bench: 'cover',
};

const TINT: Record<string, number> = {
  dais: 0x6e8aa8,
  mast: 0x9cb6d0,
  crate: 0xa9764a,
  bench: 0x5b7894,
};

const slotFor = (i: number, b: MapBox, k: SurfaceKind): SurfaceKind => {
  if (b.tag && SLOT[b.tag]) return SLOT[b.tag];
  return defaultSlot(i, b, k);
};

const tintFor = (_i: number, b: MapBox): number | null => (b.tag ? (TINT[b.tag] ?? null) : null);

// ── floor paint ────────────────────────────────────────────────────────────
const ringAt = (x0: number, z0: number, x1: number, z1: number, w: number, color: number, glow = 0): Inlay[] =>
  outline({ min: { x: x0, y: 0, z: z0 }, max: { x: x1, y: 0, z: z1 } }, w, color).map((p) => ({
    ...p,
    min: [p.min[0], 0, p.min[2]] as [number, number, number],
    max: [p.max[0], 0, p.max[2]] as [number, number, number],
    ...(glow ? { glow } : {}),
  }));
const rect = (x0: number, z0: number, x1: number, z1: number, color: number): Inlay => ({
  min: [Math.min(x0, x1), 0, Math.min(z0, z1)],
  max: [Math.max(x0, x1), 0, Math.max(z0, z1)],
  color,
});
const pad = (x: number, z: number, color: number): Inlay[] => [
  ...ringAt(x - 1.9, z - 1.9, x + 1.9, z + 1.9, 0.22, color, 0.55),
  rect(x - 0.12, z - 1.4, x + 0.12, z + 1.4, color),
  rect(x - 1.4, z - 0.12, x + 1.4, z + 0.12, color),
];

const PORTAL_PADS: Array<[number, number, number]> = [
  [-16.5, 11, 0xff9a5c], // 01 Wake Signal
  [-16.5, -4, 0x5ce1ff], // 02 The Sweep
  [16.5, -4, 0x5ce1ff], // 03 Cold Shot
  [16.5, 11, 0x5ce1ff], // 04 Gap Runner
  [0, -16.5, 0xff5a6a], // 05 The Warden
];

const INLAYS: Inlay[] = [
  // entrance plaza
  ...ringAt(-3.5, 15, 3.5, 19, 0.2, 0x8fd4e4, 0.3),
  // route lines from the entrance to the central dais
  rect(-0.16, 4, 0.16, 17, 0x5ce1ff),
  // portal landing pads
  ...PORTAL_PADS.flatMap(([x, z, c]) => pad(x, z, c)),
  // archive ring (7, 7) and NPC marks
  ...ringAt(5.6, 5.6, 8.4, 8.4, 0.18, 0x54e39b, 0.5),
  ...ringAt(-8.2, 5.8, -5.8, 8.2, 0.14, 0xffd08a, 0.25),
  // dais edge glow
  ...ringAt(-4, -2, 4, 4, 0.18, 0x5ce1ff, 0.4),
];

// ── lights ─────────────────────────────────────────────────────────────────
const MAST = STORY_HUB_MAP.boxes.find((b) => b.tag === 'mast');
const DAIS = STORY_HUB_MAP.boxes.find((b) => b.tag === 'dais');

const strip = (at: [number, number, number], face: '+x' | '-x' | '+z' | '-z', w: number, h: number, color: number, level: number): LightDef => ({
  at, face, size: [w, h], color, intensity: 0, range: 1, kind: 'strip', level,
});

const LIGHTS: LightDef[] = [
  // ceiling high-bays: entrance, dais, north end
  downLight([0, 13, 15], COOL, 230, 26, { size: [2.4, 1.2], angle: 1.15, out: 0.45, level: 0.85 }),
  downLight([0, 13, 1], COOL, 260, 28, { size: [2.2, 2.2], angle: 1.2, out: 0.45, level: 0.9 }),
  downLight([0, 13, -12], COOL, 220, 24, { size: [2.4, 1.2], angle: 1.15, out: 0.45, level: 0.85 }),
  // wall lamps around the room
  wallLamp([-19, 6.2, 10], '+x', WARM, 200, 22, { size: [1.2, 0.5], down: 1.1, angle: 0.95 }),
  wallLamp([-19, 6.2, -5], '+x', CYAN, 220, 24, { size: [1.2, 0.5], down: 1.1, angle: 0.95 }),
  wallLamp([19, 6.2, 10], '-x', WARM, 200, 22, { size: [1.2, 0.5], down: 1.1, angle: 0.95 }),
  wallLamp([19, 6.2, -5], '-x', CYAN, 220, 24, { size: [1.2, 0.5], down: 1.1, angle: 0.95 }),
  wallLamp([0, 6.6, -19], '+z', 0xff8a6a, 220, 24, { size: [1.6, 0.55], down: 1.0, angle: 0.95 }),
  wallLamp([-11, 6.0, 19], '-z', WARM, 170, 20, { size: [1.4, 0.5], down: 1.1, angle: 0.95 }),
  wallLamp([11, 6.0, 19], '-z', WARM, 170, 20, { size: [1.4, 0.5], down: 1.1, angle: 0.95 }),
  ...mastLights(),
  ...daisLights(),
  ...headerLights(),
];

function mastLights(): LightDef[] {
  if (!MAST) return [];
  const zc = (MAST.min.z + MAST.max.z) / 2;
  const xc = (MAST.min.x + MAST.max.x) / 2;
  return [
    strip([MAST.max.x, 6.5, zc], '+x', 1.0, 8.5, CYAN, 0.9),
    strip([MAST.min.x, 6.5, zc], '-x', 1.0, 8.5, CYAN, 0.9),
    strip([xc, 6.5, MAST.max.z], '+z', 1.0, 8.5, CYAN, 0.9),
    strip([xc, 6.5, MAST.min.z], '-z', 1.0, 8.5, CYAN, 0.9),
  ];
}

function daisLights(): LightDef[] {
  return DAIS ? band4(DAIS, 0.16, 0.14, CYAN, 0.8) : [];
}

// portal header bars (fixtures only — the runtime rings carry the colour)
function headerLights(): LightDef[] {
  const out: LightDef[] = [];
  for (const [x, z] of PORTAL_PADS) {
    const face: '+x' | '-x' | '+z' = x <= -14 ? '+x' : x >= 14 ? '-x' : '+z';
    const at: [number, number, number] = face === '+x' ? [-19, 4.9, z] : face === '-x' ? [19, 4.9, z] : [x, 4.9, -19];
    out.push(strip(at, face, 4.2, 0.16, 0x9fdcff, 0.6));
  }
  return out;
}

export const STORYHUB_LOOK: WorldTheme = {
  id: 'storyhub',
  textures: TEXTURES,
  openSky: false,
  slots: {
    ...METAL,
    floor: { metalness: 0.12, normalScale: 0.55, ao: 0.6 },
    wall: { metalness: 0.12, normalScale: 0.65, ao: 0.6 },
    ceiling: { metalness: 0.2, normalScale: 0.6, ao: 0.55 },
    platform: { metalness: 0.22, normalScale: 0.7, ao: 0.7 },
    cover: { metalness: 0.1, normalScale: 0.7, ao: 0.65 },
    tower: { metalness: 0.3, normalScale: 0.8, ao: 0.65 },
  },
  slotFor,
  tintFor,
  trim: { color: 0x4fe8ff, intensity: 1.2 },
  dress: {
    slot: 'tower', tint: 0xe8f1fa, bright: 1.05,
    crown: { h: 0.35, d: 0.1 },
    baseboard: { h: 0.35, d: 0.08 },
    pilasters: { spacing: 10, w: 0.7, d: 0.12 },
    bands: [{ y: 5.2, h: 0.22, d: 0.08 }],
    beams: { spacing: 8, w: 0.6, d: 0.14 },
    collars: { h: 0.4, d: 0.1 },
    edges: { h: 0.12, d: 0.03 },
  },
  inlays: INLAYS,
  lights: LIGHTS,
  bake: {
    ambientUp: 0xa8bccf, ambientDown: 0x4e5a66, ambient: 0.34,
    sky: null,
    ao: { radius: 2.4, strength: 0.75 },
    sunShadow: true, sunIgnorePerimeter: false, sunIgnoreCeiling: true,
    texel: 0.5,
    maxTexels: 110_000,
  },
  sun: { dir: norm([0.3, 0.9, 0.25]), color: 0xdfeaff, intensity: 1.2, mapScale: 0.22 },
  hemi: { sky: 0xbcd4ec, ground: 0x3e4a56, intensity: 0.55, mapScale: 0.16 },
  fill: { dir: norm([-0.5, 0.3, -0.6]), color: 0x9fd8ff, intensity: 0.4, mapScale: 0.24 },
  env: { intensity: 0.45, mapScale: 0.5 },
  worldSaturation: 0.92,
  satCap: 0.72,
  exposure: 1.08,
  fog: { color: 0x121b25, near: 40, far: 120 },
  background: 0x0e151d,
  sky: { mode: 'interior', top: 0x0e151d, horizon: 0x192632 },
};

