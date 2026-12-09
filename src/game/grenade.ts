// Shared frag trajectory. The server and the client run the exact same
// fixed-step simulation from the same inputs (throw origin + aim direction), so
// the blast point is never something the client gets to choose. The path is a
// plain slice of positions the client replays as an animation; the server only
// reads its last point at fuse time.
import { FRAG_FUSE_S, FRAG_THROW_SPEED } from './constants';
import type { AABB } from './types';

export const GRENADE_RADIUS = 0.09;
const STEP_S = 1 / 120; // fixed substep: identical on both ends
const RESTITUTION = 0.42; // how much speed survives a wall hit
const FRICTION = 0.55; // tangential speed kept on a wall hit
const SLEEP_SPEED = 0.35; // below this (and on the floor) it stops rolling

export type GrenadeVec = { x: number; y: number; z: number };

// `speed` defaults to the hand throw; a launcher passes its own muzzle speed
// and the arc below is otherwise identical.
export function grenadeVelocity(dir: GrenadeVec, speed = FRAG_THROW_SPEED): GrenadeVec {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (!(len > 1e-6)) return { x: 0, y: 0, z: 0 };
  const s = speed / len;
  return { x: dir.x * s, y: dir.y * s, z: dir.z * s };
}

// One fixed substep of a sphere bouncing through the map's AABBs. Mutates pos /
// vel in place. Pure math: no engine, so the Node server can import it.
function substep(pos: GrenadeVec, vel: GrenadeVec, dt: number, boxes: readonly AABB[]): void {
  vel.y -= 25 * dt; // GRAVITY (constants.ts) — kept literal to stay dependency-light
  pos.x += vel.x * dt;
  pos.y += vel.y * dt;
  pos.z += vel.z * dt;

  for (const box of boxes) {
    // Closest point on the box to the grenade centre.
    const cx = Math.max(box.min.x, Math.min(box.max.x, pos.x));
    const cy = Math.max(box.min.y, Math.min(box.max.y, pos.y));
    const cz = Math.max(box.min.z, Math.min(box.max.z, pos.z));
    let nx = pos.x - cx;
    let ny = pos.y - cy;
    let nz = pos.z - cz;
    let dist = Math.hypot(nx, ny, nz);
    if (dist >= GRENADE_RADIUS) continue;

    if (dist < 1e-6) {
      // Centre inside the box: escape through the nearest face.
      const dxMin = pos.x - box.min.x;
      const dxMax = box.max.x - pos.x;
      const dyMin = pos.y - box.min.y;
      const dyMax = box.max.y - pos.y;
      const dzMin = pos.z - box.min.z;
      const dzMax = box.max.z - pos.z;
      const m = Math.min(dxMin, dxMax, dyMin, dyMax, dzMin, dzMax);
      nx = m === dxMin ? -1 : m === dxMax ? 1 : 0;
      ny = nx === 0 && m === dyMin ? -1 : nx === 0 && m === dyMax ? 1 : 0;
      nz = nx === 0 && ny === 0 ? (m === dzMin ? -1 : 1) : 0;
      dist = 0;
    } else {
      nx /= dist;
      ny /= dist;
      nz /= dist;
    }

    // Push out to the surface, then bounce: reflect the normal component and
    // damp the tangential part so it settles instead of skittering forever.
    pos.x += nx * (GRENADE_RADIUS - dist);
    pos.y += ny * (GRENADE_RADIUS - dist);
    pos.z += nz * (GRENADE_RADIUS - dist);
    const vn = vel.x * nx + vel.y * ny + vel.z * nz;
    if (vn < 0) {
      vel.x -= (1 + RESTITUTION) * vn * nx;
      vel.y -= (1 + RESTITUTION) * vn * ny;
      vel.z -= (1 + RESTITUTION) * vn * nz;
      const tx = vel.x - (vel.x * nx + vel.y * ny + vel.z * nz) * nx;
      const ty = vel.y - (vel.x * nx + vel.y * ny + vel.z * nz) * ny;
      const tz = vel.z - (vel.x * nx + vel.y * ny + vel.z * nz) * nz;
      vel.x = (vel.x - tx) + tx * FRICTION;
      vel.y = (vel.y - ty) + ty * FRICTION;
      vel.z = (vel.z - tz) + tz * FRICTION;
      const speed = Math.hypot(vel.x, vel.y, vel.z);
      if (speed < SLEEP_SPEED && ny > 0.6) {
        vel.x = 0;
        vel.y = 0;
        vel.z = 0;
      }
    }
  }
}

// The full flight, sampled once per substep. Index i is the position at
// i / 120 s; the client eases along it by the fuse clock, the server reads the
// last sample. Both start from the same validated throw inputs.
export function grenadePath(
  start: GrenadeVec,
  velocity: GrenadeVec,
  fuseS = FRAG_FUSE_S,
  boxes: readonly AABB[] = [],
): GrenadeVec[] {
  const pos = { x: start.x, y: start.y, z: start.z };
  const vel = { x: velocity.x, y: velocity.y, z: velocity.z };
  const steps = Math.max(1, Math.round(fuseS / STEP_S));
  const path: GrenadeVec[] = [pos];
  for (let i = 0; i < steps; i++) {
    substep(pos, vel, STEP_S, boxes);
    path.push({ x: pos.x, y: pos.y, z: pos.z });
  }
  return path;
}

export function grenadeBlast(
  start: GrenadeVec,
  velocity: GrenadeVec,
  fuseS = FRAG_FUSE_S,
  boxes: readonly AABB[] = [],
): GrenadeVec {
  const path = grenadePath(start, velocity, fuseS, boxes);
  return path[path.length - 1];
}

export function grenadeStepSeconds(): number {
  return STEP_S;
}
