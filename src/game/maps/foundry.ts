import type { ArenaMap } from '../arena-map-data';
import { B, C, shell, slab, spawnAt, steps, type MapBox } from './kit';

// "Foundry" — a night-shift steel mill, 96 × 72 m, built for 8-player FFA/TDM.
//
// Tiers: yard 0 · catwalk ring 5 · furnace tops / charging mezzanines 6.5–8 ·
// east mill mezzanine & west conveyor 5–7 · crane bridge 13.5 · trolley 17.5.
//
// Zones (clockwise from the north):
//   Charging bay   north wall: a 6.5 m mezzanine over the ore floor, two
//                  jump-stairs up, and the upper stair that feeds the crane.
//   Rolling mill   east: a long machine hall — four roll stands at 2.4 m make
//                  lanes, a 7 m mezzanine runs the outer wall, control room in
//                  the NE corner.
//   Quench yard    south: two water tanks and ore piles, open sightlines broken
//                  by the tanks; south mezzanine mirrors the north one.
//   Scrap yard     west: a 5 m conveyor runs N–S over the scrap piles; a hut
//                  and stacked scrap give the flank route cover.
//   Furnace hall   centre: two 8 m furnace blocks flank a 3.2 m crucible. The
//                  furnace tops are the strong mid-tier perch, reached by a
//                  jump-stair each and by double-jump from the catwalk ring.
//   Crane bridge   a 4 m-wide catwalk at 13.5 m runs the full centre line,
//                  over the crucible: the contested high lane. Its trolley
//                  (17.5 m) is boost-only; a 15.4 m cross-deck gives a second
//                  way up (double jump).
//
// The catwalk ring (5 m) circles the furnace hall with four jump-stairs and is
// the map's main rotation: drop into any zone from it, or climb back onto it.
const HX = 48;
const HZ = 36;
const CAP = 28;

const RING = 5;
const MEZZ = 6.5;
const FURNACE = 8;
const MILL = 7;
const BRIDGE = 13.5;
const TROLLEY = 17.5;

