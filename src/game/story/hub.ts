import * as ENG from '@lined/engine';
import type { Vec3 } from '../types';
import {
  ALL_COLLECTIBLES,
  STORY_LEVELS,
  STORY_NPCS,
  storyLevelById,
} from './campaign';
import { isLevelCleared, isLevelUnlocked, loadStorySave, type StorySave } from './save';
import type { StoryHubHud, StoryNpc } from './types';

// The walkable Story Mode hub (the Relay Station). Builds the in-world props
// for the map `storyhub`: five mission portals around the walls, the station
// NPCs as holograms, and the archive terminal. Every frame it finds the nearest
// interactable to the player; React opens the matching panel on E.
//
// Markers are plain emissive primitives plus small canvas-text sprites — no
// textures to download, no new dependencies — and respect lowSpec/reduced
// effects through the game's normal quality knobs where it matters (no
// particles here, only cheap rotation and a soft bob).

const NEAR_RADIUS = 3.2; // horizontal reach for the "press E" prompt
const LABEL_H = 1.1;
const LABEL_W = 4.4;

type Mesh = ENG.Mesh<ENG.BufferGeometry, ENG.MeshStandardMaterial>;

type Spot = {
  id: string;
  kind: 'mission' | 'npc' | 'archive';
  ref: string; // level id, npc id, or 'archive'
  x: number;
  z: number;
  yaw: number; // facing (rotation about y)
  label: string;
  color: number;
};

// World layout for the Relay Station map (see src/game/maps/storyhub.ts).
// Portals stand 2 m off the walls facing the room; NPCs flank the entrance and
// the archive; the Warden's projection keeps watch near the north portal.
export const HUB_SPOTS: readonly Spot[] = [
  { id: 'mission:w1-l1', kind: 'mission', ref: 'w1-l1', x: -18, z: 11, yaw: Math.PI / 2, label: '01 · WAKE SIGNAL', color: 0xff9a5c },
  { id: 'mission:w1-l2', kind: 'mission', ref: 'w1-l2', x: -18, z: -4, yaw: Math.PI / 2, label: '02 · THE SWEEP', color: 0x5ce1ff },
  { id: 'mission:w1-l3', kind: 'mission', ref: 'w1-l3', x: 18, z: -4, yaw: -Math.PI / 2, label: '03 · COLD SHOT', color: 0x5ce1ff },
  { id: 'mission:w1-l4', kind: 'mission', ref: 'w1-l4', x: 18, z: 11, yaw: -Math.PI / 2, label: '04 · GAP RUNNER', color: 0x5ce1ff },
  { id: 'mission:w1-l5', kind: 'mission', ref: 'w1-l5', x: 0, z: -18, yaw: 0, label: '05 · THE WARDEN', color: 0xff5a6a },
  { id: 'npc:kestrel', kind: 'npc', ref: 'kestrel', x: -3.5, z: 13.5, yaw: Math.PI, label: 'KESTREL', color: 0x6fe3ff },
  { id: 'npc:vantage', kind: 'npc', ref: 'vantage', x: 3.5, z: 13.5, yaw: Math.PI, label: 'VANTAGE', color: 0xff8fd0 },
  { id: 'npc:archivist', kind: 'npc', ref: 'archivist', x: -7, z: 7, yaw: Math.PI, label: 'THE ARCHIVIST', color: 0xffd08a },
  { id: 'npc:warden', kind: 'npc', ref: 'warden', x: -6, z: -11, yaw: Math.PI, label: 'THE WARDEN', color: 0xff5a6a },
  { id: 'archive', kind: 'archive', ref: 'archive', x: 7, z: 7, yaw: Math.PI, label: 'ARCHIVE', color: 0x54e39b },
] as const;

