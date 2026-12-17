import * as ENG from '@lined/engine';
import type { GunId, MeleeId, UtilityId } from '../constants';
import type { RailgunFinish } from '../cosmetics';
import { buildWeaponModel } from '../gun/weapon-models';
import type { RailgunModel } from '../weapon-model';
import { makeTicker } from '../gun/custom/ticker';
import { nowMs } from '../fx/rail-state';
import type { Character } from './character';
import { attachRailgun, GUN_IN_SOCKET, GUN_SCALE } from './gun';
import { taperTube } from '../gun/custom/kit';

// ─────────────────────────────────────────────────────────────────────────
// What a combatant holds in third person. Before this, every remote player
// carried the railgun whatever they had out — so nobody could read a weapon
// swap on someone else's body. The held id comes from the server's `meta`
// roster (the client reports its slot; see Game.syncHeldWeapon):
//
//   guns      the same model the owner sees in first person (weapon-models.ts,
//             low LOD), seated in the hand socket and wearing the same skin;
//   melee     a compact blade / katana / shield prop;
//   utility   the frag / flash / smoke shell or the med kit.
//
// Cheap by construction: gun geometries are the shared viewmodel caches;
// these props are a few primitives per player. Nothing here is authoritative —
// the server owns damage and the local viewmodel is unchanged.
// ─────────────────────────────────────────────────────────────────────────

type HeldHandle = {
  readonly itemId: string;
  setFinish(finish?: RailgunFinish): void;
  notifyFire(railColor?: number): void;
  setStreak?(n: number): void;
  setKillstreak?(sheen: string | undefined, ksEffect: string | undefined): void;
  setFestive?(on: boolean): void;
  dispose(): void;
};

export type HeldWeapon = ENG.Group & HeldHandle;

const DEFAULT_ACCENT = 0x9ff4ff;

const GUNS = new Set<string>([
  'rail', 'rifle', 'shotgun', 'sniper', 'rpg', 'gl', 'handgun', 'revolver', 'uzi', 'flare',
  'burst', 'wildcat', 'flame', 'minigun', 'spray', 'shorty',
]);

/** True for a held id the wire can carry (server + client agree). */
export function isHeldWeaponId(id: string): boolean {
  return (
    GUNS.has(id) ||
    id === 'blade' || id === 'katana' || id === 'shield' || id === 'fists' || id === 'chainsaw' || id === 'spear' ||
    id === 'frag' || id === 'flash' || id === 'smoke' || id === 'medkit' ||
    id === 'molotov' || id === 'satchel' || id === 'freeze' || id === 'horn'
  );
}

// ── Guns ────────────────────────────────────────────────────────────────────
// The owner's own model, low LOD; its muzzle flash is already built and hidden,
// so a shot from this player pops it for ~100 ms instead of drawing a rail claw.
class HeldGun extends ENG.Group {
  readonly itemId: string;
  private readonly model: RailgunModel;
  private lastMs = 0;

  constructor(gun: GunId, finish?: RailgunFinish) {
    super();
    this.itemId = gun;
    this.name = `held-${gun}`;
    const model = buildWeaponModel(gun, { lod: 'low' });
    if (!model) throw new Error(`no third-person model for ${gun}`);
    this.model = model;
    this.add(model.group);
    this.scale.setScalar(GUN_SCALE);
    this.position.copy(GUN_IN_SOCKET);
    this.setFinish(finish);
    this.add(
      makeTicker(() => {
        const now = nowMs();
        const dt = Math.min(0.1, Math.max(0, (now - this.lastMs) / 1000));
        this.lastMs = now;
        const mat = this.model.muzzleFlash.material;
        if (mat.opacity <= 0) return;
        mat.opacity = Math.max(0, mat.opacity - dt * 12);
        this.model.muzzleFlash.visible = mat.opacity > 0;
      }),
    );
  }

  setFinish(finish?: RailgunFinish): void {
    this.model.setFinish(finish);
  }

  notifyFire(): void {
    const mat = this.model.muzzleFlash.material;
    mat.opacity = 1;
    this.model.muzzleFlash.visible = true;
  }

  dispose(): void {
    this.model.muzzleFlash.visible = false;
    this.model.dispose();
  }
}

