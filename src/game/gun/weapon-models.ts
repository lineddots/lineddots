import * as ENG from '@lined/engine';
import { mergeGeometries } from '@lined/engine/addons/utils/BufferGeometryUtils.js';
import type { GunId } from '../constants';
import type { RailgunFinish } from '../cosmetics';
import { localRail, nowMs } from '../fx/rail-state';
import type { RailgunLod, RailgunModel } from '../weapon-model';
import { makeMuzzleFlash } from '../weapon-model';
import { STOCK_FINISH } from './gun-material';
import { boltGeo, chamferBox, cylZ, stations, torusZ, tube } from './custom/kit';
import { makeTicker } from './custom/ticker';

// ─────────────────────────────────────────────────────────────────────────
// The OTHER guns' first-person models. Every weapon used to draw the railgun
// viewmodel; these give the rifle, shotgun, sniper, RPG and both sidearms a
// silhouette of their own (the railgun keeps weapon-model.ts).
//
// Same model space as the railgun (weapon-model.ts header): the grip / trigger
// point is the origin, the barrel runs down −Z, up is +Y, ~1 unit = 1 m at
// scale 1. Each build reports its own muzzle point, so the local beam and the
// discharge flare leave the barrel the player actually sees. A gun may carry a
// cosmetic `packageScale` (sidearms), which only changes how big the model
// reads in hand — never where it points.
//
// Cost: all solid parts are merged into one mesh per surface material and the
// geometry is built once per gun and shared by every build (never disposed).
// Materials are per instance (the Game's fire glow drives their emissive) and
// are freed by dispose(). No per-frame work beyond the viewmodel muzzle hook,
// which the railgun has too.
// ─────────────────────────────────────────────────────────────────────────

type Bucket = 'body' | 'metal' | 'steel' | 'dark' | 'accent' | 'glass' | 'shell' | 'wood';
const BUCKETS: readonly Bucket[] = ['body', 'metal', 'steel', 'dark', 'accent', 'glass', 'shell', 'wood'];

type V3 = [number, number, number];
type Shape = { geo: ENG.BufferGeometry; at: V3; rot?: V3 };
type Parts = Record<Bucket, Shape[]>;
type GunPlan = { parts: Parts; muzzle: V3; accent: number; packageScale?: number };

class Plan {
  readonly parts: Parts = { body: [], metal: [], steel: [], dark: [], accent: [], glass: [], shell: [], wood: [] };

  add(bucket: Bucket, geo: ENG.BufferGeometry, at: V3, rot?: V3): this {
    this.parts[bucket].push({ geo, at, rot });
    return this;
  }

  // The same part on both flanks (±X), including the tilt about Y / Z.
  addBoth(bucket: Bucket, geo: ENG.BufferGeometry, at: V3, rot?: V3): this {
    this.add(bucket, geo, at, rot);
    return this.add(bucket, geo, [-at[0], at[1], at[2]], rot ? [rot[0], -rot[1], -rot[2]] : undefined);
  }
}

// A part set that only shows on the detailed build (rail / sights / ribs).
function detail(p: Plan, bucket: Bucket, hi: boolean, geo: ENG.BufferGeometry, at: V3, rot?: V3): void {
  if (hi) p.add(bucket, geo, at, rot);
}

// Trigger guard: a bottom bar plus a post at each end running up into the
// frame (`top` = a little inside the frame), so the loop never floats free.
function triggerGuard(p: Plan, o: { z: number; len: number; y: number; top: number; w?: number }): void {
  const w = o.w ?? 0.028;
  const h = Math.max(0.008, o.top - o.y);
  p.add('dark', chamferBox(w, 0.01, o.len, 0.002), [0, o.y, o.z]);
  for (const end of [-1, 1]) {
    p.add('dark', chamferBox(w * 0.7, h + 0.006, 0.008, 0.002), [0, o.y + h / 2, o.z + end * (o.len / 2 - 0.004)]);
  }
}

// Hex-head fasteners on a surface, their axis pointing out of it (the kit's
// bolt: head + washer). ~3 mm heads read as bright machined dots at viewmodel
// size — the cheapest way to make a flat receiver look assembled.
function bolts(p: Plan, bucket: Bucket, at: V3[], r: number, axis: 'x' | '-x' | 'y' | 'z' | '-z'): void {
  for (const a of at) p.add(bucket, boltGeo(r, axis), a);
}

const AXIS_X = new ENG.Vector3(1, 0, 0);
const AXIS_Y = new ENG.Vector3(0, 1, 0);
const AXIS_Z = new ENG.Vector3(0, 0, 1);

// A part sitting in a tilted parent's local frame: `offset` is rotated the same
// way laid() rotates a part (X then Y then Z) and added to the parent's `at`,
// so grip / magazine / foregrip detail stays glued to the tilted part.
function inFrame(at: V3, rot: V3, offset: V3): { at: V3; rot: V3 } {
  const v = new ENG.Vector3(offset[0], offset[1], offset[2]);
  v.applyAxisAngle(AXIS_X, rot[0]).applyAxisAngle(AXIS_Y, rot[1]).applyAxisAngle(AXIS_Z, rot[2]);
  return { at: [at[0] + v.x, at[1] + v.y, at[2] + v.z], rot };
}

// A thin cable / wire run along a curve (trigger wiring, a sling, a gas line).
function cable(p: Plan, bucket: Bucket, pts: V3[], r = 0.0035): void {
  p.add(bucket, tube(pts, r, 24, 5), [0, 0, 0]);
}

// Trigger blade inside the guard (the guards are built empty otherwise).
function triggerBlade(p: Plan, z: number, y: number): void {
  p.add('dark', chamferBox(0.008, 0.02, 0.006, 0.002), [0, y, z], [0.22, 0, 0]);
}

