#include "player.hpp"

#include <cmath>
#include <utility>

#include "../engine/physics/collide.hpp"

namespace lined {

Player::Player(const Vec3& spawn) : pos(spawn) {}

void Player::resetMotion() {
  vel = {0.0f, 0.0f, 0.0f};
  onGround = false;
  airJumpsLeft = 1;
  dashTimer = 0.0f;
  dashCooldown = 0.0f;
  boostCooldown = 0.0f;
  boostAirCtrlTimer = 0.0f;
  wallTimer = 0.0f;
  hasWallNormal = false;
  boostInRange = false;
  didBoost = false;
}

void Player::step(const InputState& input, float dt, const Arena& arena, const Tunables& k, bool frozen) {
  StepEvents& ev = events;
  ev.jumped = ev.airJumped = ev.wallJumped = ev.boosted = ev.dashed = ev.landed = false;

  // Countdown freeze: you can look around, but can't move/jump/boost yet.
  if (frozen) {
    vel = {0.0f, 0.0f, 0.0f};
    return;
  }

  const float fx = -std::sin(yaw);
  const float fz = -std::cos(yaw);
  const float sx = std::cos(yaw);
  const float sz = -std::sin(yaw);
  float wx = 0.0f;
  float wz = 0.0f;
  if (input.forward) { wx += fx; wz += fz; }
  if (input.back)    { wx -= fx; wz -= fz; }
  if (input.right)   { wx += sx; wz += sz; }
  if (input.left)    { wx -= sx; wz -= sz; }
  const float wlen = std::hypot(wx, wz);
  if (wlen > 0.0f) {
    wx /= wlen;
    wz /= wlen;
  }

  // Boost-jump surface probe: raycast the full 3D look direction (pitch + yaw)
  // against the map and find the nearest surface. Drives both the HUD range ring
  // and the boost impulse. Look dir for YXZ(pitch, yaw):
  //   (-cos p·sin y, sin p, -cos p·cos y) = (fx·cos p, sin p, fz·cos p)
  const float cp = std::cos(pitch);
  const Vec3 eye{pos.x, pos.y + k.eyeHeight, pos.z};
  const Vec3 look{fx * cp, std::sin(pitch), fz * cp};
  bool haveProbe = false;
  float probeT = 0.0f;
  Vec3 probeNormal;
  for (const Box& b : arena.boxes) {
    float t = 0.0f;
    Vec3 n;
    if (!rayBox(eye, look, b, t, n)) continue;
    if (t <= 1e-3f) continue;
    if (!haveProbe || t < probeT) {
      probeT = t;
      probeNormal = n;
      haveProbe = true;
    }
  }
  boostInRange = haveProbe && probeT <= k.boostRange;

  // Bunny-hop preservation: when the player will jump THIS tick, skip ground
  // friction. Q3-style bhop — landing + jumping in the same frame keeps your
  // horizontal speed instead of friction-decaying it first.
  const bool willBhop = input.jumpPressed && onGround;

  if (dashTimer > 0.0f) {
    vel.x = dashDir.x * k.dashSpeed;
    vel.z = dashDir.z * k.dashSpeed;
    vel.y = 0.0f;
  } else {
    if (onGround && !willBhop) {
      const float speed = std::hypot(vel.x, vel.z);
      if (speed > 0.0f) {
        const float ctrl = speed < k.stopSpeed ? k.stopSpeed : speed;
        const float drop = ctrl * k.friction * dt;
        const float newSpeed = std::max(0.0f, speed - drop);
        const float scale = newSpeed / speed;
        vel.x *= scale;
        vel.z *= scale;
      }
    }
    const float wishspeed = wlen > 0.0f ? k.walkSpeed : 0.0f;
    if (onGround) {
      // Ground: full wishspeed is both the budget and the rate.
      accelerate(wx, wz, wishspeed, wishspeed, k.groundAccel, dt);
    } else {
      // Air: the velocity-along-wishdir BUDGET is capped (this is what makes
      // strafe-jumping a skill), but the accel RATE uses full wishspeed so it
      // saturates the budget every tick — instant, forgiving steering (TF2).
      const float capBonus = boostAirCtrlTimer > 0.0f ? k.boostAirCtrlBonus : 0.0f;
      const float cap = std::min(wishspeed, k.airWishspeedCap + capBonus);
      accelerate(wx, wz, wishspeed, cap, k.airAccel, dt);
      // Magnitude-preserving carve toward wishdir — lets you steer the arc by
      // holding a direction, on top of the strafe-jump speed gain.
      airControl(wx, wz, k.airControl, dt);
    }

    vel.y -= k.gravity * dt;

    // Sanity cap on horizontal speed. Real Q3 strafe-jumping peaks around
    // 25 m/s; this stays out of the way unless something goes wrong.
    const float horiz = std::hypot(vel.x, vel.z);
    if (horiz > k.maxHorizontalSpeed) {
      const float scale = k.maxHorizontalSpeed / horiz;
      vel.x *= scale;
      vel.z *= scale;
    }
  }

  if (input.jumpPressed) {
    if (onGround) {
      vel.y = k.jumpSpeed;
      onGround = false;
      ev.jumped = true;
    } else if (hasWallNormal && wallTimer > 0.0f) {
      vel.x = wallNormal.x * k.wallJumpNormal;
      vel.z = wallNormal.z * k.wallJumpNormal;
      vel.y = k.wallJumpUp;
      hasWallNormal = false;
      wallTimer = 0.0f;
      airJumpsLeft = k.airJumps;
      ev.wallJumped = true;
    } else if (airJumpsLeft > 0) {
      vel.y = k.jumpSpeed;
      airJumpsLeft -= 1;
      ev.airJumped = true;
    }
  }

  // Boost jump (RMB): shove the player along the aimed surface's normal — a
  // damage-free rocket-jump. Cancel any velocity going INTO the surface first so
  // a fast approach doesn't eat the launch, then add the impulse.
  if (input.boostPressed && boostCooldown <= 0.0f && haveProbe && probeT <= k.boostRange) {
    const Vec3& n = probeNormal;
    const float into = vel.x * n.x + vel.y * n.y + vel.z * n.z;
    if (into < 0.0f) {
      vel.x -= n.x * into;
      vel.y -= n.y * into;
      vel.z -= n.z * into;
    }
    // Launch dir = surface normal blended toward look-horizontal, so a floor
    // boost arcs up+forward like an at-feet rocket. Aiming straight down (no
    // look-horizontal) stays a pure straight-up launch (max height).
    const float lh = std::hypot(look.x, look.z);
    const float lhSafe = lh > 0.0f ? lh : 1.0f;
    float dx = n.x + k.boostForwardBias * (look.x / lhSafe);
    float dy = n.y;
    float dz = n.z + k.boostForwardBias * (look.z / lhSafe);
    const float dl = length({dx, dy, dz});
    const float dlSafe = dl > 0.0f ? dl : 1.0f;
    dx /= dlSafe;
    dy /= dlSafe;
    dz /= dlSafe;
    vel.x += dx * k.boostImpulse;
    vel.y += dy * k.boostImpulse;
    vel.z += dz * k.boostImpulse;
    onGround = false;
    airJumpsLeft = k.airJumps;
    boostCooldown = k.boostCooldown;
    boostAirCtrlTimer = k.boostAirCtrlTime;
    didBoost = true;
    ev.boosted = true;
    boostContact = {eye.x + look.x * probeT, eye.y + look.y * probeT, eye.z + look.z * probeT};
  }

  // Dash is ground-only: an airborne dash zeroed vel.y and skipped gravity,
  // giving a free mid-air hover / fall-cancel. Gating on onGround keeps dash a
  // ground burst; air mobility stays the boost-jump + air-control's job.
  if (input.dashPressed && onGround && dashCooldown <= 0.0f && dashTimer <= 0.0f) {
    float ddx = 0.0f;
    float ddz = 0.0f;
    if (wlen > 0.0f) {
      ddx = wx;
      ddz = wz;
    } else {
      ddx = fx;
      ddz = fz;
    }
    dashDir = {ddx, 0.0f, ddz};
    dashTimer = k.dashDuration;
    dashCooldown = k.dashCooldown;
    ev.dashed = true;
    ev.dashX = ddx;
    ev.dashZ = ddz;
  }

  if (dashTimer > 0.0f) dashTimer = std::max(0.0f, dashTimer - dt);
  if (dashCooldown > 0.0f) dashCooldown = std::max(0.0f, dashCooldown - dt);
  if (boostCooldown > 0.0f) boostCooldown = std::max(0.0f, boostCooldown - dt);
  if (boostAirCtrlTimer > 0.0f) boostAirCtrlTimer = std::max(0.0f, boostAirCtrlTimer - dt);
  if (wallTimer > 0.0f) {
    wallTimer = std::max(0.0f, wallTimer - dt);
    if (wallTimer == 0.0f) hasWallNormal = false;
  }

  const Vec3 size{k.playerRadius * 2.0f, k.playerHeight, k.playerRadius * 2.0f};
  const Vec3 delta{vel.x * dt, vel.y * dt, vel.z * dt};
  const float preMoveVy = vel.y;  // for the touchdown impact event
  const MoveResult result = movePlayer(pos, size, delta, arena.boxes);
  pos = result.position;

  if (result.blockedX) vel.x = 0.0f;
  if (result.blockedZ) vel.z = 0.0f;
  if (result.blockedY) vel.y = 0.0f;

  const bool wasOnGround = onGround;
  onGround = result.groundContact;
  if (onGround && !wasOnGround) {
    airJumpsLeft = k.airJumps;
    ev.landed = true;
    ev.impactSpeed = std::max(0.0f, -preMoveVy);
  }

  if (!onGround && (result.blockedX || result.blockedZ) && result.hasWallNormal) {
    wallNormal = result.wallNormal;
    wallTimer = k.wallJumpGrace;
    hasWallNormal = true;
  }
}

// Quake/Source PM_Accelerate. The cap target (`wishCap`) and the accel rate
// (`wishFull`) are decoupled exactly as Source does it: only the velocity
// component along wishdir is limited (to wishCap), but the per-tick push uses the
// full wishspeed so it saturates that budget in one tick.
void Player::accelerate(float wx, float wz, float wishFull, float wishCap, float accel, float dt) {
  if (wishCap <= 0.0f) return;
  const float currentSpeed = vel.x * wx + vel.z * wz;
  const float addSpeed = wishCap - currentSpeed;
  if (addSpeed <= 0.0f) return;
  float accelSpeed = accel * wishFull * dt;
  if (accelSpeed > addSpeed) accelSpeed = addSpeed;
  vel.x += wx * accelSpeed;
  vel.z += wz * accelSpeed;
}

// CPM-style air control: rotate the horizontal velocity toward wishdir while
// PRESERVING its magnitude (adds steering, not speed). The dot² weighting makes
// it a strong carve when you're already heading where you aim and ~nothing when
// wishdir is perpendicular — so it stacks with strafe-jumping instead of
// fighting it.
void Player::airControl(float wx, float wz, float amount, float dt) {
  if (std::hypot(wx, wz) < 1e-3f) return;
  float vx = vel.x;
  float vz = vel.z;
  const float speed = std::hypot(vx, vz);
  if (speed < 1e-3f) return;
  vx /= speed;
  vz /= speed;
  const float d = vx * wx + vz * wz;
  if (d > 0.0f) {
    const float k = 32.0f * amount * d * d * dt;
    vx = vx * speed + wx * k;
    vz = vz * speed + wz * k;
    const float nlen = std::hypot(vx, vz);
    if (nlen > 1e-6f) {
      vx /= nlen;
      vz /= nlen;
    }
    vel.x = vx * speed;
    vel.z = vz * speed;
  }
}

}  // namespace lined
