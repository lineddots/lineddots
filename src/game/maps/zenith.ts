import type { ArenaMap } from '../arena-map-data';
import type { Vec3 } from '../types';
import { B, C, shell, slab, spawnAt, steps, sym, symPoints, type MapBox } from './kit';

// "Zenith" — a vast desert spaceport at golden hour, 192 × 128 m, open sky
// (cap 42 m). The largest arena in the game and 180° rotationally symmetric
// about the rocket on the central pad.
//
//   Tiers   0 apron · 1.4–3.6 crates, haulers, pump house · 4.5–5.5 depot /
//           annex roofs, gantry access deck · 6–10 hangar mezz, hangar roof,
//           control tower, tank tops · 11–30.5 gantry decks, rocket stages,
//           service tower crown (apex).
//   Centre  Pad Rocket "Zenith" on a 1.4 m mount, ringed by twin service
//           towers (decks 5.5 / 11 / 16 / 21 / 26 / 30.5, service arms to each
//           stage top). Four flood poles at the pad diagonals.
//   Zones   NW hangar (roof 9, mezz 4.4) ↔ SE twin · SW fuel farm (tanks 8,
//           pump house 3.6) ↔ NE twin · N-mid-east control complex (annex roof
//           4.5, tower roof 10) ↔ S-mid-west twin · W-mid cargo staging yard
//           (depot roof 4.5, container stacks) ↔ E-mid twin.
//   Lanes   twin crawlerway tracks along x, the pad ring, and four apron
//           corridors between the zones.
const HX = 96;
const HZ = 64;
const CAP = 42;
const T = 0.6; // wall thickness
const ROCKET_TOP = 30.5;

// An opening in a wall: [from, to] along the wall, [sill, head] in y.
type Hole = [number, number, number, number];

// Wall running along z (x span x0…x1), cut by openings along z.
function wallZ(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, holes: Hole[], tag: string): MapBox[] {
  const out: MapBox[] = [];
  let at = z0;
  for (const [a, b, sill, head] of [...holes].sort((p, q) => p[0] - q[0])) {
    if (a > at) out.push(B(x0, y0, at, x1, y1, a, tag));
    if (sill > y0) out.push(B(x0, y0, a, x1, sill, b, tag));
    if (head < y1) out.push(B(x0, head, a, x1, y1, b, tag));
    at = b;
  }
  if (z1 > at) out.push(B(x0, y0, at, x1, y1, z1, tag));
  return out;
}

// Wall running along x (z span z0…z1), cut by openings along x.
function wallX(z0: number, z1: number, x0: number, x1: number, y0: number, y1: number, holes: Hole[], tag: string): MapBox[] {
  const out: MapBox[] = [];
  let at = x0;
  for (const [a, b, sill, head] of [...holes].sort((p, q) => p[0] - q[0])) {
    if (a > at) out.push(B(at, y0, z0, a, y1, z1, tag));
    if (sill > y0) out.push(B(a, y0, z0, b, sill, z1, tag));
    if (head < y1) out.push(B(a, head, z0, b, y1, z1, tag));
    at = b;
  }
  if (x1 > at) out.push(B(at, y0, z0, x1, y1, z1, tag));
  return out;
}

// Box in a vehicle's local frame: l along its length, w across it.
function vbox(x: number, z: number, alongX: boolean, l0: number, l1: number, w0: number, w1: number, y0: number, y1: number, tag: string): MapBox {
  return alongX ? B(x + l0, y0, z + w0, x + l1, y1, z + w1, tag) : B(x + w0, y0, z + l0, x + w1, y1, z + l1, tag);
}

