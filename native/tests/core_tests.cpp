// Portable tests for the native client's core (math, arena data, collision,
// movement, shooting, font). No framework: the same file builds under g++ and
// MSVC, so CI can run it on Windows and it can be run locally in any C++ toolchain.
//
//   g++ -std=c++20 -I native/src/core native/src/core/*.cpp
//       native/src/gen/arena_data.cpp native/tests/core_tests.cpp -o core_tests
//   ./core_tests
#include <cmath>
#include <cstdio>
#include <cstring>
#include <initializer_list>
#include <vector>

#include "arena.h"
#include "font.h"
#include "game.h"
#include "lightset.h"
#include "math3d.h"
#include "player.h"
#include "raycast.h"
#include "sfx.h"

namespace {

using namespace lined;

// Mirrors Renderer::kMaxLights without pulling the D3D renderer into the tests.
constexpr int RendererLightCount = 24;

int g_failures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  ++g_failures;
  std::printf("FAIL: %s\n", what);
}

bool near(float a, float b, float eps = 1e-5f) { return std::fabs(a - b) <= eps; }

void checkNear(float actual, float expected, float eps, const char* what) {
  if (std::fabs(actual - expected) <= eps) return;
  ++g_failures;
  std::printf("FAIL: %s (got %.4f, want %.4f)\n", what, actual, expected);
}

// A deterministic arena for physics tests: a 100x100 m floor at y = 0, open
// sky, one wall at z = 40, vertical faces around the perimeter, and a 0.5 m
// step slab off to the side.
struct FlatArena {
  Theme theme{};
  Box boxes[6]{};
  short slotIdx[6]{};
  float tints[18]{};
  float tops[6]{};
  float spawns[3] = {0.0f, 0.05f, 0.0f};
  Arena arena{};
};

const FlatArena& flatArena() {
  static const FlatArena f = [] {
    FlatArena a;
    a.boxes[0] = {-50.0f, -1.0f, -50.0f, 50.0f, 0.0f, 50.0f, 0};   // floor
    a.boxes[1] = {-50.0f, 30.0f, -50.0f, 50.0f, 31.0f, 50.0f, 0};  // ceiling (not drawn)
    a.boxes[2] = {-50.0f, 0.0f, 40.0f, 50.0f, 4.0f, 41.0f, 0};     // wall ahead
    a.boxes[3] = {-50.0f, 0.0f, -50.0f, 50.0f, 4.0f, -49.0f, 0};   // back wall
    a.boxes[4] = {-50.0f, 0.0f, -50.0f, -49.0f, 4.0f, 50.0f, 0};   // left wall
    a.boxes[5] = {6.0f, 0.0f, 4.0f, 10.0f, 0.5f, 6.0f, 0};         // step slab (off to the side)

    a.theme.exposure = 1.0f;
    a.theme.sunY = 1.0f;
    a.theme.sunIntensity = 1.0f;
    a.theme.fogFar = 400.0f;
    for (int i = 0; i < kSlotCount; ++i) a.theme.slots[i].tile = 4.0f;

    for (int i = 0; i < 6; ++i) {
      a.slotIdx[i] = static_cast<short>(i == 0 ? kSlotFloor : kSlotWall);
      a.tops[i] = a.boxes[i].maxY;
    }
    for (int i = 0; i < 18; ++i) a.tints[i] = 1.0f;

    a.arena.id = "flat";
    a.arena.label = "Flat";
    a.arena.minX = -50.0f;
    a.arena.minY = -1.0f;
    a.arena.minZ = -50.0f;
    a.arena.maxX = 50.0f;
    a.arena.maxY = 31.0f;
    a.arena.maxZ = 50.0f;
    a.arena.spawnX = 0.0f;
    a.arena.spawnY = 0.05f;
    a.arena.spawnZ = 0.0f;
    a.arena.killY = -7.0f;
    a.arena.openTop = true;
    a.arena.boxes = a.boxes;
    a.arena.boxCount = 6;
    a.arena.spawns = a.spawns;
    a.arena.spawnCount = 1;
    a.arena.theme = &a.theme;
    a.arena.boxSlot = a.slotIdx;
    a.arena.boxTint = a.tints;
    a.arena.boxDrawTop = a.tops;
    return a;
  }();
  return f;
}

