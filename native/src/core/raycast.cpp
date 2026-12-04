#include "raycast.h"

#include <cmath>

namespace lined {
namespace {

struct Slab {
  bool ok = false;
  float tMin = 0.0f;
  float tMax = 0.0f;
  int axis = -1; // which face the entry plane belongs to (0=x, 1=y, 2=z)
  float sign = 0.0f;
};

// Slab test on one box, in the box's local frame offset by `pad`.
Slab slab(Vec3 origin, Vec3 dir, Vec3 lo, Vec3 hi) {
  Slab s;
  s.tMin = -INFINITY;
  s.tMax = INFINITY;
  const float o[3] = {origin.x, origin.y, origin.z};
  const float d[3] = {dir.x, dir.y, dir.z};
  const float l[3] = {lo.x, lo.y, lo.z};
  const float h[3] = {hi.x, hi.y, hi.z};

  for (int i = 0; i < 3; ++i) {
    if (std::fabs(d[i]) < 1e-9f) {
      if (o[i] < l[i] || o[i] > h[i]) return s; // parallel and outside
      continue;
    }
    float t1 = (l[i] - o[i]) / d[i];
    float t2 = (h[i] - o[i]) / d[i];
    float sign = -1.0f; // entering through the low face → normal -axis
    if (t1 > t2) {
      const float tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1.0f; // entering through the high face → normal +axis
    }
    if (t1 > s.tMin) {
      s.tMin = t1;
      s.axis = i;
      s.sign = sign;
    }
    if (t2 < s.tMax) s.tMax = t2;
    if (s.tMin > s.tMax) return s;
  }
  s.ok = true;
  return s;
}

Vec3 axisNormal(int axis, float sign) {
  Vec3 n;
  if (axis == 0) n.x = sign;
  else if (axis == 1) n.y = sign;
  else n.z = sign;
  return n;
}

} // namespace

bool rayBox(Vec3 origin, Vec3 dir, const Box& box, float maxDist, RayHit& out, bool allowInside) {
  const Slab s = slab(origin, dir, {box.minX, box.minY, box.minZ}, {box.maxX, box.maxY, box.maxZ});
  if (!s.ok || s.tMax < 0.0f) return false;
  if (!allowInside && s.tMin < 0.0f) return false;
  const float t = s.tMin < 0.0f ? 0.0f : s.tMin;
  if (t > maxDist) return false;
  out.hit = true;
  out.t = t;
  out.point = origin + dir * t;
  out.normal = axisNormal(s.axis, s.sign);
  return true;
}

RayHit castRay(const Arena& arena, Vec3 origin, Vec3 dir, float maxDist) {
  RayHit best;
  float bestT = maxDist;
  for (int i = 0; i < arena.boxCount; ++i) {
    RayHit h;
    if (!rayBox(origin, dir, arena.boxes[i], bestT, h)) continue;
    if (h.t < bestT) {
      bestT = h.t;
      best = h;
      best.boxIndex = i;
    }
  }
  return best;
}

float sweepAabb(const Box& box, Vec3 start, Vec3 delta, Vec3 half) {
  // Grow the box by the half extents and sweep the centre point through it.
  const Vec3 lo = {box.minX - half.x, box.minY - half.y, box.minZ - half.z};
  const Vec3 hi = {box.maxX + half.x, box.maxY + half.y, box.maxZ + half.z};
  const Slab s = slab(start, delta, lo, hi);
  if (!s.ok) return 1.0f;
  if (s.tMax < 0.0f || s.tMin > 1.0f) return 1.0f;
  if (s.tMin < 0.0f) return 0.0f; // already overlapping
  return s.tMin;
}

} // namespace lined