// Low airport tug (h 1.9 m).
function tug(x: number, z: number, alongX: boolean): MapBox[] {
  return [
    vbox(x, z, alongX, -3.2, 0.4, -1.3, 1.3, 0, 1.0, 'tug'),
    vbox(x, z, alongX, -2.4, 0.2, -1.05, 1.05, 1.0, 1.9, 'tugcab'),
    vbox(x, z, alongX, 0.4, 3.0, -0.5, 0.5, 0, 0.5, 'tug'),
    ...[-2.2, 1.8].flatMap((l) => [
      vbox(x, z, alongX, l - 0.45, l + 0.45, -1.5, -1.3, 0, 0.8, 'wheel'),
      vbox(x, z, alongX, l - 0.45, l + 0.45, 1.3, 1.5, 0, 0.8, 'wheel'),
    ]),
  ];
}

// Cargo hauler: 8 m box truck (cargo 3.0 m, cab 2.2 m, 7.6 m long).
function hauler(x: number, z: number, alongX: boolean): MapBox[] {
  return [
    vbox(x, z, alongX, -4.0, 1.0, -1.4, 1.4, 0, 3.0, 'hauler'),
    vbox(x, z, alongX, 1.0, 3.6, -1.25, 1.25, 0, 2.2, 'cab'),
    ...[-3.0, 2.4].flatMap((l) => [
      vbox(x, z, alongX, l - 0.45, l + 0.45, -1.58, -1.4, 0, 0.9, 'wheel'),
      vbox(x, z, alongX, l - 0.45, l + 0.45, 1.4, 1.58, 0, 0.9, 'wheel'),
    ]),
  ];
}

// Shipping container, 8 × 3 × 2.7 m (stacked tiers use y0 = 2.7…).
function container(x: number, z: number, alongX: boolean, y0: number): MapBox {
  return alongX ? C(x, z, 8, 3, y0, y0 + 2.7, 'container') : C(x, z, 3, 8, y0, y0 + 2.7, 'container');
}

// ── NW hangar (twin SE): walls 8.5, roof 9, mezz 4.4 ───────────────────────
const HX0 = -82;
const HX1 = -50;
const HZ0 = -54;
const HZ1 = -32;
const WH = 8.5; // wall top = roof underside
const ROOF = 9.0;
const HMEZZ = 4.4;

