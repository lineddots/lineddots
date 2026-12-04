#include "player.h"

#include "raycast.h"

#include <cmath>

namespace lined {
namespace {

constexpr float kCollisionEps = 1e-4f;

float horizSpeed(Vec3 v) { return std::sqrt(v.x * v.x + v.z * v.z); }

bool overlaps(Vec3 feet, const Box& b) {
  return feet.x - kPlayerRadius < b.maxX && feet.x + kPlayerRadius > b.minX &&
         feet.y < b.maxY && feet.y + kPlayerHeight > b.minY &&
         feet.z - kPlayerRadius < b.maxZ && feet.z + kPlayerRadius > b.minZ;
}

bool blocked(Vec3 feet, const Arena& arena) {
  for (int i = 0; i < arena.boxCount; ++i) {
    if (overlaps(feet, arena.boxes[i])) return true;
  }
  return false;
}

// Quake/Source PM_Accelerate. `wishFull` is the rate term's speed (always walk
// speed); `wishCap` is the budget the velocity component along wishdir may
// reach. Decoupling them is what makes air steering instant (Source does it).
void accelerate(Player& p, float wx, float wz, float wishFull, float wishCap, float accel, float dt) {
  if (wishCap <= 0.0f) return;
  const float current = p.vel.x * wx + p.vel.z * wz;
  const float addSpeed = wishCap - current;
  if (addSpeed <= 0.0f) return;
  const float accelSpeed = std::fmin(accel * wishFull * dt, addSpeed);
  p.vel.x += wx * accelSpeed;
  p.vel.z += wz * accelSpeed;
}

// CPM-style air control: rotate the horizontal velocity toward wishdir while
// preserving its magnitude. dot² weighting means a strong carve when you are
// already heading where you aim and almost nothing when wishdir is sideways, so
// it stacks with strafe-jumping instead of fighting it.
void airControl(Player& p, float wx, float wz, float dt) {
  if (std::sqrt(wx * wx + wz * wz) < 1e-3f) return;
  float vx = p.vel.x;
  float vz = p.vel.z;
  const float speed = std::sqrt(vx * vx + vz * vz);
  if (speed < 1e-3f) return;
  vx /= speed;
  vz /= speed;
  const float d = vx * wx + vz * wz;
  if (d <= 0.0f) return;
  const float k = 32.0f * kAirControl * d * d * dt;
  vx = vx * speed + wx * k;
  vz = vz * speed + wz * k;
  const float nlen = std::sqrt(vx * vx + vz * vz);
  if (nlen > 1e-6f) {
    vx /= nlen;
    vz /= nlen;
  }
  p.vel.x = vx * speed;
  p.vel.z = vz * speed;
}

} // namespace

CollisionResult movePlayer(Vec3 pos, Vec3 size, Vec3 delta, const Arena& arena) {
  CollisionResult out;
  out.position = pos;
  const float hx = size.x * 0.5f;
  const float hz = size.z * 0.5f;
  Vec3& n = out.position;

  n.x += delta.x;
  for (int i = 0; i < arena.boxCount; ++i) {
    const Box& b = arena.boxes[i];
    if (!(n.x - hx < b.maxX && n.x + hx > b.minX && n.y < b.maxY && n.y + size.y > b.minY &&
          n.z - hz < b.maxZ && n.z + hz > b.minZ)) {
      continue;
    }
    if (delta.x > 0.0f) {
      n.x = b.minX - hx - kCollisionEps;
      out.wallNormal = {-1.0f, 0.0f, 0.0f};
      out.hasWallNormal = true;
    } else if (delta.x < 0.0f) {
      n.x = b.maxX + hx + kCollisionEps;
      out.wallNormal = {1.0f, 0.0f, 0.0f};
      out.hasWallNormal = true;
    }
    out.blockedX = true;
  }

  n.z += delta.z;
  for (int i = 0; i < arena.boxCount; ++i) {
    const Box& b = arena.boxes[i];
    if (!(n.x - hx < b.maxX && n.x + hx > b.minX && n.y < b.maxY && n.y + size.y > b.minY &&
          n.z - hz < b.maxZ && n.z + hz > b.minZ)) {
      continue;
    }
    if (delta.z > 0.0f) {
      n.z = b.minZ - hz - kCollisionEps;
      out.wallNormal = {0.0f, 0.0f, -1.0f};
      out.hasWallNormal = true;
    } else if (delta.z < 0.0f) {
      n.z = b.maxZ + hz + kCollisionEps;
      out.wallNormal = {0.0f, 0.0f, 1.0f};
      out.hasWallNormal = true;
    }
    out.blockedZ = true;
  }

  n.y += delta.y;
  for (int i = 0; i < arena.boxCount; ++i) {
    const Box& b = arena.boxes[i];
    if (!(n.x - hx < b.maxX && n.x + hx > b.minX && n.y < b.maxY && n.y + size.y > b.minY &&
          n.z - hz < b.maxZ && n.z + hz > b.minZ)) {
      continue;
    }
    if (delta.y > 0.0f) {
      n.y = b.minY - size.y - kCollisionEps;
    } else if (delta.y < 0.0f) {
      n.y = b.maxY + kCollisionEps;
      out.groundContact = true;
    }
    out.blockedY = true;
  }

  return out;
}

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
  p.airJumpsLeft = kAirJumps;
  p.dashCooldown = 0.0f;
  p.dashTimer = 0.0f;
  p.slideTimer = 0.0f;
  p.slideCooldown = 0.0f;
  p.boostCooldown = 0.0f;
  p.boostAirCtrlTimer = 0.0f;
  p.hasWallNormal = false;
  p.wallTimer = 0.0f;
  p.eyeDip = 0.0f;
  p.events = Player::Events{};
  p.boostInRange = false;
}

