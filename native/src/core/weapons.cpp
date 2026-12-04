#include "weapons.h"

#include "raycast.h"

#include <cmath>

namespace lined {
namespace {

// src/game/constants.ts WEAPONS. Frag carries the blast numbers, not a hitscan.
constexpr WeaponStats kWeapons[] = {
    {"Railgun", 80.0f, 150.0f, 1.2f, 200.0f},
    {"Pulse Rifle", 18.0f, 27.0f, 0.12f, 120.0f},
    {"Shotgun", 15.0f, 18.0f, 0.9f, 40.0f},
    {"Blade", 55.0f, 55.0f, 0.65f, 2.6f},
    {"Frag", 90.0f, 90.0f, 0.0f, 0.0f},
};
static_assert(sizeof(kWeapons) / sizeof(kWeapons[0]) == static_cast<int>(WeaponId::Count),
              "one stats row per WeaponId");

// SHOTGUN_PATTERN from src/game/constants.ts: centre plus a hex ring, in
// tangent-space units scaled by SHOTGUN_SPREAD.
constexpr float kPatternU[kShotgunPellets] = {0.0f, 1.0f, -1.0f, 0.5f, -0.5f, 0.5f, -0.5f};
constexpr float kPatternV[kShotgunPellets] = {0.0f, 0.0f, 0.0f, 0.866f, 0.866f, -0.866f, -0.866f};

// A body is a feet-based AABB of its footprint and height — the same shape the
// web client hands the hitscan as `RailTarget.bounds`.
Box bodyBox(const HitBody& b) {
  return Box{b.pos.x - b.radius, b.pos.y, b.pos.z - b.radius,
             b.pos.x + b.radius, b.pos.y + b.height, b.pos.z + b.radius, 0};
}

// One pellet: nearest wall caps the beam, nearest body strictly inside that
// distance is the hit (src/game/weapon.ts fire()).
ShotResult resolveOne(const Arena& arena, Vec3 eye, Vec3 dir, float range, const HitBody* bodies,
                      int bodyCount) {
  ShotResult r;
  const RayHit wall = castRay(arena, eye, dir, range);
  const float wallT = wall.hit ? wall.t : range;
  r.end = eye + dir * wallT;
  r.hitWall = wall.hit;
  r.wallBox = wall.hit ? wall.boxIndex : -1;
  r.point = r.end;

  float bestT = wallT;
  int bestId = -1;
  bool headshot = false;
  Vec3 bestPoint = r.end;
  for (int i = 0; i < bodyCount; ++i) {
    const HitBody& b = bodies[i];
    if (!b.alive) continue;
    const Box box = bodyBox(b);
    RayHit h;
    if (!rayBox(eye, dir, box, bestT, h)) continue;
    if (h.t <= 0.0f || h.t >= bestT) continue;
    bestT = h.t;
    bestId = b.id;
    bestPoint = eye + dir * h.t;
    headshot = bestPoint.y >= b.pos.y + b.height * kHeadshotThreshold;
  }
  r.body = bestId;
  r.headshot = headshot;
  r.point = bestPoint;
  return r;
}

} // namespace

const WeaponStats& weaponStats(WeaponId id) {
  const int i = static_cast<int>(id);
  if (i < 0 || i >= static_cast<int>(WeaponId::Count)) return kWeapons[0];
  return kWeapons[i];
}

const char* weaponName(WeaponId id) { return weaponStats(id).name; }

int shotgunDirections(Vec3 dir, Vec3 out[kShotgunPellets]) {
  const float len = std::sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
  if (!(len > 1e-6f)) {
    out[0] = dir;
    for (int i = 1; i < kShotgunPellets; ++i) out[i] = dir;
    return 1;
  }
  const float dx = dir.x / len;
  const float dy = dir.y / len;
  const float dz = dir.z / len;

  // Stable basis: world X when aiming near straight up/down, so the cross
  // product never collapses (same trick as the web client).
  const float ax = std::fabs(dy) > 0.99f ? 1.0f : 0.0f;
  const float ay = std::fabs(dy) > 0.99f ? 0.0f : 1.0f;
  float rx = dy * 0.0f - dz * ay;
  float ry = dz * ax - dx * 0.0f;
  float rz = dx * ay - dy * ax;
  const float rl = std::sqrt(rx * rx + ry * ry + rz * rz);
  if (!(rl > 1e-6f)) {
    out[0] = {dx, dy, dz};
    for (int i = 1; i < kShotgunPellets; ++i) out[i] = {dx, dy, dz};
    return 1;
  }
  rx /= rl;
  ry /= rl;
  rz /= rl;
  const float ux = ry * dz - rz * dy;
  const float uy = rz * dx - rx * dz;
  const float uz = rx * dy - ry * dx;

  for (int i = 0; i < kShotgunPellets; ++i) {
    const float u = kPatternU[i] * kShotgunSpread;
    const float v = kPatternV[i] * kShotgunSpread;
    const float x = dx + (rx * u + ux * v);
    const float y = dy + (ry * u + uy * v);
    const float z = dz + (rz * u + uz * v);
    const float l = std::sqrt(x * x + y * y + z * z);
    out[i] = {x / l, y / l, z / l};
  }
  return kShotgunPellets;
}

ShotResult fireGun(const Arena& arena, Vec3 eye, Vec3 dir, WeaponId weapon,
                   const HitBody* bodies, int bodyCount, ShotResult* pellets, int* pelletCount) {
  const WeaponStats& st = weaponStats(weapon);
  const Vec3 d = normalize(dir);
  ShotResult result;
  if (st.range <= 0.0f) { // frag: no hitscan
    result.end = eye;
    if (pelletCount) *pelletCount = 0;
    return result;
  }

  Vec3 dirs[kShotgunPellets];
  int dirCount = 1;
  if (weapon == WeaponId::Shotgun) {
    dirCount = shotgunDirections(d, dirs);
  } else {
    dirs[0] = d;
  }

  for (int i = 0; i < dirCount; ++i) {
    const ShotResult r = resolveOne(arena, eye, dirs[i], st.range, bodies, bodyCount);
    if (pellets && i < kShotgunPellets) pellets[i] = r;
    if (i == 0) result = r;
  }
  if (pelletCount) *pelletCount = dirCount;
  return result;
}

} // namespace lined
