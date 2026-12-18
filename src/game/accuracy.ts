// ── Shot accuracy by closeness ────────────────────────────────────────────────
//
// Accuracy is not a hit/miss switch. A shot that hits an enemy scores full
// credit (1); a shot that misses but passes close to an enemy scores part
// credit, based on how close the ray came to the body. A shot farther than
// NEAR_MISS_RADIUS_M from every enemy scores 0.
//
// PURE math (no engine, no DOM) so the client, the replay analysis and the
// game server all score accuracy the same way.

import { rayAabb } from './collision';
import type { AABB, Vec3 } from './types';

// A shot that passes farther than this from an enemy body earns no credit (m).
export const NEAR_MISS_RADIUS_M = 2.5;

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

// Closeness credit in [0, 1] for one shot ray (origin + normalized dir) against
// one body box, within maxDist metres. A ray that enters the box scores 1;
// otherwise credit falls off linearly with the distance from the ray point
// closest to the body to the body box (0 at NEAR_MISS_RADIUS_M).
export function shotCloseness(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  box: AABB,
): number {
  if (!(maxDist > 0)) return 0;
  const hit = rayAabb(origin, dir, box);
  if (hit !== null && hit <= maxDist) return 1;
  const cx = (box.min.x + box.max.x) * 0.5;
  const cy = (box.min.y + box.max.y) * 0.5;
  const cz = (box.min.z + box.max.z) * 0.5;
  let t = (cx - origin.x) * dir.x + (cy - origin.y) * dir.y + (cz - origin.z) * dir.z;
  if (t < 0) t = 0;
  else if (t > maxDist) t = maxDist;
  const px = origin.x + dir.x * t;
  const py = origin.y + dir.y * t;
  const pz = origin.z + dir.z * t;
  const dx = px < box.min.x ? box.min.x - px : px > box.max.x ? px - box.max.x : 0;
  const dy = py < box.min.y ? box.min.y - py : py > box.max.y ? py - box.max.y : 0;
  const dz = pz < box.min.z ? box.min.z - pz : pz > box.max.z ? pz - box.max.z : 0;
  const d = Math.hypot(dx, dy, dz);
  return clamp01(1 - d / NEAR_MISS_RADIUS_M);
}
