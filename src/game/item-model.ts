// First-person props for the two non-gun slots: the melee blade and the frag.
// Procedural, tiny, and only built once per match (the gun keeps its own
// much richer viewmodel). The Game parents this group to the viewmodel camera
// and animates the swing / throw poses in the render loop.
import * as THREE from 'three';

export type ItemViewmodel = {
  group: THREE.Group;
  blade: THREE.Group;
  frag: THREE.Group;
  dispose: () => void;
};

export function buildItemViewmodel(): ItemViewmodel {
  const group = new THREE.Group();
  group.visible = false;

  const steel = new THREE.MeshStandardMaterial({ color: 0xcfd8e3, roughness: 0.28, metalness: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1a1f2a, roughness: 0.7, metalness: 0.35 });
  const edge = new THREE.MeshBasicMaterial({ color: 0x9ff4ff, toneMapped: false });
  const shell = new THREE.MeshStandardMaterial({ color: 0x2b3a2f, roughness: 0.55, metalness: 0.4 });
  const band = new THREE.MeshBasicMaterial({ color: 0xffb347, toneMapped: false });

  // ── Blade: grip + guard + tapered blade + glowing edge ────────────────────
  const blade = new THREE.Group();
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.16, 0.05), dark);
  grip.position.set(0, -0.08, 0.12);
  grip.rotation.x = 0.35;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.06), steel);
  guard.position.set(0, -0.01, 0.05);
  const bladeBody = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.012, 0.66), steel);
  bladeBody.position.set(0, 0, -0.31);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.16, 4), steel);
  tip.rotation.set(Math.PI / 2, Math.PI / 4, 0);
  tip.position.set(0, 0, -0.71);
  const edgeStrip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.014, 0.62), edge);
  edgeStrip.position.set(0.03, 0.002, -0.31);
  blade.add(grip, guard, bladeBody, tip, edgeStrip);
  blade.scale.setScalar(0.45);
  blade.position.set(0.27, -0.21, -0.55);
  blade.rotation.set(-0.32, -0.2, -0.12);

  // ── Frag: ribbed shell + a warm fuse band ────────────────────────────────
  const frag = new THREE.Group();
  const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.075, 1), shell);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.077, 0.008, 6, 18), band);
  ring.rotation.x = Math.PI / 2;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.035, 10), steel);
  cap.position.y = 0.082;
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.075, 0.022), steel);
  lever.position.set(0.03, 0.07, 0.01);
  lever.rotation.z = -0.35;
  frag.add(body, ring, cap, lever);
  frag.scale.setScalar(0.75);
  frag.position.set(0.17, -0.17, -0.45);
  frag.rotation.set(-0.2, 0.5, 0.1);

  group.add(blade, frag);

  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    geometries.add(mesh.geometry);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) materials.add(m);
  });

  return {
    group,
    blade,
    frag,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