function hangar(): MapBox[] {
  const out: MapBox[] = [];
  const w = 'hangar';
  // perimeter walls (east/west full depth; north/south between them)
  out.push(...wallZ(HX1 - T, HX1, HZ0, HZ1, 0, WH, [[-45, -37, 0, 6.6], [-36.4, -33.8, 0, 3.2]], w));
  out.push(...wallZ(HX0, HX0 + T, HZ0, HZ1, 0, WH, [[-48, -44, 5.0, 6.8], [-40, -36, 5.0, 6.8]], w));
  out.push(...wallX(HZ1 - T, HZ1, HX0 + T, HX1 - T, 0, WH, [[-73, -64, 0, 6.6], [-60, -54, 4.6, 6.4]], w));
  out.push(...wallX(HZ0, HZ0 + T, HX0 + T, HX1 - T, 0, WH, [[-78, -72, 5.0, 6.8], [-60, -54, 5.0, 6.8]], w));
  // roof slabs with a stairwell hole over x -66…-58, z -53.4…-50.6
  out.push(slab(HX0, HZ0, -66, HZ1, ROOF, 'roof', 0.5));
  out.push(slab(-58, HZ0, HX1, HZ1, ROOF, 'roof', 0.5));
  out.push(slab(-66, HZ0, -58, -53.4, ROOF, 'roof', 0.5));
  out.push(slab(-66, -50.6, -58, HZ1, ROOF, 'roof', 0.5));
  // mezzanine along the north wall + front columns
  out.push(slab(HX0 + T, HZ0 + T, HX1 - T, -46, HMEZZ, 'mezz', 0.5));
  for (const x of [-70, -62, -54]) out.push(C(x, -46.3, 0.6, 0.6, 0, HMEZZ - 0.5, 'column'));
  // ground → mezz jump-stairs (rise toward -z, land at z = -46)
  out.push(...steps('-z', -46, -38, -78.5, -76, 0, HMEZZ, { tag: 'stair' }));
  // mezz → roof jump-stairs through the roof hole (land on the east roof)
  out.push(...steps('+x', -66, -58, -53.2, -51, HMEZZ, ROOF, { tag: 'stair' }));
  // roof dressing: vents, AC units, crates, antenna, parapets
  out.push(C(-76, -36, 2.4, 2.4, ROOF, ROOF + 1.8, 'vent'));
  out.push(C(-60, -35, 2.0, 2.0, ROOF, ROOF + 1.4, 'vent'));
  out.push(C(-54, -49, 2.8, 2.0, ROOF, ROOF + 1.0, 'ac'));
  out.push(C(-76, -44, 2.2, 1.8, ROOF, ROOF + 0.8, 'ac'));
  out.push(C(-70, -38, 2.2, 2.2, ROOF, ROOF + 1.4, 'crate'));
  out.push(C(-66, -45, 1.8, 1.8, ROOF, ROOF + 1.2, 'crate'));
  out.push(C(-53, -34, 0.5, 0.5, ROOF, ROOF + 8, 'mast'));
  out.push(B(HX0, ROOF, HZ1 - 0.35, HX1, ROOF + 0.45, HZ1, 'parapet'));
  out.push(B(HX0, ROOF, HZ0, HX1, ROOF + 0.45, HZ0 + 0.35, 'parapet'));
  out.push(B(HX0, ROOF, HZ0 + 0.35, HX0 + 0.35, ROOF + 0.45, HZ1 - 0.35, 'parapet'));
  out.push(B(HX1 - 0.35, ROOF, HZ0 + 0.35, HX1, ROOF + 0.45, HZ1 - 0.35, 'parapet'));
  // hangar floor contents: tug, crate stack, low crate, racks
  out.push(...tug(-70, -39, true));
  out.push(C(-60, -42, 2.4, 2.4, 0, 2.0, 'crate'));
  out.push(C(-60, -42, 1.6, 1.6, 2.0, 3.4, 'crate'));
  out.push(C(-56, -42.5, 2.0, 3.0, 0, 1.4, 'crate'));
  out.push(B(-79, 0, -35.5, -75, 2.2, -33.2, 'rack'));
  out.push(B(-64, 0, -35.5, -60, 2.2, -33.2, 'rack'));
  return out;
}

// ── SW fuel farm (twin NE): tanks 8 m, pump house 3.6, pipe runs ───────────
function fuelFarm(): MapBox[] {
  const out: MapBox[] = [];
  const TZ = 32; // tank row centre
  for (const cx of [-76, -66, -56]) {
    out.push(C(cx, TZ, 6, 6, 0, 8, 'tank'));
    out.push(C(cx + 2, TZ - 1, 0.9, 0.9, 8, 8.7, 'vent'));
  }
  // catwalks linking the tank tops
  out.push(slab(-73, 30.5, -69, 33.5, 8, 'catwalk', 0.3));
  out.push(slab(-63, 30.5, -59, 33.5, 8, 'catwalk', 0.3));
  // access stairs up to the west tank
  out.push(...steps('+z', 19, 29, -75.25, -72.75, 0, 8, { tag: 'stair' }));
  // pump house (roof 3.6) + crate step + roof kit
  out.push(B(-66, 0, 42, -56, 3.6, 48, 'pumphouse'));
  out.push(C(-59, 41, 2.0, 2.0, 0, 1.4, 'crate'));
  out.push(C(-64, 45, 1.2, 1.2, 3.6, 4.6, 'vent'));
  out.push(C(-58.5, 46.5, 1.6, 1.2, 3.6, 4.4, 'ac'));
  // pipe runs: tanks → pump, pump → control annex
  out.push(B(-72, 0, 36.5, -57, 1.1, 37.3, 'pipe'));
  out.push(B(-72, 0, 39, -60, 0.9, 39.7, 'pipe'));
  out.push(B(-56, 0, 44.4, -40, 1.0, 45.1, 'pipe'));
  // drums and a crate in the yard
  out.push(C(-80, 40, 2.2, 2.2, 0, 1.5, 'crate'));
  out.push(C(-80, 43.5, 1.4, 1.4, 0, 1.2, 'drum'));
  out.push(C(-79.4, 45.2, 1.2, 1.2, 0, 1.1, 'drum'));
  out.push(C(-49.5, 41, 2.2, 2.2, 0, 1.6, 'crate'));
  return out;
}

