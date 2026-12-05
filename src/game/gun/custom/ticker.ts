import * as ENG from '@lined/engine';

// A per-frame hook for a group of meshes we don't own (custom gun models): a
// degenerate one-triangle mesh that writes nothing, whose onBeforeRender fires
// every frame the gun is drawn. Shared geometry + material.

let geo: ENG.BufferGeometry | null = null;
let mat: ENG.Material | null = null;

export function makeTicker(onTick: () => void): ENG.Mesh {
  geo ??= new ENG.BufferGeometry().setAttribute('position', new ENG.BufferAttribute(new Float32Array(9), 3));
  mat ??= new ENG.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });
  geo.boundingSphere ??= new ENG.Sphere(new ENG.Vector3(), 1);
  const m = new ENG.Mesh(geo, mat);
  m.name = 'gun-ticker';
  m.frustumCulled = false;
  m.userData.shared = true;
  m.onBeforeRender = onTick;
  return m;
}
