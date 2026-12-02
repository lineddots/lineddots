// The railgun, native side: cooldown gate + hitscan against the arena and the
// combatants in it. One shot, one kill — matching the web client's weapon.ts,
// where the server-authoritative version lives. The local match resolves the shot
// here; an online native client would send the same ray to the game server.
#pragma once

#include <string>
#include <vector>

#include "../engine/core/data.hpp"
#include "../engine/core/math.hpp"

namespace lined {

// An upright box hitbox (feet at `base`). Player and bot hitboxes are the same
// shape the web server rewinds to: PLAYER_RADIUS / BOT_RADIUS wide.
struct HitTarget {
  int id = -1;
  Vec3 base;
  float radius = 0.4f;
  float height = 1.8f;
};

struct RailShot {
  bool fired = false;
  Vec3 origin, dir;
  float length = 0.0f;   // centre-beam length (stops at a wall)
  bool hitWall = false;
  Vec3 wallPoint, wallNormal;
  int victim = -1;       // id of the combatant hit, -1 = none
  bool headshot = false;
  Vec3 hitPoint;
  bool airborne = false; // were you off the ground when you fired (mid-air medal)
};

class Railgun {
 public:
  // Rail energy: 1 = just fired … 0 = ready (drives the HUD + viewmodel coils).
  float cooldownTimer = 0.0f;

  void update(float dt, float cooldown);
  bool ready() const { return cooldownTimer <= 0.0f; }
  float charge(float cooldown) const;

  // Raycast the shot. The nearest wall caps the ray, and only targets in front
  // of that wall can be hit, so you can't rail through geometry.
  RailShot fire(const Vec3& origin, const Vec3& dir, const Arena& arena,
                const std::vector<HitTarget>& targets, const Tunables& tun, bool airborne = false);
};

}  // namespace lined
