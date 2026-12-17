// First-person props for the two non-gun slots: the melee blade and the frag.
// Procedural, tiny, and only built once per match (the gun keeps its own
// much richer viewmodel). The Game parents this group to the viewmodel camera
// and animates the swing / throw poses in the render loop.
//
// The sword is modelled upright — spine +Y, cutting edge −Y, tip −Z, guard at
// the origin — so the Game's swing rotation pivots on the grip exactly like a
// real hand would. The resting pose lives on the inner `sword` group, which
// keeps `blade` free to be nothing but the animated pivot.
import * as ENG from '@lined/engine';
import { taperTube } from './gun/custom/kit';

export type ItemViewmodel = {
  group: ENG.Group;
  blade: ENG.Group;
  frag: ENG.Group;
  medkit: ENG.Group;
  chainsaw: ENG.Group;
  spear: ENG.Group;
  molotov: ENG.Group;
  satchel: ENG.Group;
  freeze: ENG.Group;
  horn: ENG.Group;
  dispose: () => void;
};

// Blade proportions in model units (the whole sword is scaled down at the end).
const BLADE_LEN = 0.9; // guard → tip
const BLADE_H = 0.062; // half height at the root (spine to edge)
const BLADE_T = 0.014; // half thickness at the root
const STATIONS = 14;

// Six-sided section, in units of (thickness, half height): a spine, a shinogi
// ridge either side, a short lower bevel, and the cutting edge. Two flat
// planes meeting at a ridge are what give a blade its read.
const SECTION: ReadonlyArray<readonly [number, number]> = [
  [0, 1], // spine
  [1, 0.42], // ridge, right face
  [0.55, -0.62], // lower bevel
  [0, -1], // cutting edge
  [-0.55, -0.62],
  [-1, 0.42],
];

type Station = { z: number; y: number; h: number; t: number };

// Station profile: a slight belly out of the ricasso, then a long taper that
// collapses into the point. The sweep curls the tip up a touch so the sword
// doesn't read as a straight bar in the swing.
function bladeStations(): Station[] {
  const out: Station[] = [];
  for (let i = 0; i <= STATIONS; i++) {
    const u = i / STATIONS;
    const h = BLADE_H * (1 + 0.09 * Math.sin(Math.PI * u)) * (1 - Math.pow(u, 5.5));
    out.push({
      z: -u * BLADE_LEN,
      y: 0.03 * u * u,
      h: Math.max(0.0012, h),
      t: Math.max(0.0009, BLADE_T * (1 - 0.78 * u)),
    });
  }
  return out;
}

// The blade body: a loft of the section down the stations. Flat-shaded, so
// every bevel reads as its own machined facet under the key light. The polish
// is split into two material groups — bright upper flats, darker lower bevel —
// which is what makes the cutting edge read at a glance.
function bladeGeometry(stations: Station[]): ENG.BufferGeometry {
  const positions: number[] = [];
  for (const s of stations) {
    for (const [kx, ky] of SECTION) positions.push(kx * s.t, s.y + ky * s.h, s.z);
  }
  const ring = SECTION.length;
  const upper: number[] = [];
  const lower: number[] = [];
  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < ring; k++) {
      const a = i * ring + k;
      const b = i * ring + ((k + 1) % ring);
      const c = (i + 1) * ring + k;
      const d = (i + 1) * ring + ((k + 1) % ring);
      // k = 0 (spine → ridge) and its mirror k = 5 are the bright flats.
      (k === 0 || k === ring - 1 ? upper : lower).push(a, c, b, b, c, d);
    }
  }
  const geo = new ENG.BufferGeometry();
  geo.setAttribute('position', new ENG.Float32BufferAttribute(positions, 3));
  geo.setIndex([...upper, ...lower]);
  geo.addGroup(0, upper.length, 0);
  geo.addGroup(upper.length, lower.length, 1);
  geo.computeVertexNormals();
  return geo;
}

