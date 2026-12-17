// Look for the 'harbor' arena: a container quay at first light.
//
// Identity: teal-clad warehouses, a warm cream dock house with a red mast,
// painted container steel and galvanised walkways over a concrete quay, all
// under a cool dawn sky with a peach horizon. The key pools are cool white
// sconces on the perimeter and warm lamps on the buildings.
import {
  band4, box, defaultSlot, downLight, hazardRing, norm, prop, sconce, wallLamp,
  type Inlay, type LightDef, type SkyProp, type WorldTheme,
} from '../theme-kit';
import { R, bake, corrugationField, gratingField, panel, panelField, unusedCeiling, type SurfaceKind } from '../../textures';
import type { MapBox } from '../../maps/kit';

const TEXTURES: WorldTheme['textures'] = {
  // Quay concrete: 4 m slabs, salt-stained, quiet mid-value.
  floor: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1, bevel: 1.5, depth: 2, rivets: 'none', wobble: 0.6, seed: 511 }),
    {
      base: 0x7f8a90, seamDark: 0.66, toneNoise: 0.05, grain: 0.03,
      rough: { base: 0.82, seam: 0.14, centre: 0.03, blotch: 0.08, grain: 0.04 },
      ao: 0.5, aoBlur: 5, seed: 512,
      stain: { color: 0x5e6a72, amount: 0.3, cell: 96, bias: 0.12, rough: -0.2, seed: 513 },
    },
    8,
  ),
  // Warehouse cladding: tall standing-seam sheets, pale (tinted per building).
  wall: () => panel(0xa9b2b6, 4, {
    cols: 4, rows: 1, seamHalf: 1.1, bevel: 2, depth: 2.4, rivets: 'none',
    rough: 0.62, tone: 0.04, grain: 0.015, seed: 521,
    stain: { color: 0x7d868a, amount: 0.22, cell: 64, bias: 0.18, rough: 0.05, seed: 522 },
  }),
  ceiling: unusedCeiling,
  // Steel grating: gantries and stairs.
  platform: () => bake(
    gratingField({ size: R, pitch: 16, bar: 2.2, cross: 48, rod: 1.6, depth: 5, frame: 5, seed: 531 }),
    {
      base: 0x8a949c, seamDark: 0.55, toneNoise: 0.03, grain: 0.02,
      rough: { base: 0.5, seam: 0.28, centre: 0, blotch: 0.06, grain: 0.03 },
      ao: 0.75, aoBlur: 3, seed: 532,
    },
    1.5,
  ),
  // Container skin: trapezoid corrugation, near-white so the tint is the paint.
  cover: () => bake(
    corrugationField({ size: 512, ribs: 12, depth: 6, frame: 14, frameDepth: 8, wobble: 0.6, seed: 541 }),
    {
      base: 0xd4d2ce, seamDark: 0.72, toneNoise: 0.04, grain: 0.015,
      rough: { base: 0.55, seam: 0.1, centre: 0, blotch: 0.08, grain: 0.03 },
      ao: 0.55, aoBlur: 5, seed: 542,
      stain: { color: 0x6a5a50, amount: 0.1, cell: 40, bias: 0.22, rough: 0.15, seed: 543 },
    },
    2.6,
  ),
  // Painted steel: mast, roof trim and vents.
  tower: () => panel(0xdedcd8, 4, {
    cols: 1, rows: 2, seamHalf: 1, bevel: 2, depth: 2.4, rivets: 'corners', rivetInset: 20, rivetR: 2, rivetH: 0.8,
    rough: 0.5, seamDark: 0.7, seed: 551,
  }),
};

const PLATFORM = new Set(['gantry', 'stair']);
const TOWER = new Set(['mast', 'parapet']);
const COVER = new Set(['container', 'crate', 'wall', 'column', 'vent']);

const TINT: Record<string, number> = {
  warehouse: 0x3f8fa8, dockhouse: 0xd9d2c4, parapet: 0x8fa3ad, mast: 0xd94a3a,
  gantry: 0x9aa4ac, stair: 0x8a949c, container: 0xd97a3a, crate: 0xb08a5a,
  wall: 0xb9bfc4, column: 0x6f7880, vent: 0x9aa4ac,
};

const slotFor = (i: number, b: MapBox, k: SurfaceKind): SurfaceKind => {
  const t = b.tag ?? '';
  if (TOWER.has(t)) return 'tower';
  if (PLATFORM.has(t)) return 'platform';
  if (COVER.has(t)) return 'cover';
  return defaultSlot(i, b, k);
};

// ── light rig ─────────────────────────────────────────────────────────────
const WARM = 0xffe0b0;
const DAWN = 0xffd2a0;
const COOL = 0x9fd8ff;
const TRIM = 0x67e8f9;

const DOCK = box(-10, 0, -7, 10, 4.5, 7);
const WAREHOUSE_A = box(-44, 0, -32, -28, 5, -20);
const WAREHOUSE_B = box(28, 0, 20, 44, 5, 32);