void testArenaData() {
  check(lined::arenaCount() == 10, "ten arenas exported");
  const lined::Arena* causeway = lined::findArena("causeway");
  check(causeway != nullptr, "causeway exists");
  if (causeway) {
    check(causeway->boxCount > 100, "causeway has its collision boxes");
    check(causeway->spawnCount > 0, "causeway has spawn points");
    check(causeway->openTop, "causeway is open-top");
    check(std::strcmp(lined::arenaTagName(causeway->boxes[0].tag), "floor") == 0,
          "first box is the floor slab");
  }
  check(lined::findArena("nope") == nullptr, "unknown arena is null");

  // Every arena carries the theme exported from its look file.
  for (int i = 0; i < lined::arenaCount(); ++i) {
    const lined::Arena& a = lined::arenaAt(i);
    check(a.theme != nullptr, "arena has a world theme");
    if (!a.theme) continue;
    check(a.theme->exposure > 0.0f, "theme has exposure");
    check(a.boxSlot != nullptr && a.boxTint != nullptr && a.boxDrawTop != nullptr,
          "arena has per-box look data");
    check(a.theme->slots[lined::kSlotFloor].tile > 0.0f, "floor slot has a texture tile size");
    // Every slot must have been sampled from a real recipe (nothing black).
    for (int s = 0; s < lined::kSlotCount; ++s) {
      const lined::SlotStyle& slot = a.theme->slots[s];
      check(slot.baseR + slot.baseG + slot.baseB > 0.001f, "slot has a sampled albedo");
      check(slot.tile > 0.0f, "slot has a texture tile size");
    }
  }

  if (causeway) {
    check(causeway->theme != nullptr, "causeway theme exported");
    if (causeway->theme) {
      check(causeway->theme->openSky, "causeway is open-sky");
      check(causeway->theme->sky.mode == lined::kSkySpace, "causeway uses the space sky");
      check(causeway->theme->sunIntensity > 0.0f, "causeway has a sun");
      check(causeway->theme->fogFar > causeway->theme->fogNear, "causeway fog is a range");
      check(causeway->theme->trimIntensity > 0.0f, "causeway has accent trim");
      const lined::SlotStyle& deck = causeway->theme->slots[lined::kSlotPlatform];
      const lined::SlotStyle& stone = causeway->theme->slots[lined::kSlotTower];
      check(deck.baseR + deck.baseG + deck.baseB > stone.baseR + stone.baseG + stone.baseB,
            "causeway decks are lighter than its monoliths");
      check(causeway->lightCount > 300, "causeway exports its light rig");
      check(causeway->inlayCount >= 4, "causeway exports its floor inlays");
      check(causeway->propCount > 0, "causeway exports its skyline");
    }
    check(causeway->boxTint != nullptr && causeway->boxSlot != nullptr, "causeway per-box look data");
  }
}

void testLights() {
  using namespace lined;
  const Arena* causeway = findArena("causeway");
  if (!causeway) return;

  LightSample samples[RendererLightCount];
  const Vec3 nearCentre = {0.0f, 8.0f, 0.0f};
  const int n = selectLights(*causeway, nearCentre, RendererLightCount, samples);
  check(n > 0, "lights are selected near the hub");
  check(n <= RendererLightCount, "selection respects the cap");

  bool sorted = true;
  for (int i = 1; i < n; ++i) {
    const float a = length(samples[i - 1].pos - nearCentre);
    const float b = length(samples[i].pos - nearCentre);
    if (b < a - 1e-3f) sorted = false;
  }
  check(sorted, "lights come back nearest first");

  bool positive = true;
  for (int i = 0; i < n; ++i) positive = positive && samples[i].intensity > 0.0f && samples[i].range > 0.0f;
  check(positive, "fixture-only bands are never uploaded as lights");

  // Far outside the map nothing is selected.
  LightSample far[RendererLightCount];
  check(selectLights(*causeway, {0.0f, 900.0f, 0.0f}, RendererLightCount, far) == 0,
        "no lights are selected far outside the arena");

  // A tiny cap still yields the nearest ones.
  LightSample one[1];
  check(selectLights(*causeway, nearCentre, 1, one) == 1, "a cap of one still selects a light");
}