function labelTexture(text: string, sub: string, color: number): { tex: ENG.CanvasTexture; mat: ENG.SpriteMaterial } | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const g = cv.getContext('2d');
  if (!g) return null;
  const hex = `#${color.toString(16).padStart(6, '0')}`;
  g.clearRect(0, 0, cv.width, cv.height);
  // soft dark plate behind the text so it stays readable over bright props
  g.fillStyle = 'rgba(4, 10, 16, 0.62)';
  g.fillRect(8, 14, 496, 100);
  g.strokeStyle = hex;
  g.globalAlpha = 0.65;
  g.lineWidth = 2;
  g.stroke();
  g.globalAlpha = 1;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 34px ui-monospace, SFMono-Regular, Menlo, monospace';
  g.fillStyle = '#eaf6ff';
  g.fillText(text, 256, 52);
  g.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  g.fillStyle = hex;
  g.fillText(sub, 256, 90);
  const tex = new ENG.CanvasTexture(cv);
  tex.colorSpace = ENG.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new ENG.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, toneMapped: false });
  return { tex, mat };
}

export class StoryHub {
  private readonly root = new ENG.Group();
  private readonly save: StorySave;
  private near: string | null = null;
  private prompt: string | null = null;
  private revision = 0;
  private elapsed = 0;

  // Per-spot visuals kept for save-driven restyling + animation.
  private readonly portals: Array<{
    spot: Spot;
    ring: Mesh;
    crystal: Mesh;
    beamMat: ENG.MeshBasicMaterial;
    labelMat: ENG.SpriteMaterial | null;
    labelTex: ENG.CanvasTexture | null;
    label: ENG.Sprite | null;
  }> = [];
  private readonly npcs: Array<{
    spot: Spot;
    bodyMat: ENG.MeshStandardMaterial;
    headMat: ENG.MeshStandardMaterial;
    labelMat: ENG.SpriteMaterial | null;
    labelTex: ENG.CanvasTexture | null;
    label: ENG.Sprite | null;
    figure: ENG.Group;
  }> = [];
  private archive: {
    desks: Mesh[];
    mat: ENG.MeshStandardMaterial;
    labelMat: ENG.SpriteMaterial | null;
    labelTex: ENG.CanvasTexture | null;
    label: ENG.Sprite | null;
    group: ENG.Group;
  } | null = null;
  private readonly disposables: Array<ENG.BufferGeometry | ENG.Material | ENG.Texture> = [];

  constructor(private readonly scene: ENG.Scene) {
    this.save = loadStorySave();
    this.root.name = 'storyhub';
    for (const spot of HUB_SPOTS) {
      if (spot.kind === 'mission') this.buildPortal(spot);
      else if (spot.kind === 'npc') this.buildNpc(spot);
      else this.buildArchive(spot);
    }
    scene.add(this.root);
    this.applySave();
  }

  private track<T extends ENG.BufferGeometry | ENG.Material | ENG.Texture>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  private label(text: string, sub: string, color: number, x: number, y: number, z: number): {
    mat: ENG.SpriteMaterial | null;
    tex: ENG.CanvasTexture | null;
    sprite: ENG.Sprite | null;
  } {
    const made = labelTexture(text, sub, color);
    if (!made) return { mat: null, tex: null, sprite: null };
    this.track(made.tex);
    this.track(made.mat);
    const sprite = new ENG.Sprite(made.mat);
    sprite.scale.set(LABEL_W, LABEL_H, 1);
    sprite.position.set(x, y, z);
    sprite.renderOrder = 10;
    this.root.add(sprite);
    return { mat: made.mat, tex: made.tex, sprite };
  }

