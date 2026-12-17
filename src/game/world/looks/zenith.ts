// Look for the 'zenith' arena: a high-desert spaceport at golden hour.
//
// Identity: bright warm sun on pale scorched concrete, white rocket with
// orange banding, international-orange service towers, cream corrugated
// hangars, blue-white fuel tanks, a pale control tower with cool glass. The
// crawlerway tracks, hazard bands and runway edge lights tie the huge apron
// together; the skyline is the rest of the launch range (distant pads, a
// vertical assembly hall, lightning masts, desert plain).
import {
  band4, box, defaultSlot, downLight, hazardRing, mast, mastLamp, norm, prop,
  sconce, wallLamp,
  type Face, type Inlay, type LightDef, type SkyProp, type WorldTheme,
} from '../theme-kit';
import type { MapBox } from '../../maps/kit';
import type { V3 } from '../lightmap';
import {
  R, bake, corrugationField, gratingField, panelField, type SurfaceKind,
} from '../../textures';

// ── surfaces ────────────────────────────────────────────────────────────────
const TEXTURES: WorldTheme['textures'] = {
  // Scorched apron concrete: broad 8 m pours, quiet mid-grey, heat stains.
  floor: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.0, bevel: 1.4, depth: 2, rivets: 'none', wobble: 0.8, seed: 711 }),
    {
      base: 0x8e9196, seamDark: 0.66, toneNoise: 0.05, grain: 0.025,
      rough: { base: 0.8, seam: 0.14, centre: 0.04, blotch: 0.08, grain: 0.04 },
      ao: 0.5, aoBlur: 5, seed: 712,
      stain: { color: 0x6e7076, amount: 0.28, cell: 96, bias: 0.12, rough: -0.18, seed: 713 },
    },
    8,
  ),
  // Corrugated hangar cladding: near-white so the building tints carry it.
  wall: () => bake(
    corrugationField({ size: R, ribs: 8, depth: 4, frame: 5, frameDepth: 5, wobble: 0.4, seed: 721 }),
    {
      base: 0xdedbd2, seamDark: 0.78, toneNoise: 0.03, grain: 0.012,
      rough: { base: 0.56, seam: 0.12, centre: 0, blotch: 0.06, grain: 0.03 },
      ao: 0.55, aoBlur: 4, seed: 722,
      stain: { color: 0xa9a49a, amount: 0.18, cell: 64, bias: 0.2, rough: 0.06, seed: 723 },
    },
    4,
  ),
  // Repurposed (open sky): painted crate / container / vehicle skin.
  ceiling: () => bake(
    corrugationField({ size: 512, ribs: 12, depth: 6, frame: 14, frameDepth: 8, wobble: 0.6, seed: 731 }),
    {
      base: 0xd6d3cc, seamDark: 0.74, toneNoise: 0.04, grain: 0.015,
      rough: { base: 0.55, seam: 0.1, centre: 0, blotch: 0.08, grain: 0.03 },
      ao: 0.55, aoBlur: 5, seed: 732,
      stain: { color: 0x7a6e60, amount: 0.1, cell: 40, bias: 0.22, rough: 0.15, seed: 733 },
    },
    2.6,
  ),
  // Steel grating: deck rings, service arms, mezzanine, catwalks, stairs.
  platform: () => bake(
    gratingField({ size: R, pitch: 18, bar: 2.4, cross: 54, rod: 1.7, depth: 5, frame: 5, seed: 741 }),
    {
      base: 0x9ba1a8, seamDark: 0.56, toneNoise: 0.03, grain: 0.02,
      rough: { base: 0.5, seam: 0.32, centre: 0, blotch: 0.06, grain: 0.03 },
      ao: 0.75, aoBlur: 3, seed: 742,
    },
    1.5,
  ),
  // Painted steel plate: control complex, gantry steelwork, roof sheets.
  cover: () => bake(
    panelField({ size: R, cols: 2, rows: 2, seamHalf: 1.0, bevel: 2, depth: 2.4, rivets: 'corners', rivetInset: 20, rivetR: 2, rivetH: 0.8, wobble: 0.5, seed: 751 }),
    {
      base: 0xdcd9d1, seamDark: 0.68, lineTint: 0.92, toneNoise: 0.03, grain: 0.012,
      rough: { base: 0.52, seam: 0.16, centre: 0.04, rivet: 0.05, blotch: 0.06, grain: 0.02 },
      ao: 0.62, aoBlur: 4, seed: 752,
      stain: { color: 0x9a968c, amount: 0.14, cell: 64, bias: 0.2, rough: 0.05, seed: 753 },
    },
    3,
  ),
  // Rocket / tank hull plating: fine seams, near-white so tints paint it.
  tower: () => bake(
    panelField({ size: R, cols: 1, rows: 2, seamHalf: 0.8, bevel: 1.2, depth: 1.4, rivets: 'none', wobble: 0.35, seed: 761 }),
    {
      base: 0xf0eee8, seamDark: 0.86, toneNoise: 0.02, grain: 0.008,
      rough: { base: 0.42, seam: 0.1, centre: 0.03, blotch: 0.04, grain: 0.015 },
      ao: 0.5, aoBlur: 4, seed: 762,
    },
    3,
  ),
};