void testMath() {
  using namespace lined;
  const Mat4 view = viewLh({0, 0, 0}, {0, 0, 1});
  const Vec3 v = transformPoint(view, {0, 0, 5});
  checkNear(v.x, 0.0f, 1e-5f, "view x");
  checkNear(v.y, 0.0f, 1e-5f, "view y");
  checkNear(v.z, 5.0f, 1e-5f, "view z ahead of the camera");

  const Vec3 r = transformPoint(view, {2, 0, 5});
  checkNear(r.x, 2.0f, 1e-5f, "right is +x");

  const Mat4 proj = perspectiveLh(radians(70.0f), 16.0f / 9.0f, 0.05f, 300.0f);
  const Vec3 onNear = transformPoint(proj, {0, 0, 0.05f});
  checkNear(onNear.z, 0.0f, 1e-4f, "near plane maps to depth 0");
  const Vec3 onFar = transformPoint(proj, {0, 0, 300.0f});
  checkNear(onFar.z, 300.0f, 1e-2f, "far plane maps to depth z = w");

  // The renderer's world pass uses one combined matrix and a row-vector
  // convention, so it must be view * proj (apply view, then projection). With
  // the matrices the other way round the world projects to garbage and is
  // clipped, which is exactly the bug this guards against.
  const Mat4 view2 = viewLh({0, 0, 0}, {0, 0, 1});
  const Mat4 proj2 = perspectiveLh(radians(70.0f), 1.6f, 0.05f, 600.0f);
  auto project = [](const Mat4& m, Vec3 p) {
    const float x = p.x * m.at(0, 0) + p.y * m.at(1, 0) + p.z * m.at(2, 0) + m.at(3, 0);
    const float y = p.x * m.at(0, 1) + p.y * m.at(1, 1) + p.z * m.at(2, 1) + m.at(3, 1);
    const float z = p.x * m.at(0, 2) + p.y * m.at(1, 2) + p.z * m.at(2, 2) + m.at(3, 2);
    const float w = p.x * m.at(0, 3) + p.y * m.at(1, 3) + p.z * m.at(2, 3) + m.at(3, 3);
    return Vec3{x / w, y / w, z / w};
  };
  const Vec3 ndcAhead = project(view2 * proj2, {0, 0, 5});
  checkNear(ndcAhead.x, 0.0f, 1e-4f, "combined matrix: straight ahead is centred");
  checkNear(ndcAhead.y, 0.0f, 1e-4f, "combined matrix: straight ahead is centred in y");
  check(ndcAhead.z > 0.9f && ndcAhead.z < 1.0f, "combined matrix: 5 m ahead is inside the depth range");
  const Vec3 ndcRight = project(view2 * proj2, {4, 0, 5});
  check(ndcRight.x > 0.6f, "combined matrix: a point to the right lands on +x");
  const Vec3 ndcBehind = project(view2 * proj2, {0, 0, -5});
  check(ndcBehind.z < 0.0f || ndcBehind.z > 1.0f, "combined matrix: a point behind the camera is clipped");

  // The same maths the renderer uses for its camera, on real map geometry: the
  // floor a few metres in front of a Causeway spawn must land on screen. This
  // is what catches a world pass that draws nothing at all.
  if (const Arena* causeway = findArena("causeway")) {
    const Vec3 eye = {causeway->spawns[0], causeway->spawns[1] + kEyeHeight, causeway->spawns[2]};
    const Mat4 cam = viewLh(eye, {0, 0, 1});
    const Mat4 worldProj = perspectiveLh(radians(70.0f), 16.0f / 9.0f, 0.06f, 600.0f);
    const Vec3 floorAhead = project(cam * worldProj, {eye.x, 0.0f, eye.z + 5.0f});
    check(std::fabs(floorAhead.x) < 0.05f, "spawn view: floor straight ahead is centred");
    check(floorAhead.y < 0.2f, "spawn view: floor ahead is below the horizon");
    check(floorAhead.z > 0.0f && floorAhead.z < 1.0f, "spawn view: floor ahead is inside the depth range");
  }

  const Mat4 ortho = orthoLh(800.0f, 600.0f);
  const Vec3 tl = transformPoint(ortho, {0, 0, 0});
  checkNear(tl.x, -1.0f, 1e-5f, "ortho left");
  checkNear(tl.y, 1.0f, 1e-5f, "ortho top");
  const Vec3 br = transformPoint(ortho, {800, 600, 0});
  checkNear(br.x, 1.0f, 1e-5f, "ortho right");
  checkNear(br.y, -1.0f, 1e-5f, "ortho bottom");

  checkNear(length({3, 4, 0}), 5.0f, 1e-5f, "length 3-4-5");
  checkNear(dirFromAngles(0.0f, 0.0f).z, 1.0f, 1e-5f, "yaw 0 looks down +z");
  checkNear(dirFromAngles(radians(90.0f), 0.0f).x, 1.0f, 1e-4f, "yaw 90 looks down +x");
}

