#include "weapons.h"

#include <cmath>

namespace lined {
namespace {

// src/game/grenade.ts
constexpr float kGrenadeRadius = 0.09f;
constexpr float kStepS = 1.0f / 120.0f; // the web client's fixed substep
constexpr float kRestitution = 0.42f;   // speed kept normal to a wall hit
constexpr float kFriction = 0.55f;      // tangential speed kept on a wall hit
constexpr float kSleepSpeed = 0.35f;    // below this, on the floor, it stops
constexpr float kGravity = 25.0f;       // constants.ts GRAVITY
constexpr float kThrowSpeed = 21.0f;    // FRAG_THROW_SPEED
constexpr float kFuseS = 2.1f;          // FRAG_FUSE_S
constexpr float kBlastRadius = 4.5f;    // FRAG_RADIUS
constexpr float kMaxDamage = 90.0f;     // FRAG_MAX_DAMAGE
constexpr float kMinDamage = 25.0f;     // FRAG_MIN_DAMAGE

// One fixed substep of a sphere bouncing through the box list. This is a
// straight port of substep() in src/game/grenade.ts: closest point on each box,
// push out along the contact normal, reflect with restitution and damp the
// tangential part so the frag settles instead of skittering.
void substep(Vec3& pos, Vec3& vel, float dt, const Arena& arena) {
  vel.y -= kGravity * dt;
  pos.x += vel.x * dt;
  pos.y += vel.y * dt;
  pos.z += vel.z * dt;

  for (int i = 0; i < arena.boxCount; ++i) {
    const Box& box = arena.boxes[i];
    const float cx = std::fmin(box.maxX, std::fmax(box.minX, pos.x));
    const float cy = std::fmin(box.maxY, std::fmax(box.minY, pos.y));
    const float cz = std::fmin(box.maxZ, std::fmax(box.minZ, pos.z));
    float nx = pos.x - cx;
    float ny = pos.y - cy;
    float nz = pos.z - cz;
    float dist = std::sqrt(nx * nx + ny * ny + nz * nz);
    if (dist >= kGrenadeRadius) continue;

    if (dist < 1e-6f) {
      // Centre inside the box: escape through the nearest face.
      const float dxMin = pos.x - box.minX;
      const float dxMax = box.maxX - pos.x;
      const float dyMin = pos.y - box.minY;
      const float dyMax = box.maxY - pos.y;
      const float dzMin = pos.z - box.minZ;
      const float dzMax = box.maxZ - pos.z;
      const float m = std::fmin(std::fmin(std::fmin(dxMin, dxMax), std::fmin(dyMin, dyMax)),
                                std::fmin(dzMin, dzMax));
      nx = m == dxMin ? -1.0f : (m == dxMax ? 1.0f : 0.0f);
      ny = nx == 0.0f && m == dyMin ? -1.0f : (nx == 0.0f && m == dyMax ? 1.0f : 0.0f);
      nz = nx == 0.0f && ny == 0.0f ? (m == dzMin ? -1.0f : 1.0f) : 0.0f;
      dist = 0.0f;
    } else {
      nx /= dist;
      ny /= dist;
      nz /= dist;
    }

    const float push = kGrenadeRadius - dist;
    pos.x += nx * push;
    pos.y += ny * push;
    pos.z += nz * push;

    const float vn = vel.x * nx + vel.y * ny + vel.z * nz;
    if (vn >= 0.0f) continue;
    vel.x -= (1.0f + kRestitution) * vn * nx;
    vel.y -= (1.0f + kRestitution) * vn * ny;
    vel.z -= (1.0f + kRestitution) * vn * nz;

    const float dot = vel.x * nx + vel.y * ny + vel.z * nz;
    const float tx = vel.x - dot * nx;
    const float ty = vel.y - dot * ny;
    const float tz = vel.z - dot * nz;
    vel.x = (vel.x - tx) + tx * kFriction;
    vel.y = (vel.y - ty) + ty * kFriction;
    vel.z = (vel.z - tz) + tz * kFriction;

    const float speed = std::sqrt(vel.x * vel.x + vel.y * vel.y + vel.z * vel.z);
    if (speed < kSleepSpeed && ny > 0.6f) {
      vel = {};
    }
  }
}

} // namespace

void grenadeThrow(Grenade& g, Vec3 eye, Vec3 dir) {
  // The web client throws from 0.35 m along the aim (game.ts throwFrag), so the
  // frag never spawns inside the thrower's own body.
  const Vec3 d = normalize(dir);
  g.pos = eye + d * 0.35f;
  g.vel = d * kThrowSpeed;
  g.fuse = kFuseS;
  g.live = true;
}

void grenadeStep(Grenade& g, const Arena& arena, float dt) {
  if (!g.live || dt <= 0.0f) return;
  // The web client precomputes the whole flight at 1/120 s. Here each frame's
  // dt is split into equal substeps of at most 1/120 s (two per 64 Hz tick), so
  // bounces resolve at the same scale without keeping fractional time.
  int steps = static_cast<int>(std::round(dt / kStepS));
  if (steps < 1) steps = 1;
  if (steps > 16) steps = 16;
  const float h = dt / static_cast<float>(steps);
  for (int i = 0; i < steps; ++i) substep(g.pos, g.vel, h, arena);

  g.fuse -= dt;
  if (g.fuse <= 0.0f) {
    g.fuse = 0.0f;
    g.live = false;
  }
}

float fragDamage(float distance) {
  // 90 at the centre falling linearly to 25 at the rim, nothing outside. The
  // web client additionally requires line of sight from the blast, which the
  // caller checks against the arena.
  if (!(distance < kBlastRadius)) return 0.0f;
  const float falloff = 1.0f - distance / kBlastRadius;
  return kMinDamage + (kMaxDamage - kMinDamage) * falloff;
}

} // namespace lined
