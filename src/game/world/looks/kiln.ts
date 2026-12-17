// Look for the 'kiln' arena: a brickworks at dusk.
//
// Identity: terracotta kiln and chimney, warm-glow furnace bands, pale drying
// shed cladding, steel gantries and brick stacks over a dark ash yard. The sun
// sits low and orange, the fill is cool violet; the furnace glow is the one
// saturated light on the map.
import {
  band4, box, defaultSlot, downLight, hazardRing, norm, prop, sconce, wallLamp,
  type Inlay, type LightDef, type SkyProp, type WorldTheme,
} from '../theme-kit';
import { R, bake, gratingField, panel, panelField, unusedCeiling, type SurfaceKind } from '../../textures';
import type { MapBox } from '../../maps/kit';

const TEXTURES: WorldTheme['textures'] = {
  // Ash-dusted yard concrete: dark, quiet, soft joints.
  floor: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 0.9, bevel: 1.4, depth: 2, rivets: 'none', wobble: 0.8, seed: 611 }),
    {
      base: 0x766e68, seamDark: 0.7, toneNoise: 0.05, grain: 0.03,
      rough: { base: 0.85, seam: 0.14, centre: 0.03, blotch: 0.08, grain: 0.04 },
      ao: 0.5, aoBlur: 5, seed: 612,
      stain: { color: 0x574e48, amount: 0.3, cell: 96, bias: 0.14, rough: -0.15, seed: 613 },
    },
    7,
  ),
  // Brick courses: small staggered stretcher bond, near-white so tints paint it.
  wall: () => bake(
    panelField({ size: R, cols: 4, rows: 8, seamHalf: 1.1, bevel: 1.8, depth: 2.4, rivets: 'none', wobble: 0.5, seed: 621 }),
    {
      base: 0xc8beb2, seamDark: 0.72, toneNoise: 0.04, grain: 0.02,
      rough: { base: 0.78, seam: 0.14, centre: 0.03, blotch: 0.06, grain: 0.03 },
      ao: 0.62, aoBlur: 4, seed: 622,
      stain: { color: 0x8a7468, amount: 0.22, cell: 64, bias: 0.2, rough: 0.04, seed: 623 },
    },
    5,
  ),
  ceiling: unusedCeiling,
  // Steel grating for the gantry and stairs.
  platform: () => bake(
    gratingField({ size: R, pitch: 18, bar: 2.6, cross: 56, rod: 1.8, depth: 5, frame: 5, seed: 631 }),
    {
      base: 0x8e9096, seamDark: 0.55, toneNoise: 0.03, grain: 0.02,
      rough: { base: 0.52, seam: 0.28, centre: 0, blotch: 0.06, grain: 0.03 },
      ao: 0.75, aoBlur: 3, seed: 632,
    },
    1.5,
  ),
  // Stacked brick and crates: rough, near-white for the tint.
  cover: () => panel(0xc2b8ac, 3, {
    cols: 2, rows: 4, seamHalf: 1.2, bevel: 2, depth: 2, rivets: 'none',
    rough: 0.8, tone: 0.04, grain: 0.02, seed: 641,
  }),
  // Kiln shell / chimney: darker fired brick.
  tower: () => bake(
    panelField({ size: R, cols: 4, rows: 8, seamHalf: 1.4, bevel: 2.2, depth: 2.8, rivets: 'none', wobble: 0.4, seed: 651 }),
    {
      base: 0xa89a8c, seamDark: 0.64, toneNoise: 0.04, grain: 0.02,
      rough: { base: 0.72, seam: 0.16, centre: 0.03, blotch: 0.07, grain: 0.03 },
      ao: 0.7, aoBlur: 4, seed: 652,
      stain: { color: 0x5e4a40, amount: 0.25, cell: 48, bias: 0.24, rough: 0.06, seed: 653 },
    },
    4,
  ),
};

const PLATFORM = new Set(['gantry', 'stair']);
const TOWER = new Set(['kilnstack', 'chimney', 'vent', 'crown']);
const COVER = new Set(['stack', 'crate', 'wall', 'column']);

const TINT: Record<string, number> = {
  kiln: 0xb5563a, kilnstack: 0x9e4a32, chimney: 0x7c3a28, crown: 0xb46044,
  shed: 0xbcae96, gantry: 0x9aa4ac, stair: 0x8a949c,
  stack: 0xc06a48, crate: 0xb08a5a, wall: 0xa65b42, column: 0x6f7880, vent: 0x8a8f94,
};

const slotFor = (i: number, b: MapBox, k: SurfaceKind): SurfaceKind => {
  const t = b.tag ?? '';
  if (t === 'kiln') return 'wall';
  if (TOWER.has(t)) return 'tower';
  if (PLATFORM.has(t)) return 'platform';
  if (COVER.has(t)) return 'cover';
  return defaultSlot(i, b, k);
};

const GLOW = 0xff8a3c;
const LAMP = 0xffd8a8;
const EMBER = 0xffb050;

const KILN_BODY = box(-4.5, 0, -4.5, 4.5, 5, 4.5);
const STACK_BOX = box(-2.5, 5, -2.5, 2.5, 11, 2.5);
const SHED_A = box(14, 0, 10, 26, 4.5, 20);
const SHED_B = box(-26, 0, -20, -14, 4.5, -10);