void testRaycast() {
  using namespace lined;

  // Deterministic slab + wall behaviour.
  const FlatArena& flat = flatArena();
  const RayHit down = castRay(flat.arena, {10, 3, 0}, {0, -1, 0}, 50.0f);
  check(down.hit, "downward ray hits the floor");
  checkNear(down.point.y, 0.0f, 1e-3f, "floor hit at y = 0");
  checkNear(down.t, 3.0f, 1e-3f, "floor distance");
  check(down.normal.y > 0.5f, "floor normal points up");

  const RayHit wall = castRay(flat.arena, {0, 1.6f, 0}, {0, 0, 1}, 100.0f);
  check(wall.hit, "forward ray hits the wall");
  checkNear(wall.t, 40.0f, 1e-3f, "wall distance");
  checkNear(wall.normal.z, -1.0f, 1e-5f, "wall normal faces the shooter");

  const Box unit = {-0.5f, -0.5f, 1.5f, 0.5f, 0.5f, 2.5f, 0};
  RayHit hit;
  check(rayBox({0, 0, 0}, {0, 0, 1}, unit, 10.0f, hit), "ray hits unit box");
  checkNear(hit.t, 1.5f, 1e-5f, "unit box entry distance");
  checkNear(hit.normal.z, -1.0f, 1e-5f, "entry normal faces the ray");
  check(!rayBox({0, 0, 0}, {0, 0, -1}, unit, 10.0f, hit), "ray away from the box misses");
  check(!rayBox({0, 0, 2}, {0, 0, 1}, unit, 10.0f, hit), "inside starts are rejected");
  check(!rayBox({0, 0, 0}, {0, 0, 1}, unit, 1.0f, hit), "max distance caps the hit");

  // Real map invariant: a downward ray lands on the top face of the box it
  // reports, and the reported distance matches the drop to that point.
  const Arena* causeway = findArena("causeway");
  if (causeway) {
    const RayHit real = castRay(*causeway, {0, 20, 0}, {0, -1, 0}, 60.0f);
    check(real.hit, "downward ray into a real arena hits geometry");
    check(real.boxIndex >= 0 && real.boxIndex < causeway->boxCount, "hit names a real box");
    if (real.hit) {
      const Box& b = causeway->boxes[real.boxIndex];
      checkNear(real.point.y, b.maxY, 1e-3f, "hit point sits on the box top");
      checkNear(real.t, 20.0f - real.point.y, 1e-3f, "distance matches the drop");
    }
    const RayHit side = castRay(*causeway, {0, 1.6f, 0}, {1, 0, 0}, 200.0f);
    check(side.hit, "sideways ray hits the perimeter");
    check(side.t > 10.0f && side.t < 60.0f, "perimeter distance is plausible");
  }
}

void testMovePlayer() {
  using namespace lined;
  const FlatArena& flat = flatArena();
  const Vec3 size = {kPlayerRadius * 2.0f, kPlayerHeight, kPlayerRadius * 2.0f};

  // Down onto the floor: ground contact and the feet resting on the surface.
  const CollisionResult down = movePlayer({10, 0.5f, 0}, size, {0, -0.6f, 0}, flat.arena);
  check(down.groundContact, "a downward move reports ground contact");
  check(!down.blockedX && !down.blockedZ, "a straight drop blocks nothing horizontally");
  checkNear(down.position.y, 1e-4f, 1e-6f, "feet stop on the floor top");

  // Forward into the wall (z = 40): stop at face - radius - eps, report normal.
  const CollisionResult wall = movePlayer({0, 0.05f, 39.0f}, size, {0, 0, 2.0f}, flat.arena);
  check(wall.blockedZ, "moving into a wall blocks z");
  check(wall.hasWallNormal && near(wall.wallNormal.z, -1.0f), "wall normal faces the mover");
  checkNear(wall.position.z, 40.0f - kPlayerRadius - 1e-4f, 1e-5f, "body stops at the wall face");

  // The step slab blocks a walking player: the web client has no step-up, so
  // the maps' stairs are jumped, not walked.
  const CollisionResult slab = movePlayer({8, 0.05f, 3.0f}, size, {0, 0, 2.0f}, flat.arena);
  check(slab.blockedZ, "a 0.5 m slab blocks walking, like the web simulation");
  checkNear(slab.position.z, 4.0f - kPlayerRadius - 1e-4f, 1e-5f, "blocked at the slab face");
  // ...but a body already above the slab passes over it and lands on top.
  const CollisionResult onSlab = movePlayer({8, 1.2f, 3.0f}, size, {0, -1.0f, 2.0f}, flat.arena);
  check(onSlab.groundContact, "a body above the slab lands on it");
  checkNear(onSlab.position.y, 0.5f + 1e-4f, 1e-5f, "lands on the slab top");
}

