// Player movement for the native client — a direct port of the browser client's
// simulation (src/game/player.ts and src/game/collision.ts, tuned by
// src/game/constants.ts), so both clients move identically:
//
//   • Q3/Source acceleration: the velocity component along wishdir is capped at
//     AIR_WISHSPEED_CAP in the air, while the accel RATE uses full walk speed,
//     so air steering saturates the budget in one tick (the TF2 feel),
//   • CPM-style magnitude-preserving air control (carving an arc by holding a
//     direction, on top of strafe-jump speed gain),
//   • bunny-hop friction skip: jumping on the landing tick keeps your speed,
//   • ground slide, ground dash, double jump, wall jump, and the boost jump,
//   • per-axis AABB resolution with no step-up, exactly like movePlayer(),
//   • fixed 64 Hz steps (kTickHz), driven by an accumulator in Game.
//
// Numbers are copied from src/game/constants.ts — keep them in sync.
#pragma once

#include "arena.h"

namespace lined {

constexpr float kTickHz = 64.0f;
constexpr float kTickDt = 1.0f / kTickHz;

constexpr float kPlayerRadius = 0.4f;
constexpr float kPlayerHeight = 1.8f;
constexpr float kEyeHeight = 1.6f;

constexpr float kWalkSpeed = 10.0f;
constexpr float kGroundAccel = 14.0f;
constexpr float kAirAccel = 12.0f;
constexpr float kAirWishspeedCap = 1.6f;
constexpr float kAirControl = 0.35f;
constexpr float kFriction = 6.0f;
constexpr float kStopSpeed = 3.0f;
constexpr float kGravity = 25.0f;
constexpr float kJumpSpeed = 9.0f;
constexpr float kMaxHorizontalSpeed = 50.0f;
constexpr int kAirJumps = 1;

constexpr float kDashSpeed = 22.0f;
constexpr float kDashDuration = 0.15f;
constexpr float kDashCooldown = 2.5f;

constexpr float kSlideMinSpeed = 5.0f;
constexpr float kSlideSpeed = 17.0f;
constexpr float kSlideMaxSpeed = 22.0f;
constexpr float kSlideBoost = 1.08f;
constexpr float kSlideDuration = 0.85f;
constexpr float kSlideFriction = 0.7f;
constexpr float kSlideEndSpeed = 4.5f;
constexpr float kSlideCooldown = 1.1f;
constexpr float kSlideEyeDip = 0.45f;

constexpr float kWallJumpNormal = 8.0f;
constexpr float kWallJumpUp = 7.0f;
constexpr float kWallJumpGrace = 0.18f;

constexpr float kBoostRange = 4.0f;
constexpr float kBoostImpulse = 20.0f;
constexpr float kBoostForwardBias = 0.5f;
constexpr float kBoostAirCtrlBonus = 0.4f;
constexpr float kBoostAirCtrlTime = 0.4f;
constexpr float kBoostCooldown = 0.3f;

// One tick of input. `jump`/`crouch` are held states (slide needs the hold);
// the `*Pressed` flags are one-shot edges, cleared once a tick consumes them.
struct InputState {
  bool forward = false;
  bool back = false;
  bool left = false;
  bool right = false;
  bool jump = false;
  bool crouch = false;
  bool jumpPressed = false;
  bool crouchPressed = false;
  bool dashPressed = false;
  bool boostPressed = false;
  // Match-level buttons (read by Game, ignored by playerStep).
  bool fire = false;      // trigger held
  bool fragPressed = false;
  int weaponSlot = 0;     // 1..4 on a number key, 0 = none
};

// Result of one body move (mirrors CollisionResult in src/game/collision.ts).
struct CollisionResult {
  Vec3 position;
  bool blockedX = false;
  bool blockedY = false;
  bool blockedZ = false;
  bool groundContact = false;
  bool hasWallNormal = false;
  Vec3 wallNormal; // outward normal of the last horizontal face hit
};

// Resolve a body (feet at pos, `size` in metres) moving by `delta` against the
// arena, one axis at a time: x, then z, then y. Faithful port of movePlayer().
CollisionResult movePlayer(Vec3 pos, Vec3 size, Vec3 delta, const Arena& arena);

struct Player {
  Vec3 pos; // feet position
  Vec3 vel;
  bool onGround = false;
  int airJumpsLeft = kAirJumps;
  float dashCooldown = 0.0f;
  float dashTimer = 0.0f;
  float slideTimer = 0.0f;     // > 0 while sliding
  float slideCooldown = 0.0f;
  float boostCooldown = 0.0f;
  float boostAirCtrlTimer = 0.0f;
  Vec3 dashDir;
  Vec3 slideDir;
  bool hasWallNormal = false;
  Vec3 wallNormal;
  float wallTimer = 0.0f;
  float eyeDip = 0.0f;         // camera drop during a slide (visual only)
  int spawnIndex = 0;

  // One-shot outputs for audio/FX, reset at the start of every step.
  bool boostInRange = false;   // aiming at a boostable surface (HUD ring)
  Vec3 boostContact;
  struct Events {
    bool jumped = false;
    bool airJumped = false;
    bool wallJumped = false;
    bool boosted = false;
    bool dashed = false;
    bool slid = false;
    bool landed = false;
    float impactSpeed = 0.0f; // downward speed at touchdown (when landed)
  } events;

  bool sliding() const { return slideTimer > 0.0f; }
};

// Place the player on a spawn point (index cycled through the arena's list;
// -1 keeps the current index) and clear all movement state.
void playerSpawn(Player& player, const Arena& arena, int spawnIndex = -1);

// Advance one fixed 64 Hz step. `yaw`/`pitch` are the look angles (yaw 0 looks
// down +z, +yaw turns right, +pitch looks up).
void playerStep(Player& player, const InputState& input, float yaw, float pitch,
                const Arena& arena, float dt);

// Camera position (feet + eye height, minus the slide dip).
Vec3 playerEye(const Player& player);

// True when the player's body overlaps any box (used by spawn validation).
bool playerBlocked(const Player& player, const Arena& arena);

} // namespace lined