// ── Geometry prep + merge ───────────────────────────────────────────────────
// Every primitive is flattened to the same attribute set (position + normal)
// so a bucket merges into ONE geometry, and the rotation happens about the
// part's own centre before it is moved into place.
// The source is CLONED: addBoth() hands the same geometry in twice (it is
// placed on both flanks), so transforming in place would move the second copy
// twice as far.
function laid(s: Shape): ENG.BufferGeometry {
  let g = s.geo.clone();
  if (g.index) {
    const flat = g.toNonIndexed();
    g.dispose();
    g = flat;
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (s.rot) {
    g.rotateX(s.rot[0]);
    g.rotateY(s.rot[1]);
    g.rotateZ(s.rot[2]);
  }
  g.translate(s.at[0], s.at[1], s.at[2]);
  return g;
}

const geoCache = new Map<string, Partial<Record<Bucket, ENG.BufferGeometry>>>();

// One merged geometry per bucket, built once per gun and shared (userData.shared:
// never dispose it).
function bucketGeometries(key: string, parts: Parts): Partial<Record<Bucket, ENG.BufferGeometry>> {
  let out = geoCache.get(key);
  if (out) return out;
  out = {};
  for (const bucket of BUCKETS) {
    const list = parts[bucket];
    if (list.length === 0) continue;
    const laidList = list.map(laid);
    const merged = mergeGeometries(laidList, false) ?? laidList[0];
    for (const g of laidList) if (g !== merged) g.dispose();
    // The plan is used once; its source geometries were only inputs.
    for (const s of list) s.geo.dispose();
    merged.name = `${key}-${bucket}`;
    merged.computeBoundingSphere();
    merged.userData.shared = true;
    out[bucket] = merged;
  }
  geoCache.set(key, out);
  return out;
}

// ── Surfaces ────────────────────────────────────────────────────────────────
// A dim world key light reaches the viewmodel layer (renderer.ts), so the
// receiver carries a little self-light to keep its facets readable — the same
// trick the blade prop uses (item-model.ts).
type Mats = {
  body: ENG.MeshStandardMaterial;
  metal: ENG.MeshStandardMaterial;
  steel: ENG.MeshStandardMaterial;
  dark: ENG.MeshStandardMaterial;
  accent: ENG.MeshBasicMaterial; // energy parts: MeshBasic so the glow knob reads
  glass: ENG.MeshBasicMaterial;
  shell: ENG.MeshStandardMaterial;
  wood: ENG.MeshStandardMaterial;
};

const ACCENT_REST = 1.1; // under the bloom threshold (1.5)

function makeMats(accent: number): Mats {
  return {
    body: new ENG.MeshStandardMaterial({
      color: 0x3a4759, roughness: 0.55, metalness: 0.34, emissive: 0x121b26, emissiveIntensity: 1.3,
    }),
    metal: new ENG.MeshStandardMaterial({
      color: 0x93a2b4, roughness: 0.4, metalness: 0.68, emissive: 0x16202c, emissiveIntensity: 1,
    }),
    // Polished machined steel: pins, screws, bolt bodies, crowns. Brighter and
    // cooler than `metal` so small parts read against the flat receiver.
    steel: new ENG.MeshStandardMaterial({
      color: 0xd4e0ec, roughness: 0.28, metalness: 0.52, emissive: 0x26333f, emissiveIntensity: 1.15,
    }),
    dark: new ENG.MeshStandardMaterial({ color: 0x232b36, roughness: 0.8, metalness: 0.16 }),
    accent: new ENG.MeshBasicMaterial({ color: accent, toneMapped: false }),
    glass: new ENG.MeshBasicMaterial({ color: 0x9fdcff, toneMapped: false }),
    shell: new ENG.MeshStandardMaterial({ color: 0x8a2f1c, roughness: 0.55, metalness: 0.35 }),
    wood: new ENG.MeshStandardMaterial({ color: 0x5d3a22, roughness: 0.6, metalness: 0.08 }),
  };
}

// Energy parts are unlit, so the Game's fire glow is expressed as brightness
// on their colour (the railgun's coils do the same with radiance).
function setAccent(m: Mats, accent: number, k: number, glass = 0x2f6f95): void {
  m.accent.color.setHex(accent).multiplyScalar(k);
  m.glass.color.setHex(glass).multiplyScalar(Math.min(1.3, k));
}

// A finish palette is a "paint chip" (see gun-material.ts): raise a colour to a
// minimum luminance so a dark chip still reads as painted metal, not black.
function liftColor(hex: number, minLum: number, keepTint = 1): ENG.Color {
  const c = new ENG.Color(hex);
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  if (l >= minLum) return c;
  if (l <= 0) return c.setScalar(minLum);
  const tinted = c.clone().multiplyScalar(minLum / l);
  return c.setScalar(minLum).lerp(tinted, keepTint);
}

// `gun.stock` carries the railgun's factory colours: it must leave the other
// guns exactly as they are, so the default look is unchanged.
function isStockFinish(f: RailgunFinish): boolean {
  return (
    f.body === STOCK_FINISH.body &&
    f.metal === STOCK_FINISH.metal &&
    f.metalLt === STOCK_FINISH.metalLt &&
    f.accent === STOCK_FINISH.accent &&
    f.accentHot === STOCK_FINISH.accentHot
  );
}

// ── The guns ────────────────────────────────────────────────────────────────
// Model space: grip at the origin, muzzle down −Z. Each plan matches the
// railgun's reach (~1.3 long, butt near +Z 0.45) so the hip placement and the
// motion track read the same (fairness: screen coverage is similar).

// Pulse Rifle: a boxy carbine. Receiver + ventilated handguard, a top rail with
// a rear sight, a curved magazine in front of the grip, a skeletal stock and an
// energy cell in each flank.
function rifle(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('body', chamferBox(0.074, 0.084, 0.34, 0.008), [0, 0.05, 0.02]);
  p.add('body', chamferBox(0.062, 0.062, 0.34, 0.008), [0, 0.052, -0.35]);
  // Handguard vent slots (three a side) + the cut under the barrel.
  for (let i = 0; i < 3; i++) {
    p.addBoth('dark', chamferBox(0.004, 0.03, 0.052, 0.001), [0.033, 0.056, -0.24 - i * 0.08]);
  }
  p.add('dark', chamferBox(0.03, 0.02, 0.2, 0.003), [0, 0.016, -0.34]);
  // Barrel (back inside the handguard) + brake.
  p.add('metal', cylZ(0.013, 0.013, 0.28, 12), [0, 0.056, -0.65]);
  p.add('metal', cylZ(0.022, 0.021, 0.06, 12), [0, 0.056, -0.81]);
  p.add('dark', chamferBox(0.05, 0.012, 0.02, 0.002), [0, 0.056, -0.805]);
  // Top rail, rear notch + front post.
  p.add('metal', chamferBox(0.036, 0.012, 0.3, 0.003), [0, 0.096, -0.02]);
  for (let i = 0; i < (hi ? 6 : 0); i++) {
    p.add('dark', chamferBox(0.038, 0.006, 0.008, 0.001), [0, 0.101, 0.1 - i * 0.05]);
  }
  p.addBoth('metal', chamferBox(0.008, 0.026, 0.016, 0.002), [0.014, 0.108, 0.11]);
  p.add('metal', chamferBox(0.008, 0.03, 0.01, 0.002), [0, 0.112, -0.62]);
  // Curved magazine (well + a tilted body + its floor plate).
  p.add('dark', chamferBox(0.052, 0.055, 0.09, 0.005), [0, -0.018, -0.09]);
  p.add('dark', chamferBox(0.048, 0.095, 0.082, 0.006), [0, -0.088, -0.105], [0.25, 0, 0]);
  p.add('dark', chamferBox(0.052, 0.014, 0.086, 0.003), [0, -0.138, -0.118], [0.25, 0, 0]);
  // Grip, trigger guard, stock + cheek riser + butt pad.
  p.add('dark', chamferBox(0.042, 0.12, 0.052, 0.006), [0, -0.07, 0.075], [0.3, 0, 0]);
  triggerGuard(p, { z: 0.035, len: 0.11, y: -0.024, top: 0.006 });
  p.add('body', stations([[0.18, 0.066, 0.075, 0.055], [0.44, 0.078, 0.115, 0.03]], 0.006), [0, 0, 0]);
  p.add('body', chamferBox(0.038, 0.022, 0.15, 0.004), [0, 0.098, 0.22]);
  p.add('dark', chamferBox(0.082, 0.135, 0.024, 0.006), [0, 0.028, 0.455]);
  // Energy cells (the fire glow pops on these).
  p.addBoth('accent', chamferBox(0.006, 0.032, 0.1, 0.002), [0.039, 0.05, -0.02]);
  p.add('accent', chamferBox(0.02, 0.006, 0.07, 0.002), [0, 0.104, 0.02]);
  // ── Fitted detail (always) ────────────────────────────────────────────────
  // Front sight tower (the post needs something under it), gas block + tube.
  p.add('metal', chamferBox(0.026, 0.054, 0.026, 0.004), [0, 0.086, -0.62]);
  p.add('steel', cylZ(0.004, 0.004, 0.032, 8), [0, 0.114, -0.62]);
  p.add('dark', chamferBox(0.04, 0.038, 0.034, 0.004), [0, 0.058, -0.5]);
  p.add('steel', cylZ(0.0045, 0.0045, 0.17, 8), [0, 0.078, -0.42]);
  // Ejection port with a round in the chamber, brass deflector, trigger blade.
  p.add('dark', chamferBox(0.006, 0.028, 0.08, 0.002), [0.036, 0.058, -0.025]);
  p.add('shell', chamferBox(0.008, 0.015, 0.024, 0.002), [0.038, 0.058, -0.015]);
  p.add('metal', chamferBox(0.012, 0.012, 0.032, 0.002), [0.03, 0.076, 0.055], [0, 0, -0.55]);
  triggerBlade(p, 0.032, -0.018);
  // Fore-end side rails and the sling loop under the stock.
  p.addBoth('dark', chamferBox(0.005, 0.05, 0.16, 0.002), [0.032, 0.052, -0.4]);
  p.add('steel', torusZ(0.011, 0.003, 5, 12), [0, -0.026, 0.435], [0, Math.PI / 2, 0]);
  if (hi) {
    // Continuous picatinny: receiver teeth, then a shorter handguard rail.
    for (let i = 0; i < 8; i++) p.add('dark', chamferBox(0.034, 0.005, 0.008, 0.0012), [0, 0.104, 0.1 - i * 0.028]);
    p.add('metal', chamferBox(0.028, 0.01, 0.2, 0.003), [0, 0.089, -0.3]);
    for (let i = 0; i < 6; i++) p.add('dark', chamferBox(0.026, 0.004, 0.006, 0.001), [0, 0.094, -0.225 - i * 0.028]);
    // Charging handle on the left flank + its slot.
    p.add('steel', cylZ(0.007, 0.007, 0.05, 8), [-0.03, 0.084, 0.135], [0, Math.PI / 2, 0]);
    p.add('dark', chamferBox(0.004, 0.012, 0.11, 0.0012), [-0.0372, 0.084, 0.085]);
    // Hooded front post + rear aperture ring.
    p.add('metal', torusZ(0.014, 0.0032, 5, 12), [0, 0.114, -0.624]);
    p.add('metal', torusZ(0.012, 0.0032, 5, 12), [0, 0.112, 0.112]);
    // Receiver screws.
    bolts(p, 'steel', [[-0.0372, 0.082, 0.14], [-0.0372, 0.082, -0.1], [-0.0372, 0.028, 0.12]], 0.0034, '-x');
    bolts(p, 'steel', [[0.0372, 0.028, 0.12], [0.0372, 0.082, 0.14]], 0.0034, 'x');
    // Magazine ribs (in the magazine's frame) + a floor-plate lip.
    for (let i = 0; i < 3; i++) {
      const f = inFrame([0, -0.088, -0.105], [0.25, 0, 0], [0, -0.03 + i * 0.024, 0.036]);
      p.add('steel', chamferBox(0.032, 0.0045, 0.006, 0.001), f.at, f.rot);
    }
    // Grip finger grooves + stock adjustment hole.
    for (let i = 0; i < 3; i++) {
      const f = inFrame([0, -0.07, 0.075], [0.3, 0, 0], [0, 0.026 - i * 0.026, 0.028]);
      p.add('dark', chamferBox(0.034, 0.006, 0.009, 0.002), f.at, f.rot);
    }
    p.add('dark', chamferBox(0.022, 0.022, 0.014, 0.004), [0, 0.028, 0.43]);
  }
  return { parts: p.parts, muzzle: [0, 0.056, -0.86], accent: 0x8ff0ff };
}

// Shotgun: fat smoothbore over a tube magazine, a ribbed pump, a wide receiver
// and a shell card in the flank.
function shotgun(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('metal', cylZ(0.03, 0.03, 0.54, 14), [0, 0.065, -0.3]);
  p.add('metal', cylZ(0.021, 0.021, 0.48, 12), [0, 0.014, -0.28]);
  // Choke + barrel band; the muzzle sits just past the choke.
  p.add('metal', cylZ(0.034, 0.03, 0.05, 14), [0, 0.065, -0.565]);
  p.add('metal', torusZ(0.033, 0.006, 6, 16), [0, 0.065, -0.548]);
  p.add('metal', torusZ(0.023, 0.005, 6, 14), [0, 0.014, -0.5]);
  // Pump: a fat sleeve with ribs.
  p.add('dark', chamferBox(0.086, 0.08, 0.18, 0.012), [0, 0.038, -0.38]);
  for (let i = 0; i < (hi ? 5 : 3); i++) {
    p.add('dark', chamferBox(0.09, 0.086, 0.012, 0.003), [0, 0.038, -0.32 - i * 0.032]);
  }
  // Receiver + ejection port + top rail.
  p.add('body', chamferBox(0.09, 0.1, 0.27, 0.01), [0, 0.045, 0.07]);
  p.addBoth('dark', chamferBox(0.004, 0.028, 0.07, 0.001), [0.046, 0.055, 0.07]);
  p.add('metal', chamferBox(0.03, 0.01, 0.2, 0.003), [0, 0.098, 0.03]);
  detail(p, 'metal', hi, chamferBox(0.008, 0.022, 0.012, 0.002), [0, 0.112, -0.02]);
  // Grip + trigger guard + wide stock.
  p.add('dark', chamferBox(0.045, 0.115, 0.052, 0.006), [0, -0.065, 0.135], [0.3, 0, 0]);
  triggerGuard(p, { z: 0.095, len: 0.1, y: -0.034, top: -0.004 });
  p.add('body', stations([[0.2, 0.07, 0.08, 0.05], [0.4, 0.078, 0.12, 0.02], [0.47, 0.082, 0.13, 0.01]], 0.007), [0, 0, 0]);
  p.add('dark', chamferBox(0.086, 0.14, 0.024, 0.007), [0, 0.02, 0.48]);
  // Shell card: four red hulls in a rack on the receiver flank, forward of
  // the ejection port.
  for (let i = 0; i < 4; i++) {
    p.add('shell', chamferBox(0.014, 0.024, 0.03, 0.004), [0.0475, 0.062, -0.018 - i * 0.033]);
  }
  // A faint heat glow along the loading gate.
  p.add('accent', chamferBox(0.006, 0.008, 0.06, 0.001), [0.047, 0.03, 0.07]);
  // ── Fitted detail (always) ────────────────────────────────────────────────
  // Loading gate, trigger blade, action bars, barrel top rib.
  p.add('steel', chamferBox(0.032, 0.006, 0.05, 0.002), [0, 0.0, 0.07]);
  triggerBlade(p, 0.092, -0.028);
  p.addBoth('steel', chamferBox(0.008, 0.012, 0.16, 0.002), [0.041, 0.03, -0.4]);
  p.add('metal', chamferBox(0.008, 0.005, 0.4, 0.0015), [0, 0.099, -0.32]);
  p.add('steel', cylZ(0.005, 0.004, 0.01, 8), [0, 0.106, -0.535]);
  p.add('steel', torusZ(0.01, 0.003, 5, 12), [0, -0.02, 0.47], [0, Math.PI / 2, 0]);
  if (hi) {
    // Safety button + takedown pin on the right, screws both sides.
    p.add('steel', cylZ(0.0065, 0.0065, 0.008, 8), [0.046, 0.028, 0.15], [0, Math.PI / 2, 0]);
    p.add('steel', cylZ(0.0055, 0.0055, 0.012, 8), [0.047, 0.062, 0.0], [0, Math.PI / 2, 0]);
    bolts(p, 'steel', [[-0.0452, 0.078, 0.14], [-0.0452, 0.078, -0.02]], 0.0038, '-x');
    bolts(p, 'steel', [[0.0452, 0.02, 0.14], [0.0452, 0.078, -0.02]], 0.0038, 'x');
    // Ejection port + hull on the right flank.
    p.add('dark', chamferBox(0.006, 0.032, 0.085, 0.002), [0.0445, 0.06, 0.06]);
    p.add('shell', chamferBox(0.008, 0.02, 0.028, 0.003), [0.0465, 0.06, 0.07]);
    // Barrel bands along the tube + guide rods under the pump.
    p.add('metal', torusZ(0.032, 0.0045, 5, 14), [0, 0.065, -0.2]);
    p.add('metal', torusZ(0.031, 0.004, 5, 14), [0, 0.065, -0.44]);
    p.addBoth('steel', cylZ(0.005, 0.005, 0.24, 8), [0.028, 0.012, -0.36]);
    // Shell card: a brass base under each hull; comb seam on the stock.
    for (let i = 0; i < 4; i++) p.add('steel', chamferBox(0.012, 0.007, 0.012, 0.002), [0.0475, 0.0515, -0.018 - i * 0.033]);
    p.add('dark', chamferBox(0.05, 0.005, 0.2, 0.0015), [0, 0.084, 0.34]);
    for (let i = 0; i < 3; i++) p.add('dark', chamferBox(0.06, 0.008, 0.006, 0.002), [0, 0.06 - i * 0.03, 0.4925]);
  }
  return { parts: p.parts, muzzle: [0, 0.065, -0.595], accent: 0xffb46a };
}

// Sniper: a long heavy barrel with a brake, a big scope on two rings, a bolt
// handle, a cheek-raised stock and a folded bipod.
function sniper(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('body', chamferBox(0.07, 0.088, 0.36, 0.008), [0, 0.05, 0.03]);
  p.add('metal', cylZ(0.013, 0.013, 0.74, 12), [0, 0.058, -0.41]);
  p.add('metal', cylZ(0.024, 0.021, 0.1, 12), [0, 0.058, -0.82]);
  for (let i = 0; i < (hi ? 3 : 0); i++) {
    p.add('dark', chamferBox(0.05, 0.009, 0.018, 0.001), [0, 0.058, -0.8 - i * 0.032]);
  }
  // Scope: body, objective bell, eyepiece, rings, lenses.
  p.add('dark', cylZ(0.032, 0.032, 0.28, 14), [0, 0.158, -0.02]);
  p.add('metal', cylZ(0.036, 0.043, 0.06, 14), [0, 0.158, -0.19]);
  p.add('metal', cylZ(0.038, 0.034, 0.05, 14), [0, 0.158, 0.14]);
  p.add('glass', cylZ(0.029, 0.029, 0.008, 14), [0, 0.158, -0.219]);
  p.add('glass', cylZ(0.025, 0.025, 0.006, 14), [0, 0.158, 0.167]);
  p.add('metal', torusZ(0.034, 0.007, 6, 18), [0, 0.158, 0.1]);
  p.add('metal', torusZ(0.034, 0.007, 6, 18), [0, 0.158, -0.12]);
  p.addBoth('metal', chamferBox(0.012, 0.05, 0.05, 0.003), [0.03, 0.115, 0.1]);
  p.addBoth('metal', chamferBox(0.012, 0.05, 0.05, 0.003), [0.03, 0.115, -0.12]);
  // Bolt handle + knob (a cylinder laid along X).
  p.add('metal', cylZ(0.008, 0.008, 0.06, 8), [0.06, 0.058, 0.1], [0, Math.PI / 2, 0]);
  p.add('metal', cylZ(0.016, 0.016, 0.018, 10), [0.09, 0.058, 0.1], [0, Math.PI / 2, 0]);
  // Magazine, grip, trigger guard, cheek-raised stock, butt pad.
  p.add('dark', chamferBox(0.052, 0.095, 0.11, 0.006), [0, -0.028, -0.03]);
  p.add('dark', chamferBox(0.042, 0.12, 0.052, 0.006), [0, -0.07, 0.085], [0.3, 0, 0]);
  triggerGuard(p, { z: 0.045, len: 0.11, y: -0.034, top: 0.004 });
  p.add('body', stations([[0.2, 0.058, 0.07, 0.05], [0.44, 0.066, 0.1, 0.02], [0.51, 0.072, 0.12, 0.01]], 0.006), [0, 0, 0]);
  p.add('body', chamferBox(0.04, 0.03, 0.15, 0.006), [0, 0.104, 0.25]);
  p.add('dark', chamferBox(0.074, 0.125, 0.022, 0.007), [0, 0.02, 0.52]);
  // Folded bipod: a mount under the fore-end with two legs tucked along it.
      p.add('metal', chamferBox(0.05, 0.014, 0.03, 0.003), [0, 0.032, -0.42]);
  p.addBoth('metal', chamferBox(0.008, 0.008, 0.2, 0.002), [0.024, 0.041, -0.52], [0, 0.1, 0]);
  // Status strip on the receiver flank (the fire glow).
  p.addBoth('accent', chamferBox(0.005, 0.012, 0.09, 0.001), [0.037, 0.06, 0.0]);
  // ── Fitted detail (always) ────────────────────────────────────────────────
  // Trigger blade, magazine floor plate, scope rail.
  triggerBlade(p, 0.042, -0.022);
  p.add('steel', chamferBox(0.052, 0.009, 0.105, 0.002), [0, -0.078, -0.03]);
  p.add('metal', chamferBox(0.05, 0.008, 0.34, 0.002), [0, 0.105, 0.02]);
  p.add('steel', torusZ(0.01, 0.003, 5, 12), [0, -0.02, 0.48], [0, Math.PI / 2, 0]);
  if (hi) {
    // Turrets (elevation on top, windage on the right), a sunshade and the
    // etched reticle sitting on the objective lens.
    p.add('metal', cylZ(0.016, 0.016, 0.026, 12), [0, 0.2, -0.02], [Math.PI / 2, 0, 0]);
    p.add('steel', cylZ(0.008, 0.008, 0.014, 8), [0, 0.217, -0.02], [Math.PI / 2, 0, 0]);
    p.add('metal', cylZ(0.015, 0.015, 0.024, 12), [0.05, 0.158, -0.02], [0, Math.PI / 2, 0]);
    bolts(p, 'steel', [[0.0305, 0.132, 0.1], [0.0305, 0.098, 0.1], [0.0305, 0.132, -0.12], [0.0305, 0.098, -0.12]], 0.0032, 'x');
    p.add('accent', chamferBox(0.03, 0.0016, 0.002, 0.0005), [0, 0.158, -0.2695]);
    p.add('accent', chamferBox(0.0016, 0.03, 0.002, 0.0005), [0, 0.158, -0.2695]);
    // Barrel fluting, bolt body + shroud.
    p.addBoth('dark', chamferBox(0.005, 0.006, 0.42, 0.0015), [0.011, 0.066, -0.42]);
    p.add('dark', chamferBox(0.005, 0.006, 0.42, 0.0015), [0, 0.071, -0.42]);
    p.add('steel', cylZ(0.012, 0.012, 0.1, 10), [0.05, 0.058, 0.12], [0, Math.PI / 2, 0]);
    // Bipod feet + pivot bolts, cheek-piece screws, butt-pad slots.
    p.addBoth('steel', cylZ(0.009, 0.007, 0.022, 8), [0.026, 0.037, -0.622], [0, 0.1, 0]);
    bolts(p, 'steel', [[0.026, 0.038, -0.42]], 0.0035, 'x');
    p.addBoth('steel', cylZ(0.006, 0.006, 0.016, 8), [0.021, 0.104, 0.25], [0, Math.PI / 2, 0]);
    for (let i = 0; i < 3; i++) p.add('dark', chamferBox(0.06, 0.008, 0.005, 0.002), [0, 0.02 - i * 0.028, 0.5315]);
  }
  return { parts: p.parts, muzzle: [0, 0.058, -0.88], accent: 0xbfe2ff };
}

// RPG: a fat launch tube with a flared rear venturi, a conical warhead, a
// pistol grip and a forward grip, rings and a flip-up sight.
function rpg(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('body', cylZ(0.059, 0.059, 0.92, 18), [0, 0.05, -0.24]);
  // Rear venturi (opens toward the shooter) + its lip.
  p.add('metal', cylZ(0.088, 0.059, 0.1, 18), [0, 0.05, 0.27]);
  p.add('dark', cylZ(0.09, 0.09, 0.012, 18), [0, 0.05, 0.322]);
  // Cooling rings down the tube.
  for (let i = 0; i < (hi ? 4 : 2); i++) {
    p.add('metal', torusZ(0.062, 0.005, 6, 18), [0, 0.05, -0.04 - i * 0.14]);
  }
  // Warhead: a long cone out of the tube mouth, a fuse nub at the tip.
  p.add('body', cylZ(0.053, 0.011, 0.17, 16), [0, 0.05, -0.755]);
  p.add('metal', cylZ(0.012, 0.006, 0.05, 8), [0, 0.05, -0.865]);
  p.add('accent', torusZ(0.046, 0.006, 6, 16), [0, 0.05, -0.73]);
  p.add('metal', cylZ(0.06, 0.06, 0.03, 18), [0, 0.05, -0.675]);
  // Pistol grip + trigger guard + foregrip.
  p.add('dark', chamferBox(0.05, 0.135, 0.058, 0.008), [0, -0.075, 0.06], [0.22, 0, 0]);
  triggerGuard(p, { z: 0.015, len: 0.11, y: -0.026, top: -0.004, w: 0.032 });
  p.add('dark', chamferBox(0.042, 0.11, 0.052, 0.008), [0, -0.035, -0.28], [-0.18, 0, 0]);
  // Sight: a flip-up frame + rear notch on the tube's spine.
  p.add('metal', chamferBox(0.012, 0.04, 0.014, 0.003), [0, 0.115, -0.16]);
  p.add('metal', chamferBox(0.026, 0.01, 0.014, 0.002), [0, 0.14, -0.16]);
  p.add('metal', chamferBox(0.012, 0.03, 0.014, 0.003), [0, 0.11, 0.05]);
  p.add('metal', chamferBox(0.024, 0.008, 0.014, 0.002), [0, 0.13, 0.05]);
  // Stencilled stripe along the flank, hugging the tube.
  p.addBoth('shell', chamferBox(0.004, 0.012, 0.16, 0.001), [0.058, 0.05, -0.18]);
  // ── Fitted detail (always) ────────────────────────────────────────────────
  // Trigger housing + blade, and the fire-control cable down the right flank.
  p.add('dark', chamferBox(0.052, 0.032, 0.09, 0.005), [0, -0.008, 0.03]);
  triggerBlade(p, 0.03, -0.028);
  cable(p, 'dark', [[0.028, -0.05, 0.055], [0.062, -0.005, 0.0], [0.062, 0.028, -0.12]]);
  // Warhead fins and venturi vanes (four each, radial).
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    p.add('dark', chamferBox(0.004, 0.03, 0.09, 0.001), [Math.cos(a) * 0.05, 0.05 + Math.sin(a) * 0.05, -0.69], [0, 0, a - Math.PI / 2]);
    p.add('dark', chamferBox(0.004, 0.026, 0.07, 0.001), [Math.cos(a) * 0.078, 0.05 + Math.sin(a) * 0.078, 0.29], [0, 0, a - Math.PI / 2]);
  }
  if (hi) {
    // Rear aperture ring over the flip-up frame; a stencil plate bolted to the
    // left flank.
    p.add('metal', torusZ(0.011, 0.003, 5, 12), [0, 0.131, 0.046]);
    p.add('metal', chamferBox(0.008, 0.032, 0.1, 0.002), [-0.056, 0.06, -0.34]);
    bolts(p, 'steel', [[-0.0605, 0.074, -0.38], [-0.0605, 0.046, -0.3]], 0.0032, '-x');
    // Foregrip grooves + the second cable (igniter, left side).
    for (let i = 0; i < 3; i++) {
      const f = inFrame([0, -0.035, -0.28], [-0.18, 0, 0], [0, 0.02 - i * 0.024, -0.027]);
      p.add('dark', chamferBox(0.036, 0.006, 0.008, 0.002), f.at, f.rot);
    }
    cable(p, 'steel', [[-0.02, -0.04, 0.05], [-0.052, -0.005, 0.02], [-0.058, 0.03, -0.28]], 0.0025);
    // Venturi lip screws.
    bolts(p, 'steel', [[0.0, 0.14, 0.322], [0.0, -0.04, 0.322]], 0.004, 'y');
  }
  return { parts: p.parts, muzzle: [0, 0.05, -0.9], accent: 0xff7a3c };
}