// ── tags → slots ────────────────────────────────────────────────────────────
const WALL = new Set(['hangar', 'depot', 'pumphouse']);
const PLATFORM = new Set(['mezz', 'stair', 'catwalk', 'deck', 'arm']);
const SKIN = new Set([
  'container', 'crate', 'tug', 'tugcab', 'hauler', 'cab', 'ac', 'vent', 'rack',
  'canopy', 'generator', 'reel', 'wheel',
]);
const TOWER = new Set(['rocket', 'rocket-upper', 'rocket-nose', 'tank', 'mast']);
const COVER = new Set([
  'control', 'controlcab', 'annex', 'gantryleg', 'gantrybeam', 'pipe', 'clamp', 'mount',
  'antenna', 'padpole', 'depotroof', 'drum', 'roof',
]);
const FLOORLIKE = new Set(['perimeter', 'barrier', 'bunker', 'parapet']);

const slotFor = (i: number, b: MapBox, k: SurfaceKind): SurfaceKind => {
  const t = b.tag ?? '';
  if (WALL.has(t)) return 'wall';
  if (PLATFORM.has(t)) return 'platform';
  if (SKIN.has(t)) return 'ceiling';
  if (TOWER.has(t)) return 'tower';
  if (COVER.has(t)) return 'cover';
  if (FLOORLIKE.has(t)) return 'floor';
  return defaultSlot(i, b, k);
};

// Container paint: a deterministic palette picked per box.
const CONTAINERS = [0xcf5a26, 0x2f6f9e, 0x3c8a70, 0xdedbd2, 0xc9a23a];

function tintFor(_i: number, b: MapBox): number | null {
  const t = b.tag ?? '';
  const cx = (b.min.x + b.max.x) / 2;
  const cz = (b.min.z + b.max.z) / 2;
  const west = cx < 0;
  switch (t) {
    case 'perimeter': return 0xd6cfbf;
    case 'hangar': return west ? 0xe9e3d6 : 0xd6e3ea;
    case 'depot': return west ? 0xe4ddcf : 0xd9e2e6;
    case 'pumphouse': return west ? 0xe7dfd0 : 0xd4e0e6;
    case 'roof': return 0xb9b7b1;
    case 'depotroof': return 0xb4b8bc;
    case 'parapet': return 0xd6d0c2;
    case 'mezz': return 0xb4bac0;
    case 'stair': return 0xa8aeb4;
    case 'catwalk': return 0xb2b8be;
    case 'deck': return 0xb8bec4;
    case 'arm': return 0xc2c8ce;
    case 'column': return 0xc0c2c0;
    case 'vent': return 0xb4bcc2;
    case 'ac': return 0xc4cace;
    case 'rack': return 0x8e99a2;
    case 'crate': return 0xd29a4c;
    case 'container': {
      const k = Math.abs(Math.round(cx / 6) + Math.round(cz / 5) * 3 + Math.round((b.min.y + b.max.y) * 0.37));
      return CONTAINERS[k % CONTAINERS.length];
    }
    case 'tug': return 0xe6b536;
    case 'tugcab': return 0x2f5f88;
    case 'hauler': return west ? 0xdcd4c4 : 0xcdd8e0;
    case 'cab': return 0xd8542c;
    case 'wheel': return 0x25272c;
    case 'tank': return 0xe9edf0;
    case 'pipe': return 0x98a2aa;
    case 'drum': return 0xcf4a2e;
    case 'reel': return 0xb8854a;
    case 'generator': return 0x4f9a8c;
    case 'control': return 0xd8d2c6;
    case 'controlcab': return 0xeef0f2;
    case 'annex': return west ? 0xd6e0e4 : 0xcdd8e0;
    case 'antenna': return 0xd6dadd;
    case 'canopy': return 0xd85a24;
    case 'barrier': return 0xd0c9ba;
    case 'bunker': return 0xc6c0b2;
    case 'mount': return 0x7d838a;
    case 'clamp': return 0xd85a24;
    case 'rocket': return 0xf3f1ec;
    case 'rocket-upper': return 0xeae6dc;
    case 'rocket-nose': return 0xe6e2d8;
    case 'gantryleg': return 0xc84a22;
    case 'gantrybeam': return 0xd0562a;
    case 'mast': return 0xd2d6da;
    case 'padpole': return 0x8c9298;
    default: return null;
  }
}