// A thin glowing strip laid flat on the upper facet of each face, from just
// below the spine to the ridge: an inlaid energy fuller, the same idea as the
// railgun's status strips. `s` walks the facet from spine (0) to ridge (1), so
// the ribbon follows both the taper and the sweep of the blade.
const RIDGE_DROP = 0.58; // ridge height below the spine, in half-height units
function fullerGeometry(stations: Station[], side: 1 | -1, s0: number, s1: number): ENG.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const s of stations) {
    // Outward normal of the spine→ridge facet, so the strip sits just proud of
    // the steel instead of z-fighting with it.
    const nx = RIDGE_DROP * s.h;
    const ny = s.t;
    const inv = 0.0016 / Math.hypot(nx, ny);
    for (const k of s1 > s0 ? [s0, s1] : [s1, s0]) {
      positions.push(
        side * (k * s.t + nx * inv),
        s.y + s.h * (1 - k * RIDGE_DROP) + ny * inv,
        s.z,
      );
    }
  }
  for (let i = 0; i < stations.length - 1; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geo = new ENG.BufferGeometry();
  geo.setAttribute('position', new ENG.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Swept crossguard: a bar that rises into upturned tips, extruded to a plate.
function guardGeometry(): ENG.BufferGeometry {
  const s = new ENG.Shape();
  s.moveTo(-0.086, 0.036);
  s.quadraticCurveTo(-0.05, 0.026, -0.022, 0.011);
  s.lineTo(0.022, 0.011);
  s.quadraticCurveTo(0.05, 0.026, 0.086, 0.036);
  s.lineTo(0.078, 0.006);
  s.quadraticCurveTo(0.04, -0.009, 0, -0.015);
  s.quadraticCurveTo(-0.04, -0.009, -0.078, 0.006);
  s.closePath();
  const geo = new ENG.ExtrudeGeometry(s, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 1,
    curveSegments: 7,
  });
  geo.translate(0, 0, -0.009);
  geo.computeVertexNormals();
  return geo;
}

export function buildItemViewmodel(): ItemViewmodel {
  const group = new ENG.Group();
  group.visible = false;

  // The arena's key light is dim, so the blade carries a little of its own: a
  // cool sheen keeps the facets readable against the deck instead of going
  // flat grey in shadow.
  const steel = new ENG.MeshStandardMaterial({
    color: 0xdfe8f4,
    roughness: 0.17,
    metalness: 0.95,
    flatShading: true,
    emissive: 0x101b28,
    emissiveIntensity: 0.85,
  });
  // Lower bevel: same steel in shadow, so the edge line separates from the flat.
  const bevel = new ENG.MeshStandardMaterial({
    color: 0xc2d3e6,
    roughness: 0.24,
    metalness: 0.95,
    flatShading: true,
    emissive: 0x1b2a3a,
    emissiveIntensity: 1,
  });
  const machined = new ENG.MeshStandardMaterial({ color: 0x9fb0c6, roughness: 0.3, metalness: 0.92 });
  const darkSteel = new ENG.MeshStandardMaterial({ color: 0x2a3240, roughness: 0.38, metalness: 0.85 });
  const wrap = new ENG.MeshStandardMaterial({ color: 0x14181f, roughness: 0.86, metalness: 0.12 });
  const glow = new ENG.MeshBasicMaterial({ color: 0x9ff4ff, toneMapped: false, side: ENG.DoubleSide });
  const glowCore = new ENG.MeshBasicMaterial({ color: 0xd7fbff, toneMapped: false });
  const shell = new ENG.MeshStandardMaterial({ color: 0x2b3a2f, roughness: 0.55, metalness: 0.4 });
  const band = new ENG.MeshBasicMaterial({ color: 0xffb347, toneMapped: false });
  // Med kit: a pale case with a red cross, so it never reads as the frag.
  const kitBody = new ENG.MeshStandardMaterial({
    color: 0xe7edf4,
    roughness: 0.52,
    metalness: 0.1,
    emissive: 0x0b1119,
    emissiveIntensity: 0.6,
  });
  const kitEdge = new ENG.MeshStandardMaterial({ color: 0x8e9aa8, roughness: 0.4, metalness: 0.62 });
  const kitRed = new ENG.MeshStandardMaterial({
    color: 0xd6382e,
    roughness: 0.46,
    metalness: 0.05,
    emissive: 0x3c0703,
    emissiveIntensity: 1,
  });
  // New-item surfaces: wood (spear / horn), bottle glass, paper label, fire,
  // canvas pack and horn bone.
  const wood = new ENG.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.62, metalness: 0.08 });
  const bottle = new ENG.MeshStandardMaterial({
    color: 0x4f7a4a,
    roughness: 0.15,
    metalness: 0.05,
    transparent: true,
    opacity: 0.58,
    emissive: 0x0e1a0d,
    emissiveIntensity: 0.5,
  });
  const paper = new ENG.MeshStandardMaterial({ color: 0xe9dcc0, roughness: 0.85, metalness: 0.0 });
  const fire = new ENG.MeshBasicMaterial({ color: 0xffb14a, toneMapped: false });
  const canvas = new ENG.MeshStandardMaterial({ color: 0x4a4f3a, roughness: 0.92, metalness: 0.05 });
  const bone = new ENG.MeshStandardMaterial({
    color: 0xd8c9a8,
    roughness: 0.5,
    metalness: 0.15,
    side: ENG.DoubleSide,
    emissive: 0x1a1610,
    emissiveIntensity: 0.6,
  });

  // ── Blade: grip → guard → collar → lofted blade, seen from the hand ──────
  const blade = new ENG.Group(); // animated pivot (Game rotates this)
  const sword = new ENG.Group(); // the design, at its resting pose

  const stations = bladeStations();
  const bladeBody = new ENG.Mesh(bladeGeometry(stations), [steel, bevel]);
  bladeBody.name = 'blade-body';

  // Energy edge: a fine glowing tube riding the cutting edge all the way in.
  const edgeCurve = new ENG.CatmullRomCurve3(
    stations.slice(0, -1).map((s) => new ENG.Vector3(0, s.y - s.h, s.z)),
  );
  const edge = new ENG.Mesh(new ENG.TubeGeometry(edgeCurve, 26, 0.0042, 4, false), glow);

  const fullerL = new ENG.Mesh(fullerGeometry(stations, 1, 0.16, 0.52), glow);
  const fullerR = new ENG.Mesh(fullerGeometry(stations, -1, 0.16, 0.52), glow);

  const guard = new ENG.Mesh(guardGeometry(), darkSteel);
  guard.name = 'guard';
  // Guard gem: a shard of the same energy as the edge, caged in the guard.
  const gem = new ENG.Mesh(new ENG.OctahedronGeometry(0.0135, 0), glowCore);
  gem.position.set(0, 0.001, 0.004);
  gem.scale.set(1, 1.1, 0.62);

  // Collar over the blade root (habaki) — hides the open section.
  const collar = new ENG.Mesh(new ENG.BoxGeometry(0.042, 0.122, 0.026), machined);
  collar.position.set(0.0, 0.003, 0.025);
  const collarLip = new ENG.Mesh(new ENG.BoxGeometry(0.046, 0.128, 0.006), darkSteel);
  collarLip.position.set(0.0, 0.003, 0.012);

  // Grip: slim tapered handle, a leather wrap, and a steel ferrule at the guard.
  const grip = new ENG.Mesh(new ENG.CylinderGeometry(0.0165, 0.0145, 0.128, 10), wrap);
  grip.rotation.x = Math.PI / 2;
  grip.position.set(0, -0.003, 0.1);
  // Dense wrap: thin rings, slightly canted, alternating cord and shadow —
  // reads as cord wound over a cord grip rather than as separate discs.
  const wraps: ENG.Mesh[] = [];
  for (let i = 0; i < 9; i++) {
    const ring = new ENG.Mesh(new ENG.TorusGeometry(0.0166, 0.0022, 4, 12), i % 2 ? wrap : darkSteel);
    ring.position.set(0, -0.003, 0.046 + i * 0.0142);
    ring.rotation.z = (i % 2 ? 1 : -1) * 0.28;
    wraps.push(ring);
  }
  const ferrule = new ENG.Mesh(new ENG.CylinderGeometry(0.0178, 0.0178, 0.011, 10), machined);
  ferrule.rotation.x = Math.PI / 2;
  ferrule.position.set(0, -0.003, 0.038);

  // Pommel: a turned cap and collar, with the energy core on the butt.
  const pommel = new ENG.Mesh(new ENG.CylinderGeometry(0.0182, 0.0158, 0.021, 10), machined);
  pommel.rotation.x = Math.PI / 2;
  pommel.position.set(0, -0.003, 0.174);
  const pommelRing = new ENG.Mesh(new ENG.TorusGeometry(0.0179, 0.0032, 4, 12), darkSteel);
  pommelRing.position.set(0, -0.003, 0.169);
  const pommelCore = new ENG.Mesh(new ENG.CylinderGeometry(0.0062, 0.0062, 0.005, 8), glow);
  pommelCore.rotation.x = Math.PI / 2;
  pommelCore.position.set(0, -0.003, 0.187);

  sword.add(
    bladeBody, edge, fullerL, fullerR, guard, gem, collar, collarLip,
    grip, ferrule, pommel, pommelRing, pommelCore, ...wraps,
  );
  // Resting pose: rolled so the right face (and its fuller) catches the view,
  // tipped a little nose-up. The Game's swing rotation is added on top.
  sword.rotation.set(0.16, -0.1, -0.62);

  blade.add(sword);
  blade.scale.setScalar(0.62);
  blade.position.set(0.22, -0.17, -0.48);

  // ── Frag: ribbed shell + a warm fuse band ────────────────────────────────
  const frag = new ENG.Group();
  const body = new ENG.Mesh(new ENG.IcosahedronGeometry(0.075, 1), shell);
  const ring = new ENG.Mesh(new ENG.TorusGeometry(0.077, 0.008, 6, 18), band);
  ring.rotation.x = Math.PI / 2;
  const cap = new ENG.Mesh(new ENG.CylinderGeometry(0.03, 0.034, 0.035, 10), steel);
  cap.position.y = 0.082;
  const lever = new ENG.Mesh(new ENG.BoxGeometry(0.014, 0.075, 0.022), steel);
  lever.position.set(0.03, 0.07, 0.01);
  lever.rotation.z = -0.35;
  frag.add(body, ring, cap, lever);
  frag.scale.setScalar(0.75);
  frag.position.set(0.17, -0.17, -0.45);
  frag.rotation.set(-0.2, 0.5, 0.1);

  // ── Med kit: a latch case with a red cross ───────────────────────────────
  // The med kit is used in place, never thrown, so it has its own prop instead
  // of sharing the frag shell: a pale case, a steel lid and latches, and a red
  // cross on the face the camera sees (+Z, toward the eye).
  const medkit = new ENG.Group();
  const kitCase = new ENG.Mesh(new ENG.BoxGeometry(0.17, 0.112, 0.062), kitBody);
  kitCase.name = 'medkit-body';
  const kitLid = new ENG.Mesh(new ENG.BoxGeometry(0.176, 0.02, 0.066), kitEdge);
  kitLid.position.y = 0.048;
  const crossV = new ENG.Mesh(new ENG.BoxGeometry(0.03, 0.07, 0.006), kitRed);
  crossV.position.set(0, -0.004, 0.034);
  const crossH = new ENG.Mesh(new ENG.BoxGeometry(0.07, 0.03, 0.006), kitRed);
  crossH.position.set(0, -0.004, 0.034);
  const kitHandle = new ENG.Mesh(new ENG.TorusGeometry(0.027, 0.0065, 6, 14), kitEdge);
  kitHandle.position.set(0, 0.066, 0);
  const latches: ENG.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const latch = new ENG.Mesh(new ENG.BoxGeometry(0.018, 0.022, 0.012), kitEdge);
    latch.position.set(sx * 0.058, 0.03, 0.034);
    latches.push(latch);
  }
  // Two straps across the case: a quick read of "equipment", not ordnance.
  const straps: ENG.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const strap = new ENG.Mesh(new ENG.BoxGeometry(0.012, 0.116, 0.066), kitEdge);
    strap.position.set(sx * 0.032, 0, 0);
    straps.push(strap);
  }
  medkit.add(kitCase, kitLid, crossV, crossH, kitHandle, ...latches, ...straps);
  medkit.scale.setScalar(0.78);
  medkit.position.set(0.17, -0.17, -0.45);
  medkit.rotation.set(-0.06, -0.32, 0.05);

  // ── Chainsaw: engine housing, top loop handle, bar with chain + teeth ────
  const chainsaw = new ENG.Group();
  const saw = new ENG.Group();
  const sawCase = new ENG.Mesh(new ENG.BoxGeometry(0.11, 0.13, 0.2), darkSteel);
  sawCase.position.set(0, 0.0, 0.02);
  const sawCover = new ENG.Mesh(new ENG.BoxGeometry(0.09, 0.03, 0.14), machined);
  sawCover.position.set(0, 0.07, 0.02);
  const sawHandle = new ENG.Mesh(new ENG.BoxGeometry(0.036, 0.028, 0.16), wrap);
  sawHandle.position.set(0, 0.115, 0.04);
  for (const z of [0.11, -0.03]) {
    const post = new ENG.Mesh(new ENG.BoxGeometry(0.036, 0.06, 0.028), wrap);
    post.position.set(0, 0.08, z);
    saw.add(post);
  }
  const sawBar = new ENG.Mesh(new ENG.BoxGeometry(0.016, 0.1, 0.52), steel);
  sawBar.position.set(0, -0.005, -0.36);
  for (const y of [0.045, -0.055]) {
    const rail = new ENG.Mesh(new ENG.BoxGeometry(0.028, 0.016, 0.5), darkSteel);
    rail.position.set(0, y, -0.36);
    saw.add(rail);
  }
  const sawTip = new ENG.Mesh(new ENG.CylinderGeometry(0.05, 0.05, 0.028, 16), darkSteel);
  sawTip.rotation.z = Math.PI / 2;
  sawTip.position.set(0, -0.005, -0.61);
  for (let i = 0; i < 9; i++) {
    for (const y of [0.058, -0.068]) {
      const tooth = new ENG.Mesh(new ENG.BoxGeometry(0.03, 0.012, 0.018), machined);
      tooth.position.set(0, y, -0.14 - i * 0.05);
      saw.add(tooth);
    }
  }
  for (const sx of [1, -1]) {
    const strip = new ENG.Mesh(new ENG.BoxGeometry(0.004, 0.014, 0.44), glow);
    strip.position.set(sx * 0.0105, -0.005, -0.36);
    saw.add(strip);
  }
  const sawVent = new ENG.Mesh(new ENG.BoxGeometry(0.114, 0.014, 0.1), band);
  sawVent.position.set(0, -0.02, 0.04);
  saw.add(sawCase, sawCover, sawHandle, sawBar, sawTip, sawVent);
  saw.rotation.set(0.12, -0.12, -0.55);
  chainsaw.add(saw);
  chainsaw.scale.setScalar(0.62);
  chainsaw.position.set(0.22, -0.17, -0.48);

  // ── Spear: long wooden shaft, wrapped grip, steel leaf head ──────────────
  const spear = new ENG.Group();
  const pike = new ENG.Group();
  const shaft = new ENG.Mesh(new ENG.CylinderGeometry(0.013, 0.015, 1.4, 10), wood);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.set(0, 0, -0.26);
  const shaftWrap = new ENG.Mesh(new ENG.CylinderGeometry(0.018, 0.018, 0.16, 10), wrap);
  shaftWrap.rotation.x = Math.PI / 2;
  shaftWrap.position.set(0, 0, 0.06);
  const buttCap = new ENG.Mesh(new ENG.CylinderGeometry(0.019, 0.016, 0.04, 10), machined);
  buttCap.rotation.x = Math.PI / 2;
  buttCap.position.set(0, 0, 0.45);
  const spearCollar = new ENG.Mesh(new ENG.CylinderGeometry(0.022, 0.016, 0.08, 10), machined);
  spearCollar.rotation.x = Math.PI / 2;
  spearCollar.position.set(0, 0, -0.98);
  const spearHead = new ENG.Mesh(new ENG.ConeGeometry(0.046, 0.24, 4), steel);
  spearHead.rotation.x = -Math.PI / 2;
  spearHead.position.set(0, 0, -1.13);
  const spearRing = new ENG.Mesh(new ENG.TorusGeometry(0.026, 0.004, 6, 14), glow);
  spearRing.position.set(0, 0, -0.9);
  const spearGlow = new ENG.Mesh(new ENG.BoxGeometry(0.006, 0.014, 0.14), glow);
  spearGlow.position.set(0, 0.0, -1.13);
  pike.add(shaft, shaftWrap, buttCap, spearCollar, spearHead, spearRing, spearGlow);
  pike.rotation.set(0.14, -0.08, -0.55);
  spear.add(pike);
  spear.scale.setScalar(0.62);
  spear.position.set(0.22, -0.17, -0.48);

  // ── Molotov: glass bottle, paper label, rag wick and flame ───────────────
  const molotov = new ENG.Group();
  const bottleBody = new ENG.Mesh(new ENG.CylinderGeometry(0.047, 0.052, 0.17, 14), bottle);
  bottleBody.position.y = -0.02;
  const bottleShoulder = new ENG.Mesh(new ENG.CylinderGeometry(0.019, 0.047, 0.06, 14), bottle);
  bottleShoulder.position.y = 0.095;
  const bottleNeck = new ENG.Mesh(new ENG.CylinderGeometry(0.017, 0.018, 0.07, 10), bottle);
  bottleNeck.position.y = 0.16;
  const bottleLabel = new ENG.Mesh(new ENG.CylinderGeometry(0.0505, 0.0535, 0.06, 14, 1, true), paper);
  bottleLabel.position.y = -0.03;
  const bottleBase = new ENG.Mesh(new ENG.CylinderGeometry(0.045, 0.045, 0.02, 14), darkSteel);
  bottleBase.position.y = -0.115;
  const bottleRag = new ENG.Mesh(new ENG.CylinderGeometry(0.011, 0.017, 0.06, 8), wrap);
  bottleRag.position.set(0.006, 0.215, 0);
  bottleRag.rotation.z = 0.25;
  const bottleFlame = new ENG.Mesh(new ENG.ConeGeometry(0.022, 0.075, 8), fire);
  bottleFlame.position.set(0.016, 0.27, 0);
  const bottleCore = new ENG.Mesh(new ENG.ConeGeometry(0.011, 0.045, 8), glowCore);
  bottleCore.position.set(0.016, 0.258, 0);
  molotov.add(bottleBody, bottleShoulder, bottleNeck, bottleLabel, bottleBase, bottleRag, bottleFlame, bottleCore);
  molotov.scale.setScalar(0.8);
  molotov.position.set(0.17, -0.17, -0.45);
  molotov.rotation.set(-0.12, 0.45, 0.08);

  // ── Satchel: canvas charge pack with two blocks, straps and a timer ──────
  const satchel = new ENG.Group();
  const packBody = new ENG.Mesh(new ENG.BoxGeometry(0.17, 0.12, 0.085), canvas);
  const packFlap = new ENG.Mesh(new ENG.BoxGeometry(0.172, 0.05, 0.092), wrap);
  packFlap.position.y = 0.04;
  satchel.add(packBody, packFlap);
  for (const sx of [-1, 1]) {
    const strap = new ENG.Mesh(new ENG.BoxGeometry(0.014, 0.125, 0.09), wrap);
    strap.position.x = sx * 0.045;
    const block = new ENG.Mesh(new ENG.BoxGeometry(0.05, 0.08, 0.02), kitEdge);
    block.position.set(sx * 0.04, -0.005, 0.05);
    const blockBand = new ENG.Mesh(new ENG.BoxGeometry(0.054, 0.014, 0.024), wrap);
    blockBand.position.set(sx * 0.04, 0.01, 0.05);
    satchel.add(strap, block, blockBand);
  }
  const timer = new ENG.Mesh(new ENG.BoxGeometry(0.055, 0.038, 0.012), darkSteel);
  timer.position.set(0.045, 0.035, 0.047);
  const timerScreen = new ENG.Mesh(new ENG.BoxGeometry(0.04, 0.018, 0.004), band);
  timerScreen.position.set(0.045, 0.035, 0.055);
  const antenna = new ENG.Mesh(new ENG.CylinderGeometry(0.004, 0.004, 0.09, 6), steel);
  antenna.position.set(0.066, 0.085, 0.045);
  satchel.add(timer, timerScreen, antenna);
  satchel.scale.setScalar(0.78);
  satchel.position.set(0.17, -0.17, -0.45);
  satchel.rotation.set(-0.12, 0.4, 0.08);

  // ── Freeze ray: body, flared cryo barrel with rings, glowing emitter,
  // coolant tank and grip ─────────────────────────────────────────────────
  const freeze = new ENG.Group();
  const frBody = new ENG.Mesh(new ENG.BoxGeometry(0.1, 0.08, 0.22), darkSteel);
  frBody.position.set(0, 0, -0.02);
  const frShell = new ENG.Mesh(new ENG.BoxGeometry(0.08, 0.03, 0.16), machined);
  frShell.position.set(0, 0.052, -0.02);
  const frBarrel = new ENG.Mesh(new ENG.CylinderGeometry(0.03, 0.034, 0.14, 14), machined);
  frBarrel.rotation.x = Math.PI / 2;
  frBarrel.position.set(0, 0.005, -0.2);
  const frRingA = new ENG.Mesh(new ENG.TorusGeometry(0.036, 0.006, 6, 14), glow);
  frRingA.position.set(0, 0.005, -0.16);
  const frRingB = new ENG.Mesh(new ENG.TorusGeometry(0.036, 0.006, 6, 14), glow);
  frRingB.position.set(0, 0.005, -0.24);
  const frTip = new ENG.Mesh(new ENG.CylinderGeometry(0.042, 0.028, 0.055, 14), steel);
  frTip.rotation.x = Math.PI / 2;
  frTip.position.set(0, 0.005, -0.3);
  const frEmitter = new ENG.Mesh(new ENG.IcosahedronGeometry(0.03, 1), glowCore);
  frEmitter.position.set(0, 0.005, -0.33);
  const frTank = new ENG.Mesh(new ENG.CylinderGeometry(0.032, 0.032, 0.18, 12), glow);
  frTank.rotation.x = Math.PI / 2;
  frTank.position.set(0, -0.062, -0.04);
  const frGrip = new ENG.Mesh(new ENG.BoxGeometry(0.045, 0.12, 0.055), wrap);
  frGrip.position.set(0, -0.085, 0.065);
  frGrip.rotation.x = 0.25;
  const frFin = new ENG.Mesh(new ENG.BoxGeometry(0.03, 0.03, 0.08), machined);
  frFin.position.set(0.02, 0.08, -0.04);
  freeze.add(frBody, frShell, frBarrel, frRingA, frRingB, frTip, frEmitter, frTank, frGrip, frFin);
  freeze.scale.setScalar(0.85);
  freeze.position.set(0.17, -0.17, -0.45);
  freeze.rotation.set(-0.06, -0.32, 0.05);

  // ── War horn: a curved horn with a mouthpiece, grip and bright bell ──────
  const horn = new ENG.Group();
  const hornBody = new ENG.Mesh(
    taperTube([[0, 0.01, 0.12], [0.012, 0.015, 0.0], [0.035, 0.03, -0.14], [0.07, 0.05, -0.3], [0.09, 0.065, -0.42]], 0.02, 0.085, 26, 12),
    bone,
  );
  const hornMouth = new ENG.Mesh(new ENG.CylinderGeometry(0.014, 0.02, 0.05, 10), machined);
  hornMouth.rotation.x = Math.PI / 2;
  hornMouth.position.set(0, 0.012, 0.14);
  const hornBand = new ENG.Mesh(new ENG.TorusGeometry(0.03, 0.005, 6, 12), machined);
  hornBand.position.set(0.006, 0.014, 0.05);
  const hornBell = new ENG.Mesh(new ENG.TorusGeometry(0.08, 0.007, 6, 16), band);
  hornBell.position.set(0.088, 0.064, -0.42);
  const hornGrip = new ENG.Mesh(new ENG.BoxGeometry(0.042, 0.125, 0.05), wrap);
  hornGrip.position.set(0.018, -0.055, -0.05);
  hornGrip.rotation.x = 0.15;
  horn.add(hornBody, hornMouth, hornBand, hornBell, hornGrip);
  horn.scale.setScalar(0.85);
  horn.position.set(0.17, -0.17, -0.45);
  horn.rotation.set(-0.06, -0.32, 0.05);

  group.add(blade, frag, medkit, chainsaw, spear, molotov, satchel, freeze, horn);

  const geometries = new Set<ENG.BufferGeometry>();
  const materials = new Set<ENG.Material>();
  group.traverse((o) => {
    const mesh = o as ENG.Mesh;
    if (!mesh.isMesh) return;
    geometries.add(mesh.geometry);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) materials.add(m);
  });

  return {
    group,
    blade,
    frag,
    medkit,
    chainsaw,
    spear,
    molotov,
    satchel,
    freeze,
    horn,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
