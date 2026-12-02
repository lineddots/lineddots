// The native player: a kinematic capsule controller, not a physics rigid body.
//
// Every constant and formula here is the web client's (src/game/player.ts +
// constants.ts) ported one-to-one, with the numbers shipped through the shared
// export rather than re-typed: ground friction then Quake-3 acceleration, the
// air-accel cap that makes strafe-jumping a skill, CPM air control, dash,
// double jump, wall jump and the damage-free boost jump. If this and the
// browser ever disagree, a player feels it between the two clients, so keep the
// order of operations intact.
#pragma once

#include "../engine/core/data.hpp"
#include "../engine/core/math.hpp"

namespace lined {

struct InputState {
  bool forward = false;
  bool back = false;
  bool left = false;
  bool right = false;
  bool jumpPressed = false;
  bool dashPressed = false;
  bool boostPressed = false;
  bool firePressed = false;
};

// Per-step movement events, cleared at the start of every step and read by the
// game right after it (audio, viewmodel kick, HUD flashes).
struct StepEvents {
  bool jumped = false;
  bool airJumped = false;
  bool wallJumped = false;
  bool boosted = false;
  bool dashed = false;
  float dashX = 0.0f;
  float dashZ = 0.0f;
  bool landed = false;
  float impactSpeed = 0.0f;
};

class Player {
 public:
  explicit Player(const Vec3& spawn);

  Vec3 pos;
  Vec3 vel;
  float yaw = 0.0f;
  float pitch = 0.0f;
  bool onGround = false;
  // Engine health/state. The rail deals a full bar, so the browser game stays
  // one-shot; scripts and the editor can change these (bosses, duels, revives).
  float health = 100.0f;
  float maxHealth = 100.0f;
  int airJumpsLeft = 1;
  float dashCooldown = 0.0f;
  float dashTimer = 0.0f;
  bool boostInRange = false;
  bool didBoost = false;
  float boostCooldown = 0.0f;
  Vec3 boostContact;
  StepEvents events;

  // Stand still with every ability ready (training-range start marks).
  void resetMotion();

  // One fixed sim tick. `frozen` = pre-match countdown: you can look around,
  // but nothing moves. Yaw/pitch are applied per render frame by the client, so
  // aim stays smooth above the tick rate; step only reads the current yaw.
  void step(const InputState& input, float dt, const Arena& arena, const Tunables& tun, bool frozen = false);

 private:
  void accelerate(float wx, float wz, float wishFull, float wishCap, float accel, float dt);
  void airControl(float wx, float wz, float amount, float dt);

  float boostAirCtrlTimer = 0.0f;
  Vec3 dashDir;
  Vec3 wallNormal;
  float wallTimer = 0.0f;
  bool hasWallNormal = false;
};

}  // namespace lined