// ── rotation helpers: author the east / west half, twin everything ──────────
const ORANGE = 0xff8a3c;
const WARM = 0xffd8a8;
const LED = 0xdcecff;
const RED = 0xff3a2a;

const ROT_FACE: Record<LightDef['face'], LightDef['face']> = {
  '+x': '-x', '-x': '+x', '+z': '-z', '-z': '+z', '+y': '+y', '-y': '-y',
};
function twin(l: LightDef): LightDef {
  return {
    ...l,
    at: [-l.at[0], l.at[1], -l.at[2]],
    face: ROT_FACE[l.face],
    spot: l.spot ? { ...l.spot, dir: [-l.spot.dir[0], l.spot.dir[1], -l.spot.dir[2]] } : undefined,
  };
}
const both = (ls: LightDef[]): LightDef[] => [...ls, ...ls.map(twin)];

// ── lights ─────────────────────────────────────────────────────────────────
const DECK_LEVELS = [5.5, 11, 16, 21, 26, 30.5] as const;

// Perimeter wall sconces: warm low pools along the whole fence (both sides,
// authored complete — not twinned).
function perimeterLights(): LightDef[] {
  const out: LightDef[] = [];
  const c = 0xffe8c8;
  for (const x of [-72, -48, -24, 0, 24, 48, 72]) {
    out.push(sconce([x, 2.6, -63], '+z', c, 45, 18, 0.8));
    out.push(sconce([x, 2.6, 63], '-z', c, 45, 18, 0.8));
  }
  for (const z of [-36, -12, 12, 36]) {
    out.push(sconce([-95, 2.6, z], '+x', c, 45, 18, 0.8));
    out.push(sconce([95, 2.6, z], '-x', c, 45, 18, 0.8));
  }
  return out;
}

// NW hangar: bay door lamps, high-bays, mezzanine under-lights, sconce, mast.
function hangarLights(): LightDef[] {
  const out: LightDef[] = [];
  out.push(wallLamp([-50, 7.5, -41], '+x', WARM, 150, 24, { size: [4.4, 0.5], down: 1.0, angle: 1.05 }));
  out.push(wallLamp([-68, 7.5, -32], '+z', WARM, 150, 24, { size: [5.0, 0.5], down: 1.0, angle: 1.05 }));
  out.push(wallLamp([-50, 3.55, -35.1], '+x', WARM, 70, 12, { size: [1.4, 0.34], down: 0.8 }));
  out.push(downLight([-74, 8.5, -40], WARM, 190, 22, { size: [1.6, 1.6], angle: 1.15 }));
  out.push(downLight([-62, 8.5, -40], WARM, 190, 22, { size: [1.6, 1.6], angle: 1.15 }));
  out.push(downLight([-54, 8.5, -40], WARM, 170, 20, { size: [1.6, 1.6], angle: 1.15 }));
  out.push(downLight([-75, 3.9, -50], WARM, 90, 14, { size: [1.2, 0.6] }));
  out.push(downLight([-63, 3.9, -50], WARM, 90, 14, { size: [1.2, 0.6] }));
  out.push(downLight([-54, 3.9, -50], WARM, 80, 13, { size: [1.2, 0.6] }));
  out.push(sconce([-81.4, 5.6, -42], '+x', WARM, 70, 12, 0.85));
  out.push({ at: [-53, 17, -34], face: '+y', size: [0.4, 0.4], color: RED, intensity: 10, range: 22, out: 0.4, radius: 0.15, kind: 'lamp', level: 1.1 });
  return out;
}

