import type { ArenaMap } from '../arena-map-data';
import { B, C, shell, slab, spawnAt, steps, sym, symPoints, type MapBox } from './kit';

// "Bastion" — 1v1 duel in a snowbound concrete bunker at dawn, 64 × 56 m,
// rotationally symmetric (180° about the origin) so both players get the same
// half.
//
// Tiers: snow yard 0 · annex roofs & the east deck 4.2–5 · bunker roof 6 ·
// the tower ring 9 · redoubt roofs 9 · high ledges 11.9 · the crown 14.
//
//   Centre   a low 12 × 12 bunker (roof 6) with a vent block, and the tower
//            rising out of it. The crown (14) sits on the tower: boost straight
//            up from the roof, or take the ring (9) → high ledge (11.9) →
//            double-jump route.
//   Annex    an east wing at 4.2 (roof walkable) with jump-steps from the yard,
//            and a 5 m deck hanging off its north end toward the redoubt.
//   Redoubt  the NE watchtower, roof 9, reached by a long jump-stair from the
//            south; its roof is the map's second perch, looking down the whole
//            east lane.
//   Flanks   a north hut (roof 3.2), trench walls, snow berms and crates break
//            the 40 m lanes; a snow lane runs the full east wall.
export const BASTION: ArenaMap = (() => {
  const HX = 32;
  const HZ = 28;
  const CAP = 24;

  const ROOF = 6;
  const ANNEX = 4.2;
  const DECK = 5;
  const RING = 8.9;
  const HIGH = 11.9;
  const CROWN = 14;

  const { boxes: base, bounds } = shell(HX, HZ, CAP);

  // ── centre: bunker, tower, crown, ring, high ledges (self-symmetric) ────
  const centre: MapBox[] = [
    B(-6, 0, -6, 6, ROOF, 6, 'bunker'),
    B(-2, ROOF, -2, 2, ROOF + 1.1, 2, 'vent'),
    C(0, 0, 4, 4, ROOF, 13.5, 'tower'),
    slab(-3.5, -3.5, 3.5, 3.5, CROWN, 'crown', 0.8),
    // Four ring ledges flush to the tower just under 9 m (double-jump from the roof).
    slab(-1.6, 2, 1.6, 4, RING, 'ring', 0.5),
    slab(-1.6, -4, 1.6, -2, RING, 'ring', 0.5),
    slab(2, -1.6, 4, 1.6, RING, 'ring', 0.5),
    slab(-4, -1.6, -2, 1.6, RING, 'ring', 0.5),
    // High ledges either side of the tower (ring → double jump → crown).
    slab(4.5, -1, 7, 1, HIGH, 'ledge', 0.5),
    slab(-7, -1, -4.5, 1, HIGH, 'ledge', 0.5),
  ];

  // ── east half (the west is its 180° twin) ────────────────────────────────
  const east: MapBox[] = [
    // annex wing + its roof vent, stairs up from the east yard
    B(6, 0, -8, 12, ANNEX, 8, 'annex'),
    B(8, ANNEX, -2, 10, ANNEX + 1, 0, 'vent'),
    ...steps('-x', 12, 17, -4, 0, 0, ANNEX, { tag: 'stair' }),

    // deck off the annex's north end (jump across from the roof)
    slab(14, -16, 20, -12, DECK, 'deck', 0.5),
    C(16, -14, 0.6, 0.6, 0, DECK - 0.4, 'column'),

    // NE redoubt: roof 9, parapet, vent, long stair from the south
    C(24, -16, 8, 8, 0, RING, 'redoubt'),
    B(20, RING, -19.8, 21, RING + 1.2, -12.2, 'parapet'),
    C(24, -16, 2, 2, RING, RING + 1.4, 'vent'),
    ...steps('-z', -12, -6, 22, 26, 0, RING, { tag: 'stair' }),

    // north hut + flank cover
    B(14, 0, -28, 22, 3.2, -22, 'hut'),
    B(15, 3.2, -25, 17, 4.2, -23, 'vent'),

    // trench walls and snow berms along the lanes
    B(14, 0, -6, 16, 1.6, 10, 'wall'),
    B(18, 0, 2, 24, 1.8, 4, 'wall'),
    B(26, 0, 4, 30, 0.9, 12, 'berm'),
    B(8, 0, 16, 12, 1.0, 20, 'berm'),
    B(26, 0, -26, 30, 1.0, -20, 'berm'),

    // crates + the SE low block
    C(20, 14, 3, 3, 0, 1.4, 'crate'),
    C(26, 20, 3, 3, 0, 2.2, 'crate'),
    C(28, -4, 2, 6, 0, 1.2, 'crate'),
    B(24, 0, 20, 30, 2.6, 24, 'block'),
  ];

  const boxes: MapBox[] = [...base, ...centre, ...sym(east, 'rot')];

  const spawns = symPoints(
    [
      spawnAt(23, -25),
      spawnAt(24, 8),
      spawnAt(14, 22),
      spawnAt(26, 16),
      spawnAt(10, -20),
      spawnAt(17, -14, DECK),
      spawnAt(22, -18, RING),
    ],
    'rot',
  );

  return {
    name: 'Bastion',
    boxes,
    spawns,
    spawn: spawnAt(23, -25),
    bounds,
    accent: 0x8fd0ff,
  };
})();