export const FOUNDRY: ArenaMap = (() => {
  const { boxes: base, bounds } = shell(HX, HZ, CAP);

  const boxes: MapBox[] = [
    ...base,

    // ── furnace hall ─────────────────────────────────────────────────────
    B(-17, 0, -5, -5, FURNACE, 5, 'furnace'),
    B(5, 0, -5, 17, FURNACE, 5, 'furnace'),
    // Charging doors: waist-high sills that break the long furnace faces.
    B(-16, 0, -6.2, -12, 2.2, -5, 'sill'),
    B(12, 0, 5, 16, 2.2, 6.2, 'sill'),
    // Crucible between them, with a lip you can stand on.
    B(-4, 0, -4, 4, 3.2, 4, 'crucible'),
    B(-4.4, 3.2, -4.4, 4.4, 3.5, -3.6, 'lip'),
    B(3.6, 3.2, -4.4, 4.4, 3.5, 4.4, 'lip'),

    // Furnace jump-stairs (one north of the west block, one south of the east).
    ...steps('-z', -5, -12, -16.5, -13.5, 0, FURNACE, { tag: 'stair' }),
    ...steps('+z', 5, 12, 13.5, 16.5, 0, FURNACE, { tag: 'stair' }),

    // ── catwalk ring around the hall ─────────────────────────────────────
    slab(-36, -20, 36, -17.5, RING, 'catwalk', 0.5),
    slab(-36, 17.5, 36, 20, RING, 'catwalk', 0.5),
    slab(-22.5, -17.5, -20, 17.5, RING, 'catwalk', 0.5),
    slab(20, -17.5, 22.5, 17.5, RING, 'catwalk', 0.5),
    // Four ways up onto the ring.
    ...steps('-z', -20, -26, 28, 32, 0, RING, { tag: 'stair' }),
    ...steps('+z', 20, 26, 28, 32, 0, RING, { tag: 'stair' }),
    ...steps('+x', -28, -22.5, 6, 10, 0, RING, { tag: 'stair' }),
    ...steps('-x', 22.5, 28, 6, 10, 0, RING, { tag: 'stair' }),

    // ── north charging bay mezzanine + the stair up to the bridge ─────────
    slab(-20, -35, 20, -32, MEZZ, 'mezz', 0.6),
    ...steps('-z', -25, -31, -18, -14, 0, MEZZ, { tag: 'stair' }),
    ...steps('-z', -25, -31, 14, 18, 0, MEZZ, { tag: 'stair' }),
    ...steps('+z', -32, -23, -2, 2, MEZZ, BRIDGE, { tag: 'stair' }),
    C(0, -27, 1.0, 1.0, 0, 9.6, 'column'),

    // ── south quench mezzanine + the stair up to the bridge ──────────────
    slab(-20, 32, 20, 35, MEZZ, 'mezz', 0.6),
    ...steps('+z', 25, 31, -18, -14, 0, MEZZ, { tag: 'stair' }),
    ...steps('+z', 25, 31, 14, 18, 0, MEZZ, { tag: 'stair' }),
    ...steps('-z', 23, 32, -2, 2, MEZZ, BRIDGE, { tag: 'stair' }),
    C(0, 27, 1.0, 1.0, 0, 9.6, 'column'),

    // ── crane bridge: full centre line, trolley + cross-deck ─────────────
    slab(-2, -23, 2, 23, BRIDGE, 'gantry', 0.8),
    // Support columns break the ground-level lane and carry the bridge read.
    C(-1.6, -14, 0.7, 0.7, 0, BRIDGE - 0.4, 'column'),
    C(1.6, -9, 0.7, 0.7, 0, BRIDGE - 0.4, 'column'),
    C(-1.6, 9, 0.7, 0.7, 0, BRIDGE - 0.4, 'column'),
    C(1.6, 14, 0.7, 0.7, 0, BRIDGE - 0.4, 'column'),
    // Waist-high crates on the bridge: cover without closing the lane.
    B(-2, BRIDGE, -7, -0.4, BRIDGE + 1.3, -3, 'crate'),
    B(0.4, BRIDGE, 4, 2, BRIDGE + 1.3, 8, 'crate'),
    // Trolley apex, the cross-deck one double-jump below it.
    slab(-5, -5, 5, 5, TROLLEY, 'crane', 0.8),
    slab(-7, -1.8, 7, 1.8, 15.4, 'crane', 0.6),

    // ── east rolling mill ────────────────────────────────────────────────
    slab(40, -24, 46, 24, MILL, 'mill', 0.6),
    ...steps('-x', 40, 34, -20, -16, 0, MILL, { tag: 'stair' }),
    ...steps('-x', 40, 34, 16, 20, 0, MILL, { tag: 'stair' }),
    B(26, 0, -20, 36, 2.4, -16, 'rollstand'),
    B(26, 0, -8, 36, 2.4, -4, 'rollstand'),
    B(26, 0, 4, 36, 2.4, 8, 'rollstand'),
    B(26, 0, 16, 36, 2.4, 20, 'rollstand'),
    B(36, 0, -33, 46, 4.5, -27, 'control'),
    C(30, -26, 2.4, 2.4, 0, 1.5, 'crate'),
    C(30, 12, 3, 2, 0, 1.8, 'crate'),
    C(44, -30, 2, 3, 0, 1.4, 'crate'),

    // ── west scrap yard ──────────────────────────────────────────────────
    slab(-46, -12, -38, 12, RING, 'conveyor', 0.6),
    ...steps('-x', -38, -32, -6, -2, 0, RING, { tag: 'stair' }),
    ...steps('-x', -38, -32, 4, 8, 0, RING, { tag: 'stair' }),
    B(-40, 0, -26, -32, 2.2, -20, 'scrap'),
    B(-36, 0, -22, -30, 3.4, -18, 'scrap'),
    B(-30, 0, 16, -24, 1.6, 22, 'scrap'),
    B(-44, 0, 18, -38, 2.8, 24, 'scrap'),
    B(-46, 0, 24, -40, 3.6, 30, 'hut'),
    C(-34, 4, 2.4, 2.4, 0, 1.4, 'crate'),

    // ── south quench yard ────────────────────────────────────────────────
    C(-8, 26, 6, 5, 0, 3.2, 'quench'),
    C(8, 26, 6, 5, 0, 3.2, 'quench'),
    B(-16, 0, 22, -12, 1.2, 24, 'ore'),
    B(12, 0, 22, 16, 1.2, 24, 'ore'),
  ];

  const spawns = [
    // yard level — spread over every zone
    spawnAt(6, -30),
    spawnAt(-24, -30),
    spawnAt(30, -31),
    spawnAt(-44, -16),
    spawnAt(-30, -14),
    spawnAt(-26, 12),
    spawnAt(-44, 16),
    spawnAt(0, 24),
    spawnAt(20, 24),
    spawnAt(34, 12),
    spawnAt(44, 26),
    spawnAt(26, -26),
    spawnAt(-12, 14),
    spawnAt(12, 14),
    spawnAt(12, -14),
    spawnAt(-12, -14),
    // mid-tier — the mezzanines and the ring
    spawnAt(-10, -33.5, MEZZ),
    spawnAt(10, 33.5, MEZZ),
    spawnAt(43, 10, MILL),
    spawnAt(30, -18.75, RING),
  ];

  return {
    name: 'Foundry',
    boxes,
    spawns,
    spawn: spawnAt(6, -30),
    bounds,
    accent: 0xff8a3c,
    openTop: true,
  };
})();