// SW fuel farm: tank bands, tank-top beacons, pump-house bands and door lamps.
function fuelLights(): LightDef[] {
  const out: LightDef[] = [];
  for (const cx of [-76, -66, -56]) {
    const t = box(cx - 3, 0, 29, cx + 3, 8, 35);
    out.push(...band4(t, 7.2, 0.3, ORANGE, 0.9));
    out.push(...band4(t, 2.7, 0.24, 0xf2c14e, 0.8));
    out.push({ at: [cx, 8, 32], face: '+y', size: [0.5, 0.5], color: RED, intensity: 0, range: 1, kind: 'lamp', level: 1.0 });
  }
  const pump = box(-66, 0, 42, -56, 3.6, 48);
  out.push(...band4(pump, 3.3, 0.22, ORANGE, 0.85));
  out.push(wallLamp([-56, 2.9, 45], '+x', WARM, 110, 16, { size: [1.8, 0.5], down: 0.7 }));
  out.push(wallLamp([-66, 2.9, 45], '-x', WARM, 110, 16, { size: [1.8, 0.5], down: 0.7 }));
  return out;
}

// N-mid-east control complex: cab + annex + base windows, door glow, canopy
// downlight, roof-edge band and mast beacon.
function controlLights(): LightDef[] {
  const out: LightDef[] = [];
  const glass = (at: V3, face: Face, w: number, h: number, level = 0.85): LightDef =>
    ({ at, face, size: [w, h], color: 0x9cc8f0, intensity: 0, range: 1, kind: 'window', level });
  // control cab glass
  out.push(glass([40, 8.2, -47], '+z', 7.6, 1.3));
  out.push(glass([40, 8.2, -55], '-z', 7.6, 1.3));
  out.push(glass([44.5, 8.2, -51], '+x', 6.6, 1.3));
  out.push(glass([35.5, 8.2, -51], '-x', 6.6, 1.3));
  // annex windows + roof edge band
  out.push(glass([35, 3.0, -38], '+z', 4.0, 0.8, 0.75));
  out.push(glass([40, 3.0, -42], '+x', 4.0, 0.8, 0.75));
  out.push(glass([32, 3.0, -46], '-z', 2.6, 0.8, 0.75));
  out.push(...band4(box(30, 0, -46, 40, 4.5, -38), 4.2, 0.2, ORANGE, 0.7));
  // base windows, lit door and entrance canopy lamp
  out.push(glass([46, 3.8, -51], '+x', 6.0, 1.0, 0.7));
  out.push(glass([34, 3.8, -51], '-x', 6.0, 1.0, 0.7));
  out.push(glass([40, 3.8, -56], '-z', 6.0, 1.0, 0.7));
  out.push({ at: [43.4, 1.8, -46], face: '+z', size: [1.8, 2.4], color: 0xffd8a0, intensity: 0, range: 1, kind: 'window', level: 0.6 });
  out.push(downLight([43, 3.3, -45.3], WARM, 90, 10, { size: [2.8, 0.9], angle: 1.1 }));
  out.push({ at: [39.5, 16, -51], face: '+y', size: [0.4, 0.4], color: RED, intensity: 12, range: 24, out: 0.4, radius: 0.15, kind: 'lamp', level: 1.1 });
  return out;
}