// ── Melee / utility props ───────────────────────────────────────────────────
// Grip at the origin, barrel-style forward = −Z, so the hand socket and the
// arm IK hold these exactly like a gun. A handful of primitives each.
class HeldProp extends ENG.Group {
  readonly itemId: string;
  private readonly accent: ENG.MeshBasicMaterial;
  private readonly metal: ENG.MeshStandardMaterial;
  private readonly geos: ENG.BufferGeometry[] = [];
  private readonly mats: ENG.Material[] = [];
  private readonly wood: ENG.MeshStandardMaterial;
  private readonly glass: ENG.MeshStandardMaterial;
  private readonly canvas: ENG.MeshStandardMaterial;
  private readonly bone: ENG.MeshStandardMaterial;

  constructor(id: MeleeId | UtilityId, finish?: RailgunFinish) {
    super();
    this.itemId = id;
    this.name = `held-${id}`;
    this.metal = this.trackMat(
      new ENG.MeshStandardMaterial({
        color: 0xd7e2ee,
        roughness: 0.24,
        metalness: 0.9,
        emissive: 0x101b28,
        emissiveIntensity: 0.8,
      }),
    );
    const dark = this.trackMat(new ENG.MeshStandardMaterial({ color: 0x222a35, roughness: 0.72, metalness: 0.35 }));
    const grip = this.trackMat(new ENG.MeshStandardMaterial({ color: 0x14181f, roughness: 0.86, metalness: 0.12 }));
    this.accent = this.trackMat(
      new ENG.MeshBasicMaterial({ color: finish?.accentHot ?? DEFAULT_ACCENT, toneMapped: false }),
    );
    const caseMat = this.trackMat(new ENG.MeshStandardMaterial({ color: 0xe7edf4, roughness: 0.5, metalness: 0.1 }));
    const red = this.trackMat(new ENG.MeshStandardMaterial({ color: 0xd6382e, roughness: 0.46, metalness: 0.05 }));
    this.wood = this.trackMat(new ENG.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.62, metalness: 0.08 }));
    this.glass = this.trackMat(
      new ENG.MeshStandardMaterial({ color: 0x4f7a4a, roughness: 0.15, metalness: 0.05, transparent: true, opacity: 0.58 }),
    );
    this.canvas = this.trackMat(new ENG.MeshStandardMaterial({ color: 0x4a4f3a, roughness: 0.92, metalness: 0.05 }));
    this.bone = this.trackMat(
      new ENG.MeshStandardMaterial({ color: 0xd8c9a8, roughness: 0.5, metalness: 0.15, side: ENG.DoubleSide }),
    );

    this.position.copy(GUN_IN_SOCKET);
    if (id === 'fists') {
      /* bare hands: no prop */
    } else if (id === 'blade' || id === 'katana') {
      this.buildBlade(id === 'katana', grip, dark);
    } else if (id === 'shield') this.buildShield(dark);
    else if (id === 'chainsaw') this.buildChainsaw(grip, dark);
    else if (id === 'spear') this.buildSpear(grip);
    else if (id === 'medkit') this.buildMedkit(caseMat, red);
    else if (id === 'molotov') this.buildMolotov(grip);
    else if (id === 'satchel') this.buildSatchel(grip, dark);
    else if (id === 'freeze') this.buildFreezeRay(grip, dark);
    else if (id === 'horn') this.buildHorn(grip);
    else this.buildThrowable(id as UtilityId, grip, dark);
    this.setFinish(finish);
  }

  private trackMat<T extends ENG.Material>(m: T): T {
    this.mats.push(m);
    return m;
  }

  private mesh<T extends ENG.BufferGeometry>(geo: T, mat: ENG.Material): ENG.Mesh<T> {
    this.geos.push(geo);
    const m = new ENG.Mesh(geo, mat);
    this.add(m);
    return m;
  }

  private buildBlade(katana: boolean, grip: ENG.Material, dark: ENG.Material): void {
    const metal = this.metal;
    const reach = katana ? 0.78 : 0.32;
    const g = this.mesh(new ENG.CylinderGeometry(0.017, 0.015, katana ? 0.16 : 0.12, 10), grip);
    g.rotation.x = Math.PI / 2;
    g.position.set(0, 0, katana ? 0.09 : 0.05);
    const guard = katana
      ? this.mesh(new ENG.CylinderGeometry(0.038, 0.038, 0.01, 12), dark)
      : this.mesh(new ENG.BoxGeometry(0.07, 0.016, 0.02), dark);
    if (katana) guard.rotation.x = Math.PI / 2;
    guard.position.set(0, 0, 0);
    const blade = this.mesh(new ENG.BoxGeometry(0.008, katana ? 0.03 : 0.04, reach), metal);
    blade.position.set(0, 0, -reach / 2 - 0.01);
    const tip = this.mesh(new ENG.ConeGeometry(katana ? 0.015 : 0.02, 0.09, 4), metal);
    tip.rotation.x = -Math.PI / 2;
    tip.position.set(0, 0, -reach - 0.05);
    const fuller = this.mesh(new ENG.BoxGeometry(0.003, 0.006, reach * 0.7), this.accent);
    fuller.position.set(0.0055, 0.004, -reach / 2);
  }

  private buildShield(dark: ENG.Material): void {
    const face = this.mesh(new ENG.BoxGeometry(0.46, 0.68, 0.035), this.metal);
    face.position.set(0, 0, -0.16);
    for (const y of [0.34, -0.34]) {
      const rail = this.mesh(new ENG.BoxGeometry(0.48, 0.04, 0.05), dark);
      rail.position.set(0, y, -0.16);
    }
    const strip = this.mesh(new ENG.BoxGeometry(0.34, 0.016, 0.01), this.accent);
    strip.position.set(0, 0.29, -0.183);
    const viewport = this.mesh(new ENG.BoxGeometry(0.16, 0.09, 0.012), this.accent);
    viewport.position.set(0, 0.15, -0.183);
    const grip = this.mesh(new ENG.BoxGeometry(0.05, 0.12, 0.05), dark);
    grip.position.set(0, -0.02, 0.0);
  }

  // Chainsaw: engine housing, top handle, bar with chain rails and teeth.
  private buildChainsaw(grip: ENG.Material, dark: ENG.Material): void {
    const housing = this.mesh(new ENG.BoxGeometry(0.12, 0.14, 0.22), dark);
    housing.position.set(0, 0.01, 0.06);
    const cover = this.mesh(new ENG.BoxGeometry(0.1, 0.04, 0.16), this.metal);
    cover.position.set(0, 0.095, 0.06);
    const handle = this.mesh(new ENG.BoxGeometry(0.04, 0.03, 0.16), grip);
    handle.position.set(0, 0.14, 0.02);
    const post = this.mesh(new ENG.BoxGeometry(0.04, 0.05, 0.03), grip);
    post.position.set(0, 0.115, 0.1);
    const bar = this.mesh(new ENG.BoxGeometry(0.018, 0.11, 0.52), this.metal);
    bar.position.set(0, -0.01, -0.32);
    for (const y of [0.05, -0.07]) {
      const rail = this.mesh(new ENG.BoxGeometry(0.03, 0.018, 0.5), dark);
      rail.position.set(0, y, -0.32);
    }
    const tip = this.mesh(new ENG.CylinderGeometry(0.055, 0.055, 0.03, 14), dark);
    tip.rotation.z = Math.PI / 2;
    tip.position.set(0, -0.01, -0.56);
    for (let i = 0; i < 8; i++) {
      for (const y of [0.064, -0.084]) {
        const tooth = this.mesh(new ENG.BoxGeometry(0.032, 0.012, 0.018), this.metal);
        tooth.position.set(0, y, -0.12 - i * 0.056);
      }
    }
    const strip = this.mesh(new ENG.BoxGeometry(0.004, 0.016, 0.42), this.accent);
    strip.position.set(0.0115, -0.01, -0.3);
  }

  // Spear: wooden shaft, wrapped grip, steel collar and a leaf head.
  private buildSpear(grip: ENG.Material): void {
    const shaft = this.mesh(new ENG.CylinderGeometry(0.013, 0.015, 1.5, 10), this.wood);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, 0, -0.28);
    const wrap = this.mesh(new ENG.CylinderGeometry(0.018, 0.018, 0.17, 10), grip);
    wrap.rotation.x = Math.PI / 2;
    wrap.position.set(0, 0, 0.08);
    const butt = this.mesh(new ENG.CylinderGeometry(0.018, 0.016, 0.04, 10), this.metal);
    butt.rotation.x = Math.PI / 2;
    butt.position.set(0, 0, 0.46);
    const collar = this.mesh(new ENG.CylinderGeometry(0.025, 0.017, 0.08, 10), this.metal);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0, -1.06);
    const head = this.mesh(new ENG.ConeGeometry(0.05, 0.26, 4), this.metal);
    head.rotation.x = -Math.PI / 2;
    head.position.set(0, 0, -1.23);
    const ring = this.mesh(new ENG.TorusGeometry(0.026, 0.005, 6, 12), this.accent);
    ring.position.set(0, 0, -0.98);
  }

  // Molotov: glass bottle, label band, rag wick and flame.
  private buildMolotov(grip: ENG.Material): void {
    const body = this.mesh(new ENG.CylinderGeometry(0.048, 0.052, 0.17, 12), this.glass);
    body.position.set(0, 0, -0.1);
    const shoulder = this.mesh(new ENG.CylinderGeometry(0.02, 0.048, 0.06, 12), this.glass);
    shoulder.position.set(0, 0.115, -0.1);
    const neck = this.mesh(new ENG.CylinderGeometry(0.017, 0.018, 0.07, 10), this.glass);
    neck.position.set(0, 0.18, -0.1);
    const label = this.mesh(new ENG.CylinderGeometry(0.052, 0.054, 0.06, 12), this.metal);
    label.position.set(0, 0.03, -0.1);
    const rag = this.mesh(new ENG.CylinderGeometry(0.011, 0.017, 0.06, 8), grip);
    rag.position.set(0.008, 0.235, -0.1);
    rag.rotation.z = 0.25;
    const flame = this.mesh(new ENG.ConeGeometry(0.026, 0.085, 8), this.accent);
    flame.position.set(0.018, 0.295, -0.1);
  }

  // Satchel: canvas pack, two pale charge blocks, straps, timer and antenna.
  private buildSatchel(grip: ENG.Material, dark: ENG.Material): void {
    const pack = this.mesh(new ENG.BoxGeometry(0.18, 0.13, 0.09), this.canvas);
    pack.position.set(0, 0, -0.12);
    const flap = this.mesh(new ENG.BoxGeometry(0.182, 0.05, 0.096), grip);
    flap.position.set(0, 0.045, -0.12);
    for (const sx of [-1, 1]) {
      const strap = this.mesh(new ENG.BoxGeometry(0.015, 0.135, 0.094), grip);
      strap.position.set(sx * 0.048, 0, -0.12);
      const block = this.mesh(new ENG.BoxGeometry(0.05, 0.08, 0.02), this.metal);
      block.position.set(sx * 0.042, 0.0, -0.17);
    }
    const timer = this.mesh(new ENG.BoxGeometry(0.055, 0.04, 0.014), dark);
    timer.position.set(0.045, 0.035, -0.172);
    const screen = this.mesh(new ENG.BoxGeometry(0.04, 0.018, 0.006), this.accent);
    screen.position.set(0.045, 0.035, -0.181);
    const antenna = this.mesh(new ENG.CylinderGeometry(0.004, 0.004, 0.1, 6), this.metal);
    antenna.position.set(0.066, 0.095, -0.16);
  }

  // Freeze ray: body, barrel with rings, glowing emitter, tank and grip.
  private buildFreezeRay(grip: ENG.Material, dark: ENG.Material): void {
    const body = this.mesh(new ENG.BoxGeometry(0.11, 0.085, 0.24), dark);
    body.position.set(0, 0.02, -0.14);
    const shell = this.mesh(new ENG.BoxGeometry(0.08, 0.03, 0.16), this.metal);
    shell.position.set(0, 0.075, -0.14);
    const barrel = this.mesh(new ENG.CylinderGeometry(0.03, 0.034, 0.14, 12), this.metal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.02, -0.33);
    const ringA = this.mesh(new ENG.TorusGeometry(0.036, 0.006, 6, 12), this.accent);
    ringA.position.set(0, 0.02, -0.29);
    const ringB = this.mesh(new ENG.TorusGeometry(0.036, 0.006, 6, 12), this.accent);
    ringB.position.set(0, 0.02, -0.37);
    const tip = this.mesh(new ENG.CylinderGeometry(0.042, 0.028, 0.05, 12), this.metal);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(0, 0.02, -0.43);
    const emitter = this.mesh(new ENG.IcosahedronGeometry(0.034, 1), this.accent);
    emitter.position.set(0, 0.02, -0.46);
    const tank = this.mesh(new ENG.CylinderGeometry(0.03, 0.03, 0.16, 10), this.metal);
    tank.rotation.x = Math.PI / 2;
    tank.position.set(0, -0.05, -0.12);
    const handle = this.mesh(new ENG.BoxGeometry(0.045, 0.12, 0.055), grip);
    handle.position.set(0, -0.09, 0.01);
    handle.rotation.x = 0.25;
  }

  // War horn: a curved horn with a mouthpiece, grip and bright bell ring.
  private buildHorn(grip: ENG.Material): void {
    this.mesh(
      taperTube([[0, 0, -0.02], [0.01, 0.01, -0.14], [0.04, 0.025, -0.26], [0.08, 0.045, -0.4]], 0.018, 0.08, 18, 10),
      this.bone,
    );
    const mouth = this.mesh(new ENG.CylinderGeometry(0.014, 0.02, 0.05, 8), this.metal);
    mouth.rotation.x = Math.PI / 2;
    mouth.position.set(0, 0, 0.0);
    const band = this.mesh(new ENG.TorusGeometry(0.032, 0.006, 6, 12), this.metal);
    band.position.set(0.006, 0.008, -0.09);
    const bell = this.mesh(new ENG.TorusGeometry(0.078, 0.008, 6, 14), this.accent);
    bell.position.set(0.08, 0.045, -0.4);
    const handle = this.mesh(new ENG.BoxGeometry(0.04, 0.12, 0.045), grip);
    handle.position.set(0.015, -0.07, -0.06);
    handle.rotation.x = 0.15;
  }

  private buildThrowable(id: UtilityId, grip: ENG.Material, dark: ENG.Material): void {
    const shell = id === 'flash' ? this.metal : id === 'smoke' ? dark : grip;
    const body = this.mesh(new ENG.IcosahedronGeometry(0.07, 1), shell);
    body.position.set(0, 0, -0.1);
    const band = this.mesh(new ENG.TorusGeometry(0.072, 0.008, 6, 16), this.accent);
    band.rotation.x = Math.PI / 2;
    band.position.set(0, 0, -0.1);
    const cap = this.mesh(new ENG.CylinderGeometry(0.028, 0.032, 0.032, 10), dark);
    cap.position.set(0, 0.078, -0.1);
    const lever = this.mesh(new ENG.BoxGeometry(0.012, 0.07, 0.02), this.metal);
    lever.position.set(0.03, 0.065, -0.09);
    lever.rotation.z = -0.35;
  }

  private buildMedkit(caseMat: ENG.Material, red: ENG.Material): void {
    const box = this.mesh(new ENG.BoxGeometry(0.2, 0.13, 0.06), caseMat);
    box.position.set(0, 0, -0.12);
    const lid = this.mesh(new ENG.BoxGeometry(0.205, 0.022, 0.064), this.metal);
    lid.position.set(0, 0.062, -0.12);
    const crossV = this.mesh(new ENG.BoxGeometry(0.03, 0.07, 0.008), red);
    crossV.position.set(0, 0, -0.152);
    const crossH = this.mesh(new ENG.BoxGeometry(0.07, 0.03, 0.008), red);
    crossH.position.set(0, 0, -0.152);
    const handle = this.mesh(new ENG.TorusGeometry(0.028, 0.007, 6, 12), this.metal);
    handle.position.set(0, 0.082, -0.12);
  }

  setFinish(finish?: RailgunFinish): void {
    this.accent.color.setHex(finish?.accentHot ?? DEFAULT_ACCENT);
    this.metal.color.setHex(finish?.metalLt ?? 0xd7e2ee);
  }

  notifyFire(): void {
    /* the swing / throw is animated by the character, not the prop */
  }

  dispose(): void {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.geos.length = 0;
    this.mats.length = 0;
  }
}

function buildHeld(itemId: string, finish?: RailgunFinish): HeldWeapon {
  if (itemId === 'rail' || GUNS.has(itemId)) {
    return new HeldGun(itemId as GunId, finish) as HeldWeapon;
  }
  return new HeldProp(itemId as MeleeId | UtilityId, finish) as HeldWeapon;
}

/** Build the held item and seat it in the combatant's right-hand socket. */
export function attachHeld(ch: Character, itemId: string, finish?: RailgunFinish): HeldWeapon {
  // The railgun owns the beam/claw drive and seats itself (attachRailgun).
  if (itemId === 'rail') return attachRailgun(ch, finish) as HeldWeapon;
  const held = buildHeld(itemId, finish);
  ch.sockets.gun.add(held);
  return held;
}

export function disposeHeld(held: HeldWeapon | null): void {
  if (!held) return;
  held.dispose();
  held.removeFromParent();
}
