// Standalone tests for the native client's weapons module: the gun table, the
// shotgun pattern, hitscan resolution against bodies and walls, the blade range
// gate, and the frag's arc/bounce/fuse/damage. No framework.
//
//   g++ -std=c++20 -O2 -I native/src/core native/tests/weapons_tests.cpp
//       native/src/core/*.cpp native/src/gen/arena_data.cpp -o weapons_tests
#include <cmath>
#include <cstdio>
#include <string>

#include "arena.h"
#include "math3d.h"
#include "weapons.h"

namespace {

using namespace lined;

int g_failures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  ++g_failures;
  std::printf("FAIL: %s\n", what);
}

void checkNear(float actual, float expected, float eps, const char* what) {
  if (std::fabs(actual - expected) <= eps) return;
  ++g_failures;
  std::printf("FAIL: %s (got %.4f, want %.4f)\n", what, actual, expected);
}

// A 60 x 90 m room: floor at y = 0, a wall at z = 20 and a back wall at z = 60.
Box g_boxes[3] = {
    {-30.0f, -1.0f, -30.0f, 30.0f, 0.0f, 60.0f, 0},
    {-30.0f, 0.0f, 20.0f, 30.0f, 10.0f, 21.0f, 0},
    {-30.0f, 0.0f, 60.0f, 30.0f, 10.0f, 61.0f, 0},
};

Arena g_arena{};
const Arena& testArena() {
  g_arena.id = "test";
  g_arena.label = "Test";
  g_arena.minX = -30.0f;
  g_arena.minY = -1.0f;
  g_arena.minZ = -30.0f;
  g_arena.maxX = 30.0f;
  g_arena.maxY = 10.0f;
  g_arena.maxZ = 60.0f;
  g_arena.killY = -20.0f;
  g_arena.boxes = g_boxes;
  g_arena.boxCount = 3;
  return g_arena;
}

HitBody body(int id, float x, float y, float z) {
  HitBody b;
  b.id = id;
  b.pos = {x, y, z};
  b.radius = 0.4f;
  b.height = 1.8f;
  b.alive = true;
  return b;
}

void testTable() {
  checkNear(weaponStats(WeaponId::Rail).damage, 80.0f, 1e-5f, "rail body damage");
  checkNear(weaponStats(WeaponId::Rail).headshotDamage, 150.0f, 1e-5f, "rail headshot damage");
  checkNear(weaponStats(WeaponId::Rail).cooldown, 1.2f, 1e-5f, "rail cooldown");
  checkNear(weaponStats(WeaponId::Rail).range, 200.0f, 1e-5f, "rail range");
  checkNear(weaponStats(WeaponId::Rifle).damage, 18.0f, 1e-5f, "rifle damage");
  checkNear(weaponStats(WeaponId::Rifle).cooldown, 0.12f, 1e-5f, "rifle cooldown");
  checkNear(weaponStats(WeaponId::Shotgun).damage, 15.0f, 1e-5f, "shotgun pellet damage");
  checkNear(weaponStats(WeaponId::Shotgun).range, 40.0f, 1e-5f, "shotgun range");
  checkNear(weaponStats(WeaponId::Blade).range, 2.6f, 1e-5f, "blade range");
  checkNear(weaponStats(WeaponId::Blade).headshotDamage, weaponStats(WeaponId::Blade).damage, 1e-5f,
            "blade has no headshot bonus");
  check(std::string(weaponName(WeaponId::Rail)) == "Railgun", "weapon names come from the table");
}