  private buildPortal(spot: Spot) {
    const g = new ENG.Group();
    g.position.set(spot.x, 0, spot.z);
    g.rotation.y = spot.yaw;

    // floor base + lit pad
    const baseMat = new ENG.MeshStandardMaterial({ color: 0x152230, roughness: 0.55, metalness: 0.45 });
    const baseGeo = this.track(new ENG.CylinderGeometry(1.55, 1.75, 0.22, 28));
    const base = new ENG.Mesh(baseGeo, baseMat);
    base.position.y = 0.11;
    g.add(base);
    this.track(baseMat);

    // vertical ring (torus in the local XY plane — faces the player)
    const ringMat = new ENG.MeshStandardMaterial({
      color: 0x0e2632,
      emissive: new ENG.Color(spot.color),
      emissiveIntensity: 2.2,
      roughness: 0.32,
      metalness: 0.1,
    });
    this.track(ringMat);
    const ringGeo = this.track(new ENG.TorusGeometry(1.62, 0.085, 10, 48));
    const ring = new ENG.Mesh(ringGeo, ringMat);
    ring.position.y = 2.05;
    g.add(ring);

    // inner halo (a slightly smaller, dimmer ring)
    const haloMat = new ENG.MeshBasicMaterial({
      color: new ENG.Color(spot.color),
      transparent: true,
      opacity: 0.35,
      blending: ENG.AdditiveBlending,
      depthWrite: false,
    });
    this.track(haloMat);
    const halo = new ENG.Mesh(this.track(new ENG.TorusGeometry(1.38, 0.16, 8, 48)), haloMat);
    halo.position.set(0, 2.05, 0.02);
    g.add(halo);

    // two side posts + lintel frame
    const postMat = new ENG.MeshStandardMaterial({ color: 0x22303e, roughness: 0.5, metalness: 0.55, emissive: new ENG.Color(spot.color), emissiveIntensity: 0.25 });
    this.track(postMat);
    const postGeo = this.track(new ENG.BoxGeometry(0.34, 4.0, 0.34));
    for (const sx of [-1, 1]) {
      const post = new ENG.Mesh(postGeo, postMat);
      post.position.set(sx * 2.15, 2.0, 0);
      g.add(post);
    }
    const lintel = new ENG.Mesh(this.track(new ENG.BoxGeometry(4.7, 0.34, 0.34)), postMat);
    lintel.position.set(0, 4.05, 0);
    g.add(lintel);

    // floating marker crystal inside the ring
    const crystalMat = new ENG.MeshStandardMaterial({
      color: 0x0c2028,
      emissive: new ENG.Color(spot.color),
      emissiveIntensity: 3.0,
      roughness: 0.2,
      metalness: 0.1,
    });
    this.track(crystalMat);
    const crystal = new ENG.Mesh(this.track(new ENG.OctahedronGeometry(0.34, 0)), crystalMat);
    crystal.position.y = 2.05;
    g.add(crystal);

    // narrow beam of light rising from the pad
    const beamMat = new ENG.MeshBasicMaterial({
      color: new ENG.Color(spot.color),
      transparent: true,
      opacity: 0.12,
      blending: ENG.AdditiveBlending,
      depthWrite: false,
      side: ENG.DoubleSide,
    });
    this.track(beamMat);
    const beam = new ENG.Mesh(this.track(new ENG.CylinderGeometry(0.5, 1.1, 3.4, 20, 1, true)), beamMat);
    beam.position.y = 1.75;
    g.add(beam);

    this.root.add(g);

    const lvl = storyLevelById(spot.ref);
    const lbl = this.label(spot.label, lvl?.name ?? '', spot.color, spot.x, 5.0, spot.z);
    // make the label face the room, not the portal's local frame
    if (lbl.sprite) lbl.sprite.position.set(spot.x, 5.0, spot.z);

    this.portals.push({ spot, ring, crystal, beamMat, labelMat: lbl.mat, labelTex: lbl.tex, label: lbl.sprite });
  }