const LIGHTS: LightDef[] = [
  // Furnace mouth: glowing bands around the base and the stack shoulder.
  ...band4(KILN_BODY, 1.2, 0.55, GLOW, 0.95),
  ...band4(KILN_BODY, 4.5, 0.3, EMBER, 0.8),
  ...band4(STACK_BOX, 9.8, 0.22, EMBER, 0.7),
  downLight([0, 4.8, 0], 0xffd0a0, 90, 18, { size: [2.4, 2.4] }),

  // Drying sheds: roof trim and a yard lamp.
  ...band4(SHED_A, 4.1, 0.24, GLOW, 0.6),
  ...band4(SHED_B, 4.1, 0.24, GLOW, 0.6),
  wallLamp([14, 3.6, 15], '-x', LAMP, 110, 18, { size: [2.2, 0.7], down: 0.7 }),
  wallLamp([-14, 3.6, -15], '+x', LAMP, 110, 18, { size: [2.2, 0.7], down: 0.7 }),

  // Perimeter wall sconces along the long walls.
  ...[-20, 0, 20].flatMap((z): LightDef[] => [
    sconce([-29, 3.8, z], '+x', 0xffc890, 60, 16, 0.8),
    sconce([29, 3.8, z], '-x', 0xffc890, 60, 16, 0.8),
  ]),
];

const INLAYS: Inlay[] = [
  ...hazardRing(box(-4.5, 0, -4.5, 4.5, 0.02, 4.5), 0.8, 0.26, 0.012),
  { min: [-28, 0.006, -1.0], max: [-8, 0.006, -0.3], color: 0xd8a24a },
  { min: [8, 0.006, 0.3], max: [28, 0.006, 1.0], color: 0xd8a24a },
];

// Distant brickworks chimneys and sheds: render-only silhouettes.
function skyline(): SkyProp[] {
  const out: SkyProp[] = [];
  out.push(prop(-130, -8, -90, -60, 18, -40, 0x6a5a52, 0xff5a4a));
  out.push(prop(60, -8, -100, 140, 16, -50, 0x5e504a, 0xff5a4a));
  out.push(prop(-140, -6, 40, -80, 14, 90, 0x645650));
  out.push(prop(80, -6, 44, 140, 15, 96, 0x574a44));
  out.push(prop(-92, 0, -66, -89, 44, -63, 0x7a4a38, 0xff5a4a)); // tall chimney
  out.push(prop(66, 0, 64, 69, 38, 67, 0x7a4a38, 0xff5a4a));
  return out;
}

export const KILN_LOOK: WorldTheme = {
  id: 'kiln',
  textures: TEXTURES,
  openSky: true,
  perimeterTop: 3.2,
  slots: {
    floor: { metalness: 0, normalScale: 0.6, ao: 0.62 },
    ceiling: { metalness: 0.1, normalScale: 0.5, ao: 0.5 },
    wall: { metalness: 0.02, normalScale: 0.8, ao: 0.66 },
    cover: { metalness: 0.04, normalScale: 0.7, ao: 0.7 },
    platform: { metalness: 0.35, normalScale: 0.85, ao: 0.8 },
    tower: { metalness: 0.04, normalScale: 0.85, ao: 0.72 },
  },
  slotFor,
  tintFor: (_i, b) => (b.tag ? TINT[b.tag] ?? null : null),
  trim: { color: 0xff9a5c, intensity: 0.8 },
  dress: {
    slot: 'cover', tint: 0xe2d8cc, bright: 1.08,
    baseboard: { h: 0.4, d: 0.08 },
    crown: { h: 0.26, d: 0.1 },
    collars: { h: 0.4, d: 0.08 },
    edges: { h: 0.14, d: 0.035 },
  },
  inlays: INLAYS,
  skyline: skyline(),
  lights: LIGHTS,
  bake: {
    ambientUp: 0xc4b4b8, ambientDown: 0x72645e, ambient: 0.42,
    sky: { color: 0xa8aad0, intensity: 0.6 },
    ao: { radius: 2.4, strength: 0.72 },
    sunShadow: true, sunIgnorePerimeter: true, sunIgnoreCeiling: false,
    texel: 0.5,
    maxTexels: 120_000,
  },
  sun: { dir: norm([0.78, 0.36, -0.42]), color: 0xffb478, intensity: 2.5, mapScale: 0.95 },
  hemi: { sky: 0xa89cc0, ground: 0x6a5248, intensity: 0.6, mapScale: 0.22 },
  fill: { dir: norm([-0.68, 0.4, 0.46]), color: 0x948cd0, intensity: 0.45, mapScale: 0.35 },
  env: { intensity: 0.4, mapScale: 0.55 },
  worldSaturation: 0.86,
  satCap: 0.7,
  shadowBox: 62,
  exposure: 1.05,
  fog: { color: 0xc08a6a, near: 60, far: 260 },
  background: 0x6a4a40,
  sky: {
    mode: 'dusk', top: 0x343a66, mid: 0xb86a48, horizon: 0xffa662, ground: 0x5e4236,
    sunColor: 0xffd8a8, sunSize: 0.04, sunGlow: 1.2, band: 0.42, glow: 0.55,
  },
};
