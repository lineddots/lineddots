// Collision queries against the arena's static boxes.
//
// `movePlayer` is a port of the web client's `movePlayer` (src/game/
// collision.ts): the player is an upright box (a capsule stand-in) swept one axis
// at a time so the result is deterministic and never tunnels at our speeds. The
// ray tests are the same slab test the web client's railgun and lag compensation
// use, so a native shot hits the same wall and the same headbox.
#pragma once

#include <vector>

#include "../core/data.hpp"
#include "../core/math.hpp"

namespace lined {

struct MoveResult {
  Vec3 position;
  bool blockedX = false;
  bool blockedY = false;
  bool blockedZ = false;
  bool groundContact = false;
  bool hasWallNormal = false;
  Vec3 wallNormal;
};

// Axis-separated sweep of an upright box (size = full extents, so half extents
// are size/2) through the static boxes, `delta` = displacement this step.
MoveResult movePlayer(const Vec3& pos, const Vec3& size, const Vec3& delta, const std::vector<Box>& boxes);

// Ray (direction must be normalized) against a box. Returns the entry distance
// along the ray and the face normal hit. Hits from inside are not reported.
bool rayBox(const Vec3& o, const Vec3& d, const Box& b, float& t, Vec3& normal);

// Ray against an arbitrary AABB (used for player / bot hitboxes).
bool rayAabbT(const Vec3& o, const Vec3& d, const Vec3& min, const Vec3& max, float& t);

// Ray against an upright box hitbox (player / bot): radius-sized square column.
bool rayHitbox(const Vec3& o, const Vec3& d, const Vec3& base, float radius, float height, float& t);

// True when a straight segment is unobstructed: line-of-sight for bot vision.
bool clearLine(const Vec3& a, const Vec3& b, const std::vector<Box>& boxes);

}  // namespace lined
