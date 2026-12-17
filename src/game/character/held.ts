import * as ENG from '@lined/engine';
import type { GunId, MeleeId, UtilityId } from '../constants';
import type { RailgunFinish } from '../cosmetics';
import { buildWeaponModel } from '../gun/weapon-models';
import type { RailgunModel } from '../weapon-model';
import { makeTicker } from '../gun/custom/ticker';
import { nowMs } from '../fx/rail-state';
import type { Character } from './character';
import { attachRailgun, GUN_IN_SOCKET, GUN_SCALE } from './gun';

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

    this.position.copy(GUN_IN_SOCKET);
    if (id === 'fists') {
      /* bare hands: no prop */
    } else if (id === 'blade' || id === 'katana' || id === 'chainsaw' || id === 'spear') {
      this.buildBlade(id === 'katana' || id === 'spear', grip, dark);
    } else if (id === 'shield') this.buildShield(dark);
    else if (id === 'medkit' || id === 'freeze' || id === 'horn') this.buildMedkit(caseMat, red);
    else this.buildThrowable(id, grip, dark);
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
