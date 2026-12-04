// Ray casting against the arena's box list. Mirrors the server's rule: the
// nearest box along the ray caps the shot.
#pragma once

#include "arena_data.h"
#include "math3d.h"

namespace lined {

struct RayHit {
  bool hit = false;
  float t = 0.0f;       // distance along the ray in metres
  int boxIndex = -1;
  Vec3 point;
  Vec3 normal;          // face normal at the hit (axis aligned)
};

// Ray vs one axis-aligned box (slab test). Returns false for a miss or a start
// point inside the box (tMin < 0) unless `allowInside` is set.
bool rayBox(Vec3 origin, Vec3 dir, const Box& box, float maxDist, RayHit& out, bool allowInside = false);

// Nearest box hit along the ray, capped at `maxDist`.
RayHit castRay(const Arena& arena, Vec3 origin, Vec3 dir, float maxDist);

// Swept AABB (used by movement to stop a step from tunnelling through a wall).
// `half` is the player's half extents; returns the fraction of the move that is
// safe (0..1).
float sweepAabb(const Box& box, Vec3 start, Vec3 delta, Vec3 half);

} // namespace lined
