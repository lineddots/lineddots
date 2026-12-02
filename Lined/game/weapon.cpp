#include "weapon.hpp"

#include <algorithm>
#include <cmath>

#include "../engine/physics/collide.hpp"

namespace lined {

void Railgun::update(float dt, float cooldown) {
  if (cooldownTimer > 0.0f) {
    cooldownTimer = std::max(0.0f, cooldownTimer - dt);
  }
  (void)cooldown;
}

float Railgun::charge(float cooldown) const {
  if (cooldown <= 0.0f) return 0.0f;
  return clampf(1.0f - cooldownTimer / cooldown, 0.0f, 1.0f);
}

RailShot Railgun::fire(const Vec3& origin, const Vec3& dirIn, const Arena& arena,
                       const std::vector<HitTarget>& targets, const Tunables& tun, bool airborne) {
  RailShot shot;
  if (!ready()) return shot;
  shot.fired = true;
  shot.origin = origin;
  shot.dir = normalize(dirIn);
  shot.airborne = airborne;
  cooldownTimer = tun.railCooldown;

  // Wall cap first: the client owns the map, the shot stops where you see it
  // stop. The web client supplies this as `maxDist` on the shot.
  float wallDist = tun.railRange;
  for (const Box& b : arena.boxes) {
    float t = 0.0f;
    Vec3 n;
    if (!rayBox(origin, shot.dir, b, t, n)) continue;
    if (t >= 0.0f && t < wallDist) {
      wallDist = t;
      shot.wallPoint = origin + shot.dir * t;
      shot.wallNormal = n;
      shot.hitWall = true;
    }
  }

  float best = wallDist;
  int bestId = -1;
  bool bestHead = false;
  Vec3 bestPoint = shot.hitWall ? shot.wallPoint : origin + shot.dir * wallDist;
  for (const HitTarget& target : targets) {
    if (target.id < 0 || target.height <= 0.0f) continue;
    float t = 0.0f;
    if (!rayHitbox(origin, shot.dir, target.base, target.radius, target.height, t)) continue;
    if (t < 0.0f || t > best) continue;
    best = t;
    bestId = target.id;
    bestPoint = origin + shot.dir * t;
    const float rel = (bestPoint.y - target.base.y) / target.height;
    bestHead = rel >= tun.botHeadshotThreshold;
  }

  shot.length = best;
  shot.hitPoint = bestPoint;
  shot.victim = bestId;
  shot.headshot = bestId >= 0 && bestHead;
  return shot;
}

}  // namespace lined