// W-mid staging yard: depot door lamps, interior ribbon light, roof band.
function stagingLights(): LightDef[] {
  const out: LightDef[] = [];
  out.push(wallLamp([-74, 3.45, -18.5], '+x', WARM, 80, 14, { size: [1.8, 0.32], down: 0.8 }));
  out.push(wallLamp([-81.5, 3.55, -14], '+z', WARM, 90, 15, { size: [2.6, 0.32], down: 0.8 }));
  out.push(downLight([-81, 4.1, -19], WARM, 130, 15, { size: [1.4, 0.8] }));
  out.push(...band4(box(-88, 0, -24, -74, 4.5, -14), 4.32, 0.18, ORANGE, 0.7));
  return out;
}

// East service tower: cool work lights under every deck ring, orange leg
// strips and the mast-top beacon.
function gantryLights(): LightDef[] {
  const out: LightDef[] = [];
  for (const h of DECK_LEVELS) {
    out.push(downLight([12, h - 0.4, 4], LED, 130, 17, { size: [1.0, 0.6], angle: 1.0 }));
    out.push(downLight([8, h - 0.4, 0], LED, 110, 15, { size: [1.2, 0.8], angle: 1.05 }));
  }
  for (const z of [-1.5, 1.5]) {
    out.push({ at: [13.9, 16, z], face: '+x', size: [0.14, 18], color: ORANGE, intensity: 0, range: 1, kind: 'strip', level: 0.95 });
  }
  out.push({ at: [12, 36.5, 0], face: '+y', size: [0.4, 0.4], color: RED, intensity: 14, range: 28, out: 0.4, radius: 0.2, kind: 'lamp', level: 1.2 });
  return out;
}

// Pad half (west side authored, twinned): bunker edge bands + flood poles.
function padHalfLights(): LightDef[] {
  const out: LightDef[] = [];
  out.push(...band4(box(-23.2, 0, -21.2, -18.8, 2.8, -16.8), 2.55, 0.18, ORANGE, 0.75));
  out.push(...band4(box(-23.2, 0, 16.8, -18.8, 2.8, 21.2), 2.55, 0.18, ORANGE, 0.75));
  for (const z of [-27, 27]) {
    out.push({
      at: [-27, 14.4, z], face: '+y', size: [0.62, 0.62], color: 0xeaf2ff, intensity: 520, range: 46, out: 0.7, radius: 0.45, kind: 'lamp', level: 1.15,
      spot: { dir: [0, -1, 0], angle: 1.0, penumbra: 0.6 },
    });
  }
  return out;
}

// Rocket paint bands (self-symmetric, not twinned).
function rocketBands(): LightDef[] {
  return [
    ...band4(box(-4.5, 1.4, -4.5, 4.5, 11, 4.5), 10.3, 0.45, ORANGE, 1.0),
    ...band4(box(-3.6, 11, -3.6, 3.6, 16, 3.6), 11.8, 0.4, ORANGE, 0.95),
    ...band4(box(-2.7, 16, -2.7, 2.7, 21, 2.7), 16.8, 0.4, ORANGE, 0.95),
    ...band4(box(-1.8, 21, -1.8, 1.8, 26, 1.8), 21.8, 0.35, ORANGE, 0.95),
    ...band4(box(-0.9, 26, -0.9, 0.9, 30.5, 0.9), 29.9, 0.5, 0xe04a2a, 1.1),
  ];
}

// Free-standing perimeter flood masts outside the arena walls (authored four,
// twinned to eight).
const FREE_MASTS: ReadonlyArray<{ at: V3; face: Face }> = [
  { at: [-97, 19, -40], face: '+x' },
  { at: [-97, 19, 12], face: '+x' },
  { at: [30, 20, -65], face: '+z' },
  { at: [-60, 20, 65], face: '-z' },
];
const ALL_MASTS: ReadonlyArray<{ at: V3; face: Face }> = [
  ...FREE_MASTS,
  ...FREE_MASTS.map((m) => ({ at: [-m.at[0], m.at[1], -m.at[2]] as V3, face: ROT_FACE[m.face] })),
];
const freeMastLights = (): LightDef[] =>
  ALL_MASTS.map(({ at, face }) =>
    mastLamp(at, face, 0xffe6c8, 900, 52, { size: [1.8, 0.9], down: 1.05, angle: 0.62, radius: 0.6, out: 0.8 }));

