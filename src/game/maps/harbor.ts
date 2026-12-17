import type { ArenaMap } from '../arena-map-data';
import { B, C, shell, slab, spawnAt, steps, sym, symPoints, type MapBox } from './kit';

// "Harbor" — a container quay at first light, 96 × 72 m, open sky (cap 26 m),
// 180° rotational symmetry about the centre dock house.
//
//   Tiers   0 quay · 2.6 stacked containers, crates · 4.5 dock-house roof ·
//           5 warehouse roof · 6 steel gantry off the warehouse roof.
//   Centre  the dock house on the quay: roof walkable at 4.5, a mast and two
//           vents for cover, jump-steps from the north yard (the south twin is
//           its 180° pair).
//   Corners  NW and SE warehouses (roof 5) with jump-steps up one face and a
//           gantry walkway (6 m) reaching toward the middle of the map.
//   Lanes   the long quay lanes along the walls, the container stacks across
//           the middle, and the low sea wall on the outer edge.
export const HARBOR: ArenaMap = (() => {
  const HX = 48;
  const HZ = 36;
  const CAP = 26;
  const { boxes: base, bounds } = shell(HX, HZ, CAP);

  const centre: MapBox[] = [
    B(-10, 0, -7, 10, 4.5, 7, 'dockhouse'),
    C(-6, -3, 2, 2, 4.5, 5.8, 'vent'),
    C(6, 3, 2.4, 2.4, 4.5, 6.2, 'vent'),
    C(0, 0, 1.6, 1.6, 4.5, 9, 'mast'),
  ];

  // One of each rotational pair (the south-east half is the 180° twin).
  const half: MapBox[] = [
    // NW warehouse with a walkable roof (5 m) and jump-steps up its east face.
    B(-44, 0, -32, -28, 5, -20, 'warehouse'),
    C(-40, -27, 2.2, 2.2, 5, 6, 'vent'),
    ...steps('-x', -28, -22, -30, -26, 0, 5, { tag: 'stair' }),

    // Roof gantry: a steel walkway from the warehouse roof toward the middle.
    slab(-28, -15, -12, -12, 6, 'gantry'),
    C(-22, -13.5, 0.7, 0.7, 0, 5.6, 'column'),
    C(-15, -13.5, 0.7, 0.7, 0, 5.6, 'column'),

    // Jump-steps from the yard onto the dock house roof.
    ...steps('+z', -14, -7, 4, 7, 0, 4.5, { tag: 'stair' }),

    // Container stacks and crates break the lanes.
    C(-36, 10, 8, 3.2, 0, 2.6, 'container'),
    C(-36, 10, 8, 3.2, 2.6, 5.2, 'container'),
    C(-29.5, 10, 3, 3, 0, 1.6, 'crate'),
    C(-18, 10, 6, 3.2, 0, 2.6, 'container'),
    C(-20.2, 10, 3.4, 3.2, 2.6, 5.2, 'container'),
    C(-8, 16, 3, 3, 0, 1.8, 'crate'),
    C(-16, 22, 2.4, 2.4, 0, 1.4, 'crate'),
    C(-40, -6, 2.6, 2.6, 0, 1.5, 'crate'),

    // Low sea wall along the outer quay.
    B(-44, 0, 24, -22, 1.4, 25.2, 'wall'),
  ];

  const boxes: MapBox[] = [...base, ...centre, ...sym(half, 'rot')];

  const spawns = symPoints(
    [
      spawnAt(-35, -24, 5),
      spawnAt(-30, -10),
      spawnAt(-42, 2),
      spawnAt(-14, 4),
      spawnAt(-12, 22),
      spawnAt(-24, 16),
      spawnAt(-20, -24),
      spawnAt(-4, -30),
    ],
    'rot',
  );

  return {
    name: 'Harbor',
    boxes,
    spawns,
    spawn: spawns[0],
    bounds,
    accent: 0x67e8f9,
    openTop: true,
  };
})();
