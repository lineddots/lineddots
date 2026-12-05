import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GunId } from '../constants';
import type { RailgunFinish } from '../cosmetics';
import { localRail, nowMs } from '../fx/rail-state';
import type { RailgunLod, RailgunModel } from '../weapon-model';
import { makeMuzzleFlash } from '../weapon-model';
import { STOCK_FINISH } from './gun-material';
import { chamferBox, cylZ, stations, torusZ } from './custom/kit';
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

type Bucket = 'body' | 'metal' | 'dark' | 'accent' | 'glass' | 'shell' | 'wood';
const BUCKETS: readonly Bucket[] = ['body', 'metal', 'dark', 'accent', 'glass', 'shell', 'wood'];

type V3 = [number, number, number];
type Shape = { geo: THREE.BufferGeometry; at: V3; rot?: V3 };
type Parts = Record<Bucket, Shape[]>;
type GunPlan = { parts: Parts; muzzle: V3; accent: number; packageScale?: number };

class Plan {
  readonly parts: Parts = { body: [], metal: [], dark: [], accent: [], glass: [], shell: [], wood: [] };

  add(bucket: Bucket, geo: THREE.BufferGeometry, at: V3, rot?: V3): this {
    this.parts[bucket].push({ geo, at, rot });
    return this;
  }

  // The same part on both flanks (±X), including the tilt about Y / Z.
  addBoth(bucket: Bucket, geo: THREE.BufferGeometry, at: V3, rot?: V3): this {
    this.add(bucket, geo, at, rot);
    return this.add(bucket, geo, [-at[0], at[1], at[2]], rot ? [rot[0], -rot[1], -rot[2]] : undefined);
  }
}