// Handgun: a compact slide pistol — slide with serrations, a short barrel, a
// frame with a trigger guard and an angled grip.
function handgun(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('metal', chamferBox(0.036, 0.044, 0.29, 0.005), [0, 0.072, -0.1]);
  // Serrations at the rear of the slide.
  for (let i = 0; i < (hi ? 4 : 2); i++) {
    p.add('dark', chamferBox(0.038, 0.028, 0.006, 0.001), [0, 0.072, 0.02 - i * 0.018]);
  }
  p.add('dark', cylZ(0.014, 0.014, 0.05, 12), [0, 0.072, -0.27]);
  p.add('metal', torusZ(0.018, 0.004, 6, 14), [0, 0.072, -0.292]);
  p.add('body', chamferBox(0.034, 0.03, 0.22, 0.005), [0, 0.034, -0.07]);
  // Grip (angled back) with a beavertail, base plate, trigger guard loop.
  // Rear frame web: the grip sits behind the dust cover, so this is what makes
  // the pistol read as one piece instead of a floating grip.
  p.add('body', chamferBox(0.036, 0.052, 0.112, 0.006), [0, 0.022, 0.074]);
  p.add('dark', chamferBox(0.044, 0.154, 0.062, 0.008), [0, -0.066, 0.064], [0.4, 0, 0]);
  p.add('dark', chamferBox(0.046, 0.012, 0.06, 0.004), [0, -0.143, 0.101], [0.4, 0, 0]);
  p.add('body', chamferBox(0.03, 0.016, 0.05, 0.004), [0, 0.048, 0.055], [0.35, 0, 0]);
  triggerGuard(p, { z: -0.035, len: 0.08, y: -0.022, top: 0.024, w: 0.026 });
  // Sights + a status dot in the flank.
  p.add('metal', chamferBox(0.008, 0.012, 0.01, 0.002), [0, 0.1, -0.22]);
  p.addBoth('metal', chamferBox(0.008, 0.011, 0.012, 0.002), [0.012, 0.1, 0.02]);
  p.addBoth('accent', chamferBox(0.004, 0.008, 0.05, 0.001), [0.018, 0.046, -0.06]);
  // ── Fitted detail (always) ────────────────────────────────────────────────
  // Trigger blade, ejection port, front cocking serrations.
  p.add('dark', chamferBox(0.007, 0.016, 0.005, 0.002), [0, -0.014, -0.03], [0.22, 0, 0]);
  p.add('dark', chamferBox(0.005, 0.024, 0.055, 0.002), [0.0175, 0.078, -0.035]);
  for (let i = 0; i < 3; i++) p.add('dark', chamferBox(0.038, 0.026, 0.005, 0.001), [0, 0.072, -0.215 - i * 0.016]);
  if (hi) {
    // Takedown lever, slide stop, mag release.
    p.add('steel', cylZ(0.0075, 0.0075, 0.01, 8), [0.0175, 0.05, -0.14], [0, Math.PI / 2, 0]);
    p.add('steel', chamferBox(0.004, 0.01, 0.032, 0.0015), [0.0165, 0.05, 0.005]);
    p.add('dark', cylZ(0.006, 0.006, 0.008, 8), [-0.0175, 0.036, 0.042], [0, Math.PI / 2, 0]);
    // Accessory rail teeth under the dust cover.
    for (let i = 0; i < 3; i++) p.add('dark', chamferBox(0.02, 0.005, 0.006, 0.001), [0, 0.017, -0.09 - i * 0.026]);
    // Rear notch bar between the posts, fibre dot on the front post.
    p.add('dark', chamferBox(0.008, 0.004, 0.012, 0.001), [0, 0.096, 0.02]);
    p.add('accent', chamferBox(0.005, 0.005, 0.003, 0.001), [0, 0.105, -0.222]);
    // Front-strap ridges + the mag base lip.
    for (let i = 0; i < 3; i++) {
      const f = inFrame([0, -0.066, 0.064], [0.4, 0, 0], [0, 0.02 - i * 0.024, -0.032]);
      p.add('dark', chamferBox(0.036, 0.006, 0.007, 0.002), f.at, f.rot);
    }
    p.add('steel', chamferBox(0.028, 0.004, 0.052, 0.0015), [0, -0.141, 0.119], [0.4, 0, 0]);
  }
  return { parts: p.parts, muzzle: [0, 0.072, -0.32], accent: 0x8af2ff, packageScale: 1.55 };
}