void testShotgunPattern() {
  Vec3 out[kShotgunPellets];
  const Vec3 dir = normalize({0.3f, 0.1f, 1.0f});
  const int n = shotgunDirections(dir, out);
  check(n == kShotgunPellets, "a shotgun blast is 7 pellets");
  checkNear(out[0].x, dir.x, 1e-5f, "centre pellet follows the aim (x)");
  checkNear(out[0].y, dir.y, 1e-5f, "centre pellet follows the aim (y)");
  checkNear(out[0].z, dir.z, 1e-5f, "centre pellet follows the aim (z)");

  for (int i = 0; i < n; ++i) {
    const float len = length(out[i]);
    checkNear(len, 1.0f, 1e-5f, "pellets are unit directions");
  }

  // The ring is symmetric: pellets come in opposite pairs around the aim, so
  // each pair shares the centre's forward component and points opposite ways
  // tangentially. (Every pellet is normalised, so comparing raw offsets would
  // pick up the tiny common shortening instead.)
  // The pattern is (1,0) (-1,0) (.5,.866) (-.5,.866) (.5,-.866) (-.5,-.866),
  // so the opposite pairs are 1/2, 3/6 and 4/5.
  const int pairA[3] = {1, 3, 4};
  const int pairB[3] = {2, 6, 5};
  for (int p = 0; p < 3; ++p) {
    const Vec3 oa = out[pairA[p]];
    const Vec3 ob = out[pairB[p]];
    checkNear(dot(oa, dir), dot(ob, dir), 1e-5f, "opposite pellets share the forward component");
    check(dot(oa - dir, ob - dir) < 0.0f, "opposite pellets point opposite ways");
  }

  // Spread magnitude: the ring pellets sit SHOTGUN_SPREAD off the aim per metre.
  Vec3 straight[kShotgunPellets];
  shotgunDirections({0.0f, 0.0f, 1.0f}, straight);
  const float off = std::sqrt((straight[1].x) * (straight[1].x) + straight[1].y * straight[1].y);
  checkNear(off, kShotgunSpread, 1e-4f, "ring pellets sit at SHOTGUN_SPREAD off the aim");
  checkNear(straight[1].x, -straight[2].x, 1e-5f, "ring pellets mirror across the aim");
}

void testHitscan() {
  const Arena& a = testArena();
  const Vec3 eye = {0.0f, 1.5f, 0.0f};

  // Nothing in the way: the beam stops on the wall at z = 20.
  const ShotResult open = fireGun(a, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Rail, nullptr, 0);
  check(open.body == -1, "an empty lane hits no body");
  check(open.hitWall, "an empty lane ends on the wall");
  checkNear(open.end.z, 20.0f, 1e-3f, "rail stops on the wall face");

  // Body 10 m ahead: nearest body is the hit, the beam still ends on the wall.
  HitBody b = body(7, 0.0f, 0.0f, 10.0f);
  const ShotResult hit = fireGun(a, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Rail, &b, 1);
  check(hit.body == 7, "rail hits the body in front of it");
  checkNear(hit.point.z, 9.6f, 1e-3f, "body hit is at its leading face");
  check(hit.headshot, "a chest-height rail shot on a standing body is a headshot");
  checkNear(hit.end.z, 20.0f, 1e-3f, "beam continues to the wall behind the body");

  // Eye level 1.0 m: below 0.72 * 1.8 = 1.296, so a body shot.
  const ShotResult low = fireGun(a, {0.0f, 1.0f, 0.0f}, {0.0f, 0.0f, 1.0f}, WeaponId::Rail, &b, 1);
  check(low.body == 7, "low shot still hits the body");
  check(!low.headshot, "a shot below the headshot line is a body shot");

  // Two bodies: the nearer one wins.
  HitBody two[2] = {body(3, 0.0f, 0.0f, 12.0f), body(4, 0.0f, 0.0f, 6.0f)};
  const ShotResult nearest = fireGun(a, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Rail, two, 2);
  check(nearest.body == 4, "the nearer body takes the shot");

  // A body behind the wall is not hit.
  HitBody behind = body(9, 0.0f, 0.0f, 25.0f);
  const ShotResult walled = fireGun(a, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Rail, &behind, 1);
  check(walled.body == -1, "a body behind a wall is not hit");
  checkNear(walled.end.z, 20.0f, 1e-3f, "the beam ends on the wall that blocked it");

  // Dead bodies are ignored.
  HitBody dead = body(11, 0.0f, 0.0f, 8.0f);
  dead.alive = false;
  check(fireGun(a, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Rail, &dead, 1).body == -1,
        "dead bodies are not shootable");

  // Range gate: the rifle reaches 120 m; the blade only 2.6 m.
  HitBody far = body(12, 0.0f, 0.0f, 18.0f);
  check(fireGun(a, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Rifle, &far, 1).body == 12,
        "the rifle reaches a body at 18 m");
  const Arena& open2 = testArena();
  HitBody near = body(13, 0.0f, 0.0f, 2.0f);
  check(fireGun(open2, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Blade, &near, 1).body == 13,
        "the blade reaches a body within 2.6 m");
  HitBody mid = body(14, 0.0f, 0.0f, 6.0f);
  check(fireGun(open2, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Blade, &mid, 1).body == -1,
        "the blade does not reach 6 m");

  // Shotgun: 7 pellets reported, spread can miss a narrow target the centre hit.
  ShotResult pellets[kShotgunPellets];
  int count = 0;
  HitBody narrow = body(15, 0.0f, 0.0f, 12.0f);
  const ShotResult centre =
      fireGun(a, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Shotgun, &narrow, 1, pellets, &count);
  check(count == kShotgunPellets, "the shotgun reports every pellet");
  check(centre.body == 15, "the centre pellet can hit a body");
  int bodyHits = 0;
  for (int i = 0; i < count; ++i) {
    if (pellets[i].body == 15) ++bodyHits;
  }
  check(bodyHits >= 1, "at least the centre pellet connects");

  // Frag has no hitscan.
  int fragPellets = -1;
  const ShotResult frag = fireGun(a, eye, {0.0f, 0.0f, 1.0f}, WeaponId::Frag, &b, 1, nullptr,
                                  &fragPellets);
  check(frag.body == -1 && fragPellets == 0, "the frag is not a hitscan weapon");
}

