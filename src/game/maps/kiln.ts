import type { ArenaMap } from '../arena-map-data';
import { B, C, shell, slab, spawnAt, steps, sym, symPoints, type MapBox } from './kit';

// "Kiln" — 1v1 duel around a brick kiln at dusk, 60 × 52 m, rotational
// symmetry (180° about the burner) so both players get the same half.
//
//   Tiers   0 brick yard · 1.4–2 brick stacks, crates · 4.5 drying-shed roof ·
//           5 kiln roof · 6.5 steel gantry · 11.5 crown (boost only).
//   Centre  the brick kiln: a 9 × 9 block (roof 5) with a tapering stack, the
//           crown (11.5) and a chimney, plus vent boxes for cover on the roof.
//   Shed    NE drying shed (roof 4.5) reached by jump-steps up its west face;
//           its 180° twin sits SW.
//   Lanes   the long yard lanes past the stacks, the low wall across the
//           north-east lane, and the gantry off the kiln roof toward the shed.
export const KILN: ArenaMap = (() => {
  const HX = 30;
  const HZ = 26;
  const CAP = 22;
  const { boxes: base, bounds } = shell(HX, HZ, CAP);

  const centre: MapBox[] = [
    C(0, 0, 9, 9, 0, 5, 'kiln'),
    C(0, 0, 5, 5, 5, 11, 'kilnstack'),
    slab(-3.2, -3.2, 3.2, 3.2, 11.5, 'crown', 0.8),
    C(0, 0, 1.4, 1.4, 11.5, 13.4, 'chimney'),
    C(-3.2, 2.6, 1.6, 1.6, 5, 6, 'vent'),
    C(3.2, -2.6, 1.6, 1.6, 5, 6, 'vent'),
  ];

  // One of each rotational pair (the south-west half is the 180° twin).
  const half: MapBox[] = [
    // NE drying shed: roof deck at 4.5, jump-steps up from the west yard.
    B(14, 0, 10, 26, 4.5, 20, 'shed'),
    C(20, 15, 2.4, 2.4, 4.5, 5.8, 'vent'),
    ...steps('-x', 14, 8, 13, 17, 0, 4.5, { tag: 'stair' }),

    // Steel gantry off the kiln roof toward the shed side.
    slab(4.5, -2, 12, 2, 6.5, 'gantry'),
    C(8, 1, 0.6, 0.6, 0, 6.1, 'column'),
    C(11.2, 1, 0.6, 0.6, 0, 6.1, 'column'),

    // Brick stacks, crates and a low yard wall.
    C(9, 20, 3, 3, 0, 1.6, 'stack'),
    C(20, 5, 4, 2.2, 0, 2, 'stack'),
    C(22, -8, 3, 3, 0, 1.5, 'stack'),
    B(6, 0, -22, 14, 1.4, -21, 'wall'),
    C(22, 22, 2.4, 2.4, 0, 1.8, 'crate'),
    C(25, 0, 2.6, 2.6, 0, 1.4, 'crate'),
  ];

  const boxes: MapBox[] = [...base, ...centre, ...sym(half, 'rot')];

  const spawns = symPoints(
    [
      spawnAt(24, 24),
      spawnAt(24, -20),
      spawnAt(27, -2),
      spawnAt(8, 24),
      spawnAt(18, 23),
      spawnAt(18, -22),
    ],
    'rot',
  );

  return {
    name: 'Kiln',
    boxes,
    spawns,
    spawn: spawns[0],
    bounds,
    accent: 0xff8a4c,
    openTop: true,
  };
})();
