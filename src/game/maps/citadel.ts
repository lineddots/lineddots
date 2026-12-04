import type { ArenaMap } from '../arena-map-data';
import { B, C, shell, spawnAt, steps, sym, type MapBox } from './kit';

// "Citadel" — 128 × 96 m fortress built for 5v5 bomb defusal. This arena is
// BOMB-ONLY: it is not in the FFA/TDM, Duel or online map pools (see
// arena-data.ts), because its two spike sites and its long defender rotations
// only make sense in the round-based mode.
//
// Layout (mirror-symmetric across x = 0, so neither site is favoured):
//
//   Attacker spawn   south room (z 33–47) behind a 6 m rampart with three
//                    doors: west → A-long, centre → mid, east → B-long.
//   Defender spawn   north room (z -47 to -33), mirrored doors.
//   A-long / B-long  the outer lanes (x ±44…±63) running the full map, with
//                    staggered crates and half-walls. They open into each
//                    site's south approach at z ≈ -2.
//   Mid              x -14…14. A 14 × 8 m monument (3.5 m) with jump-stairs on
//                    both faces is the mid power position; mid connects to the
//                    sites through "short" corridors at z -18…-8 and to the
//                    long lanes at z 12…20.
//   Site A / Site B  open 8 m-radius plant floors at (-36, -14) and (36, -14),
//                    ringed by half-walls and crates outside the zone. Each has
//                    a 5 m perch (south-west / south-east) reached by a stair
//                    from the long lane.
//   Rotate lane      z -33…-26 behind both sites, walled from the sites with
//                    three openings. Defenders rotate A↔B through it.
//
// Tiers: yard 0 · site cover 1.5–2.6 · monument 3.5 · perch 5 · rampart 6.
const HX = 64;
const HZ = 48;
const CAP = 30;

const RAMPART = 6;
const MID_TOP = 3.5;
const PERCH = 5;