const LIGHTS: LightDef[] = [
  // Dock house: cyan roof trim, door lamps, roof flood.
  ...band4(DOCK, 4.1, 0.3, TRIM, 0.75),
  wallLamp([0, 3.6, -7], '-z', WARM, 110, 18, { size: [2.2, 0.7], down: 0.7, angle: 1.1 }),
  wallLamp([0, 3.6, 7], '+z', WARM, 110, 18, { size: [2.2, 0.7], down: 0.7, angle: 1.1 }),
  downLight([0, 8.6, 0], 0xfff0dc, 80, 20, { size: [2.4, 2.4] }),

  // Warehouses: roof trim and a yard flood on the long face.
  ...band4(WAREHOUSE_A, 4.6, 0.26, TRIM, 0.65),
  ...band4(WAREHOUSE_B, 4.6, 0.26, TRIM, 0.65),
  wallLamp([-28, 3.8, -24], '+x', WARM, 120, 20, { size: [2.4, 0.8], down: 0.7 }),
  wallLamp([28, 3.8, 24], '-x', WARM, 120, 20, { size: [2.4, 0.8], down: 0.7 }),

  // Perimeter wall sconces: cold, low pools along both long walls.
  ...[-30, 0, 30].flatMap((z): LightDef[] => [
    sconce([-47, 4.2, z], '+x', COOL, 60, 16, 0.8),
    sconce([47, 4.2, z], '-x', COOL, 60, 16, 0.8),
  ]),
  ...[-22, 22].flatMap((x): LightDef[] => [
    sconce([x, 4.2, -35], '+z', COOL, 60, 16, 0.8),
    sconce([x, 4.2, 35], '-z', COOL, 60, 16, 0.8),
  ]),
];

const INLAYS: Inlay[] = [
  ...hazardRing(box(-10, 0, -7, 10, 0.02, 7), 0.8, 0.28, 0.012),
  // Painted quay lane lines.
  { min: [-46, 0.006, -1.2], max: [-12, 0.006, -0.4], color: 0xe8c24a },
  { min: [12, 0.006, 0.4], max: [46, 0.006, 1.2], color: 0xe8c24a },
];

// Distant harbour sheds, cranes and masts: render-only silhouettes.
function skyline(): SkyProp[] {
  const out: SkyProp[] = [];
  out.push(prop(-150, -8, -110, -70, 22, -40, 0x6a7f8c));
  out.push(prop(70, -8, -120, 160, 18, -50, 0x5e7482));
  out.push(prop(-170, -8, 50, -90, 16, 110, 0x64798a));
  out.push(prop(90, -8, 60, 160, 20, 120, 0x566c7c));
  out.push(prop(-62, 0, -92, -60, 36, -90, 0x7c4a3a, 0xff5a4a)); // crane mast
  out.push(prop(40, 0, 86, 42, 32, 88, 0x7c4a3a, 0xff5a4a));
  out.push(prop(-62, 34, -92, -30, 35.4, -91.2, 0x7c4a3a)); // crane boom
  out.push(prop(10, 30, 87.2, 42, 31.4, 88, 0x7c4a3a));
  return out;
}

export const HARBOR_LOOK: WorldTheme = {
  id: 'harbor',
  textures: TEXTURES,
  openSky: true,
  perimeterTop: 3.2,
  slots: {
    floor: { metalness: 0.02, normalScale: 0.62, ao: 0.6 },
    ceiling: { metalness: 0.1, normalScale: 0.5, ao: 0.5 },
    wall: { metalness: 0.12, normalScale: 0.8, ao: 0.62 },
    cover: { metalness: 0.2, normalScale: 0.75, ao: 0.66 },
    platform: { metalness: 0.4, normalScale: 1, ao: 0.85 },
    tower: { metalness: 0.22, normalScale: 0.7, ao: 0.68 },
  },
  slotFor,
  tintFor: (_i, b) => (b.tag ? TINT[b.tag] ?? null : null),
  trim: { color: TRIM, intensity: 0.8 },
  dress: {
    slot: 'cover', tint: 0xdbe5eb, bright: 1.08,
    baseboard: { h: 0.4, d: 0.08 },
    crown: { h: 0.26, d: 0.1 },
    collars: { h: 0.4, d: 0.08 },
    edges: { h: 0.14, d: 0.035 },
  },
  inlays: INLAYS,
  skyline: skyline(),
  lights: LIGHTS,
  bake: {
    ambientUp: 0xc6d6e0, ambientDown: 0x6e767a, ambient: 0.42,
    sky: { color: 0xaacbe8, intensity: 0.65 },
    ao: { radius: 2.6, strength: 0.7 },
    sunShadow: true, sunIgnorePerimeter: true, sunIgnoreCeiling: false,
    texel: 0.55,
    maxTexels: 140_000,
  },
  sun: { dir: norm([0.6, 0.35, -0.6]), color: DAWN, intensity: 2.3, mapScale: 0.9 },
  hemi: { sky: 0xc8e0f0, ground: 0x7a8084, intensity: 0.6, mapScale: 0.25 },
  fill: { dir: norm([-0.6, 0.32, 0.6]), color: 0x9fc4ef, intensity: 0.45, mapScale: 0.35 },
  env: { intensity: 0.4, mapScale: 0.55 },
  worldSaturation: 0.82,
  satCap: 0.68,
  shadowBox: 72,
  exposure: 1.04,
  fog: { color: 0xc9d6df, near: 85, far: 320 },
  background: 0x9fb6c6,
  sky: {
    mode: 'dusk', top: 0x3c6a9a, mid: 0x9aa8c2, horizon: 0xffc89a, ground: 0x6a7a86,
    sunColor: 0xffe0b8, sunSize: 0.032, sunGlow: 1.0, band: 0.25, glow: 0.45,
  },
};
