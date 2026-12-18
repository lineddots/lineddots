import * as ENG from '@lined/engine';
import { EYE_HEIGHT } from './constants';

// In-engine "dropship insertion" cutscene that plays once when a match starts:
// a short hero beat on the hovering dropship, then a first-person fall out of
// the open bay door down to the player's spawn eye, settling as the pre-match
// 3-2-1 hands control back. Purely visual: the player never moves, and aim is
// restored to the spawn view when the sequence ends. Driven by real frame dt.

const DROP_HEIGHT = 24; // metres above the spawn point
const DOOR_BEAT_SEC = 0.95;
const FALL_SEC = 1.45;
const SETTLE_SEC = 0.35;
const REDUCED_DOOR_SEC = 0.4;
const REDUCED_FALL_SEC = 0.65;
const REDUCED_SETTLE_SEC = 0.15;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (u: number) => u * u * (3 - 2 * u);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export class IntroCinematic {
  duration: number;
  readonly reduced: boolean;

  private readonly scene: ENG.Scene;
  private readonly group = new ENG.Group();
  private readonly rotor: ENG.Group;
  private readonly tailRotor: ENG.Group;
  private readonly beacon: ENG.Mesh;
  private readonly base = { x: 0, y: 0, z: 0 };
  private readonly spawn: { x: number; y: number; z: number };
  private readonly yaw: number;
  private readonly doorSec: number;
  private readonly fallSec: number;
  private readonly settleSec: number;
  private t = 0;
  private posX = 0;
  private posY = 0;
  private posZ = 0;
  private rotYaw = 0;
  private rotPitch = 0;
  private rotRoll = 0;
  private curFov = 50;

  constructor(
    scene: ENG.Scene,
    spawn: { x: number; y: number; z: number },
    spawnYaw: number,
    opts: { reduced: boolean; maxDuration?: number },
  ) {
    this.scene = scene;
    this.reduced = opts.reduced;
    this.spawn = { x: spawn.x, y: spawn.y, z: spawn.z };
    this.yaw = spawnYaw;
    // Sit the dropship above the spawn point, nose pointed where the player
    // will face, so the fall lines up with the spawn view.
    this.base = { x: spawn.x, y: spawn.y + DROP_HEIGHT, z: spawn.z };
    this.doorSec = this.reduced ? REDUCED_DOOR_SEC : DOOR_BEAT_SEC;
    this.fallSec = this.reduced ? REDUCED_FALL_SEC : FALL_SEC;
    this.settleSec = this.reduced ? REDUCED_SETTLE_SEC : SETTLE_SEC;
    let total = this.doorSec + this.fallSec + this.settleSec;
    // Online the server's warmup clock can't be reset, so squeeze the beats to
    // fit inside whatever warmup is left (the cutscene never overlaps live play).
    if (opts.maxDuration !== undefined && total > opts.maxDuration) {
      const scale = Math.max(0.15, opts.maxDuration / total);
      this.doorSec *= scale;
      this.fallSec *= scale;
      this.settleSec *= scale;
      total = this.doorSec + this.fallSec + this.settleSec;
    }
    this.duration = total;
    const built = buildDropship();
    this.group.add(built.group);
    this.rotor = built.rotor;
    this.tailRotor = built.tailRotor;
    this.beacon = built.beacon;
    this.group.rotation.y = this.yaw;
    this.scene.add(this.group);
    this.update(0);
  }

  update(dt: number): boolean {
    this.t += dt;
    const t = this.t;
    const b = this.base;
    // Hover bob + gentle sway (disabled under reduced effects).
    const bob = this.reduced ? 0 : Math.sin(t * 1.7) * 0.16;
    const heliY = b.y + bob;
    this.group.position.set(b.x, heliY, b.z);
    this.group.rotation.set(
      0,
      this.yaw,
      this.reduced ? 0 : Math.sin(t * 1.15) * 0.03,
    );
    // Rotor spin + tail rotor + blinking anti-collision beacon, all on real dt.
    this.rotor.rotation.y = (t * 34) % (Math.PI * 2);
    this.tailRotor.rotation.x = (t * 52) % (Math.PI * 2);
    this.beacon.visible = !this.reduced && Math.sin(t * 9) > 0.1;

    const fx = -Math.sin(this.yaw); // heli forward (matches local -Z)
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw); // heli right (local +X)
    const rz = -Math.sin(this.yaw);
    const eyeY = this.spawn.y + EYE_HEIGHT;
    const heli = { x: b.x, y: heliY, z: b.z };

    if (t < this.doorSec) {
      // Beat A: hovering hero shot off the open right-hand bay door.
      const u = smooth(clamp01(t / this.doorSec));
      const side = lerp(8.4, 6.9, u);
      const ahead = lerp(4.6, 3.0, u);
      const down = lerp(1.6, 0.9, u);
      this.posX = heli.x + rx * side + fx * ahead;
      this.posY = heli.y - down;
      this.posZ = heli.z + rz * side + fz * ahead;
      this.aimAt(heli.x, heli.y - 0.15, heli.z);
      this.rotRoll = this.reduced ? 0 : Math.sin(t * 1.9) * 0.03;
      this.curFov = 50;
      return true;
    }

    // Beat B/C: first-person fall out of the open bay to the spawn eye.
    const doorX = heli.x + rx * 1.55 - fx * 0.3;
    const doorY = heli.y - 0.45;
    const doorZ = heli.z + rz * 1.55 - fz * 0.3;
    const u = clamp01((t - this.doorSec) / this.fallSec);
    const fy = Math.pow(u, 2.3); // accelerating drop
    const fh = Math.pow(u, 1.55); // lateral drift settles at touchdown
    this.posX = lerp(doorX, this.spawn.x, fh);
    this.posY = lerp(doorY, eyeY, fy);
    this.posZ = lerp(doorZ, this.spawn.z, fh);
    // Pitch up from the ground below to the horizon, with a small yaw/roll sway.
    const pitchStart = this.reduced ? -0.75 : -1.1;
    const sway = this.reduced ? 0 : Math.sin(u * Math.PI);
    this.rotYaw = this.yaw + 0.1 * sway;
    this.rotPitch = lerp(pitchStart, 0, smooth(u));
    this.rotRoll = this.reduced ? 0 : 0.17 * sway + Math.sin(t * 5.2) * 0.04 * (1 - u);
    this.curFov = 50 + (this.reduced ? 22 : 44) * smooth(clamp01(u * 1.4));

    // Beat C: touchdown settle — dip the eye, shake once, level out.
    const st = clamp01((t - this.doorSec - this.fallSec) / Math.max(0.01, this.settleSec));
    if (st > 0) {
      this.posX = this.spawn.x;
      this.posY = eyeY - (this.reduced ? 0 : 0.3 * Math.sin(st * Math.PI) * (1 - st * 0.4));
      this.posZ = this.spawn.z;
      this.rotYaw = this.yaw;
      this.rotPitch = 0;
      this.rotRoll = 0;
      if (!this.reduced) {
        const k = 1 - st;
        this.posX += Math.sin(st * 47) * 0.035 * k;
        this.posY += Math.cos(st * 39) * 0.03 * k;
      }
      this.curFov = 72;
    }
    return t < this.duration;
  }

  // Push the current pose onto the game camera (YXZ: pitch, yaw, roll).
  applyCamera(camera: ENG.PerspectiveCamera) {
    camera.position.set(this.posX, this.posY, this.posZ);
    camera.rotation.set(this.rotPitch, this.rotYaw, this.rotRoll, 'YXZ');
    if (Math.abs(camera.fov - this.curFov) > 0.01) {
      camera.fov = this.curFov;
      camera.updateProjectionMatrix();
    }
  }

  fov(): number {
    return this.curFov;
  }

  dispose() {
    this.scene.remove(this.group);
    const geoms = new Set<ENG.BufferGeometry>();
    const mats = new Set<ENG.Material>();
    this.group.traverse((obj) => {
      const mesh = obj as ENG.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry) geoms.add(mesh.geometry);
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => mats.add(m));
      else if (mat) mats.add(mat);
    });
    geoms.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }

  // Point the camera at a world target from the current position.
  private aimAt(x: number, y: number, z: number) {
    const dx = x - this.posX;
    const dy = y - this.posY;
    const dz = z - this.posZ;
    const len = Math.hypot(dx, dy, dz) || 1;
    this.rotPitch = Math.asin(Math.max(-1, Math.min(1, dy / len)));
    this.rotYaw = Math.atan2(-dx, -dz);
  }
}