const LIGHTS: LightDef[] = [
  ...perimeterLights(),
  ...rocketBands(),
  ...freeMastLights(),
  ...both([
    ...hangarLights(),
    ...fuelLights(),
    ...controlLights(),
    ...stagingLights(),
    ...gantryLights(),
    ...padHalfLights(),
  ]),
];

// ── floor paint ─────────────────────────────────────────────────────────────
function paint(): Inlay[] {
  const P = (x0: number, z0: number, x1: number, z1: number, color: number, y = 0.006, extra: Partial<Inlay> = {}): Inlay => ({
    min: [Math.min(x0, x1), y, Math.min(z0, z1)],
    max: [Math.max(x0, x1), y, Math.max(z0, z1)],
    color, ...extra,
  });
  const rotI = (l: Inlay): Inlay => ({ ...l, min: [-l.max[0], l.min[1], -l.max[2]], max: [-l.min[0], l.max[1], -l.min[2]] });
  const self: Inlay[] = [];
  const half: Inlay[] = [];

  // central pad apron + hazard border + inner guide square
  self.push(P(-22, -22, 22, 22, 0x9a9b98, 0.004));
  self.push(...hazardRing(box(-21, 0, -21, 21, 0.02, 21), 0.4, 0.4, 0.012));
  self.push(P(-15, -15, 15, -14.7, 0xe6dfcc, 0.01), P(-15, 14.7, 15, 15, 0xe6dfcc, 0.01));
  self.push(P(-15, -15, -14.7, 15, 0xe6dfcc, 0.01), P(14.7, -15, 15, 15, 0xe6dfcc, 0.01));
  // crawlerway: twin dark track beds along x, four rail strips, ties outside the pad
  self.push(P(-96, -4.3, 96, -2.7, 0x5e6268, 0.01), P(-96, 2.7, 96, 4.3, 0x5e6268, 0.01));
  for (const [a, b] of [[-4.2, -4.0], [-3.0, -2.8], [2.8, 3.0], [4.0, 4.2]] as const) {
    self.push(P(-96, a, 96, b, 0xaeb4ba, 0.014));
  }
  for (const side of [-1, 1]) {
    for (let x = -90; x <= 90; x += 6) {
      if (Math.abs(x) < 24) continue;
      self.push(P(x - 0.3, side < 0 ? -4.3 : 2.7, x + 0.3, side < 0 ? -2.7 : 4.3, 0x8a8f94, 0.018));
    }
  }
  // centre lane dashes between the tracks (clear of the pad)
  for (let x = -90; x + 2.4 <= 90; x += 4.2) {
    if (x > -24 && x < 24) continue;
    self.push(P(x, -0.16, x + 2.4, 0.16, 0xe8e2d2, 0.014));
  }
  // runway edge lights (emissive) along both crawlerway edges
  for (let x = -88; x <= 88; x += 11) {
    if (Math.abs(x) < 24) continue;
    for (const z of [-5.2, 5.2]) {
      self.push(P(x - 0.18, z - 0.18, x + 0.18, z + 0.18, 0xfff0c0, 0.022, { glow: 1.2 }));
    }
  }

  // NW hangar apron + bay threshold stripes
  half.push(P(-50, -50, -36, -32, 0xa6a49c, 0.004));
  half.push(P(-82, -32, -58, -22, 0xa6a49c, 0.004));
  half.push(P(-50, -45, -48.6, -37, 0xd8b23a, 0.012, { hazard: true }));
  half.push(P(-73, -32, -64, -30.8, 0xd8b23a, 0.012, { hazard: true }));

  // SW fuel farm: containment slab, yellow border, tank hazard rings
  half.push(P(-84, 24, -50, 52, 0x8c8a84, 0.004));
  half.push(P(-83.7, 24.3, -50.3, 24.7, 0xe0b83a, 0.01), P(-83.7, 51.3, -50.3, 51.7, 0xe0b83a, 0.01));
  half.push(P(-83.7, 24.7, -83.3, 51.3, 0xe0b83a, 0.01), P(-50.7, 24.7, -50.3, 51.3, 0xe0b83a, 0.01));
  for (const cx of [-76, -66, -56]) half.push(...hazardRing(box(cx - 3, 0, 29, cx + 3, 0.02, 35), 0.5, 0.25, 0.014));

  // N-mid-east control plaza, entrance apron, stair threshold
  half.push(P(26, -60, 50, -34, 0xa39f96, 0.004));
  half.push(P(41, -46, 45, -44.6, 0xd8b23a, 0.012, { hazard: true }));
  half.push(P(21.4, -44, 23.8, -41.5, 0xd8b23a, 0.012, { hazard: true }));

  // W-mid staging yard: slab, parking bays, container pads, edge line
  half.push(P(-90, -26, -52, 18, 0x8a8883, 0.004));
  for (const x of [-88, -82, -76, -70, -56]) half.push(P(x, 8, x + 0.22, 16, 0xe2ddd0, 0.01));
  half.push(P(-88, 15.8, -55.78, 16.02, 0xe2ddd0, 0.01));
  half.push(P(-83, 1.8, -73, 6.2, 0x9b9992, 0.006));
  half.push(P(-68.2, 3.2, -63.8, 12.8, 0x9b9992, 0.006));
  half.push(P(-90, 17.4, -52, 17.7, 0xe8c24a, 0.008));

  return [...self, ...half, ...half.map(rotI)];
}