  private buildNpc(spot: Spot) {
    const g = new ENG.Group();
    g.position.set(spot.x, 0, spot.z);
    g.rotation.y = spot.yaw;

    // pedestal
    const pedMat = new ENG.MeshStandardMaterial({ color: 0x1c2a38, roughness: 0.55, metalness: 0.5 });
    this.track(pedMat);
    const ped = new ENG.Mesh(this.track(new ENG.CylinderGeometry(0.52, 0.64, 0.24, 24)), pedMat);
    ped.position.y = 0.12;
    g.add(ped);
    const pedRingMat = new ENG.MeshBasicMaterial({ color: new ENG.Color(spot.color), transparent: true, opacity: 0.7, blending: ENG.AdditiveBlending, depthWrite: false });
    this.track(pedRingMat);
    const pedRing = new ENG.Mesh(this.track(new ENG.TorusGeometry(0.56, 0.035, 8, 32)), pedRingMat);
    pedRing.rotation.x = Math.PI / 2;
    pedRing.position.y = 0.26;
    g.add(pedRing);

    // stylised hologram body: tapered torso + head, emissive in the NPC accent
    const bodyMat = new ENG.MeshStandardMaterial({
      color: 0x0c1822,
      emissive: new ENG.Color(spot.color),
      emissiveIntensity: 0.85,
      roughness: 0.3,
      metalness: 0.1,
      transparent: true,
      opacity: 0.82,
    });
    const headMat = bodyMat.clone();
    this.track(bodyMat);
    this.track(headMat);
    const torso = new ENG.Mesh(this.track(new ENG.CylinderGeometry(0.28, 0.46, 1.18, 18, 1)), bodyMat);
    torso.position.y = 0.95;
    g.add(torso);
    const head = new ENG.Mesh(this.track(new ENG.SphereGeometry(0.27, 20, 16)), headMat);
    head.position.y = 1.82;
    g.add(head);
    // shoulders: a small collar disc
    const collar = new ENG.Mesh(this.track(new ENG.CylinderGeometry(0.36, 0.42, 0.12, 18)), bodyMat);
    collar.position.y = 1.5;
    g.add(collar);

    this.root.add(g);
    const lbl = this.label(spot.label, '', spot.color, spot.x, 2.95, spot.z);
    if (lbl.sprite) lbl.sprite.position.set(spot.x, 2.95, spot.z);
    this.npcs.push({ spot, bodyMat, headMat, labelMat: lbl.mat, labelTex: lbl.tex, label: lbl.sprite, figure: g });
  }

  private buildArchive(spot: Spot) {
    const g = new ENG.Group();
    g.position.set(spot.x, 0, spot.z);

    const baseMat = new ENG.MeshStandardMaterial({ color: 0x172524, roughness: 0.5, metalness: 0.4 });
    this.track(baseMat);
    const pedestal = new ENG.Mesh(this.track(new ENG.CylinderGeometry(0.42, 0.58, 1.05, 20)), baseMat);
    pedestal.position.y = 0.52;
    g.add(pedestal);

    const mat = new ENG.MeshStandardMaterial({
      color: 0x0c201a,
      emissive: new ENG.Color(0x54e39b),
      emissiveIntensity: 2.0,
      roughness: 0.28,
      metalness: 0.1,
    });
    this.track(mat);

    // floating record shards orbiting above the pedestal
    const desks: Mesh[] = [];
    const shardGeo = this.track(new ENG.BoxGeometry(0.55, 0.08, 0.4));
    for (let i = 0; i < 3; i++) {
      const d = new ENG.Mesh(shardGeo, mat);
      d.position.set(0, 1.45 + i * 0.05, 0);
      g.add(d);
      desks.push(d);
    }
    const core = new ENG.Mesh(this.track(new ENG.OctahedronGeometry(0.24, 0)), mat);
    core.position.set(0, 1.95, 0);
    g.add(core);
    const ringMat = new ENG.MeshBasicMaterial({ color: new ENG.Color(0x54e39b), transparent: true, opacity: 0.55, blending: ENG.AdditiveBlending, depthWrite: false });
    this.track(ringMat);
    const orbit = new ENG.Mesh(this.track(new ENG.TorusGeometry(0.7, 0.025, 8, 32)), ringMat);
    orbit.rotation.x = Math.PI / 2;
    orbit.position.y = 1.55;
    g.add(orbit);

    this.root.add(g);
    const lbl = this.label('ARCHIVE', '', 0x54e39b, spot.x, 2.7, spot.z);
    if (lbl.sprite) lbl.sprite.position.set(spot.x, 2.7, spot.z);
    this.archive = { desks, mat, labelMat: lbl.mat, labelTex: lbl.tex, label: lbl.sprite, group: g };
  }

  // Re-read the campaign save and restyle every prop (cleared/unlocked/locked).
  refresh() {
    const next = loadStorySave();
    Object.assign(this.save, next);
    this.applySave();
    this.revision += 1;
    this.updateNear(this.lastPos);
  }