// Revolver: a wheelgun — ribbed barrel, a fluted cylinder, a hammer spur, a
// wooden grip and a long ejector rod.
function revolver(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('body', chamferBox(0.038, 0.062, 0.21, 0.006), [0, 0.058, 0.0]);
  p.add('metal', cylZ(0.017, 0.017, 0.3, 12), [0, 0.072, -0.26]);
  p.add('metal', cylZ(0.021, 0.021, 0.045, 12), [0, 0.072, -0.425]);
  p.add('metal', chamferBox(0.013, 0.012, 0.28, 0.002), [0, 0.096, -0.26]);
  p.add('metal', cylZ(0.008, 0.008, 0.2, 8), [0, 0.044, -0.25]);
  // Cylinder: body + end flanges + flutes.
  p.add('metal', cylZ(0.046, 0.046, 0.11, 14), [0, 0.062, -0.055]);
  p.add('dark', torusZ(0.047, 0.004, 6, 16), [0, 0.062, -0.005]);
  p.add('dark', torusZ(0.047, 0.004, 6, 16), [0, 0.062, -0.105]);
  for (let i = 0; i < (hi ? 6 : 0); i++) {
    const a = (i * Math.PI * 2) / 6;
    p.add('dark', chamferBox(0.012, 0.006, 0.085, 0.001),
      [Math.cos(a) * 0.046, 0.062 + Math.sin(a) * 0.046, -0.055], [0, 0, a - Math.PI / 2]);
  }
  // Hammer spur at the rear of the frame.
  p.add('metal', chamferBox(0.014, 0.032, 0.022, 0.003), [0, 0.104, 0.1], [-0.35, 0, 0]);
  // Grip (wood), its frame web, trigger guard, sights.
  p.add('body', chamferBox(0.036, 0.046, 0.06, 0.006), [0, 0.006, 0.08]);
  p.add('wood', chamferBox(0.038, 0.145, 0.058, 0.01), [0, -0.07, 0.08], [0.42, 0, 0]);
  triggerGuard(p, { z: 0.0, len: 0.1, y: -0.022, top: 0.024, w: 0.026 });
  p.add('metal', chamferBox(0.008, 0.014, 0.01, 0.002), [0, 0.108, -0.4]);
  p.add('accent', chamferBox(0.006, 0.006, 0.006, 0.001), [0, 0.108, -0.395]);
  p.addBoth('accent', chamferBox(0.004, 0.006, 0.06, 0.001), [0.019, 0.05, -0.2]);
  // ── Fitted detail (always) ────────────────────────────────────────────────
  // Trigger blade, ejector-rod shroud, muzzle crown.
  triggerBlade(p, 0.0, -0.01);
  p.add('metal', chamferBox(0.016, 0.018, 0.22, 0.003), [0, 0.038, -0.27]);
  p.add('steel', torusZ(0.019, 0.003, 5, 14), [0, 0.072, -0.444]);
  if (hi) {
    // Top-strap grooves + rear notch, cylinder bolt notches, release latch.
    p.addBoth('dark', chamferBox(0.004, 0.004, 0.14, 0.001), [0.012, 0.089, 0.02]);
    p.add('dark', chamferBox(0.011, 0.005, 0.013, 0.001), [0, 0.095, 0.075]);
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 6 + (i * Math.PI * 2) / 3;
      p.add('dark', chamferBox(0.009, 0.006, 0.032, 0.001), [Math.cos(a) * 0.046, 0.062 + Math.sin(a) * 0.046, -0.055], [0, 0, a - Math.PI / 2]);
    }
    p.add('steel', chamferBox(0.006, 0.014, 0.032, 0.0015), [-0.0195, 0.05, 0.055]);
    // Hammer checkering + a medallion in each grip panel.
    for (let i = 0; i < 3; i++) p.add('dark', chamferBox(0.013, 0.003, 0.003, 0.0008), [0, 0.104 + i * 0.005, 0.105 - i * 0.004], [-0.35, 0, 0]);
    p.addBoth('steel', cylZ(0.009, 0.009, 0.004, 12), [0.0198, -0.06, 0.09], [0, Math.PI / 2, 0]);
  }
  return { parts: p.parts, muzzle: [0, 0.072, -0.45], accent: 0xffd08a, packageScale: 1.3 };
}