// ── skyline: the rest of the launch range beyond the fence ──────────────────
function skyline(): SkyProp[] {
  const out: SkyProp[] = [];
  const FAR = 470;
  const SAND = 0xa08c6a;
  // desert floor around the arena (just below y = 0, outside the bounds)
  out.push(prop(-FAR, -0.4, -FAR, FAR, -0.12, -64, SAND));
  out.push(prop(-FAR, -0.4, 64, FAR, -0.12, FAR, SAND));
  out.push(prop(-FAR, -0.4, -64, -96, -0.12, 64, SAND));
  out.push(prop(96, -0.4, -64, FAR, -0.12, 64, SAND));
  // perimeter service road ring + crawlerway extensions toward the pads
  const ROAD = 0x7f7a72;
  out.push(prop(-FAR, -0.3, -71, FAR, -0.08, -65, ROAD));
  out.push(prop(-FAR, -0.3, 65, FAR, -0.08, 71, ROAD));
  out.push(prop(-103, -0.3, -65, -97, -0.08, 65, ROAD));
  out.push(prop(97, -0.3, -65, 103, -0.08, 65, ROAD));
  out.push(prop(-FAR, -0.3, -4.6, -96, -0.09, 4.6, 0x8b8d90));
  out.push(prop(96, -0.3, -4.6, FAR, -0.09, 4.6, 0x8b8d90));
  // east distant pad: mount, rocket, service tower with crane arm, lightning mast
  out.push(prop(200, 0, -38, 208, 22, -30, 0x9a9a96));
  out.push(prop(200.5, 22, -37.5, 207.5, 58, -30.5, 0xd8d5ce));
  out.push(prop(201.5, 58, -36.5, 206.5, 74, -31.5, 0xc9c5bc));
  out.push(prop(203, 74, -35, 205, 86, -33, 0xd8502a, 0xff3020));
  out.push(prop(212, 0, -40, 218, 96, -34, 0x8a4a34, 0xff3020));
  out.push(prop(208, 86, -48, 218, 88.4, -26, 0x8a4a34));
  out.push(prop(232, 0, -52, 236, 60, -48, 0x6a6e74, 0xff3020));
  // west vertical assembly hall: slab block with door bays, roof cap, low annex
  out.push(prop(-290, 0, -150, -215, 108, -88, 0x8f897d));
  out.push(prop(-290, 108, -150, -215, 112, -88, 0x6f6a62));
  for (let k = 0; k < 4; k++) out.push(prop(-275 + k * 16, 0, -150.6, -265 + k * 16, 84, -150, 0x6c6860));
  out.push(prop(-270, 0, -88, -220, 26, -64, 0x827d72));
  out.push(prop(-244, 0, -95, -240, 74, -91, 0x6a6e74, 0xff3020));
  // distant hangars (north-west and north-east) and tank farm (south-west)
  out.push(prop(-150, 0, -210, -90, 24, -165, 0x7d786e));
  out.push(prop(-152, 24, -212, -88, 26.4, -163, 0x625e57));
  out.push(prop(120, 0, -200, 175, 20, -160, 0x7a756b));
  out.push(prop(118, 20, -202, 177, 22, -158, 0x605c55));
  for (const [x, z] of [[-190, 130], [-170, 130], [-150, 130]] as const) {
    out.push(prop(x - 8, 0, z - 8, x + 8, 26, z + 8, 0xb8bcc0));
    out.push(prop(x - 9, 24, z - 9, x + 9, 28, z + 9, 0x9aa0a6));
  }
  // water tower (south) and lightning masts around the range
  out.push(prop(60, 0, 190, 64, 44, 194, 0x6a6e74));
  out.push(prop(46, 44, 176, 78, 58, 208, 0x9aa0a6, 0xff3020));
  for (const [x, z] of [[-170, -130], [170, -130], [-170, 150], [170, 150], [0, -230], [0, 205]] as const) {
    out.push(prop(x - 0.7, 0, z - 0.7, x + 0.7, 66, z + 0.7, 0x555a60, 0xff3a2a));
  }
  // free flood masts + poles beside the perimeter
  for (const { at, face } of ALL_MASTS) {
    out.push({ ...mast(at, face), color: 0x4a5058 });
  }
  return out;
}