void testPlayerMovement() {
  using namespace lined;
  const float dt = kTickDt;
  const FlatArena& flat = flatArena();
  const InputState idle;

  auto step = [&](Player& p, const InputState& in, float yaw = 0.0f, float pitch = 0.0f) {
    playerStep(p, in, yaw, pitch, flat.arena, dt);
  };
  auto horiz = [](const Player& p) { return std::hypot(p.vel.x, p.vel.z); };

  // ── Landing ──────────────────────────────────────────────────────────────
  Player p;
  playerSpawn(p, flat.arena, 0);
  for (int i = 0; i < 64; ++i) step(p, idle);
  check(p.onGround, "player lands on the ground");
  checkNear(p.pos.y, 1e-4f, 0.01f, "feet rest on the floor");
  check(!playerBlocked(p, flat.arena), "spawn is not inside geometry");
  check(std::fabs(p.vel.y) < 0.01f, "vertical velocity settles when grounded");

  // ── Running: walk speed, ~10 m a second ──────────────────────────────────
  const Vec3 start = p.pos;
  InputState run;
  run.forward = true;
  float maxSpeed = 0.0f;
  for (int i = 0; i < 64; ++i) {
    step(p, run);
    maxSpeed = std::fmax(maxSpeed, horiz(p));
  }
  const float moved = std::hypot(p.pos.x - start.x, p.pos.z - start.z);
  check(moved > 8.5f && moved < 10.5f, "one second of running covers ~10 m");
  check(maxSpeed > 9.5f && maxSpeed <= kWalkSpeed + 1e-3f, "ground speed caps at walk speed");
  check(!playerBlocked(p, flat.arena), "running never leaves the player inside a box");

  // ── Ground friction: a grounded tick with no input bleeds speed ──────────
  {
    Player f;
    playerSpawn(f, flat.arena, 0);
    for (int i = 0; i < 32; ++i) step(f, run);
    step(f, run); // keep one tick of speed, then stop steering
    const float before = horiz(f);
    step(f, idle);
    check(before > 5.0f, "the runner still had speed");
    check(horiz(f) < before - 0.5f, "ground friction slows a running player");
  }

  // ── Jump: 9 m/s gives a ~1.6 m apex (v²/2g), lands again ─────────────────
  InputState jump;
  jump.jump = true;
  jump.jumpPressed = true;
  step(p, jump);
  check(p.vel.y > 8.9f, "jump sets 9 m/s exactly, not 9 minus a tick of gravity");
  check(p.events.jumped, "ground jump reports its event");
  float apex = p.pos.y;
  for (int i = 0; i < 160; ++i) {
    step(p, idle);
    apex = std::fmax(apex, p.pos.y);
  }
  check(apex > 1.45f && apex < 1.8f, "jump apex is about 1.6 m");
  check(p.onGround && std::fabs(p.pos.y) < 0.02f, "jump lands back on the floor");

  // ── Bunny hop: jumping on the landing tick skips ground friction ─────────
  {
    Player b;
    playerSpawn(b, flat.arena, 0);
    for (int i = 0; i < 40; ++i) step(b, run);
    const float before = horiz(b);
    InputState hop = run;
    hop.jump = true;
    hop.jumpPressed = true;
    step(b, hop);
    check(b.events.jumped, "bhop tick jumps");
    checkNear(horiz(b), before, 0.05f, "jumping on the tick skips friction (speed kept)");
  }

  // ── Double jump: one extra jump in the air ───────────────────────────────
  {
    Player d;
    playerSpawn(d, flat.arena, 0);
    for (int i = 0; i < 8; ++i) step(d, idle);
    step(d, jump);
    for (int i = 0; i < 8; ++i) step(d, idle);
    check(!d.onGround && d.airJumpsLeft == kAirJumps, "one air jump is banked in the air");
    step(d, jump);
    check(d.events.airJumped, "second jump is the air jump");
    check(d.vel.y > 8.9f, "air jump restores 9 m/s");
    check(d.airJumpsLeft == 0, "the air jump is consumed");
  }

  // ── Air steering: the veer budget is 1.6 m/s along wishdir ───────────────
  {
    Player a;
    playerSpawn(a, flat.arena, 0);
    a.pos.y = 12.0f;
    a.vel = {};
    a.onGround = false;
    InputState air;
    air.forward = true;
    for (int i = 0; i < 24; ++i) step(a, air);
    checkNear(horiz(a), kAirWishspeedCap, 0.02f, "air accelerate caps at the wishspeed budget");
  }

  // ── Air control: carving turns the arc without ballooning its speed ─────
  {
    Player a;
    playerSpawn(a, flat.arena, 0);
    a.pos.y = 12.0f;
    a.vel = {0.0f, 0.0f, 10.0f};
    a.onGround = false;
    InputState carve;
    carve.forward = true;
    carve.left = true;
    for (int i = 0; i < 48; ++i) step(a, carve);
    check(a.vel.x < -2.5f, "air control carves the velocity toward wishdir");
    check(horiz(a) >= 9.9f && horiz(a) < 11.8f, "carving barely changes the arc's speed");
  }

  // ── Dash: 22 m/s for 0.15 s ──────────────────────────────────────────────
  {
    Player d;
    playerSpawn(d, flat.arena, 0);
    for (int i = 0; i < 8; ++i) step(d, idle);
    InputState dash;
    dash.dashPressed = true;
    step(d, dash);
    check(d.events.dashed, "dash starts on the press");
    const Vec3 at = d.pos;
    step(d, idle);
    checkNear(horiz(d), kDashSpeed, 0.05f, "dash runs at 22 m/s");
    for (int i = 0; i < 8; ++i) step(d, idle);
    const float travelled = std::hypot(d.pos.x - at.x, d.pos.z - at.z);
    check(travelled > 2.4f && travelled < 3.6f, "a dash covers ~3 m");
    check(d.dashCooldown > 2.0f, "dash starts its 2.5 s cooldown");
  }

  // ── Boost jump: aim at the floor, get shoved up 20 m/s ───────────────────
  {
    Player b;
    playerSpawn(b, flat.arena, 0);
    for (int i = 0; i < 8; ++i) step(b, idle);
    InputState boost;
    boost.boostPressed = true;
    playerStep(b, boost, 0.0f, -1.5f, flat.arena, dt); // look down at the floor
    check(b.boostInRange, "a surface within range lights up the boost ring");
    check(b.events.boosted, "boost fires when aiming at a nearby surface");
    // Floor normal tilted 0.5 toward the look direction, as in the web client.
    check(b.vel.y > 17.0f, "a floor boost launches upward at ~18 m/s");
    check(!b.onGround, "boost leaves the ground");
    checkNear(b.boostContact.y, 1e-4f, 0.02f, "boost contact sits on the aimed surface");
  }

  // ── Wall jump: airborne contact, then jump off the face ──────────────────
  {
    Player w;
    playerSpawn(w, flat.arena, 0);
    // Flying at the wall with jump speed and forward momentum.
    w.pos = {0.0f, 0.05f, 37.0f};
    w.vel = {0.0f, kJumpSpeed, 10.0f};
    w.onGround = false;
    int guard = 0;
    while (!w.hasWallNormal && guard++ < 40) step(w, run);
    check(w.hasWallNormal, "flying into a wall records its normal");
    step(w, jump);
    check(w.events.wallJumped, "jump against a wall is a wall jump");
    check(w.vel.z < -7.5f, "wall jump pushes away from the wall");
    checkNear(w.vel.y, kWallJumpUp, 0.01f, "wall jump sets the wall-jump rise");
  }

  // ── Slide: tops up a run, keeps most of its speed, dips the camera ────────
  {
    Player s;
    playerSpawn(s, flat.arena, 0);
    for (int i = 0; i < 8; ++i) step(s, idle);
    InputState back;
    back.back = true; // run away from the wall
    for (int i = 0; i < 48; ++i) step(s, back);
    InputState slide = back;
    slide.crouch = true;
    slide.crouchPressed = true;
    step(s, slide);
    check(s.sliding(), "crouch while running starts a slide");
    check(s.events.slid, "slide reports its event");
    // The launch tick also applies one tick of slide friction (as on the web).
    check(horiz(s) > 16.5f && horiz(s) <= kSlideSpeed + 1e-3f, "slide tops the run up to ~17 m/s");
    checkNear(s.eyeDip, kSlideEyeDip, 1e-5f, "camera dips during a slide");
    for (int i = 0; i < 32; ++i) step(s, slide);
    check(horiz(s) > 10.0f, "slide keeps most of its speed after half a second");
    check(s.pos.y >= -0.01f && !playerBlocked(s, flat.arena), "slide stays on the floor");
    step(s, back);
    check(!s.sliding(), "releasing crouch ends the slide");
    check(s.slideCooldown > 0.0f, "slide applies a cooldown");
  }

  // ── Falling out of the world respawns ────────────────────────────────────
  {
    Player f;
    playerSpawn(f, flat.arena, 0);
    f.pos = {0.0f, -20.0f, 0.0f};
    step(f, idle);
    check(f.pos.y > -7.0f, "falling below killY respawns the player");
  }

  // ── The 0.5 m slab blocks a walk (no step-up, like the web) ──────────────
  {
    Player st;
    playerSpawn(st, flat.arena, 0);
    st.pos = {8.0f, 0.05f, 1.5f};
    for (int i = 0; i < 32; ++i) step(st, idle);
    InputState up;
    up.forward = true;
    for (int i = 0; i < 64; ++i) step(st, up);
    checkNear(st.pos.y, 1e-4f, 0.02f, "walking into the slab does not climb it");
    checkNear(st.pos.z, 4.0f - kPlayerRadius - 1e-4f, 0.02f, "the slab face stops the walk");
  }
}