void testGrenade() {
  const Arena& a = testArena();

  Grenade g;
  grenadeThrow(g, {0.0f, 1.5f, 0.0f}, {0.0f, 0.0f, 1.0f});
  check(g.live, "a thrown frag is live");
  checkNear(g.fuse, 2.1f, 1e-5f, "the frag fuse is 2.1 s");
  checkNear(g.pos.z, 0.35f, 1e-5f, "the frag starts 0.35 m along the aim");
  const float speed = length(g.vel);
  checkNear(speed, 21.0f, 1e-4f, "the frag flies at 21 m/s");

  // The fuse expires: 3 s of 64 Hz ticks.
  for (int i = 0; i < 192; ++i) grenadeStep(g, a, 1.0f / 64.0f);
  check(!g.live, "the frag detonates when the fuse runs out");
  checkNear(g.fuse, 0.0f, 1e-6f, "the fuse is clamped at zero");

  // Dropped at the floor it bounces and settles just above it, not through it.
  Grenade bounce;
  grenadeThrow(bounce, {0.0f, 3.0f, 0.0f}, {0.0f, -1.0f, 0.0f});
  for (int i = 0; i < 320; ++i) grenadeStep(bounce, a, 1.0f / 64.0f);
  check(bounce.pos.y > 0.0f, "the frag never sinks through the floor");
  check(bounce.pos.y < 0.6f, "the frag settles on the floor");
  check(length(bounce.vel) < 1.0f, "the frag comes to rest");

  // A frag thrown at the wall in front stays in front of it.
  Grenade wall;
  grenadeThrow(wall, {0.0f, 6.0f, 10.0f}, {0.0f, 0.0f, 1.0f});
  for (int i = 0; i < 128; ++i) grenadeStep(wall, a, 1.0f / 64.0f);
  check(wall.pos.z < 20.0f, "a frag thrown into a wall does not pass through it");

  // Damage falls from 90 at the centre to 25 at the rim, then nothing.
  checkNear(fragDamage(0.0f), 90.0f, 1e-4f, "frag damage at the centre");
  checkNear(fragDamage(2.25f), 57.5f, 1e-4f, "frag damage halfway out");
  check(fragDamage(4.49f) > 25.0f && fragDamage(4.49f) < 25.3f, "frag damage at the rim");
  checkNear(fragDamage(4.5f), 0.0f, 1e-6f, "no damage at the blast radius");
  checkNear(fragDamage(20.0f), 0.0f, 1e-6f, "no damage outside the blast radius");
}

} // namespace

int main() {
  testTable();
  testShotgunPattern();
  testHitscan();
  testGrenade();
  if (g_failures == 0) {
    std::printf("weapons tests: all passed\n");
    return 0;
  }
  std::printf("weapons tests: %d failure(s)\n", g_failures);
  return 1;
}