// ── W-mid cargo staging yard (twin E-mid) ───────────────────────────────────
const DX0 = -88;
const DX1 = -74;
const DZ0 = -24;
const DZ1 = -14;
const DWH = 4.1; // depot wall top = roof underside
const DROOF = 4.5;

function stagingYard(): MapBox[] {
  const out: MapBox[] = [];
  const d = 'depot';
  const t = 0.5;
  // depot walls: door + bay + windows
  out.push(...wallZ(DX1 - t, DX1, DZ0, DZ1, 0, DWH, [[-23, -21.5, 2.0, 3.2], [-20, -17, 0, 3.0]], d));
  out.push(...wallZ(DX0, DX0 + t, DZ0, DZ1, 0, DWH, [], d));
  out.push(...wallX(DZ1 - t, DZ1, DX0 + t, DX1 - t, 0, DWH, [[-84, -79, 0, 3.2], [-77.5, -75.5, 1.6, 2.8]], d));
  out.push(...wallX(DZ0, DZ0 + t, DX0 + t, DX1 - t, 0, DWH, [[-85, -82, 1.8, 3.0], [-79, -76, 1.8, 3.0]], d));
  out.push(slab(DX0, DZ0, DX1, DZ1, DROOF, 'depotroof', 0.4));
  // exterior stairs up to the depot roof (from the south)
  out.push(...steps('-z', DZ1, -8, -87.5, -85, 0, DROOF, { tag: 'stair' }));
  // interior kit
  out.push(C(-86, -16.5, 2.0, 2.0, 0, 1.8, 'crate'));
  out.push(C(-82, -22, 2.4, 1.6, 0, 1.4, 'crate'));
  // roof kit
  out.push(C(-85, -21.5, 2.2, 2.2, DROOF, DROOF + 1.3, 'vent'));
  out.push(C(-76, -21.5, 2.4, 1.8, DROOF, DROOF + 0.9, 'ac'));
  out.push(C(-77, -17, 2.0, 2.0, DROOF, DROOF + 1.3, 'crate'));
  // container stacks
  out.push(container(-78, 4, true, 0), container(-78, 4, true, 2.7));
  out.push(container(-66, 8, false, 0), container(-66, 8, false, 2.7));
  out.push(container(-80, -6, true, 0));
  out.push(container(-58, -8, false, 0));
  // haulers, cable reels, crates
  out.push(...hauler(-60, 1.5, false));
  out.push(...hauler(-84, 8, true));
  out.push(C(-70, 14.5, 2.2, 2.2, 0, 2.0, 'reel'));
  out.push(C(-67.4, 14.5, 1.8, 1.8, 0, 1.8, 'reel'));
  out.push(C(-72, -6, 2.2, 2.2, 0, 1.8, 'crate'));
  out.push(C(-72, -6, 1.4, 1.4, 1.8, 2.8, 'crate'));
  out.push(C(-66, -3, 2.0, 2.0, 0, 1.4, 'crate'));
  out.push(C(-56, -1, 2.0, 2.0, 0, 1.4, 'crate'));
  return out;
}