// A part set that only shows on the detailed build (rail / sights / ribs).
function detail(p: Plan, bucket: Bucket, hi: boolean, geo: THREE.BufferGeometry, at: V3, rot?: V3): void {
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

// ── Geometry prep + merge ───────────────────────────────────────────────────
// Every primitive is flattened to the same attribute set (position + normal)
// so a bucket merges into ONE geometry, and the rotation happens about the
// part's own centre before it is moved into place.
// The source is CLONED: addBoth() hands the same geometry in twice (it is
// placed on both flanks), so transforming in place would move the second copy
// twice as far.
function laid(s: Shape): THREE.BufferGeometry {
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

const geoCache = new Map<string, Partial<Record<Bucket, THREE.BufferGeometry>>>();

// One merged geometry per bucket, built once per gun and shared (userData.shared:
// never dispose it).
function bucketGeometries(key: string, parts: Parts): Partial<Record<Bucket, THREE.BufferGeometry>> {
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
  body: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  accent: THREE.MeshBasicMaterial; // energy parts: MeshBasic so the glow knob reads
  glass: THREE.MeshBasicMaterial;
  shell: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
};

const ACCENT_REST = 1.1; // under the bloom threshold (1.5)

function makeMats(accent: number): Mats {
  return {
    body: new THREE.MeshStandardMaterial({
      color: 0x3a4759, roughness: 0.55, metalness: 0.34, emissive: 0x121b26, emissiveIntensity: 1.3,
    }),
    metal: new THREE.MeshStandardMaterial({
      color: 0x93a2b4, roughness: 0.4, metalness: 0.68, emissive: 0x16202c, emissiveIntensity: 1,
    }),
    dark: new THREE.MeshStandardMaterial({ color: 0x232b36, roughness: 0.8, metalness: 0.16 }),
    accent: new THREE.MeshBasicMaterial({ color: accent, toneMapped: false }),
    glass: new THREE.MeshBasicMaterial({ color: 0x9fdcff, toneMapped: false }),
    shell: new THREE.MeshStandardMaterial({ color: 0x8a2f1c, roughness: 0.55, metalness: 0.35 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x5d3a22, roughness: 0.6, metalness: 0.08 }),
  };
}

// Energy parts are unlit, so the Game's fire glow is expressed as brightness
// on their colour (the railgun's coils do the same with radiance).
function setAccent(m: Mats, accent: number, k: number): void {
  m.accent.color.setHex(accent).multiplyScalar(k);
  m.glass.color.setHex(0x2f6f95).multiplyScalar(Math.min(1.3, k));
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
  // Shell card: four red hulls in a rack on the receiver flank.
  for (let i = 0; i < 4; i++) {
    p.add('shell', chamferBox(0.016, 0.022, 0.03, 0.004), [0.052, 0.09, 0.0 - i * 0.034]);
  }
  // A faint heat glow along the loading gate.
  p.add('accent', chamferBox(0.006, 0.008, 0.06, 0.001), [0.047, 0.03, 0.07]);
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
  p.addBoth('metal', chamferBox(0.008, 0.008, 0.2, 0.002), [0.024, 0.02, -0.52], [0, 0.1, 0]);
  // Status strip on the receiver flank (the fire glow).
  p.addBoth('accent', chamferBox(0.005, 0.012, 0.09, 0.001), [0.037, 0.06, 0.0]);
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
  p.add('dark', chamferBox(0.044, 0.15, 0.062, 0.008), [0, -0.078, 0.062], [0.4, 0, 0]);
  p.add('dark', chamferBox(0.046, 0.012, 0.06, 0.004), [0, -0.152, 0.1], [0.4, 0, 0]);
  p.add('body', chamferBox(0.03, 0.016, 0.05, 0.004), [0, 0.048, 0.055], [0.35, 0, 0]);
  triggerGuard(p, { z: -0.035, len: 0.08, y: -0.022, top: 0.024, w: 0.026 });
  // Sights + a status dot in the flank.
  p.add('metal', chamferBox(0.008, 0.012, 0.01, 0.002), [0, 0.1, -0.22]);
  p.addBoth('metal', chamferBox(0.008, 0.011, 0.012, 0.002), [0.012, 0.1, 0.02]);
  p.addBoth('accent', chamferBox(0.004, 0.008, 0.05, 0.001), [0.018, 0.046, -0.06]);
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
  // Grip (wood), trigger guard, sights.
  p.add('wood', chamferBox(0.038, 0.145, 0.058, 0.01), [0, -0.07, 0.08], [0.42, 0, 0]);
  triggerGuard(p, { z: 0.0, len: 0.1, y: -0.022, top: 0.024, w: 0.026 });
  p.add('metal', chamferBox(0.008, 0.014, 0.01, 0.002), [0, 0.108, -0.4]);
  p.add('accent', chamferBox(0.006, 0.006, 0.006, 0.001), [0, 0.108, -0.395]);
  p.addBoth('accent', chamferBox(0.004, 0.006, 0.06, 0.001), [0.019, 0.05, -0.2]);
  return { parts: p.parts, muzzle: [0, 0.072, -0.45], accent: 0xffd08a, packageScale: 1.3 };
}

const PLANS: Record<Exclude<GunId, 'rail'>, (hi: boolean) => GunPlan> = {
  rifle,
  shotgun,
  sniper,
  rpg,
  handgun,
  revolver,
};

// ── Build ───────────────────────────────────────────────────────────────────

// A first-person model for `gun`, shaped like a RailgunModel so the Game's
// viewmodel code treats every gun the same. Null for the railgun (that one is
// weapon-model.ts's own) and for anything unknown (the caller falls back).
export function buildWeaponModel(gun: GunId, opts: { lod?: RailgunLod } = {}): RailgunModel | null {
  if (gun === 'rail') return null;
  const build = PLANS[gun as Exclude<GunId, 'rail'>];
  if (!build) return null;
  const spec = build(opts.lod !== 'low');
  const key = `weapon-${gun}`;
  const geos = bucketGeometries(key, spec.parts);
  const mats = makeMats(spec.accent);
  setAccent(mats, spec.accent, ACCENT_REST);

  const group = new THREE.Group();
  group.name = `weapon-${gun}`;
  const body = new THREE.Group();
  body.scale.setScalar(spec.packageScale ?? 1);
  group.add(body);
  const bucketMat: Record<Bucket, THREE.Material> = {
    body: mats.body,
    metal: mats.metal,
    dark: mats.dark,
    accent: mats.accent,
    glass: mats.glass,
    shell: mats.shell,
    wood: mats.wood,
  };
  for (const bucket of BUCKETS) {
    const geo = geos[bucket];
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, bucketMat[bucket]);
    mesh.name = `${key}-${bucket}`;
    body.add(mesh);
  }

  const muzzle = new THREE.Object3D();
  muzzle.name = `${key}-muzzle`;
  muzzle.position.set(spec.muzzle[0], spec.muzzle[1], spec.muzzle[2]);
  body.add(muzzle);
  const muzzleFlash = makeMuzzleFlash({ ...STOCK_FINISH, accentHot: spec.accent });
  muzzle.add(muzzleFlash);

  // The Game's viewmodel code reads the accent material's emissive to pop the
  // gun on fire. These parts are MeshBasic (so no shader extras), so instead
  // expose a standard-material stand-in whose emissiveIntensity it can drive…
  // and route that knob onto the accent parts' brightness below.
  const glow = new THREE.MeshStandardMaterial();
  const setGlow = (k: number) => setAccent(mats, spec.accent, k);

  // Mirror the Game's emissiveIntensity drive onto the unlit accent parts (the
  // visible energy strips/cells). `glow.emissiveIntensity` is written every
  // frame by the render loop, so a per-frame hook is the cheap way to follow it.
  const tick = makeTicker(() => {
    const parent = group.parent as (THREE.Object3D & { isCamera?: boolean }) | null;
    if (parent?.isCamera) {
      localRail.muzzle = muzzle;
      localRail.muzzleSeenMs = nowMs();
    }
    setGlow(0.55 + glow.emissiveIntensity * 0.5);
  });
  group.add(tick);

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
    setFinish(_finish?: RailgunFinish) {
      /* these models ignore the railgun finish */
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