  private applySave() {
    const save = this.save;
    for (const p of this.portals) {
      const lvl = storyLevelById(p.spot.ref);
      if (!lvl) continue;
      const cleared = isLevelCleared(save, lvl.id);
      const unlocked = isLevelUnlocked(save, lvl.id);
      const found = lvl.collectibles.filter((c) => save.collectibles.includes(c.id)).length;
      const color = cleared ? 0x54e39b : unlocked ? p.spot.color : 0x4a5560;
      const sub = cleared
        ? `CLEARED · ${found}/${lvl.collectibles.length} RECORDS`
        : unlocked
          ? `ENTER · ${found}/${lvl.collectibles.length} RECORDS`
          : 'LOCKED';
      const canvas = p.labelMat?.map?.image as HTMLCanvasElement | undefined;
      if (canvas) {
        this.paintLabel(canvas, p.spot.label, sub, color);
        (p.labelMat?.map as ENG.CanvasTexture).needsUpdate = true;
      }
      const ringMat = p.ring.material;
      ringMat.emissive.setHex(color);
      ringMat.emissiveIntensity = unlocked ? (cleared ? 1.7 : 2.5) : 0.55;
      p.crystal.material.emissive.setHex(color);
      p.crystal.material.emissiveIntensity = unlocked ? (cleared ? 2.0 : 3.2) : 0.5;
      p.beamMat.color.setHex(color);
      p.beamMat.opacity = unlocked ? (cleared ? 0.1 : 0.16) : 0.04;
      p.ring.visible = true;
    }
    for (const n of this.npcs) {
      const npc = STORY_NPCS.find((x) => x.id === n.spot.ref);
      const open = !npc || !npc.requires || save.cleared.includes(npc.requires);
      n.bodyMat.emissiveIntensity = open ? 0.9 : 0.12;
      n.headMat.emissiveIntensity = open ? 1.1 : 0.14;
      n.bodyMat.opacity = open ? 0.82 : 0.35;
      n.headMat.opacity = open ? 0.9 : 0.35;
      this.setLabelSub(n.labelMat, n.spot.label, open ? (npc?.role ?? '').toUpperCase() : 'SIGNAL DORMANT', open ? n.spot.color : 0x6a7480, n.spot.color);
    }
    if (this.archive) {
      this.archive.mat.emissiveIntensity = 2.0;
      this.setLabelSub(this.archive.labelMat, 'ARCHIVE', `${save.collectibles.length}/${ALL_COLLECTIBLES.length} RECORDS`, 0x54e39b, 0x54e39b);
    }
  }

  private paintLabel(canvas: HTMLCanvasElement, text: string, sub: string, color: number, subColor = color) {
    const g = canvas.getContext('2d');
    if (!g) return;
    const hex = `#${color.toString(16).padStart(6, '0')}`;
    const subHex = `#${subColor.toString(16).padStart(6, '0')}`;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = 'rgba(4, 10, 16, 0.62)';
    g.fillRect(8, 14, 496, 100);
    g.strokeStyle = hex;
    g.globalAlpha = 0.65;
    g.lineWidth = 2;
    g.strokeRect(8, 14, 496, 100);
    g.globalAlpha = 1;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 34px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillStyle = subColor === 0x6a7480 ? '#9aa6b4' : '#eaf6ff';
    g.fillText(text, 256, 52);
    g.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillStyle = subHex;
    g.fillText(sub, 256, 90);
  }

  private setLabelSub(
    mat: ENG.SpriteMaterial | null,
    text: string,
    sub: string,
    subColor: number,
    accent: number,
  ) {
    const canvas = mat?.map?.image as HTMLCanvasElement | undefined;
    if (!canvas) return;
    this.paintLabel(canvas, text, sub, accent, subColor);
    const tex = mat?.map as ENG.CanvasTexture | null;
    if (tex) tex.needsUpdate = true;
  }

  private lastPos: Vec3 = { x: 0, y: 0, z: 17 };

  private spotPrompt(spot: Spot): string {
    if (spot.kind === 'mission') {
      const lvl = storyLevelById(spot.ref);
      if (!lvl) return spot.label;
      const cleared = isLevelCleared(this.save, lvl.id);
      const unlocked = isLevelUnlocked(this.save, lvl.id);
      if (!unlocked) return `Locked · ${lvl.name}`;
      return `${cleared ? 'Replay mission' : 'Enter mission'} · ${lvl.name}`;
    }
    if (spot.kind === 'npc') {
      const npc = STORY_NPCS.find((n) => n.id === spot.ref);
      const open = !npc || !npc.requires || this.save.cleared.includes(npc.requires);
      return open ? `Talk · ${npc?.name ?? 'Signal'}` : 'Dormant signal';
    }
    return 'Open the archive';
  }

