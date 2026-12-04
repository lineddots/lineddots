#include "player.h"

#include <cmath>

namespace lined {
namespace {

bool overlapsBox(Vec3 feet, const Box& b, float inflate = 0.0f) {
  const float r = kPlayerRadius - inflate;
  return feet.x + r > b.minX && feet.x - r < b.maxX &&
         feet.y + kPlayerHeight > b.minY + inflate && feet.y < b.maxY - inflate &&
         feet.z + r > b.minZ && feet.z - r < b.maxZ;
}

bool blocked(Vec3 feet, const Arena& arena) {
  for (int i = 0; i < arena.boxCount; ++i) {
    if (overlapsBox(feet, arena.boxes[i])) return true;
  }
  return false;
}

// Move along one axis, reverting and zeroing velocity when the step would enter
// a box. Reports ground contact for downward moves.
bool moveAxis(Vec3& feet, float& vel, int axis, float delta, const Arena& arena, bool& hitDown) {
  if (delta == 0.0f) return false;
  Vec3 next = feet;
  if (axis == 0) next.x += delta;
  else if (axis == 1) next.y += delta;
  else next.z += delta;

  // Test the swept box so a fast step cannot tunnel through a thin wall: the
  // per-axis delta is small at 64 Hz, but a slide at 22 m/s moves 0.35 m/step.
  for (int i = 0; i < arena.boxCount; ++i) {
    if (!overlapsBox(next, arena.boxes[i])) continue;
    // Blocked: stop against the face instead of the contact position.
    if (axis == 0) feet.x = delta > 0 ? arena.boxes[i].minX - kPlayerRadius : arena.boxes[i].maxX + kPlayerRadius;
    else if (axis == 2) feet.z = delta > 0 ? arena.boxes[i].minZ - kPlayerRadius : arena.boxes[i].maxZ + kPlayerRadius;
    else {
      if (delta < 0.0f) {
        feet.y = arena.boxes[i].maxY;
        hitDown = true;
      } else {
        feet.y = arena.boxes[i].minY - kPlayerHeight;
      }
    }
    vel = 0.0f;
    return true;
  }
  feet = next;
  return false;
}

} // namespace

void playerSpawn(Player& p, const Arena& arena, int spawnIndex) {
  if (spawnIndex < 0) spawnIndex = p.spawnIndex;
  if (spawnIndex < 0) spawnIndex = 0;
  if (arena.spawnCount > 0) spawnIndex %= arena.spawnCount;
  p.spawnIndex = spawnIndex;
  if (arena.spawnCount > 0) {
    const float* s = arena.spawns + spawnIndex * 3;
    p.pos = {s[0], s[1], s[2]};
  } else {
    p.pos = {arena.spawnX, arena.spawnY, arena.spawnZ};
  }
  p.vel = {};
  p.onGround = false;
  p.sliding = false;
  p.slideTime = 0.0f;
  p.slideCooldown = 0.0f;
  p.eyeDip = 0.0f;
}

bool playerBlocked(const Player& p, const Arena& arena) { return blocked(p.pos, arena); }

Vec3 playerEye(const Player& p) { return {p.pos.x, p.pos.y + kEyeHeight - p.eyeDip, p.pos.z}; }

void playerStep(Player& p, const MoveInput& in, float yaw, const Arena& arena, float dt) {
  if (dt <= 0.0f) return;
  if (p.slideCooldown > 0.0f) p.slideCooldown = std::fmax(0.0f, p.slideCooldown - dt);

  // Wish direction in world space (yaw 0 looks down +z).
  const float fx = std::sin(yaw), fz = std::cos(yaw);
  const float rx = std::cos(yaw), rz = -std::sin(yaw);
  float wx = 0.0f, wz = 0.0f;
  if (in.forward) { wx += fx; wz += fz; }
  if (in.back) { wx -= fx; wz -= fz; }
  if (in.right) { wx += rx; wz += rz; }
  if (in.left) { wx -= rx; wz -= rz; }
  const float wlen = std::sqrt(wx * wx + wz * wz);
  if (wlen > 1e-6f) {
    wx /= wlen;
    wz /= wlen;
  }
  const float horizSpeed = std::sqrt(p.vel.x * p.vel.x + p.vel.z * p.vel.z);

  // ── Slide ────────────────────────────────────────────────────────────────
  if (p.sliding) {
    p.slideTime -= dt;
    const float speed = std::sqrt(p.vel.x * p.vel.x + p.vel.z * p.vel.z);
    const float next = std::fmax(0.0f, speed - speed * kSlideFriction * dt);
    p.vel.x = p.slideDir.x * next;
    p.vel.z = p.slideDir.z * next;
    if (!in.crouch || p.slideTime <= 0.0f || next <= kStopSpeed) {
      p.sliding = false;
      p.slideTime = 0.0f;
      p.slideCooldown = kSlideCooldown;
    }
  } else if (in.crouch && p.onGround && p.slideCooldown <= 0.0f && horizSpeed >= kSlideMinSpeed) {
    p.sliding = true;
    p.slideTime = kSlideDuration;
    const float launch = std::fmin(kSlideMaxSpeed, std::fmax(kSlideSpeed, horizSpeed * kSlideBoost));
    p.slideDir = normalize({p.vel.x, 0.0f, p.vel.z});
    p.vel.x = p.slideDir.x * launch;
    p.vel.z = p.slideDir.z * launch;
  }
  p.eyeDip = p.sliding ? kSlideEyeDip : 0.0f;

  // ── Ground friction (skipped while sliding) ──────────────────────────────
  if (p.onGround && !p.sliding) {
    const float speed = horizSpeed;
    if (speed > 1e-6f) {
      const float control = speed < kStopSpeed ? kStopSpeed : speed;
      const float drop = control * kFriction * dt;
      const float scale = std::fmax(0.0f, speed - drop) / speed;
      p.vel.x *= scale;
      p.vel.z *= scale;
    }
  }

  // ── Acceleration (Q3 PM_Accelerate) ──────────────────────────────────────
  if (!p.sliding && wlen > 1e-6f) {
    const float wishFull = kWalkSpeed;
    const float current = p.vel.x * wx + p.vel.z * wz;
    const float wishCap = p.onGround ? wishFull : kWalkSpeed * kAirWishCap;
    const float add = std::fmax(0.0f, wishCap - current);
    const float accel = (p.onGround ? kGroundAccel : kAirAccel) * wishFull * dt;
    const float gain = std::fmin(accel, add);
    p.vel.x += wx * gain;
    p.vel.z += wz * gain;
  }

  // ── Jump ─────────────────────────────────────────────────────────────────
  if (in.jump && p.onGround) {
    p.vel.y = kJumpSpeed;
    p.onGround = false;
    if (p.sliding) {
      p.sliding = false;
      p.slideTime = 0.0f;
      p.slideCooldown = kSlideCooldown;
      p.eyeDip = 0.0f;
    }
  }

  p.vel.y -= kGravity * dt;

  // ── Integrate with per-axis collision ────────────────────────────────────
  bool hitDown = false;
  Vec3 feet = p.pos;
  const Vec3 horizontal = {p.vel.x * dt, 0.0f, p.vel.z * dt};
  const Vec3 before = feet;
  moveAxis(feet, p.vel.x, 0, horizontal.x, arena, hitDown);
  moveAxis(feet, p.vel.z, 2, horizontal.z, arena, hitDown);

  // Step-up assist: a blocked horizontal step onto a low slab is walked up
  // instead of stopping the player dead.
  const bool movedLess = lengthSq({feet.x - before.x, 0.0f, feet.z - before.z}) <
                         lengthSq(horizontal) * 0.25f;
  if (movedLess && (p.onGround || hitDown) && lengthSq(horizontal) > 1e-8f) {
    Vec3 raised = p.pos;
    raised.y += kStepHeight;
    if (!blocked(raised, arena)) {
      Vec3 slid = raised;
      float vxDummy = p.vel.x, vzDummy = p.vel.z;
      moveAxis(slid, vxDummy, 0, horizontal.x, arena, hitDown);
      moveAxis(slid, vzDummy, 2, horizontal.z, arena, hitDown);
      // Settle back down onto the step.
      Vec3 settled = slid;
      float vy = -kStepHeight;
      moveAxis(settled, vy, 1, -kStepHeight, arena, hitDown);
      if (!blocked(settled, arena) && settled.y >= p.pos.y - 0.01f) feet = settled;
    }
  }

  p.onGround = false;
  moveAxis(feet, p.vel.y, 1, p.vel.y * dt, arena, hitDown);
  if (hitDown) p.onGround = true;

  // Standing still on a surface: probe just below the feet so jumping works
  // without requiring a downward collision every frame.
  if (!p.onGround && p.vel.y <= 0.0f) {
    Vec3 probe = feet;
    probe.y -= 0.06f;
    if (blocked(probe, arena)) {
      p.onGround = true;
      p.vel.y = 0.0f;
    }
  }

  p.pos = feet;
  if (p.pos.y < arena.killY) playerSpawn(p, arena);
}

} // namespace lined
