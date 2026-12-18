import type { ArenaMap } from '../arena-map-data';
import { B, C, shell, slab, spawnAt, type MapBox } from './kit';

// "Relay Station" — the walkable Story Mode hub. A small, closed station hall
// (40 × 40 m, 13 m ceiling) with a central relay mast and five mission portals
// around the walls, plus the archive and the station's NPCs. The interactive
// props (portals, holograms, labels) are built by src/game/story/hub.ts; this
// file is only the collision shell and the architectural massing.
//
//            north (−z)
//   ┌───────────────────────────────────┐
//   │  c                     [05]       c│
//   │              W                    │
//   │ [01]            ┌──┐        [02]   │
//   │                  │M │              │
//   │   A          ┌───┴──┐          Ar │
//   │              └──────┘             │
//   │ [04]            K V        [03]   │
//   │                                  │
//   │            bench  ▲  bench        │
//   └──────────────── spawn ────────────┘
//            south (+z)
export const STORY_HUB_MAP: ArenaMap = (() => {
  const HX = 20;
  const HZ = 20;
  const CAP = 13;
  const { boxes: base, bounds } = shell(HX, HZ, CAP);

  const extras: MapBox[] = [
    // central relay dais with the mast rising through the ceiling
    slab(-4, -2, 4, 4, 0.25, 'dais', 0.25),
    B(-0.7, 0, -1.7, 0.7, CAP, -0.3, 'mast'),
    // corner cargo crates
    C(-17, 16, 3, 3, 0, 1.2, 'crate'),
    C(17, 16, 3, 3, 0, 1.2, 'crate'),
    C(-17, -16, 3, 3, 0, 1.2, 'crate'),
    C(17, -16, 3, 3, 0, 1.2, 'crate'),
    // benches either side of the entrance
    C(-7, 18.4, 5, 1, 0, 0.55, 'bench'),
    C(7, 18.4, 5, 1, 0, 0.55, 'bench'),
  ];

  const boxes: MapBox[] = [...base, ...extras];
  const spawns = [
    spawnAt(0, 17),
    spawnAt(-10, 17),
    spawnAt(10, 17),
    spawnAt(-14, 10),
    spawnAt(14, 10),
    spawnAt(-14, -4),
    spawnAt(14, -4),
    spawnAt(0, -14),
  ];

  return {
    name: 'Relay Station',
    boxes,
    spawns,
    spawn: spawns[0],
    bounds,
    accent: 0x5ce1ff,
  };
})();
