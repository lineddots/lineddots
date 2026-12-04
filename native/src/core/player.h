// Player movement for the native client. Mirrors the browser client's tuning
// (src/game/constants.ts): Q3 acceleration, jump 9 m/s under 25 m/s² gravity,
// ground friction 6 with a 3 m/s stop speed, and the slide burst (17 m/s from a
// run, 22 m/s ceiling, 0.85 s, 0.7/s friction, 1.1 s cooldown).
//
// The body is an axis-aligned box (radius 0.4, height 1.8) resolved against the
// arena's box list one axis at a time, with a step-up assist so the slab steps
// in the maps are walkable.
#pragma once

#include "arena.h"

namespace lined {

constexpr float kPlayerRadius = 0.4f;
constexpr float kPlayerHeight = 1.8f;
constexpr float kEyeHeight = 1.6f;
constexpr float kGravity = 25.0f;
constexpr float kJumpSpeed = 9.0f;
constexpr float kWalkSpeed = 10.0f;
constexpr float kGroundAccel = 14.0f;
constexpr float kAirAccel = 12.0f;
constexpr float kAirWishCap = 1.6f;
constexpr float kFriction = 6.0f;
constexpr float kStopSpeed = 3.0f;
constexpr float kStepHeight = 0.55f;
constexpr float kSlideMinSpeed = 5.0f;
constexpr float kSlideSpeed = 17.0f;
constexpr float kSlideMaxSpeed = 22.0f;
constexpr float kSlideBoost = 1.08f;
constexpr float kSlideDuration = 0.85f;
constexpr float kSlideFriction = 0.7f;
constexpr float kSlideCooldown = 1.1f;
constexpr float kSlideEyeDip = 0.45f;

struct MoveInput {
  bool forward = false;
  bool back = false;
  bool left = false;
  bool right = false;
  bool jump = false;
  bool crouch = false;
};

struct Player {
  Vec3 pos;   // feet position
  Vec3 vel;
  bool onGround = false;
  bool sliding = false;
  float slideTime = 0.0f;      // seconds left in the current slide
  float slideCooldown = 0.0f;  // seconds until another slide may start
  Vec3 slideDir;               // heading locked at slide start
  float eyeDip = 0.0f;         // metres the camera sits below eye height (slide)
  int spawnIndex = 0;
};

// Place the player on a spawn point (index cycled through the arena's list;
// -1 picks spawnIndex 0).
void playerSpawn(Player& player, const Arena& arena, int spawnIndex = -1);

// Advance one fixed step. `yaw` is the look direction in radians (0 = +z).
void playerStep(Player& player, const MoveInput& input, float yaw, const Arena& arena, float dt);

// Camera position (feet + eye height, minus the slide dip).
Vec3 playerEye(const Player& player);

// True when the player's body overlaps any box (used by spawn validation).
bool playerBlocked(const Player& player, const Arena& arena);

} // namespace lined