export const ZENITH_LOOK: WorldTheme = {
  id: 'zenith',
  textures: TEXTURES,
  openSky: true,
  perimeterTop: 3.2,
  slots: {
    floor: { metalness: 0.04, normalScale: 0.62, ao: 0.62 },
    wall: { metalness: 0.14, normalScale: 0.8, ao: 0.6 },
    ceiling: { metalness: 0.15, normalScale: 0.9, ao: 0.68 },
    platform: { metalness: 0.42, normalScale: 0.95, ao: 0.82 },
    cover: { metalness: 0.24, normalScale: 0.75, ao: 0.68 },
    tower: { metalness: 0.18, normalScale: 0.55, ao: 0.55 },
  },
  slotFor,
  tintFor,
  trim: { color: ORANGE, intensity: 0.6 },
  dress: {
    slot: 'cover', tint: 0xd8d4cc, bright: 1.06,
    baseboard: { h: 0.35, d: 0.08 },
    crown: { h: 0.28, d: 0.1 },
    pilasters: { spacing: 8, w: 0.45, d: 0.12 },
    collars: { h: 0.35, d: 0.08 },
    edges: { h: 0.12, d: 0.03 },
  },
  inlays: paint(),
  skyline: skyline(),
  lights: LIGHTS,
  bake: {
    ambientUp: 0xcbd8e8, ambientDown: 0x9a8f80, ambient: 0.5,
    sky: { color: 0xb8d0f0, intensity: 0.85 },
    ao: { radius: 2.8, strength: 0.7 },
    sunShadow: true, sunIgnorePerimeter: true, sunIgnoreCeiling: false,
    texel: 0.8,
    maxTexels: 260_000,
  },
  sun: { dir: norm([0.45, 0.72, 0.38]), color: 0xfff0d8, intensity: 3.0, mapScale: 1.0 },
  hemi: { sky: 0xb8d0f0, ground: 0xa08a70, intensity: 0.62, mapScale: 0.22 },
  fill: { dir: norm([-0.55, 0.3, -0.5]), color: 0x9ab8e0, intensity: 0.42, mapScale: 0.32 },
  env: { intensity: 0.42, mapScale: 0.55 },
  worldSaturation: 0.88,
  satCap: 0.7,
  shadowBox: 88,
  exposure: 1.04,
  fog: { color: 0xd8d2c0, near: 120, far: 460 },
  background: 0xa8c0d8,
  sky: {
    mode: 'dusk', top: 0x1e5fa8, mid: 0x6fa8d8, horizon: 0xf3dcb8, ground: 0xb8a88a,
    sunColor: 0xfff0d0, sunSize: 0.028, sunGlow: 0.8, band: 0.12, glow: 0.35,
  },
};
