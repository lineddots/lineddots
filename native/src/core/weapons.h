// Weapons for the native client: the site's hitscan gun table (railgun, pulse
// rifle, shotgun), the melee blade and the thrown frag. Damage numbers, cooldowns,
// ranges and the shotgun's deterministic pellet pattern are ports of
// src/game/constants.ts and src/game/weapon.ts; the caller (the match) applies
// the damage, so this module only resolves geometry and reports what was hit.
//
// Headshots: a body is a vertical capsule expressed as an eye-to-hitbox ray, and
// a hit counts as a headshot above BOT_HEADSHOT_THRESHOLD of its height — the
// same rule the web client uses for bots and remote players.
#pragma once

#include "arena.h"
#include "math3d.h"

namespace lined {

enum class WeaponId { Rail = 0, Rifle, Shotgun, Blade, Frag, Count };
enum class AmmoKind { None = 0, Primary, Secondary };

struct WeaponStats {
  const char* name;
  float damage;
  float headshotDamage;
  float cooldown; // seconds between shots
  float range;    // metres of hitscan
};

const WeaponStats& weaponStats(WeaponId id);
const char* weaponName(WeaponId id);

constexpr float kHeadshotThreshold = 0.72f; // fraction of body height
constexpr float kShotgunSpread = 0.045f;    // tangent-space radius per metre
constexpr int kShotgunPellets = 7;

// One shootable body, described by its feet position and a vertical capsule.
struct HitBody {
  int id = -1; // caller's entity id
  Vec3 pos;    // feet
  float radius = 0.4f;
  float height = 1.8f;
  bool alive = true;
};

// The 7 pellet directions of a shotgun blast (deterministic, shared with the
// web client so bots and players see the same cone).
int shotgunDirections(Vec3 dir, Vec3 out[kShotgunPellets]);

// Result of one trigger pull: where the beam stops and what it hit first.
struct ShotResult {
  Vec3 end;        // beam end point (wall, body or max range)
  int body = -1;   // first body hit (-1 = none)
  bool headshot = false;
  Vec3 point;      // impact point (body centre or wall face)
  bool hitWall = false;
  int wallBox = -1;
};

// Fire `weapon` from `eye` along the unit vector `dir`. The shotgun returns its
// centre pellet's result in `out` and every pellet's in `pellets` (up to
// kShotgunPellets); the match applies damage per pellet.
ShotResult fireGun(const Arena& arena, Vec3 eye, Vec3 dir, WeaponId weapon,
                   const HitBody* bodies, int bodyCount, ShotResult* pellets = nullptr,
                   int* pelletCount = nullptr);

// Frag grenade: thrown along the aim, bounces off geometry, fuses, then the
// caller applies radial damage with fragDamage(distance).
struct Grenade {
  Vec3 pos;
  Vec3 vel;
  float fuse = 0.0f;
  bool live = false;
};

void grenadeThrow(Grenade& g, Vec3 eye, Vec3 dir);
void grenadeStep(Grenade& g, const Arena& arena, float dt);
float fragDamage(float distance); // 90 at the centre, 25 at the rim, 0 outside

} // namespace lined