// Grenade launcher: a short, fat tube over a side-loading drum, a stubby flared
// muzzle, a top leaf sight, a pistol grip and a foregrip. Wider and blunter
// than the RPG so the two read apart in hand.
function gl(hi: boolean): GunPlan {
  const p = new Plan();
  // The tube.
  p.add('body', cylZ(0.062, 0.062, 0.62, 18), [0, 0.055, -0.2]);
  // Muzzle collar and its chamfered lip.
  p.add('metal', cylZ(0.076, 0.062, 0.095, 18), [0, 0.055, -0.53]);
  p.add('dark', cylZ(0.079, 0.079, 0.014, 18), [0, 0.055, -0.578]);
  // Breech block at the rear of the tube.
  p.add('metal', cylZ(0.072, 0.072, 0.07, 18), [0, 0.055, 0.13]);
  p.add('accent', torusZ(0.064, 0.005, 6, 18), [0, 0.055, 0.09]);
  // Side-loading drum: a fat cylinder across the tube, dark end caps on both
  // flanks and six chamber mouths on the visible face.
  p.add('metal', cylZ(0.092, 0.092, 0.13, 16), [0, 0.0, -0.16], [0, Math.PI / 2, 0]);
  for (const sx of [-1, 1]) {
    p.add('dark', cylZ(0.094, 0.094, 0.016, 16), [sx * 0.072, 0.0, -0.16], [0, Math.PI / 2, 0]);
  }
  if (hi) {
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      p.add('body', cylZ(0.022, 0.022, 0.012, 8), [0.078, Math.cos(a) * 0.06, -0.16 + Math.sin(a) * 0.06], [0, Math.PI / 2, 0]);
    }
  }
  // Pistol grip, trigger housing and guard, foregrip under the tube.
  p.add('dark', chamferBox(0.05, 0.14, 0.058, 0.008), [0, -0.078, 0.075], [0.24, 0, 0]);
  p.add('dark', chamferBox(0.054, 0.034, 0.1, 0.005), [0, -0.006, 0.03]);
  triggerGuard(p, { z: 0.012, len: 0.11, y: -0.03, top: -0.004, w: 0.032 });
  triggerBlade(p, 0.03, -0.032);
  p.add('dark', chamferBox(0.044, 0.105, 0.05, 0.008), [0, -0.038, -0.33], [-0.16, 0, 0]);
  // Top rail and leaf sight (rear notch, front post).
  p.add('metal', chamferBox(0.036, 0.012, 0.34, 0.003), [0, 0.122, -0.2]);
  p.add('metal', chamferBox(0.03, 0.032, 0.014, 0.003), [0, 0.142, 0.02]);
  p.add('metal', chamferBox(0.012, 0.03, 0.012, 0.002), [0, 0.142, -0.4]);
  // Flank stencil plate and a hinge pin for the drum.
  p.addBoth('shell', chamferBox(0.004, 0.016, 0.2, 0.001), [0.062, 0.06, -0.24]);
  p.add('steel', cylZ(0.012, 0.012, 0.2, 10), [0, 0.0, -0.05], [0, Math.PI / 2, 0]);
  if (hi) {
    bolts(p, 'steel', [[0.0325, 0.13, 0.1], [0.0325, 0.13, -0.36], [-0.0325, 0.13, 0.1], [-0.0325, 0.13, -0.36]], 0.0032, 'y');
    cable(p, 'steel', [[-0.028, -0.04, 0.06], [-0.06, -0.005, -0.02], [-0.066, 0.03, -0.3]], 0.0025);
  }
  return { parts: p.parts, muzzle: [0, 0.055, -0.6], accent: 0xc8ff5a };
}

// Uzi: a compact spray SMG — a slab receiver under a squared top cover, a
// short shrouded barrel, a long straight magazine ahead of the grip and a stub
// of a stock at the rear. Smaller and boxier than any primary, so it reads as a
// sidearm in hand.
function uzi(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('body', chamferBox(0.05, 0.07, 0.3, 0.006), [0, 0.072, -0.1]);
  p.add('metal', chamferBox(0.046, 0.016, 0.31, 0.004), [0, 0.113, -0.1]);
  // Barrel in a slotted shroud, with a crowned muzzle.
  p.add('metal', cylZ(0.017, 0.017, 0.1, 12), [0, 0.076, -0.275]);
  p.add('dark', cylZ(0.026, 0.026, 0.09, 12), [0, 0.076, -0.255]);
  p.add('steel', torusZ(0.021, 0.004, 6, 14), [0, 0.076, -0.322]);
  // Long straight magazine ahead of the grip, plus its base plate.
  p.add('dark', chamferBox(0.036, 0.2, 0.05, 0.006), [0, -0.045, -0.16], [0.06, 0, 0]);
  p.add('steel', chamferBox(0.038, 0.014, 0.052, 0.003), [0, -0.142, -0.166], [0.06, 0, 0]);
  // Grip, frame web, trigger guard, rear stock stub.
  p.add('dark', chamferBox(0.042, 0.13, 0.06, 0.008), [0, -0.05, 0.01], [0.28, 0, 0]);
  p.add('body', chamferBox(0.05, 0.05, 0.08, 0.006), [0, 0.03, 0.03]);
  triggerGuard(p, { z: -0.02, len: 0.09, y: -0.02, top: 0.03, w: 0.026 });
  triggerBlade(p, -0.02, -0.012);
  p.add('metal', chamferBox(0.02, 0.03, 0.05, 0.004), [0, 0.08, 0.07]);
  // Sights: a front post and a rear notch, both on the top cover.
  p.add('metal', chamferBox(0.008, 0.014, 0.01, 0.002), [0, 0.128, -0.32]);
  p.add('metal', chamferBox(0.03, 0.012, 0.008, 0.002), [0, 0.127, -0.02]);
  // Slab accent stripe down each flank.
  p.addBoth('accent', chamferBox(0.004, 0.01, 0.16, 0.001), [0.026, 0.08, -0.1]);
  if (hi) {
    // Ejection port, charging knob, magazine release, sling loop.
    p.add('dark', chamferBox(0.005, 0.022, 0.06, 0.002), [0.0255, 0.084, -0.04]);
    p.add('steel', chamferBox(0.012, 0.012, 0.014, 0.003), [-0.028, 0.115, 0.0]);
    p.add('steel', chamferBox(0.006, 0.012, 0.03, 0.0015), [0.026, 0.05, -0.11]);
    p.addBoth('steel', cylZ(0.005, 0.005, 0.008, 8), [0.03, 0.02, 0.06], [0, Math.PI / 2, 0]);
  }
  return { parts: p.parts, muzzle: [0, 0.076, -0.33], accent: 0xffb066, packageScale: 1.3 };
}

// Flare gun: a break-action flare pistol — one fat tube with a collared muzzle,
// a hinged breech, a stubby hammer and a steep grip. The accent band at the
// muzzle is the one hot colour on an otherwise plain gun.
function flare(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('metal', cylZ(0.04, 0.04, 0.26, 14), [0, 0.085, -0.14]);
  p.add('dark', cylZ(0.047, 0.047, 0.05, 14), [0, 0.085, -0.285]);
  p.add('metal', torusZ(0.046, 0.006, 6, 16), [0, 0.085, -0.312]);
  // Hinged breech block with its pin across the frame.
  p.add('body', chamferBox(0.058, 0.09, 0.09, 0.008), [0, 0.06, 0.03]);
  p.addBoth('steel', cylZ(0.008, 0.008, 0.062, 8), [0, 0.03, 0.0], [0, Math.PI / 2, 0]);
  // Frame web, angled grip, guard, hammer spur.
  p.add('body', chamferBox(0.04, 0.05, 0.09, 0.006), [0, 0.02, 0.04]);
  p.add('dark', chamferBox(0.044, 0.15, 0.062, 0.008), [0, -0.06, 0.075], [0.38, 0, 0]);
  p.add('dark', chamferBox(0.046, 0.012, 0.06, 0.004), [0, -0.135, 0.105], [0.38, 0, 0]);
  triggerGuard(p, { z: 0.0, len: 0.09, y: -0.02, top: 0.028, w: 0.026 });
  triggerBlade(p, 0.0, -0.012);
  p.add('metal', chamferBox(0.014, 0.03, 0.02, 0.003), [0, 0.115, 0.05], [-0.35, 0, 0]);
  // Bead sight up front, accent band behind the collar.
  p.add('metal', chamferBox(0.008, 0.012, 0.01, 0.002), [0, 0.128, -0.25]);
  p.add('accent', torusZ(0.041, 0.005, 6, 14), [0, 0.085, -0.23]);
  if (hi) {
    p.add('accent', chamferBox(0.005, 0.008, 0.07, 0.001), [0, 0.128, -0.06]);
    bolts(p, 'steel', [[0.032, 0.085, -0.2], [-0.032, 0.085, -0.2]], 0.0032, 'x');
    for (let i = 0; i < 3; i++) {
      const f = inFrame([0, -0.06, 0.075], [0.38, 0, 0], [0, 0.02 - i * 0.024, -0.032]);
      p.add('dark', chamferBox(0.036, 0.006, 0.007, 0.002), f.at, f.rot);
    }
  }
  return { parts: p.parts, muzzle: [0, 0.085, -0.34], accent: 0xff5a1f, packageScale: 1.25 };
}