  private updateNear(pos: Vec3) {
    let best: Spot | null = null;
    let bestD = NEAR_RADIUS * NEAR_RADIUS;
    for (const spot of HUB_SPOTS) {
      const dx = pos.x - spot.x;
      const dz = pos.z - spot.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = spot;
      }
    }
    const near = best?.id ?? null;
    if (near !== this.near) {
      this.near = near;
      this.prompt = best ? this.spotPrompt(best) : null;
      return true;
    }
    // prompt text can change with the save while standing still
    const prompt = best ? this.spotPrompt(best) : null;
    if (prompt !== this.prompt) {
      this.prompt = prompt;
      return true;
    }
    return false;
  }

  // Per-tick: animate the props and refresh the nearest interactable.
  update(dt: number, pos: Vec3): boolean {
    this.lastPos = { x: pos.x, y: pos.y, z: pos.z };
    this.elapsed += dt;
    const t = this.elapsed;
    for (const p of this.portals) {
      p.crystal.rotation.y += dt * 1.1;
      p.crystal.position.y = 2.05 + Math.sin(t * 1.4 + p.spot.x * 0.3 + p.spot.z * 0.2) * 0.12;
      const cleared = this.isCleared(p.spot.ref);
      const base = cleared ? 1.7 : isLevelUnlocked(this.save, p.spot.ref) ? 2.5 : 0.55;
      p.ring.material.emissiveIntensity = base + Math.sin(t * 2.2 + p.spot.z) * (base > 1 ? 0.28 : 0.08);
      if (p.label) p.label.position.y = 5.0 + Math.sin(t * 1.1 + p.spot.x) * 0.05;
    }
    for (const n of this.npcs) {
      const open = this.isNpcOpen(n.spot.ref);
      n.figure.position.y = Math.sin(t * 1.2 + n.spot.x) * (open ? 0.035 : 0.01);
      if (n.label) n.label.material.opacity = open ? 1 : 0.6;
    }
    if (this.archive) {
      const a = this.archive;
      a.desks.forEach((d, i) => {
        const ang = t * 0.55 + (i * Math.PI * 2) / a.desks.length;
        const rad = 0.62 + i * 0.06;
        d.position.set(Math.cos(ang) * rad, 1.45 + Math.sin(t * 1.3 + i) * 0.06, Math.sin(ang) * rad);
        d.rotation.y = -ang;
      });
    }
    return this.updateNear(pos);
  }

  private isCleared(levelId: string): boolean {
    return this.save.cleared.includes(levelId);
  }

  private isNpcOpen(id: string): boolean {
    const npc: StoryNpc | undefined = STORY_NPCS.find((n) => n.id === id);
    return !npc || !npc.requires || this.save.cleared.includes(npc.requires);
  }

  hud(): StoryHubHud {
    return {
      near: this.near,
      prompt: this.prompt,
      cleared: this.save.cleared.length,
      clearedTotal: STORY_LEVELS.length,
      records: this.save.collectibles.length,
      recordsTotal: ALL_COLLECTIBLES.length,
      revision: this.revision,
    };
  }

  // Spots within reach right now (used by the HUD prompt + touch button).
  reach(): string | null {
    return this.near;
  }

  dispose(scene: ENG.Scene) {
    scene.remove(this.root);
    this.root.traverse((o) => {
      const mesh = o as ENG.Mesh<ENG.BufferGeometry, ENG.Material | ENG.Material[]>;
      if (mesh.isMesh) {
        if (!this.disposables.includes(mesh.geometry)) mesh.geometry.dispose();
        const m = mesh.material;
        if (Array.isArray(m)) m.forEach((x) => { if (!this.disposables.includes(x)) x.dispose(); });
        else if (m && !this.disposables.includes(m)) m.dispose();
      }
    });
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.portals.length = 0;
    this.npcs.length = 0;
    this.archive = null;
  }
}