bool playerBlocked(const Player& p, const Arena& arena) { return blocked(p.pos, arena); }

Vec3 playerEye(const Player& p) { return {p.pos.x, p.pos.y + kEyeHeight - p.eyeDip, p.pos.z}; }

void playerStep(Player& p, const InputState& in, float yaw, float pitch, const Arena& arena, float dt) {
  if (dt <= 0.0f) return;
  Player::Events& ev = p.events;
  ev = Player::Events{};

  // Wish direction (yaw 0 looks down +z, +yaw turns right).
  const float fx = std::sin(yaw);
  const float fz = std::cos(yaw);
  const float sx = std::cos(yaw);
  const float sz = -std::sin(yaw);
  float wx = 0.0f;
  float wz = 0.0f;
  if (in.forward) { wx += fx; wz += fz; }
  if (in.back) { wx -= fx; wz -= fz; }
  if (in.right) { wx += sx; wz += sz; }
  if (in.left) { wx -= sx; wz -= sz; }
  const float wlen = std::sqrt(wx * wx + wz * wz);
  if (wlen > 0.0f) {
    wx /= wlen;
    wz /= wlen;
  }

  // Boost-jump surface probe: the full 3D look direction against the map. The
  // nearest surface within range is both the HUD's range ring and the launch.
  const float cp = std::cos(pitch);
  const Vec3 eye = playerEye(p);
  const Vec3 look = {fx * cp, std::sin(pitch), fz * cp};
  const RayHit probe = castRay(arena, eye, look, kBoostRange);
  p.boostInRange = probe.hit;

  // Bunny-hop preservation: a jump on the landing tick skips ground friction,
  // so chaining jumps keeps horizontal speed (Q3 bhop).
  const bool willBhop = in.jumpPressed && p.onGround;

  // ── Slide start ───────────────────────────────────────────────────────────
  if (in.crouchPressed && p.onGround && p.dashTimer <= 0.0f && p.slideTimer <= 0.0f &&
      p.slideCooldown <= 0.0f) {
    const float speed = horizSpeed(p.vel);
    if (speed >= kSlideMinSpeed) {
      const float dx = p.vel.x / speed;
      const float dz = p.vel.z / speed;
      const float launch = std::fmin(kSlideMaxSpeed, std::fmax(kSlideSpeed, speed * kSlideBoost));
      p.vel.x = dx * launch;
      p.vel.z = dz * launch;
      p.slideDir = {dx, 0.0f, dz};
      p.slideTimer = kSlideDuration;
      p.slideCooldown = kSlideCooldown;
      ev.slid = true;
    }
  }

  // ── Horizontal motion ─────────────────────────────────────────────────────
  if (p.dashTimer > 0.0f) {
    p.vel.x = p.dashDir.x * kDashSpeed;
    p.vel.z = p.dashDir.z * kDashSpeed;
    p.vel.y = 0.0f;
  } else if (p.slideTimer > 0.0f) {
    // Heading locked at launch; only the weak slide friction touches it.
    const float speed = horizSpeed(p.vel);
    const float next = std::fmax(0.0f, speed - speed * kSlideFriction * dt);
    p.vel.x = p.slideDir.x * next;
    p.vel.z = p.slideDir.z * next;
    p.vel.y -= kGravity * dt;
  } else {
    if (p.onGround && !willBhop) {
      const float speed = horizSpeed(p.vel);
      if (speed > 0.0f) {
        const float control = speed < kStopSpeed ? kStopSpeed : speed;
        const float drop = control * kFriction * dt;
        const float scale = std::fmax(0.0f, speed - drop) / speed;
        p.vel.x *= scale;
        p.vel.z *= scale;
      }
    }
    const float wishspeed = wlen > 0.0f ? kWalkSpeed : 0.0f;
    if (p.onGround) {
      accelerate(p, wx, wz, wishspeed, wishspeed, kGroundAccel, dt);
    } else {
      const float capBonus = p.boostAirCtrlTimer > 0.0f ? kBoostAirCtrlBonus : 0.0f;
      const float cap = std::fmin(wishspeed, kAirWishspeedCap + capBonus);
      accelerate(p, wx, wz, wishspeed, cap, kAirAccel, dt);
      airControl(p, wx, wz, dt);
    }

    p.vel.y -= kGravity * dt;

    const float horiz = horizSpeed(p.vel);
    if (horiz > kMaxHorizontalSpeed) {
      const float scale = kMaxHorizontalSpeed / horiz;
      p.vel.x *= scale;
      p.vel.z *= scale;
    }
  }

  // ── Jump: ground → wall → double ──────────────────────────────────────────
  if (in.jumpPressed) {
    if (p.onGround) {
      p.vel.y = kJumpSpeed;
      p.onGround = false;
      ev.jumped = true;
    } else if (p.hasWallNormal && p.wallTimer > 0.0f) {
      p.vel.x = p.wallNormal.x * kWallJumpNormal;
      p.vel.z = p.wallNormal.z * kWallJumpNormal;
      p.vel.y = kWallJumpUp;
      p.hasWallNormal = false;
      p.wallTimer = 0.0f;
      p.airJumpsLeft = kAirJumps;
      ev.wallJumped = true;
    } else if (p.airJumpsLeft > 0) {
      p.vel.y = kJumpSpeed;
      p.airJumpsLeft -= 1;
      ev.airJumped = true;
    }
  }

  // ── Boost jump (right mouse) ──────────────────────────────────────────────
  if (in.boostPressed && p.boostCooldown <= 0.0f && probe.hit) {
    const Vec3 n = probe.normal;
    const float into = dot(p.vel, n);
    if (into < 0.0f) p.vel -= n * into;
    const float lh = horizSpeed(look) > 0.0f ? horizSpeed(look) : 1.0f;
    Vec3 dir = {n.x + kBoostForwardBias * (look.x / lh), n.y,
                n.z + kBoostForwardBias * (look.z / lh)};
    const float dl = length(dir);
    dir = dl > 0.0f ? dir * (1.0f / dl) : dir;
    p.vel += dir * kBoostImpulse;
    p.onGround = false;
    p.airJumpsLeft = kAirJumps;
    p.boostCooldown = kBoostCooldown;
    p.boostAirCtrlTimer = kBoostAirCtrlTime;
    ev.boosted = true;
    p.boostContact = eye + look * probe.t;
  }

  // ── Dash (ground only) ────────────────────────────────────────────────────
  if (in.dashPressed && p.onGround && p.dashCooldown <= 0.0f && p.dashTimer <= 0.0f) {
    float dx = fx;
    float dz = fz;
    if (wlen > 0.0f) {
      dx = wx;
      dz = wz;
    }
    p.dashDir = {dx, 0.0f, dz};
    p.dashTimer = kDashDuration;
    p.dashCooldown = kDashCooldown;
    ev.dashed = true;
  }

  if (p.dashTimer > 0.0f) p.dashTimer = std::fmax(0.0f, p.dashTimer - dt);
  if (p.dashCooldown > 0.0f) p.dashCooldown = std::fmax(0.0f, p.dashCooldown - dt);
  if (p.slideCooldown > 0.0f) p.slideCooldown = std::fmax(0.0f, p.slideCooldown - dt);
  if (p.boostCooldown > 0.0f) p.boostCooldown = std::fmax(0.0f, p.boostCooldown - dt);
  if (p.boostAirCtrlTimer > 0.0f) p.boostAirCtrlTimer = std::fmax(0.0f, p.boostAirCtrlTimer - dt);
  if (p.wallTimer > 0.0f) {
    p.wallTimer = std::fmax(0.0f, p.wallTimer - dt);
    if (p.wallTimer <= 0.0f) p.hasWallNormal = false;
  }

  // ── Integrate with the same per-axis resolution as the web client ─────────
  const Vec3 size = {kPlayerRadius * 2.0f, kPlayerHeight, kPlayerRadius * 2.0f};
  const Vec3 delta = {p.vel.x * dt, p.vel.y * dt, p.vel.z * dt};
  const float preMoveVy = p.vel.y;
  const CollisionResult r = movePlayer(p.pos, size, delta, arena);
  p.pos = r.position;

  if (r.blockedX) p.vel.x = 0.0f;
  if (r.blockedZ) p.vel.z = 0.0f;
  if (r.blockedY) p.vel.y = 0.0f;

  const bool wasOnGround = p.onGround;
  p.onGround = r.groundContact;
  if (p.onGround && !wasOnGround) {
    p.airJumpsLeft = kAirJumps;
    ev.landed = true;
    ev.impactSpeed = std::fmax(0.0f, -preMoveVy);
  }

  // Slide end: timer out, key released, airborne (slide-hop), or slowed to a
  // crawl by friction or a wall.
  if (p.slideTimer > 0.0f) {
    p.slideTimer = std::fmax(0.0f, p.slideTimer - dt);
    if (p.slideTimer <= 0.0f || !in.crouch || !p.onGround || horizSpeed(p.vel) < kSlideEndSpeed) {
      p.slideTimer = 0.0f;
    }
  }
  p.eyeDip = p.sliding() ? kSlideEyeDip : 0.0f;

  if (!p.onGround && (r.blockedX || r.blockedZ) && r.hasWallNormal) {
    p.wallNormal = r.wallNormal;
    p.hasWallNormal = true;
    p.wallTimer = kWallJumpGrace;
  }

  if (p.pos.y < arena.killY) playerSpawn(p, arena);
}

} // namespace lined