// Burst Rifle: a bullpup three-shot rifle — a long receiver with the magazine
// behind the grip, a compact barrel under a short shroud, a triple-port muzzle
// brake (one port per shot of the volley), a low optic and a foregrip.
function burst(hi: boolean): GunPlan {
  const p = new Plan();
  // Bullpup body: one long slab from the barrel shroud to the butt pad.
  p.add('body', chamferBox(0.076, 0.092, 0.46, 0.009), [0, 0.052, 0.1]);
  p.add('body', chamferBox(0.062, 0.068, 0.2, 0.008), [0, 0.056, -0.24]);
  for (let i = 0; i < 3; i++) {
    p.addBoth('dark', chamferBox(0.004, 0.028, 0.05, 0.001), [0.032, 0.056, -0.17 - i * 0.06]);
  }
  // Barrel + three-chamber muzzle brake.
  p.add('metal', cylZ(0.014, 0.014, 0.2, 12), [0, 0.056, -0.42]);
  p.add('metal', chamferBox(0.058, 0.05, 0.13, 0.008), [0, 0.056, -0.55]);
  for (let i = 0; i < 3; i++) {
    p.add('dark', chamferBox(0.062, 0.012, 0.026, 0.002), [0, 0.056, -0.5 - i * 0.036]);
  }
  p.add('steel', torusZ(0.021, 0.004, 6, 14), [0, 0.056, -0.615]);
  // Magazine behind the grip (bullpup): well, straight body, floor plate.
  p.add('dark', chamferBox(0.05, 0.06, 0.1, 0.005), [0, -0.012, 0.2]);
  p.add('dark', chamferBox(0.046, 0.13, 0.086, 0.006), [0, -0.085, 0.215], [0.14, 0, 0]);
  p.add('steel', chamferBox(0.05, 0.014, 0.09, 0.003), [0, -0.152, 0.228], [0.14, 0, 0]);
  // Grip, trigger guard, blade, butt pad.
  p.add('dark', chamferBox(0.042, 0.12, 0.052, 0.006), [0, -0.07, 0.06], [0.3, 0, 0]);
  triggerGuard(p, { z: 0.025, len: 0.1, y: -0.024, top: 0.006 });
  triggerBlade(p, 0.022, -0.018);
  p.add('dark', chamferBox(0.082, 0.13, 0.026, 0.006), [0, 0.03, 0.335]);
  // Angled foregrip under the shroud.
  p.add('dark', chamferBox(0.038, 0.1, 0.046, 0.007), [0, -0.012, -0.28], [-0.2, 0, 0]);
  // Low optic: rail, hood, rear lens, two posts.
  p.add('metal', chamferBox(0.036, 0.014, 0.24, 0.003), [0, 0.104, 0.06]);
  p.add('dark', chamferBox(0.044, 0.05, 0.07, 0.006), [0, 0.136, 0.04]);
  p.add('glass', chamferBox(0.032, 0.03, 0.006, 0.001), [0, 0.138, 0.078]);
  p.add('accent', chamferBox(0.006, 0.006, 0.004, 0.001), [0, 0.138, 0.005]);
  p.addBoth('metal', chamferBox(0.008, 0.026, 0.014, 0.002), [0.015, 0.118, 0.09]);
  // Ejection port + round on the right flank; flank status strips.
  p.add('dark', chamferBox(0.005, 0.026, 0.075, 0.002), [0.0385, 0.062, 0.19]);
  p.add('shell', chamferBox(0.008, 0.015, 0.024, 0.002), [0.0405, 0.062, 0.18]);
  p.addBoth('accent', chamferBox(0.005, 0.01, 0.1, 0.001), [0.039, 0.07, 0.05]);
  p.add('accent', chamferBox(0.02, 0.005, 0.03, 0.001), [0, 0.101, -0.08]);
  if (hi) {
    // Rail teeth, receiver screws, charging handle on the left, mag ribs.
    for (let i = 0; i < 7; i++) p.add('dark', chamferBox(0.036, 0.005, 0.008, 0.0012), [0, 0.109, 0.16 - i * 0.035]);
    bolts(p, 'steel', [[0.0385, 0.08, 0.05], [0.0385, 0.028, 0.05], [0.0385, 0.08, 0.16]], 0.0034, 'x');
    bolts(p, 'steel', [[-0.0385, 0.08, 0.05], [-0.0385, 0.028, 0.05], [-0.0385, 0.08, -0.06]], 0.0034, '-x');
    p.add('steel', cylZ(0.008, 0.008, 0.05, 8), [-0.05, 0.08, 0.1], [0, Math.PI / 2, 0]);
    p.add('dark', chamferBox(0.004, 0.012, 0.11, 0.0012), [-0.0392, 0.08, 0.07]);
    for (let i = 0; i < 3; i++) {
      const f = inFrame([0, -0.085, 0.215], [0.14, 0, 0], [0, -0.03 + i * 0.03, 0.024]);
      p.add('steel', chamferBox(0.03, 0.0045, 0.006, 0.001), f.at, f.rot);
    }
    // Grip grooves + sling loop.
    for (let i = 0; i < 3; i++) {
      const f = inFrame([0, -0.07, 0.06], [0.3, 0, 0], [0, 0.026 - i * 0.026, 0.028]);
      p.add('dark', chamferBox(0.034, 0.006, 0.009, 0.002), f.at, f.rot);
    }
    p.add('steel', torusZ(0.01, 0.003, 5, 12), [0, -0.02, 0.32], [0, Math.PI / 2, 0]);
  }
  return { parts: p.parts, muzzle: [0, 0.056, -0.63], accent: 0xffd84a };
}

// Wildcat: a light, fast-firing carbine — a slim receiver, a perforated barrel
// shroud, a helical magazine under the barrel, a wire stock and a reflex sight.
function wildcat(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('body', chamferBox(0.062, 0.076, 0.34, 0.008), [0, 0.052, 0.02]);
  // Top cover with vent slots.
  p.add('metal', chamferBox(0.05, 0.018, 0.28, 0.004), [0, 0.094, 0.0]);
  for (let i = 0; i < (hi ? 5 : 3); i++) p.add('dark', chamferBox(0.03, 0.006, 0.02, 0.002), [0, 0.103, 0.1 - i * 0.05]);
  // Perforated shroud around the short barrel.
  p.add('body', cylZ(0.03, 0.028, 0.26, 14), [0, 0.056, -0.28]);
  for (let i = 0; i < (hi ? 4 : 3); i++) {
    for (let j = 0; j < (hi ? 2 : 1); j++) {
      p.addBoth('dark', cylZ(0.0065, 0.0065, 0.01, 8), [0.027, 0.042 + j * 0.028, -0.2 - i * 0.052], [0, Math.PI / 2, 0]);
    }
  }
  p.add('metal', cylZ(0.011, 0.011, 0.14, 12), [0, 0.056, -0.46]);
  p.add('steel', torusZ(0.015, 0.004, 6, 12), [0, 0.056, -0.525]);
  p.add('accent', torusZ(0.019, 0.003, 6, 14), [0, 0.056, -0.4]);
  // Helical magazine under the barrel: fat drum + end rings + hot ring.
  p.add('dark', cylZ(0.044, 0.044, 0.2, 14), [0, -0.002, -0.14]);
  p.add('metal', torusZ(0.045, 0.005, 6, 16), [0, -0.002, -0.24]);
  p.add('metal', torusZ(0.045, 0.005, 6, 16), [0, -0.002, -0.04]);
  p.add('accent', torusZ(0.033, 0.003, 6, 14), [0, -0.002, -0.245]);
  // Grip, guard, trigger.
  p.add('dark', chamferBox(0.042, 0.12, 0.054, 0.006), [0, -0.07, 0.08], [0.3, 0, 0]);
  triggerGuard(p, { z: 0.04, len: 0.1, y: -0.024, top: 0.006 });
  triggerBlade(p, 0.037, -0.018);
  // Wire stock: two rods and a butt plate.
  p.addBoth('steel', cylZ(0.005, 0.005, 0.24, 8), [0.026, 0.05, 0.29]);
  p.add('dark', chamferBox(0.07, 0.1, 0.02, 0.005), [0, 0.026, 0.41]);
  // Reflex sight: base, hood, lens, dot.
  p.add('metal', chamferBox(0.036, 0.012, 0.1, 0.003), [0, 0.108, -0.02]);
  p.add('dark', chamferBox(0.04, 0.04, 0.036, 0.005), [0, 0.134, -0.02]);
  p.add('glass', chamferBox(0.03, 0.028, 0.004, 0.001), [0, 0.136, 0.0]);
  p.add('accent', chamferBox(0.006, 0.006, 0.004, 0.001), [0, 0.136, -0.039]);
  // Flank accent strips + angled foregrip.
  p.addBoth('accent', chamferBox(0.005, 0.009, 0.12, 0.001), [0.032, 0.062, 0.02]);
  p.add('dark', chamferBox(0.036, 0.085, 0.044, 0.007), [0, -0.02, -0.33], [-0.2, 0, 0]);
  // Ejection port + round; mag release.
  p.add('dark', chamferBox(0.005, 0.022, 0.065, 0.002), [0.0315, 0.06, 0.07]);
  p.add('shell', chamferBox(0.008, 0.014, 0.022, 0.002), [0.0335, 0.06, 0.06]);
  p.add('steel', chamferBox(0.008, 0.016, 0.03, 0.002), [0.026, 0.038, -0.01]);
  if (hi) {
    bolts(p, 'steel', [[0.0315, 0.08, 0.14], [0.0315, 0.03, 0.14], [0.0315, 0.08, -0.06]], 0.0032, 'x');
    bolts(p, 'steel', [[-0.0315, 0.08, 0.14], [-0.0315, 0.03, 0.14], [-0.0315, 0.08, -0.06]], 0.0032, '-x');
    // Drum face bolts + cooling fins on the stock.
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      p.add('steel', cylZ(0.005, 0.005, 0.012, 6), [Math.cos(a) * 0.032, -0.002 + Math.sin(a) * 0.032, -0.255]);
    }
    for (let i = 0; i < 3; i++) p.add('dark', chamferBox(0.03, 0.012, 0.02, 0.002), [0, 0.035 + i * 0.026, 0.42]);
  }
  return { parts: p.parts, muzzle: [0, 0.056, -0.54], accent: 0x7dff8a };
}