void testFixedStep() {
  using namespace lined;
  Game a;
  a.begin();
  a.menuConfirm();
  Game b;
  b.begin();
  b.menuConfirm();

  InputState run;
  run.forward = true;
  a.update(kTickDt, run);                 // one tick in one frame
  for (int i = 0; i < 4; ++i) b.update(kTickDt * 0.25f, run); // same tick, four frames
  checkNear(a.player.pos.z, b.player.pos.z, 1e-6f, "the fixed step does not depend on frame pacing");
  checkNear(a.player.pos.y, b.player.pos.y, 1e-6f, "vertical motion is frame-rate independent");

  // A press on a frame shorter than a tick is held until the tick runs.
  Game c;
  c.begin();
  c.menuConfirm();
  InputState press;
  press.jumpPressed = true;
  c.update(0.001f, press);
  check(c.player.vel.y < 1.0f, "no tick has run yet in a sub-tick frame");
  c.update(kTickDt, InputState{});
  check(c.player.vel.y > 8.9f, "a queued jump press fires on the next tick");
}

void testShooting() {
  using namespace lined;
  Game g;
  g.begin();
  check(g.screen == Screen::Menu, "starts in the menu");
  check(g.arena != nullptr, "menu previews an arena");
  g.menuConfirm();
  check(g.playing(), "confirm starts the match");
  check(g.alive, "the match starts with the player alive");
  check(g.botCount > 0 && g.scoreboardSize() == 1 + g.botCount, "bots join the match");
  check(g.health == 100, "players start on full health");
  for (int i = 0; i < g.botCount; ++i) {
    check(g.botAlive[i], "bots spawn alive");
    check(g.botHealth[i] == 100, "bots start on full health");
  }

  const int shotsBefore = g.shots;
  g.shoot();
  check(g.shots == shotsBefore + 1, "shooting counts a shot");
  check(g.cooldown > 0.0f, "firing starts the weapon cooldown");

  bool live = false;
  for (const Game::Tracer& t : g.tracers) live = live || t.live > 0.0f;
  check(live, "shot leaves a tracer");

  g.shoot();
  check(g.shots == shotsBefore + 1, "the railgun locks out until it recharges");

  g.update(1.0f, InputState{});
  bool expired = true;
  for (const Game::Tracer& t : g.tracers) expired = expired && t.live == 0.0f;
  check(expired, "tracers expire");

  // Weapon slots (1 = rail, 2 = rifle, 3 = shotgun, 4 = blade).
  g.selectWeapon(3);
  check(g.weapon == WeaponId::Shotgun, "slot 3 equips the shotgun");
  check(std::strcmp(g.weaponLabel(), "Shotgun") == 0, "the HUD names the equipped gun");
  g.selectWeapon(4);
  check(g.weapon == WeaponId::Blade, "slot 4 equips the blade");

  g.backToMenu();
  check(g.screen == Screen::Menu, "escape returns to the menu");
  g.shoot();
  check(g.shots == shotsBefore + 1, "shooting in the menu is ignored");
}