export const CITADEL: ArenaMap = (() => {
  const { boxes: base, bounds } = shell(HX, HZ, CAP);

  // ── centre pieces (self-symmetric, never mirrored as a pair) ────────────
  const centre: MapBox[] = [
    // Attacker rampart: two wide shoulders + the mid door header. Doors at
    // x -52…-46 (A-long), -3…3 (mid) and their mirrors. The mid opening stays
    // clear to the floor; only the header spans it.
    B(-3, RAMPART, 33, 3, RAMPART + 0.7, 34, 'arch'),

    // Defender rampart, mirrored doors.
    B(-3, RAMPART, -34, 3, RAMPART + 0.7, -33, 'arch'),

    // Mid monument: a walkable 14 × 8 m platform at 3.5 m, climbed from the
    // side stairs (the centre line and its approaches stay open so the AI's
    // mid staging points at (0, ±10) are clear floor).
    C(0, 4, 14, 8, 0, MID_TOP, 'mid'),
    // Low mid cover, split around the centre line so both teams see the same.
    B(-2, MID_TOP, 3, 2, MID_TOP + 1.2, 5, 'cover'),

    // Spawn-room centre cover.
    C(0, 37, 3, 1.6, 0, 1.1, 'cover'),
    C(0, -38, 3, 1.6, 0, 1.1, 'cover'),
  ];

  // ── west half (mirrored to the east) ─────────────────────────────────────
  const west: MapBox[] = [
    // Attacker rampart shoulders. Door at x -52…-46.
    B(-HX, 0, 33, -52, RAMPART, 34, 'wall'),
    B(-46, 0, 33, -3, RAMPART, 34, 'wall'),
    B(-52, RAMPART, 33, -46, RAMPART + 0.7, 34, 'arch'),

    // Defender rampart shoulders.
    B(-HX, 0, -34, -52, RAMPART, -33, 'wall'),
    B(-46, 0, -34, -3, RAMPART, -33, 'wall'),
    B(-52, RAMPART, -34, -46, RAMPART + 0.7, -33, 'arch'),

    // Mid boundary (x = -14). Openings: z -18…-8 (A short) and 12…20 (lane
    // connector).
    B(-14.6, 0, -26, -14, 4.5, -18, 'wall'),
    B(-14.6, 0, -8, -14, 4.5, 12, 'wall'),
    B(-14.6, 0, 20, -14, 4.5, 33, 'wall'),

    // Rotate-lane south wall (z = -26) with the site A and mid openings.
    B(-HX, 0, -26, -44, 4.2, -25.2, 'wall'),
    B(-29, 0, -26, -8, 4.2, -25.2, 'wall'),

    // A-long inner wall (x = -44) with the yard connector at z 12…20.
    B(-44.6, 0, -2, -44, 5, 12, 'wall'),
    B(-44.6, 0, 20, -44, 5, 33, 'wall'),

    // ── A-long cover ──────────────────────────────────────────────────────
    C(-58, 27, 4, 2.2, 0, 1.8, 'crate'),
    C(-50, 18, 2.6, 2.6, 0, 1.4, 'crate'),
    B(-62, 0, 8, -56, 1.5, 10, 'cover'),
    C(-57, -4, 3, 3, 0, 2.2, 'crate'),
    B(-52, 0, 23, -48, 2.4, 24.5, 'cover'),

    // ── site A: open plant floor, cover only around the 8 m zone ──────────
    B(-47, 0, -20, -45.8, 2.2, -11, 'cover'),     // west edge
    B(-37, 0, -24, -34, 2.6, -23, 'cover'),       // north edge (two gaps)
    B(-28, 0, -6, -26.8, 2.2, 2, 'cover'),        // east edge
    B(-44, 0, -6, -40, 1.6, -5.2, 'cover'),       // south edge, west shoulder
    B(-32, 0, -6, -28, 1.6, -5.2, 'cover'),       // south edge, east shoulder
    C(-48, -14, 2.6, 2.6, 0, 1.5, 'crate'),       // SW crate
    C(-34, -25, 3, 2, 0, 2, 'crate'),             // N crate
    C(-26, -20, 2, 2, 0, 1.2, 'crate'),           // NE crate

    // Site A perch (5 m) + the jump-stair up from the A-long approach.
    B(-51, 0, -9, -47, PERCH, -5, 'perch'),
    ...steps('+z', 2, -5, -51, -47, 0, PERCH, { tag: 'stair' }),

    // ── A yard: between the long, the site and mid ────────────────────────
    C(-34, 8, 4, 2, 0, 1.8, 'crate'),
    C(-24, 4, 3, 3, 0, 2.4, 'cover'),
    B(-42, 0, 10, -38, 1.6, 18, 'cover'),
    C(-20, 14, 2.4, 2.4, 0, 1.2, 'crate'),
    C(-22, -12, 2.4, 2.4, 0, 1.4, 'crate'),       // A-short cover

    // ── mid-side cover ────────────────────────────────────────────────────
    // Mid monument side stair (x -14 → -7, rising east onto the platform).
    ...steps('+x', -14, -7, 1, 5, 0, MID_TOP, { tag: 'stair' }),
    // Mid-north low wall; its mirror leaves a 4 m centre gap for the lane.
    B(-7, 0, -20, -2, 1.4, -19, 'cover'),
    C(-10, 26, 3, 2, 0, 1.4, 'crate'),
    C(-10, -10, 2.4, 2.4, 0, 1.8, 'crate'),
    C(-12, 16, 1.6, 3, 0, 1.2, 'cover'),

    // ── rotate lane + defender room ───────────────────────────────────────
    C(-24, -31, 3, 2, 0, 1.4, 'crate'),
    C(-6, -31, 2, 2, 0, 1.1, 'cover'),
    C(-18, -40, 4, 2, 0, 1.6, 'crate'),

    // Attacker-room flank cover.
    C(-18, 35.5, 4, 2, 0, 1.6, 'crate'),
  ];

  const boxes: MapBox[] = [...base, ...centre, ...sym(west, 'x')];

  const spawns = [
    // Attacker spawn (south)
    spawnAt(-6, 41), spawnAt(0, 42), spawnAt(6, 41), spawnAt(-11, 42), spawnAt(11, 42),
    // Defender spawn (north)
    spawnAt(-6, -41), spawnAt(0, -42), spawnAt(6, -41), spawnAt(-11, -42), spawnAt(11, -42),
    // Sites
    spawnAt(-36, -14), spawnAt(36, -14),
    // A/B long
    spawnAt(-56, 23), spawnAt(56, 23), spawnAt(-56, 12), spawnAt(56, 12),
    spawnAt(-56, -8), spawnAt(56, -8),
    // Mid
    spawnAt(0, 26), spawnAt(0, 14), spawnAt(0, -12), spawnAt(0, -22),
    // A/B yards + shorts
    spawnAt(-30, 14), spawnAt(30, 14), spawnAt(-22, 8), spawnAt(22, 8),
    // Rotate lane
    spawnAt(-20, -30), spawnAt(20, -30), spawnAt(0, -30),
    // Perch tops
    spawnAt(-49, -7, PERCH), spawnAt(49, -7, PERCH),
    // Spawn-room flanks
    spawnAt(-18, 39.5), spawnAt(18, 39.5), spawnAt(-18, -36.5), spawnAt(18, -36.5),
  ];

  return {
    name: 'Citadel',
    boxes,
    spawns,
    spawn: spawnAt(0, 42),
    bounds,
    accent: 0xe0a24a,
    openTop: true,
  };
})();