// Flamethrower: twin fuel tanks under a short receiver frame, a long insulated
// wand with a flared nozzle and pilot ring, a hose from each tank valve and a
// rear shoulder brace.
function flame(hi: boolean): GunPlan {
  const p = new Plan();
  // Twin fuel tanks.
  p.addBoth('body', cylZ(0.06, 0.06, 0.46, 16), [0.07, -0.005, 0.08]);
  for (const z of [-0.05, 0.21]) p.addBoth('metal', torusZ(0.062, 0.006, 6, 16), [0.07, -0.005, z]);
  p.addBoth('dark', cylZ(0.062, 0.062, 0.03, 16), [0.07, -0.005, 0.32]);
  p.addBoth('steel', cylZ(0.016, 0.024, 0.06, 10), [0.07, -0.005, -0.17]);
  // Tank straps and central frame.
  for (const z of [0.02, 0.16]) p.add('metal', chamferBox(0.2, 0.02, 0.028, 0.005), [0, 0.03, z]);
  p.add('body', chamferBox(0.082, 0.09, 0.3, 0.008), [0, 0.06, 0.06]);
  // Fuel level strips on the outer flanks.
  p.addBoth('accent', chamferBox(0.006, 0.014, 0.16, 0.001), [0.131, -0.005, 0.08]);
  // Insulated wand: collar, tube, rings, flared nozzle with lip and pilot ring.
  p.add('metal', chamferBox(0.05, 0.055, 0.07, 0.006), [0, 0.04, -0.13]);
  p.add('metal', cylZ(0.016, 0.016, 0.5, 12), [0, 0.02, -0.46]);
  for (let i = 0; i < (hi ? 4 : 2); i++) p.add('steel', torusZ(0.022, 0.004, 6, 12), [0, 0.02, -0.28 - i * 0.11]);
  p.add('metal', cylZ(0.028, 0.05, 0.1, 16), [0, 0.02, -0.76]);
  p.add('dark', torusZ(0.05, 0.006, 6, 16), [0, 0.02, -0.81]);
  p.add('accent', torusZ(0.026, 0.005, 6, 14), [0, 0.02, -0.705]);
  // Grip, trigger guard, blade, foregrip under the wand, shoulder brace.
  p.add('dark', chamferBox(0.042, 0.12, 0.054, 0.006), [0, -0.07, 0.085], [0.3, 0, 0]);
  triggerGuard(p, { z: 0.045, len: 0.1, y: -0.024, top: 0.008 });
  triggerBlade(p, 0.042, -0.018);
  p.add('dark', chamferBox(0.036, 0.09, 0.046, 0.007), [0, -0.02, -0.34], [-0.18, 0, 0]);
  p.add('dark', chamferBox(0.07, 0.09, 0.022, 0.006), [0, 0.02, 0.375]);
  // Hoses from the tank valves back to the collar.
  cable(p, 'dark', [[0.07, -0.045, -0.2], [0.075, -0.05, -0.27], [0.04, -0.02, -0.3], [0.02, 0.02, -0.17]], 0.011);
  cable(p, 'dark', [[-0.07, -0.045, -0.2], [-0.075, -0.05, -0.27], [-0.04, -0.02, -0.3], [-0.02, 0.02, -0.17]], 0.011);
  // Sights: rail, rear notch, front post.
  p.add('metal', chamferBox(0.03, 0.012, 0.22, 0.003), [0, 0.11, 0.06]);
  p.addBoth('metal', chamferBox(0.008, 0.026, 0.014, 0.002), [0.014, 0.122, 0.13]);
  p.add('metal', chamferBox(0.008, 0.03, 0.012, 0.002), [0, 0.118, -0.1]);
  if (hi) {
    bolts(p, 'steel', [[0.141, -0.04, 0.26], [0.141, -0.04, -0.08]], 0.0036, 'x');
    bolts(p, 'steel', [[-0.141, -0.04, 0.26], [-0.141, -0.04, -0.08]], 0.0036, '-x');
    p.addBoth('steel', torusZ(0.02, 0.004, 5, 12), [0.07, -0.005, -0.21]);
    // Igniter box on the frame flank + a short pilot line to the nozzle.
    p.add('dark', chamferBox(0.018, 0.036, 0.06, 0.004), [0.046, 0.06, 0.06]);
    p.add('accent', chamferBox(0.004, 0.01, 0.03, 0.001), [0.056, 0.062, 0.06]);
    cable(p, 'steel', [[0.046, 0.045, -0.02], [0.04, 0.02, -0.12], [0.022, 0.02, -0.25]], 0.003);
  }
  return { parts: p.parts, muzzle: [0, 0.02, -0.83], accent: 0xff6a2a };
}

// Minigun: a heavy six-barrel rotary gun — a cylindrical receiver drum, a
// barrel cluster held by two clamp rings, an ammo box with a feed chute, a
// carry handle and a motor cap at the rear.
function minigun(hi: boolean): GunPlan {
  const p = new Plan();
  // Receiver drum + band rings + motor cap.
  p.add('body', cylZ(0.085, 0.085, 0.34, 18), [0, 0.06, 0.06]);
  p.add('metal', torusZ(0.088, 0.008, 6, 18), [0, 0.06, -0.06]);
  p.add('metal', torusZ(0.088, 0.008, 6, 18), [0, 0.06, 0.18]);
  p.add('dark', cylZ(0.07, 0.088, 0.07, 18), [0, 0.06, 0.265]);
  p.add('accent', torusZ(0.072, 0.006, 6, 18), [0, 0.06, 0.233]);
  // Gearbox nose.
  p.add('metal', cylZ(0.08, 0.06, 0.1, 18), [0, 0.06, -0.16]);
  // Six barrels around the spindle.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    p.add('metal', cylZ(0.011, 0.011, 0.56, 8), [Math.cos(a) * 0.042, 0.06 + Math.sin(a) * 0.042, -0.5]);
  }
  p.add('dark', cylZ(0.016, 0.016, 0.5, 10), [0, 0.06, -0.48]);
  // Clamp rings, front plate, hot ring.
  p.add('metal', torusZ(0.058, 0.007, 6, 18), [0, 0.06, -0.38]);
  p.add('metal', torusZ(0.058, 0.007, 6, 18), [0, 0.06, -0.72]);
  p.add('dark', cylZ(0.056, 0.056, 0.014, 16), [0, 0.06, -0.765]);
  p.add('accent', torusZ(0.05, 0.004, 6, 16), [0, 0.06, -0.735]);
  // Ammo box on the left flank + feed chute + brass rounds.
  p.add('dark', chamferBox(0.09, 0.16, 0.2, 0.01), [-0.135, 0.0, 0.04]);
  p.add('steel', chamferBox(0.06, 0.012, 0.03, 0.003), [-0.135, -0.085, 0.04]);
  p.add('metal', chamferBox(0.024, 0.07, 0.12, 0.005), [-0.085, 0.055, 0.03]);
  for (let i = 0; i < (hi ? 5 : 3); i++) p.add('steel', chamferBox(0.014, 0.016, 0.022, 0.003), [-0.07, 0.055, 0.08 - i * 0.03]);
  // Grip, guard, trigger.
  p.add('dark', chamferBox(0.044, 0.12, 0.056, 0.006), [0, -0.07, 0.09], [0.28, 0, 0]);
  triggerGuard(p, { z: 0.05, len: 0.11, y: -0.026, top: 0.004, w: 0.03 });
  triggerBlade(p, 0.047, -0.02);
  // Carry handle on top.
  p.add('metal', chamferBox(0.026, 0.06, 0.02, 0.004), [0, 0.16, 0.0]);
  p.add('metal', chamferBox(0.026, 0.06, 0.02, 0.004), [0, 0.16, 0.15]);
  p.add('dark', chamferBox(0.032, 0.02, 0.18, 0.005), [0, 0.195, 0.075]);
  // Flank status strips on the drum + support arm under the barrels.
  p.addBoth('accent', chamferBox(0.005, 0.01, 0.1, 0.001), [0.086, 0.06, 0.06]);
  p.add('metal', chamferBox(0.01, 0.03, 0.016, 0.002), [0, 0.15, -0.14]);
  p.add('dark', chamferBox(0.03, 0.04, 0.36, 0.006), [0, -0.005, -0.46]);
  if (hi) {
    bolts(p, 'steel', [[0.089, 0.02, 0.14], [0.089, 0.1, 0.14], [0.089, 0.02, -0.02], [0.089, 0.1, -0.02]], 0.0036, 'x');
    bolts(p, 'steel', [[-0.089, 0.11, 0.06], [-0.089, 0.11, 0.16]], 0.0036, '-x');
    for (let i = 0; i < 4; i++) p.add('dark', chamferBox(0.12, 0.012, 0.006, 0.001), [0, 0.02 + i * 0.028, 0.302]);
    // Ammo box latches + carry-handle ribs.
    for (const y of [-0.05, 0.05]) p.add('steel', chamferBox(0.012, 0.02, 0.03, 0.002), [-0.182, y, 0.1]);
    for (let i = 0; i < 4; i++) p.add('dark', chamferBox(0.034, 0.006, 0.014, 0.002), [0, 0.203, 0.02 + i * 0.036]);
  }
  return { parts: p.parts, muzzle: [0, 0.06, -0.79], accent: 0xff4a5a };
}

// Spray: a stubby fast-auto SMG — a round receiver, a pepper-pot barrel jacket,
// a fat canister magazine slung under it, a flared nozzle lip and a short rear
// stub.
function spray(hi: boolean): GunPlan {
  const p = new Plan();
  p.add('body', cylZ(0.044, 0.044, 0.3, 14), [0, 0.072, -0.06]);
  p.add('metal', chamferBox(0.05, 0.014, 0.24, 0.003), [0, 0.116, -0.06]);
  // Pepper-pot barrel jacket.
  p.add('metal', cylZ(0.022, 0.022, 0.16, 12), [0, 0.076, -0.26]);
  for (let i = 0; i < (hi ? 4 : 3); i++) p.add('dark', chamferBox(0.05, 0.01, 0.014, 0.002), [0, 0.076, -0.22 - i * 0.032]);
  p.add('steel', torusZ(0.024, 0.005, 6, 14), [0, 0.076, -0.345]);
  p.add('accent', torusZ(0.019, 0.003, 6, 14), [0, 0.076, -0.19]);
  // Canister magazine under the receiver.
  p.add('dark', cylZ(0.048, 0.048, 0.18, 14), [0, -0.004, -0.07]);
  p.add('metal', torusZ(0.05, 0.005, 6, 16), [0, -0.004, -0.15]);
  p.add('metal', torusZ(0.05, 0.005, 6, 16), [0, -0.004, 0.01]);
  p.add('accent', torusZ(0.036, 0.003, 6, 14), [0, -0.004, -0.158]);
  // Rear cap + stub stock.
  p.add('metal', cylZ(0.038, 0.05, 0.05, 14), [0, 0.072, 0.11]);
  p.add('dark', chamferBox(0.05, 0.06, 0.09, 0.008), [0, 0.06, 0.17]);
  // Grip, guard, trigger.
  p.add('dark', chamferBox(0.042, 0.11, 0.052, 0.006), [0, -0.06, 0.085], [0.3, 0, 0]);
  triggerGuard(p, { z: 0.05, len: 0.09, y: -0.02, top: 0.02, w: 0.026 });
  triggerBlade(p, 0.047, -0.014);
  // Sights.
  p.add('metal', chamferBox(0.008, 0.016, 0.01, 0.002), [0, 0.134, -0.31]);
  p.add('metal', chamferBox(0.03, 0.012, 0.008, 0.002), [0, 0.132, 0.02]);
  // Flank stripes.
  p.addBoth('accent', chamferBox(0.005, 0.009, 0.12, 0.001), [0.045, 0.085, -0.06]);
  if (hi) {
    bolts(p, 'steel', [[0.045, 0.1, 0.09], [0.045, 0.1, 0.0]], 0.0032, 'x');
    bolts(p, 'steel', [[-0.045, 0.1, 0.09], [-0.045, 0.1, 0.0]], 0.0032, '-x');
    // Canister ribs + top cover vents.
    for (let i = 0; i < 3; i++) p.add('dark', torusZ(0.049, 0.004, 5, 14), [0, -0.004, -0.11 + i * 0.05]);
    for (let i = 0; i < 3; i++) p.add('dark', chamferBox(0.026, 0.006, 0.018, 0.002), [0, 0.124, 0.02 - i * 0.05]);
  }
  return { parts: p.parts, muzzle: [0, 0.076, -0.37], accent: 0x5ad8ff, packageScale: 1.35 };
}