void testMatchLoop() {
  using namespace lined;
  Game g;
  g.begin();
  g.menuConfirm();
  check(g.botCount >= 4, "a full match has bots by default");

  const Vec3 firstBot = botEye(g.bots[0]);
  const float startTime = g.matchTime;
  for (int i = 0; i < 64 * 15; ++i) g.update(kTickDt, InputState{});

  check(g.matchTime > startTime + 14.0f, "the match clock advances");
  check(g.health >= 0 && g.health <= 100, "health stays inside its range");
  check(g.frags >= 0 && g.deaths >= 0, "scores never go negative");
  for (int i = 0; i < g.botCount; ++i) {
    check(g.botHealth[i] >= 0 && g.botHealth[i] <= 100, "bot health stays inside its range");
  }
  check(length(botEye(g.bots[0]) - firstBot) > 1.0f, "bots move on their own");
  check(g.scoreboardSize() == 1 + g.botCount, "the scoreboard has a row per player");

  // Fragging a bot scores, feeds the kill feed and schedules its respawn.
  // Stand at a short, unobstructed distance before pulling the trigger: where a
  // bot has wandered to is chaotic, and the shot has to connect on every
  // compiler and every run, not just when it happens to stand in the open.
  g.botCount = 1;
  g.botHealth[0] = 1;
  g.bots[0].difficulty = g.difficulty;
  const int fragsBefore = g.frags;
  for (int attempt = 0; attempt < 240 && g.frags == fragsBefore; ++attempt) {
    if (g.botAlive[0] && g.alive) {
      const Vec3 target = botEye(g.bots[0]);
      bool placed = false;
      for (const float radius : {4.0f, 6.0f, 8.0f, 10.0f}) {
        for (int k = 0; k < 12 && !placed; ++k) {
          const float ang = static_cast<float>(k) * 0.5235988f; // 30° steps
          const Vec3 eye = {target.x + std::sin(ang) * radius, target.y,
                            target.z + std::cos(ang) * radius};
          const Vec3 d = target - eye;
          const float len = length(d);
          // The lane has to be clear for the whole way (castRay also rejects a
          // standing spot inside a wall, which would let the beam start there).
          if (castRay(*g.arena, target, d * (1.0f / len), len - 0.1f).hit) continue;
          g.player.pos = {eye.x, eye.y - kEyeHeight, eye.z};
          g.player.vel = {};
          g.yaw = std::atan2(d.x, d.z);
          g.pitch = std::atan2(d.y, std::hypot(d.x, d.z));
          placed = true;
        }
        if (placed) break;
      }
      g.cooldown = 0.0f;
      g.shoot();
    }
    g.update(kTickDt, InputState{});
  }
  check(g.frags > fragsBefore, "shooting a bot scores a frag");
  check(g.feed.count > 0, "a frag appears in the kill feed");
  bool respawnPending = false;
  for (int i = 0; i < g.botCount; ++i) respawnPending = respawnPending || (!g.botAlive[i] || g.botRespawn[i] >= 0.0f);
  check(respawnPending, "the fragged bot is queued for a respawn");
}