// ── N-mid-east control complex (twin S-mid-west) ───────────────────────────
function controlComplex(): MapBox[] {
  const out: MapBox[] = [];
  // base hall (roof 6), control cab on top (roof 10), low annex (roof 4.5)
  out.push(B(34, 0, -56, 46, 6.0, -46, 'control'));
  out.push(B(35.5, 6.0, -55, 44.5, 10.0, -47, 'controlcab'));
  out.push(B(30, 0, -46, 40, 4.5, -38, 'annex'));
  // stairs up the annex west face
  out.push(...steps('+x', 24, 30, -44, -41.5, 0, 4.5, { tag: 'stair' }));
  // entrance canopy on the base south face
  out.push(B(41, 3.3, -46, 45, 3.6, -44.6, 'canopy'));
  // cab roof kit: parapet ring, mast, dish
  out.push(B(35.5, 10, -55, 44.5, 10.5, -54.7, 'parapet'));
  out.push(B(35.5, 10, -47.3, 44.5, 10.5, -47, 'parapet'));
  out.push(B(35.5, 10, -54.7, 35.8, 10.5, -47.3, 'parapet'));
  out.push(B(44.2, 10, -54.7, 44.5, 10.5, -47.3, 'parapet'));
  out.push(C(39.5, -51, 0.6, 0.6, 10, 16, 'mast'));
  out.push(C(43, -53.6, 1.4, 1.4, 10, 11.2, 'antenna'));
  // annex roof kit
  out.push(C(36, -42, 2.2, 1.8, 4.5, 5.3, 'ac'));
  out.push(C(32.5, -39.5, 1.4, 1.4, 4.5, 5.4, 'vent'));
  return out;
}

// ── centre: pad rocket (self-symmetric under rotation) + pad cover ─────────
const STAGES: ReadonlyArray<{ half: number; y0: number; y1: number; tag: string }> = [
  { half: 4.5, y0: 1.4, y1: 11.0, tag: 'rocket' },
  { half: 3.6, y0: 11.0, y1: 16.0, tag: 'rocket' },
  { half: 2.7, y0: 16.0, y1: 21.0, tag: 'rocket' },
  { half: 1.8, y0: 21.0, y1: 26.0, tag: 'rocket-upper' },
  { half: 0.9, y0: 26.0, y1: ROCKET_TOP, tag: 'rocket-nose' },
];
const DECK_LEVELS = [5.5, 11, 16, 21, 26, 30.5] as const;
// Service arms: [deck height, rocket stage outer half-width] — each arm
// bridges the gap from the stage-top ring to the tower deck at x = 6.
const ARMS: ReadonlyArray<[number, number]> = [[11, 4.5], [16, 3.6], [21, 2.7], [26, 1.8], [30.5, 0.9]];

function rocketBase(): MapBox[] {
  const out: MapBox[] = [C(0, 0, 16, 16, 0, 1.4, 'mount')];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push(C(sx * 5.6, sz * 5.6, 1.6, 1.6, 1.4, 3.0, 'clamp'));
  for (const s of STAGES) out.push(C(0, 0, s.half * 2, s.half * 2, s.y0, s.y1, s.tag));
  return out;
}

// One service tower east of the rocket (the rot twin is the west tower): four
// legs with collar beams, six catwalk decks around the frame, one service arm
// per stage top, and the ground access stairs.
function gantryTower(): MapBox[] {
  const out: MapBox[] = [];
  for (const lx of [10.5, 13.5]) for (const lz of [-1.5, 1.5]) out.push(C(lx, lz, 0.8, 0.8, 0, 31.0, 'gantryleg'));
  for (const h of DECK_LEVELS) {
    const y0 = h - 0.8;
    const y1 = h - 0.4;
    out.push(B(10.9, y0, -1.85, 13.1, y1, -1.55, 'gantrybeam'));
    out.push(B(10.9, y0, 1.55, 13.1, y1, 1.85, 'gantrybeam'));
    out.push(B(10.5, y0, -1.1, 10.8, y1, 1.1, 'gantrybeam'));
    out.push(B(13.2, y0, -1.1, 13.5, y1, 1.1, 'gantrybeam'));
    out.push(slab(6, -6, 10, 6, h, 'deck', 0.4));
    out.push(slab(14, -6, 18, 6, h, 'deck', 0.4));
    out.push(slab(10, -6, 14, -2, h, 'deck', 0.4));
    out.push(slab(10, 2, 14, 6, h, 'deck', 0.4));
  }
  for (const [y, x0] of ARMS) out.push(slab(x0, -0.9, 6, 0.9, y, 'arm', 0.3));
  out.push(...steps('+x', 8, 16, 6, 8.6, 0, 5.5, { tag: 'stair' }));
  out.push(C(12, 0, 4.6, 4.6, 31.0, 31.4, 'deck'));
  out.push(C(12, 0, 0.6, 0.6, 31.4, 36.5, 'mast'));
  return out;
}