// Shorty: a sawn-off side-by-side shotgun — two stubby barrels, a breech
// block with twin exposed hammers, a wooden fore-end and a raked wooden grip.
function shorty(hi: boolean): GunPlan {
  const p = new Plan();
  // Side-by-side barrels + muzzle rims + top rib + barrel band.
  p.addBoth('metal', cylZ(0.024, 0.024, 0.36, 14), [0.023, 0.068, -0.19]);
  p.addBoth('steel', torusZ(0.024, 0.004, 6, 14), [0.023, 0.068, -0.36]);
  p.add('dark', chamferBox(0.01, 0.012, 0.34, 0.002), [0, 0.092, -0.19]);
  p.add('metal', chamferBox(0.1, 0.014, 0.03, 0.004), [0, 0.068, -0.32]);
  // Breech block + receiver frame + hinge pin + top lever.
  p.add('metal', chamferBox(0.108, 0.088, 0.12, 0.009), [0, 0.066, 0.035]);
  p.add('body', chamferBox(0.088, 0.06, 0.16, 0.007), [0, 0.025, 0.055]);
  p.add('steel', cylZ(0.009, 0.009, 0.116, 8), [0, 0.025, -0.025], [0, Math.PI / 2, 0]);
  p.add('steel', chamferBox(0.042, 0.008, 0.07, 0.002), [0, 0.113, 0.045]);
  // Twin exposed hammers.
  for (const sx of [-1, 1]) p.add('steel', chamferBox(0.014, 0.042, 0.022, 0.004), [sx * 0.029, 0.118, 0.092], [-0.45, 0, 0]);
  // Wooden fore-end under the barrels.
  p.add('wood', chamferBox(0.09, 0.046, 0.15, 0.012), [0, 0.024, -0.2]);
  for (let i = 0; i < (hi ? 4 : 2); i++) p.add('dark', chamferBox(0.092, 0.006, 0.008, 0.001), [0, 0.024, -0.14 - i * 0.035]);
  // Raked wooden grip + butt plate.
  p.add('wood', chamferBox(0.046, 0.135, 0.062, 0.01), [0, -0.065, 0.14], [0.45, 0, 0]);
  p.add('dark', chamferBox(0.048, 0.016, 0.064, 0.004), [0, -0.125, 0.172], [0.45, 0, 0]);
  // Trigger guard + twin trigger blades.
  triggerGuard(p, { z: 0.085, len: 0.095, y: -0.024, top: 0.004, w: 0.028 });
  triggerBlade(p, 0.075, -0.016);
  p.add('dark', chamferBox(0.007, 0.018, 0.005, 0.002), [0, -0.02, 0.095], [0.22, 0, 0]);
  // Bead sight at the muzzle + flank heat strips.
  p.add('accent', chamferBox(0.008, 0.008, 0.008, 0.001), [0, 0.098, -0.3]);
  p.addBoth('accent', chamferBox(0.004, 0.006, 0.06, 0.001), [0.054, 0.066, 0.03]);
  if (hi) {
    // Grip grooves, breech screws, extractor groove.
    for (let i = 0; i < 3; i++) {
      const f = inFrame([0, -0.065, 0.14], [0.45, 0, 0], [0, 0.03 - i * 0.03, 0.034]);
      p.add('dark', chamferBox(0.034, 0.005, 0.006, 0.0015), f.at, f.rot);
    }
    bolts(p, 'steel', [[0.0545, 0.09, 0.06], [0.0545, 0.04, 0.06]], 0.0036, 'x');
    bolts(p, 'steel', [[-0.0545, 0.09, 0.06], [-0.0545, 0.04, 0.06]], 0.0036, '-x');
    p.add('steel', chamferBox(0.01, 0.01, 0.07, 0.002), [0.023, 0.086, -0.19]);
  }
  return { parts: p.parts, muzzle: [0, 0.068, -0.385], accent: 0xffe0b0, packageScale: 1.15 };
}

const PLANS: Record<Exclude<GunId, 'rail'>, (hi: boolean) => GunPlan> = {
  rifle,
  shotgun,
  sniper,
  rpg,
  gl,
  handgun,
  revolver,
  uzi,
  flare,
  burst,
  wildcat,
  flame,
  minigun,
  spray,
  shorty,
};

// ── Build ───────────────────────────────────────────────────────────────────

// A first-person model for `gun`, shaped like a RailgunModel so the Game's
// viewmodel code treats every gun the same. Null for the railgun (that one is
// weapon-model.ts's own) and for anything unknown (the caller falls back).
export function buildWeaponModel(gun: GunId, opts: { lod?: RailgunLod } = {}): RailgunModel | null {
  if (gun === 'rail') return null;
  const build = PLANS[gun as Exclude<GunId, 'rail'>];
  if (!build) return null;
  const hi = opts.lod !== 'low';
  const spec = build(hi);
  const key = `weapon-${gun}`;
  // The geometry cache is per LOD: the two builds carry different parts, and a
  // third-person ('low') build must never hand its geometry to the viewmodel.
  const geos = bucketGeometries(`${key}-${hi ? 'hi' : 'lo'}`, spec.parts);
  const mats = makeMats(spec.accent);
  // The skin's energy colours, driven by the fire glow (see setGlow below).
  let shade = { accent: spec.accent, glass: 0x2f6f95, flare: spec.accent };
  setAccent(mats, shade.accent, ACCENT_REST, shade.glass);

  const group = new ENG.Group();
  group.name = `weapon-${gun}`;
  const body = new ENG.Group();
  body.scale.setScalar(spec.packageScale ?? 1);
  group.add(body);
  const bucketMat: Record<Bucket, ENG.Material> = {
    body: mats.body,
    metal: mats.metal,
    steel: mats.steel,
    dark: mats.dark,
    accent: mats.accent,
    glass: mats.glass,
    shell: mats.shell,
    wood: mats.wood,
  };
  for (const bucket of BUCKETS) {
    const geo = geos[bucket];
    if (!geo) continue;
    const mesh = new ENG.Mesh(geo, bucketMat[bucket]);
    mesh.name = `${key}-${bucket}`;
    body.add(mesh);
  }

  const muzzle = new ENG.Object3D();
  muzzle.name = `${key}-muzzle`;
  muzzle.position.set(spec.muzzle[0], spec.muzzle[1], spec.muzzle[2]);
  body.add(muzzle);
  const muzzleFlash = makeMuzzleFlash({ ...STOCK_FINISH, accentHot: spec.accent });
  muzzle.add(muzzleFlash);

  // The equipped finish recolours THIS gun's own materials — never swaps in the
  // railgun's model — so each weapon gets its own version of the skin (the
  // same white-and-gold Regalia on a grenade launcher, shaped as a launcher).
  // Patterns stay a railgun treatment; here the palette and the energy colour
  // carry the skin.
  const stockCols = {
    body: mats.body.color.clone(),
    metal: mats.metal.color.clone(),
    steel: mats.steel.color.clone(),
    dark: mats.dark.color.clone(),
    shell: mats.shell.color.clone(),
    wood: mats.wood.color.clone(),
    bodyEm: mats.body.emissive.clone(),
    metalEm: mats.metal.emissive.clone(),
    steelEm: mats.steel.emissive.clone(),
  };
  const paint = (finish: RailgunFinish | undefined) => {
    const f = finish && !isStockFinish(finish) ? finish : null;
    shade = f
      ? { accent: f.accent, glass: f.accentHot, flare: f.accentHot }
      : { accent: spec.accent, glass: 0x2f6f95, flare: spec.accent };
    if (!f) {
      mats.body.color.copy(stockCols.body);
      mats.metal.color.copy(stockCols.metal);
      mats.steel.color.copy(stockCols.steel);
      mats.dark.color.copy(stockCols.dark);
      mats.shell.color.copy(stockCols.shell);
      mats.wood.color.copy(stockCols.wood);
      mats.body.emissive.copy(stockCols.bodyEm);
      mats.metal.emissive.copy(stockCols.metalEm);
      mats.steel.emissive.copy(stockCols.steelEm);
    } else {
      const body = liftColor(f.body, 0.06);
      const metal = liftColor(f.metal, 0.08, 0.45);
      const steel = liftColor(f.metalLt, 0.2, 0.8);
      mats.body.color.copy(body);
      mats.metal.color.copy(metal);
      mats.steel.color.copy(steel);
      // Grips and rails stay dark, just tinted by the skin's body colour.
      mats.dark.color.copy(liftColor(f.body, 0.01, 0.6).multiplyScalar(0.8));
      // Brass hulls, stencil plates and grips follow the skin's metal.
      mats.shell.color.copy(liftColor(f.metalLt, 0.1));
      mats.wood.color.copy(liftColor(f.metal, 0.05));
      mats.body.emissive.copy(body).multiplyScalar(0.22);
      mats.metal.emissive.copy(metal).multiplyScalar(0.14);
      mats.steel.emissive.copy(steel).multiplyScalar(0.12);
    }
    setAccent(mats, shade.accent, ACCENT_REST, shade.glass);
    muzzleFlash.material.color
      .setHex(shade.flare)
      .lerp(new ENG.Color(0xffffff), 0.3)
      .multiplyScalar(2.4);
  };

  // The Game's viewmodel code reads the accent material's emissive to pop the
  // gun on fire. These parts are MeshBasic (so no shader extras), so instead
  // expose a standard-material stand-in whose emissiveIntensity it can drive…
  // and route that knob onto the accent parts' brightness below.
  const glow = new ENG.MeshStandardMaterial();
  const setGlow = (k: number) => setAccent(mats, shade.accent, k, shade.glass);

  // Mirror the Game's emissiveIntensity drive onto the unlit accent parts (the
  // visible energy strips/cells). `glow.emissiveIntensity` is written every
  // frame by the render loop, so a per-frame hook is the cheap way to follow it.
  const tick = makeTicker(() => {
    const parent = group.parent as (ENG.Object3D & { isCamera?: boolean }) | null;
    if (parent?.isCamera) {
      localRail.muzzle = muzzle;
      localRail.muzzleSeenMs = nowMs();
    }
    setGlow(0.55 + glow.emissiveIntensity * 0.5);
  });
  group.add(tick);
  paint(undefined);

  return {
    group,
    muzzle,
    glow,
    muzzleFlash,
    modelKey: key,
    setCharge() {
      /* no charge display on these guns */
    },
    notifyFire() {
      /* the Game's glow knob handles the flash */
    },
    setFinish(finish?: RailgunFinish) {
      paint(finish);
    },
    setLowSpec() {
      /* every build is already the cheap one */
    },
    setStreak() {
      /* killstreak sheen is a railgun finish quality */
    },
    setKillstreak() {
      /* ditto */
    },
    setFestive() {
      /* ditto */
    },
    setStrangeKills() {
      /* ditto */
    },
    dispose() {
      mats.body.dispose();
      mats.metal.dispose();
      mats.steel.dispose();
      mats.dark.dispose();
      mats.accent.dispose();
      mats.glass.dispose();
      mats.shell.dispose();
      mats.wood.dispose();
      glow.dispose();
      muzzleFlash.material.dispose();
    },
  };
}