void testMenu() {
  lined::Game g;
  g.begin();
  const int first = g.menuIndex;
  g.menuMove(1);
  check(g.menuIndex != first, "menu selection moves");
  g.menuMove(-1);
  check(g.menuIndex == first, "menu selection wraps back");
  g.menuMove(-1);
  check(g.menuIndex == lined::arenaCount() - 1, "menu wraps upward");
  g.menuMove(lined::arenaCount());
  check(g.menuIndex == lined::arenaCount() - 1, "full-circle move returns to the same entry");
}

void testSfx() {
  using namespace lined;
  SfxMixer mixer(48000);
  mixer.setListener({0.0f, 1.6f, 0.0f}, 0.0f);
  check(mixer.activeVoices() == 0, "a fresh mixer is silent");

  SfxEvent shot;
  shot.id = SfxId::RailShot;
  mixer.play(shot);
  check(mixer.activeVoices() == 1, "a rail shot opens one voice");

  std::vector<float> buffer(512 * 2);
  float peak = 0.0f;
  bool finite = true;
  for (int block = 0; block < 200; ++block) { // ~2 s, past every tail
    mixer.mix(buffer.data(), 512);
    for (float v : buffer) {
      if (!std::isfinite(v)) finite = false;
      peak = std::fmax(peak, std::fabs(v));
    }
  }
  check(finite, "the rail shot renders finite samples");
  check(peak > 0.02f, "the rail shot is audible");
  check(peak <= 0.63f, "the master limiter keeps the rail shot under -1 dBFS");

  // Culling: a shot on the far side of the arena never builds a voice.
  const int before = mixer.activeVoices();
  SfxEvent far;
  far.id = SfxId::RailShotAt;
  far.pos = {500.0f, 0.0f, 0.0f};
  mixer.play(far);
  check(mixer.activeVoices() == before, "a shot beyond the rail's range is culled");

  // A step off a kerb is silent; a real landing is not.
  SfxEvent soft;
  soft.id = SfxId::Land;
  soft.amount = 1.0f;
  mixer.play(soft);
  check(mixer.activeVoices() == before, "a 1 m/s touchdown is silent");

  // The per-category voice cap steals instead of piling up.
  SfxEvent step;
  step.id = SfxId::RemoteStep;
  step.pos = {1.0f, 0.0f, 0.0f};
  step.amount = 9.0f;
  for (int i = 0; i < 40; ++i) mixer.play(step);
  check(mixer.activeVoices() <= 8, "the remote voice pool stays capped");
  mixer.stopAll();
  check(mixer.activeVoices() == 0, "stopAll drops every voice");

  // The match feeds the queue from real events.
  Game g;
  g.begin();
  g.menuConfirm();
  g.sfx.clear();
  g.cooldown = 0.0f;
  g.shoot();
  SfxEvent drained;
  bool sawShot = false;
  while (g.sfx.pop(drained)) {
    if (drained.id == SfxId::RailShot) sawShot = true;
  }
  check(sawShot, "firing the rail queues its shot sound");
}

void testFont() {
  using namespace lined;
  checkNear(textWidth("AB", 2.0f), 22.0f, 1e-4f, "text width tracks two glyphs");
  TextQuad quads[256];
  const int n = layoutText("LINED 1.0", 0, 0, 2.0f, quads, 256);
  check(n > 20, "text lays out quads");
  check(layoutText("LINED", 0, 0, 2.0f, quads, 2) == -1, "layout reports overflow");
  unsigned char rows[7];
  check(glyphRows('a', rows), "lowercase folds to a glyph");
  check(!glyphRows('#', rows), "unknown glyph is reported");
}

} // namespace

int main() {
  testArenaData();
  testLights();
  testMath();
  testRaycast();
  testMovePlayer();
  testPlayerMovement();
  testFixedStep();
  testShooting();
  testMatchLoop();
  testMenu();
  testSfx();
  testFont();
  if (g_failures == 0) {
    std::printf("core tests: all passed\n");
    return 0;
  }
  std::printf("core tests: %d failure(s)\n", g_failures);
  return 1;
}