// Pad cover: bunkers + crates, blast barriers, generator skids, flood poles.
// Authored on one side; the rot twin completes the ring.
function padHalf(): MapBox[] {
  const out: MapBox[] = [];
  for (const z of [-19, 19]) {
    out.push(C(-21, z, 4.4, 4.4, 0, 2.8, 'bunker'));
    out.push(C(-24.1, z, 1.8, 1.8, 0, 1.4, 'crate'));
    out.push(C(-21, z, 1.4, 1.4, 2.8, 3.6, 'vent'));
  }
  out.push(B(-34, 0, 12, -26, 1.3, 12.7, 'barrier'));
  out.push(B(-12, 0, 30, -4, 1.3, 30.7, 'barrier'));
  out.push(B(-40, 0, -6, -32, 1.3, -5.3, 'barrier'));
  out.push(B(-58, 0, -24, -50, 1.3, -23.3, 'barrier'));
  out.push(B(-30, 0, -34, -22, 1.3, -33.3, 'barrier'));
  out.push(C(-32, 18, 2.2, 2.2, 0, 1.6, 'generator'));
  out.push(C(-32, -28, 2.2, 2.2, 0, 1.6, 'generator'));
  out.push(C(-27, -27, 0.75, 0.75, 0, 14.4, 'padpole'));
  out.push(C(-27, 27, 0.75, 0.75, 0, 14.4, 'padpole'));
  return out;
}

export const ZENITH: ArenaMap = (() => {
  const { boxes: base, bounds } = shell(HX, HZ, CAP);
  const half: MapBox[] = [...hangar(), ...fuelFarm(), ...stagingYard(), ...controlComplex(), ...padHalf(), ...gantryTower()];
  const boxes: MapBox[] = [...base, ...rocketBase(), ...sym(half, 'rot')];
  const S = spawnAt;
  const spawns: Vec3[] = symPoints([
    // hangar (NW)
    S(-66, -49), S(-56, -48), S(-72, -49, HMEZZ), S(-72, -41, ROOF), S(-64, -46.5, ROOF), S(-68, -28),
    // fuel farm (SW)
    S(-67, 34, 8), S(-59.5, 44, 3.6), S(-70, 49), S(-80, 50), S(-50.5, 27.5), S(-51, 36.5),
    // control complex (N-mid-east)
    S(41.5, -49, 10), S(32, -42.5, 4.5), S(29, -35), S(48, -34), S(32.5, -55),
    // staging yard (W-mid)
    S(-81, -17.5, DROOF), S(-78, -17), S(-70, -1), S(-85, 12), S(-90, -8), S(-54, -16), S(-52, 8),
    // pad ring
    S(-36, -22), S(-36, 22), S(-14, -34), S(-14, 34), S(0, -24), S(-40, 8), S(18, -34), S(0, 16), S(38, -24), S(50, -18),
  ], 'rot');
  return {
    name: 'Zenith',
    boxes,
    spawns,
    spawn: S(-36, -22),
    bounds,
    accent: 0xff8a3c,
    openTop: true,
  };
})();