// A compact but readable dropship: fuselage with a glass nose, open right-hand
// bay door with interior light, tail boom + fin, main/tail rotors and skids.
// Built from boxes/cylinders/spheres with the engine's standard materials.
function buildDropship(): {
  group: ENG.Group;
  rotor: ENG.Group;
  tailRotor: ENG.Group;
  beacon: ENG.Mesh;
} {
  const group = new ENG.Group();
  group.name = 'intro-dropship';

  const hull = new ENG.MeshStandardMaterial({ color: 0x2b3440, roughness: 0.55, metalness: 0.45 });
  const hullDark = new ENG.MeshStandardMaterial({ color: 0x1a2028, roughness: 0.72, metalness: 0.35 });
  const glass = new ENG.MeshStandardMaterial({
    color: 0x0d1922,
    roughness: 0.12,
    metalness: 0.6,
    emissive: 0x0b2c3c,
    emissiveIntensity: 0.65,
  });
  const stripe = new ENG.MeshStandardMaterial({
    color: 0xd87a2a,
    roughness: 0.5,
    metalness: 0.2,
    emissive: 0x5a2608,
    emissiveIntensity: 0.4,
  });
  const bayMat = new ENG.MeshBasicMaterial({ color: 0x05080b });
  const bayGlow = new ENG.MeshBasicMaterial({ color: 0x6fffb0, toneMapped: false });
  const bayRed = new ENG.MeshBasicMaterial({ color: 0xff4a3a, toneMapped: false });
  const navRed = new ENG.MeshBasicMaterial({ color: 0xff2a2a, toneMapped: false });
  const navGreen = new ENG.MeshBasicMaterial({ color: 0x35ff6a, toneMapped: false });
  const rotorBlur = new ENG.MeshBasicMaterial({
    color: 0xaab8c8,
    transparent: true,
    opacity: 0.11,
    depthWrite: false,
    side: ENG.DoubleSide,
  });

  const box = (
    w: number,
    h: number,
    d: number,
    mat: ENG.Material,
    x: number,
    y: number,
    z: number,
    parent: ENG.Object3D = group,
  ) => {
    const mesh = new ENG.Mesh(new ENG.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };

  // Nose at local -Z, tail at +Z.
  box(2.4, 2.0, 4.6, hull, 0, 0, 0); // main cabin
  box(2.0, 1.5, 1.6, hull, 0, -0.15, -2.8); // nose
  box(1.4, 0.8, 1.0, hullDark, 0, -0.6, -3.1); // chin
  box(1.86, 0.72, 1.2, glass, 0, 0.5, -2.75); // cockpit glass
  box(1.3, 0.55, 2.6, hullDark, 0, 1.2, 0.2); // engine housing
  box(1.0, 0.16, 1.8, hullDark, 0, 1.55, 0.3); // top rail
  box(0.55, 0.55, 4.2, hull, 0, 0.42, 4.2); // tail boom
  box(0.16, 1.35, 0.85, hull, 0, 1.0, 6.15); // tail fin
  box(1.7, 0.1, 0.55, hullDark, 0, 0.5, 5.6); // stabilizer
  // Side stripe + darker belly.
  box(0.05, 0.18, 4.5, stripe, 1.22, -0.3, 0.1);
  box(0.05, 0.18, 4.5, stripe, -1.22, -0.3, 0.1);
  box(2.1, 0.22, 3.4, hullDark, 0, -1.0, 0.1);
  // Open right-hand bay door (dark interior + lit strips) and closed left door.
  box(0.08, 1.2, 1.55, bayMat, 1.21, 0.05, 0.15);
  box(0.05, 0.07, 1.25, bayGlow, 1.25, 0.55, 0.15);
  box(0.05, 0.07, 1.25, bayGlow, 1.25, -0.46, 0.15);
  box(0.05, 0.16, 1.1, bayRed, 1.24, 0.05, 0.15);
  box(0.07, 1.05, 1.45, hullDark, -1.21, 0.0, 0.15);
  // Exhausts either side of the engine housing.
  for (const side of [-1, 1]) {
    const ex = new ENG.Mesh(new ENG.CylinderGeometry(0.13, 0.16, 0.6, 10), hullDark);
    ex.rotation.x = Math.PI / 2;
    ex.position.set(side * 0.72, 1.22, 1.45);
    group.add(ex);
  }
  // Landing skids: two rails on four struts.
  for (const side of [-1, 1]) {
    box(0.09, 0.09, 3.7, hullDark, side * 1.05, -1.42, -0.1);
    for (const zz of [-1.0, 0.9]) {
      box(0.09, 0.55, 0.09, hullDark, side * 1.05, -1.16, zz);
    }
  }

  // Main rotor: mast, spinning four-blade cross + translucent blur disc.
  const mast = new ENG.Mesh(new ENG.CylinderGeometry(0.13, 0.16, 0.5, 10), hullDark);
  mast.position.set(0, 1.72, 0.1);
  group.add(mast);
  const rotor = new ENG.Group();
  rotor.position.set(0, 2.0, 0.1);
  const hub = new ENG.Mesh(new ENG.CylinderGeometry(0.22, 0.22, 0.12, 12), hullDark);
  rotor.add(hub);
  for (let i = 0; i < 4; i++) {
    const blade = new ENG.Mesh(new ENG.BoxGeometry(0.26, 0.035, 6.6), hullDark);
    blade.rotation.y = (i * Math.PI) / 2;
    rotor.add(blade);
  }
  const disc = new ENG.Mesh(new ENG.CylinderGeometry(6.3, 6.3, 0.02, 40), rotorBlur);
  disc.position.y = 0.02;
  rotor.add(disc);
  group.add(rotor);

  // Tail rotor on the right side of the fin.
  const tailRotor = new ENG.Group();
  tailRotor.position.set(0.2, 1.0, 6.2);
  for (let i = 0; i < 2; i++) {
    const blade = new ENG.Mesh(new ENG.BoxGeometry(0.05, 1.9, 0.17), hullDark);
    blade.rotation.x = (i * Math.PI) / 2;
    tailRotor.add(blade);
  }
  const tailDisc = new ENG.Mesh(new ENG.CircleGeometry(0.95, 20), rotorBlur);
  tailDisc.rotation.y = Math.PI / 2;
  tailRotor.add(tailDisc);
  group.add(tailRotor);

  // Navigation lights + blinking beacon on the mast.
  const sphere = new ENG.SphereGeometry(0.07, 8, 6);
  const portLight = new ENG.Mesh(sphere, navRed);
  portLight.position.set(-1.22, 0.8, 0.4);
  group.add(portLight);
  const starLight = new ENG.Mesh(sphere, navGreen);
  starLight.position.set(1.22, 0.8, 0.4);
  group.add(starLight);
  const beacon = new ENG.Mesh(sphere, navRed);
  beacon.position.set(0, 2.18, 0.1);
  group.add(beacon);

  return { group, rotor, tailRotor, beacon };
}
